const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

/**
 * Ensures POST_NOTIFICATIONS is declared for Android 13+ notification posting.
 * The listener service (BIND_NOTIFICATION_LISTENER_SERVICE) and action receiver
 * are merged automatically from modules/payment-capture/android/src/main/AndroidManifest.xml.
 * No READ_SMS, RECEIVE_SMS, or AccessibilityService permissions are requested.
 */
function withPaymentCapture(config) {
  return withAndroidManifest(config, (manifestConfig) => {
    AndroidConfig.Permissions.ensurePermission(
      manifestConfig.modResults,
      "android.permission.POST_NOTIFICATIONS",
    );
    return manifestConfig;
  });
}

module.exports = withPaymentCapture;
