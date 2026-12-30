package expo.modules.paymentcapture

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.util.concurrent.Executors

/**
 * Zero-RN background NotificationListenerService.
 * Fast path drops noise immediately; Stage 1 gatekeeper + Stage 2 parser + staging DB upsert
 * + heads-up notification run on a single background executor thread.
 */
class PaymentNotificationListenerService : NotificationListenerService() {
    private val executor = Executors.newSingleThreadExecutor()
    private val dedupCache = SameChannelDedupCache()

    override fun onListenerConnected() {
        super.onListenerConnected()
        PaymentCapturePrefs.setListenerConnected(applicationContext, true)
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        PaymentCapturePrefs.setListenerConnected(applicationContext, false)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val statusBarNotification = sbn ?: return
        val pkg = statusBarNotification.packageName ?: return
        val appContext = applicationContext
        if (pkg == appContext.packageName) return

        val notification = statusBarNotification.notification ?: return
        val flags = notification.flags
        val isGroupSummary = (flags and Notification.FLAG_GROUP_SUMMARY) != 0
        val isOngoing = (flags and Notification.FLAG_ONGOING_EVENT) != 0
        if (isGroupSummary || isOngoing) return

        val config = PaymentCapturePrefs.loadRuntimeConfig(appContext)
        if (!config.enabled) return
        if (pkg !in config.enabledPackages) return

        val extras = notification.extras ?: return
        val rawTitle = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
        val textLines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.map { it.toString() }
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()
        val rawBody = PaymentCaptureGatekeeper.extractLongestBody(bigText, textLines, text)
        val sbnKey = statusBarNotification.key
        val postedAt = statusBarNotification.postTime.takeIf { it > 0L } ?: System.currentTimeMillis()

        executor.execute {
            processNotification(
                context = appContext,
                packageName = pkg,
                rawTitle = rawTitle,
                rawBody = rawBody,
                isGroupSummary = false,
                isOngoing = false,
                sbnKey = sbnKey,
                occurredAt = postedAt,
                config = config,
                dedupCache = dedupCache,
            )
        }
    }

    override fun onDestroy() {
        executor.shutdown()
        super.onDestroy()
    }

    companion object {
        fun isPermissionGranted(context: Context): Boolean {
            val flat = Settings.Secure.getString(
                context.contentResolver,
                "enabled_notification_listeners",
            ) ?: return false
            val target = ComponentName(context, PaymentNotificationListenerService::class.java).flattenToString()
            return flat.split(':').any { it.equals(target, ignoreCase = true) }
        }

        fun requestRebindSafe(context: Context): Boolean {
            return try {
                val component = ComponentName(context, PaymentNotificationListenerService::class.java)
                requestRebind(component)
                true
            } catch (error: Exception) {
                PaymentCapturePrefs.recordError(context, "rebind_failed:${error.javaClass.simpleName}")
                false
            }
        }

        /** Shared pipeline entry used by both live listener events and self-test samples. */
        fun processNotification(
            context: Context,
            packageName: String,
            rawTitle: String,
            rawBody: String,
            isGroupSummary: Boolean,
            isOngoing: Boolean,
            sbnKey: String?,
            occurredAt: Long,
            config: RuntimeConfigSnapshot,
            dedupCache: SameChannelDedupCache,
            postNotification: Boolean = true,
        ): StagingUpsertResult? {
            return try {
                val gate = PaymentCaptureGatekeeper.evaluate(
                    packageName = packageName,
                    rawTitle = rawTitle,
                    rawBody = rawBody,
                    isGroupSummary = isGroupSummary,
                    isOngoing = isOngoing,
                    ownPackage = context.packageName,
                    enabledPackages = config.enabledPackages,
                    sbnKey = sbnKey,
                    nowMs = System.currentTimeMillis(),
                    dedupCache = dedupCache,
                )
                if (!gate.accepted) {
                    when (gate.rejectReason) {
                        GatekeeperRejectReason.MASKED_LOCKSCREEN -> PaymentCapturePrefs.incrementMasked(context)
                        GatekeeperRejectReason.SMS_OTP -> PaymentCapturePrefs.incrementOtp(context)
                        GatekeeperRejectReason.WECHAT_NON_PAYMENT -> PaymentCapturePrefs.incrementChat(context)
                        GatekeeperRejectReason.DUPLICATE -> PaymentCapturePrefs.incrementDedup(context)
                        else -> Unit
                    }
                    return null
                }

                val parsed = PaymentCaptureParser.parse(
                    packageName = packageName,
                    rawTitle = gate.normalizedTitle,
                    rawBody = gate.normalizedBody,
                    occurredAt = occurredAt,
                ) ?: return null

                PaymentCapturePrefs.recordAcceptedEvent(context, packageName)
                val stagingDb = PaymentCaptureStagingDb.getInstance(context)
                val result = stagingDb.upsertWithMerge(parsed, config)
                stagingDb.pruneOld()
                if (postNotification) {
                    CaptureNotificationPoster.post(context, result.event, config, isUpdate = result.merged)
                }
                result
            } catch (error: Exception) {
                PaymentCapturePrefs.recordError(context, "process_failed:${error.javaClass.simpleName}")
                null
            }
        }
    }
}
