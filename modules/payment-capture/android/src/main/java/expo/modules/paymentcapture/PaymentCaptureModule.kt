package expo.modules.paymentcapture

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class PaymentCaptureModule : Module() {
    private val testDedupCache = SameChannelDedupCache()

    private fun appCtx(): Context? = appContext.reactContext?.applicationContext

    override fun definition() = ModuleDefinition {
        Name("PaymentCapture")

        Function("isEnabled") {
            val ctx = appCtx() ?: return@Function false
            PaymentNotificationListenerService.isPermissionGranted(ctx)
        }

        Function("getDiagnostics") {
            val ctx = appCtx() ?: return@Function emptyMap<String, Any?>()
            val state = PaymentCapturePrefs.getDiagnostics(ctx)
            val powerManager = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
            val batteryIgnored = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                powerManager?.isIgnoringBatteryOptimizations(ctx.packageName) == true
            } else {
                true
            }
            mapOf(
                "permissionGranted" to PaymentNotificationListenerService.isPermissionGranted(ctx),
                "listenerConnected" to state.listenerConnected,
                "notificationPermissionGranted" to CaptureNotificationPoster.hasPostNotificationPermission(ctx),
                "batteryOptimizationIgnored" to batteryIgnored,
                "sdkInt" to Build.VERSION.SDK_INT,
                "maskedNotificationsCount" to state.maskedNotificationsCount,
                "droppedOtpCount" to state.droppedOtpCount,
                "droppedChatCount" to state.droppedChatCount,
                "droppedDedupCount" to state.droppedDedupCount,
                "lastConnectedAt" to state.lastConnectedAt,
                "lastEventAt" to state.lastEventAt,
                "lastPackage" to state.lastPackage,
                "lastError" to state.lastError,
                "pendingStagingCount" to PaymentCaptureStagingDb.getInstance(ctx).countUndrained(),
            )
        }

        Function("requestRebind") {
            val ctx = appCtx() ?: return@Function false
            if (!PaymentNotificationListenerService.isPermissionGranted(ctx)) return@Function false
            PaymentNotificationListenerService.requestRebindSafe(ctx)
        }

        Function("openSettings") { target: String ->
            val ctx = appCtx() ?: return@Function false
            val starter = appContext.currentActivity ?: ctx
            openSettingsTarget(starter, target)
        }

        Function("drainStagedEvents") {
            val ctx = appCtx() ?: return@Function emptyList<Map<String, Any?>>()
            PaymentCaptureStagingDb.getInstance(ctx)
                .getUndrainedEvents()
                .map { it.toPayload() }
        }

        Function("ackDrainedEvents") { ids: List<String> ->
            val ctx = appCtx() ?: return@Function 0
            PaymentCaptureStagingDb.getInstance(ctx).ackDrained(ids)
        }

        Function("syncRuntimeConfig") { config: Map<String, Any?> ->
            val ctx = appCtx() ?: return@Function false
            PaymentCapturePrefs.saveRuntimeConfig(ctx, config)
            true
        }

        Function("emitTestNotification") { sampleId: String ->
            val ctx = appCtx() ?: return@Function mapOf("ok" to false, "reason" to "no_context")
            val now = System.currentTimeMillis()
            val baseConfig = PaymentCapturePrefs.loadRuntimeConfig(ctx)
            val testConfig = baseConfig.copy(
                enabled = true,
                enabledPackages = PackageCatalog.DEFAULT_ENABLED_PACKAGES + PackageCatalog.OPTIONAL_COMMERCE_APPS,
            )
            testDedupCache.clear()

            when (sampleId) {
                "wechat_expense" -> {
                    val result = PaymentNotificationListenerService.processNotification(
                        context = ctx,
                        packageName = PackageCatalog.WECHAT,
                        rawTitle = "微信支付",
                        rawBody = "向星巴克付款¥35.00，已支付成功",
                        isGroupSummary = false,
                        isOngoing = false,
                        sbnKey = "test:wechat:$now",
                        occurredAt = now,
                        config = testConfig,
                        dedupCache = testDedupCache,
                    )
                    mapOf("ok" to (result != null), "merged" to (result?.merged == true), "eventId" to result?.event?.id)
                }

                "cmb_sms" -> {
                    val result = PaymentNotificationListenerService.processNotification(
                        context = ctx,
                        packageName = "com.android.mms",
                        rawTitle = "95555",
                        rawBody = "【招商银行】您尾号8848的信用卡于${shortClock()}消费人民币128.50元，商户财付通，可用额度19871.50元。",
                        isGroupSummary = false,
                        isOngoing = false,
                        sbnKey = "test:cmb:$now",
                        occurredAt = now,
                        config = testConfig,
                        dedupCache = testDedupCache,
                    )
                    mapOf("ok" to (result != null), "merged" to (result?.merged == true), "eventId" to result?.event?.id)
                }

                "merged_pair" -> {
                    val r1 = PaymentNotificationListenerService.processNotification(
                        context = ctx,
                        packageName = PackageCatalog.WECHAT,
                        rawTitle = "微信支付",
                        rawBody = "向星巴克付款¥35.00，支付成功",
                        isGroupSummary = false,
                        isOngoing = false,
                        sbnKey = "test:pair_wx:$now",
                        occurredAt = now,
                        config = testConfig,
                        dedupCache = testDedupCache,
                    )
                    val r2 = PaymentNotificationListenerService.processNotification(
                        context = ctx,
                        packageName = "com.android.mms",
                        rawTitle = "95555",
                        rawBody = "【招商银行】您尾号8848的信用卡消费人民币35.00元，商户财付通，可用额度19965.00元。",
                        isGroupSummary = false,
                        isOngoing = false,
                        sbnKey = "test:pair_cmb:$now",
                        occurredAt = now + 2_000L,
                        config = testConfig,
                        dedupCache = testDedupCache,
                    )
                    mapOf(
                        "ok" to (r1 != null && r2 != null),
                        "merged" to (r2?.merged == true),
                        "eventId" to r2?.event?.id,
                        "channelLabel" to r2?.event?.channelLabel,
                    )
                }

                else -> mapOf("ok" to false, "reason" to "unknown_sample")
            }
        }
    }

    private fun openSettingsTarget(context: Context, target: String): Boolean {
        val pkg = context.packageName
        val candidates = when (target) {
            "notification_listener" -> listOf(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            "app_details" -> listOf(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", pkg, null)
                },
            )
            "battery" -> listOf(
                Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", pkg, null)
                },
            )
            "notifications" -> listOf(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, pkg)
                },
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", pkg, null)
                },
            )
            "autostart" -> listOf(
                // HyperOS / MIUI autostart management page
                Intent().apply {
                    component = ComponentName(
                        "com.miui.securitycenter",
                        "com.miui.permcenter.autostart.AutoStartManagementActivity",
                    )
                },
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", pkg, null)
                },
            )
            else -> listOf(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", pkg, null)
                },
            )
        }

        for (intent in candidates) {
            try {
                if (context !is android.app.Activity) {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(intent)
                return true
            } catch (_: Exception) {
                continue
            }
        }
        return false
    }

    private fun shortClock(): String {
        val cal = java.util.Calendar.getInstance()
        val hh = cal.get(java.util.Calendar.HOUR_OF_DAY).toString().padStart(2, '0')
        val mm = cal.get(java.util.Calendar.MINUTE).toString().padStart(2, '0')
        return "$hh:$mm"
    }

    private fun StagedCaptureEvent.toPayload(): Map<String, Any?> = mapOf(
        "id" to id,
        "notificationId" to notificationId,
        "status" to status,
        "sourcePackage" to sourcePackage,
        "channelGroup" to channelGroup,
        "channelLabel" to channelLabel,
        "sourceChannels" to sourceChannels,
        "occurredAt" to occurredAt.toDouble(),
        "amountCents" to amountCents.toDouble(),
        "currency" to currency,
        "direction" to direction,
        "merchant" to merchant,
        "institution" to institution,
        "cardLast4" to cardLast4,
        "walletHint" to walletHint,
        "confidence" to confidence,
        "rawPreview" to rawPreview,
        "matchedAccountId" to matchedAccountId,
        "matchedCategoryId" to matchedCategoryId,
        "createdAt" to createdAt.toDouble(),
        "updatedAt" to updatedAt.toDouble(),
    )
}
