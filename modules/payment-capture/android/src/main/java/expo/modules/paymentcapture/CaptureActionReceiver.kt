package expo.modules.paymentcapture

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.util.concurrent.Executors

/**
 * Handles notification action buttons completely offline with zero RN runtime dependency.
 */
class CaptureActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val eventId = intent.getStringExtra(CaptureNotificationPoster.EXTRA_EVENT_ID) ?: return
        val notifId = intent.getIntExtra(CaptureNotificationPoster.EXTRA_NOTIFICATION_ID, 0)
        val action = intent.action ?: return
        val appContext = context.applicationContext
        val pendingResult = goAsync()

        executor.execute {
            try {
                val stagingDb = PaymentCaptureStagingDb.getInstance(appContext)
                when (action) {
                    CaptureNotificationPoster.ACTION_QUICK_CONFIRM -> {
                        val updated = stagingDb.updateStatus(eventId, CaptureStatus.QUICK_APPROVED)
                        if (updated != null) {
                            CaptureNotificationPoster.postQuickApprovedConfirmation(appContext, updated)
                        } else if (notifId != 0) {
                            CaptureNotificationPoster.cancel(appContext, notifId)
                        }
                    }

                    CaptureNotificationPoster.ACTION_DEFER -> {
                        stagingDb.updateStatus(eventId, CaptureStatus.DEFERRED)
                        if (notifId != 0) CaptureNotificationPoster.cancel(appContext, notifId)
                    }

                    CaptureNotificationPoster.ACTION_IGNORE -> {
                        stagingDb.updateStatus(eventId, CaptureStatus.DISMISSED)
                        if (notifId != 0) CaptureNotificationPoster.cancel(appContext, notifId)
                    }
                }
            } catch (error: Exception) {
                PaymentCapturePrefs.recordError(appContext, "action_failed:${error.javaClass.simpleName}")
            } finally {
                pendingResult.finish()
            }
        }
    }

    companion object {
        private val executor = Executors.newSingleThreadExecutor()
    }
}
