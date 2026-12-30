package expo.modules.paymentcapture

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.util.Locale

/**
 * Posts clean heads-up notifications for staged payment events with three actions:
 * - 确认入账 (deep-links to review sheet by default; quick-confirm ONLY when explicitly opted in
 *   AND confidence==high AND direction!=refund AND account+category resolved)
 * - 稍后处理 (marks deferred & cancels notification)
 * - 忽略 (marks dismissed & cancels notification)
 */
object CaptureNotificationPoster {
    const val CHANNEL_ID = "payment_capture_alerts"
    const val ACTION_QUICK_CONFIRM = "expo.modules.paymentcapture.ACTION_QUICK_CONFIRM"
    const val ACTION_DEFER = "expo.modules.paymentcapture.ACTION_DEFER"
    const val ACTION_IGNORE = "expo.modules.paymentcapture.ACTION_IGNORE"
    const val EXTRA_EVENT_ID = "event_id"
    const val EXTRA_NOTIFICATION_ID = "notification_id"
    private const val DEEP_LINK_SCHEME = "finance-tracker"

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val existing = manager.getNotificationChannel(CHANNEL_ID)
        if (existing != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.payment_capture_channel_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = context.getString(R.string.payment_capture_channel_desc)
            enableVibration(true)
            setShowBadge(true)
        }
        manager.createNotificationChannel(channel)
    }

    fun hasPostNotificationPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
    }

    fun post(
        context: Context,
        event: StagedCaptureEvent,
        config: RuntimeConfigSnapshot,
        isUpdate: Boolean,
    ) {
        if (!hasPostNotificationPermission(context)) return
        ensureChannel(context)

        val reviewIntent = buildReviewPendingIntent(context, event.id, event.notificationId)
        val canQuickConfirm = config.notificationQuickConfirm &&
            event.confidence == CaptureConfidence.HIGH &&
            event.direction != CaptureDirection.REFUND &&
            !event.matchedAccountId.isNullOrBlank() &&
            !event.matchedCategoryId.isNullOrBlank()

        val confirmIntent = if (canQuickConfirm) {
            buildActionPendingIntent(context, ACTION_QUICK_CONFIRM, event.id, event.notificationId, requestOffset = 1)
        } else {
            reviewIntent
        }
        val deferIntent = buildActionPendingIntent(context, ACTION_DEFER, event.id, event.notificationId, requestOffset = 2)
        val ignoreIntent = buildActionPendingIntent(context, ACTION_IGNORE, event.id, event.notificationId, requestOffset = 3)

        val title = formatNotificationTitle(event)
        val modeHint = if (canQuickConfirm) "点确认直接入账" else "点确认核对入账"
        val body = "来源：${event.channelLabel} · $modeHint"

        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_payment_capture_notif)
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setContentIntent(reviewIntent)
            .setAutoCancel(true)
            // Never buzz twice when a Tier-A merge enriches an existing notification.
            .setOnlyAlertOnce(isUpdate)
            .addAction(0, context.getString(R.string.payment_capture_action_confirm), confirmIntent)
            .addAction(0, context.getString(R.string.payment_capture_action_defer), deferIntent)
            .addAction(0, context.getString(R.string.payment_capture_action_ignore), ignoreIntent)
            .build()

        NotificationManagerCompat.from(context).notify(event.notificationId, notification)
    }

    fun postQuickApprovedConfirmation(context: Context, event: StagedCaptureEvent) {
        if (!hasPostNotificationPermission(context)) return
        ensureChannel(context)
        val title = "已标记待自动入账 ${currencySymbol(event.currency)}${formatAmount(event.amountCents)}"
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_payment_capture_notif)
            .setContentTitle(title)
            .setContentText(event.merchant ?: event.channelLabel)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .setTimeoutAfter(2_500L)
            .build()
        NotificationManagerCompat.from(context).notify(event.notificationId, notification)
    }

    fun cancel(context: Context, notificationId: Int) {
        NotificationManagerCompat.from(context).cancel(notificationId)
    }

    private fun buildReviewPendingIntent(
        context: Context,
        eventId: String,
        notificationId: Int,
    ): PendingIntent {
        val uri = Uri.parse("$DEEP_LINK_SCHEME://auto-capture/review?id=${Uri.encode(eventId)}")
        val intent = Intent(Intent.ACTION_VIEW, uri).apply {
            setPackage(context.packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        return PendingIntent.getActivity(
            context,
            notificationId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun buildActionPendingIntent(
        context: Context,
        action: String,
        eventId: String,
        notificationId: Int,
        requestOffset: Int,
    ): PendingIntent {
        val intent = Intent(context, CaptureActionReceiver::class.java).apply {
            this.action = action
            putExtra(EXTRA_EVENT_ID, eventId)
            putExtra(EXTRA_NOTIFICATION_ID, notificationId)
        }
        return PendingIntent.getBroadcast(
            context,
            notificationId * 10 + requestOffset,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    fun formatNotificationTitle(event: StagedCaptureEvent): String {
        val verb = when (event.direction) {
            CaptureDirection.INCOME -> "收入"
            CaptureDirection.REFUND -> "退款"
            CaptureDirection.TRANSFER -> "转账"
            else -> "支出"
        }
        val amount = "${currencySymbol(event.currency)}${formatAmount(event.amountCents)}"
        val merchantPart = event.merchant?.takeIf { it.isNotBlank() }?.let { " · $it" }.orEmpty()
        val sourceHint = buildSourceHint(event)
        val suffix = if (sourceHint.isNotBlank()) " ($sourceHint)" else ""
        return "捕获$verb $amount$merchantPart$suffix"
    }

    private fun buildSourceHint(event: StagedCaptureEvent): String {
        if (!event.institution.isNullOrBlank() && !event.cardLast4.isNullOrBlank()) {
            return "${PackageCatalog.shortBankName(event.institution)}${event.cardLast4}"
        }
        if (!event.walletHint.isNullOrBlank()) return event.walletHint
        if (!event.cardLast4.isNullOrBlank()) return "尾号${event.cardLast4}"
        return ""
    }

    private fun currencySymbol(currency: String): String = when (currency.uppercase(Locale.US)) {
        "USD" -> "$"
        "HKD" -> "HK$"
        "EUR" -> "€"
        "JPY" -> "￥"
        else -> "¥"
    }

    private fun formatAmount(cents: Long): String {
        val whole = cents / 100
        val frac = (cents % 100).toString().padStart(2, '0')
        return "$whole.$frac"
    }
}
