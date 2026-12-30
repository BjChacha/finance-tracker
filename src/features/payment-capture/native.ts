import { Platform } from 'react-native';
import PaymentCaptureModule from '../../../modules/payment-capture';
import type {
  CaptureSettingsTarget,
  CaptureTestSampleId,
  NativeCaptureDiagnostics,
  NativeRuntimeConfigSnapshot,
  NativeStagedCaptureEvent,
  NativeTestNotificationResult,
} from '../../../modules/payment-capture';

export type {
  CaptureSettingsTarget,
  CaptureTestSampleId,
  NativeCaptureDiagnostics,
  NativeRuntimeConfigSnapshot,
  NativeStagedCaptureEvent,
  NativeTestNotificationResult,
};

const EMPTY_DIAGNOSTICS: NativeCaptureDiagnostics = {
  permissionGranted: false,
  listenerConnected: false,
  notificationPermissionGranted: false,
  batteryOptimizationIgnored: false,
  sdkInt: 0,
  maskedNotificationsCount: 0,
  droppedOtpCount: 0,
  droppedChatCount: 0,
  droppedDedupCount: 0,
  lastConnectedAt: null,
  lastEventAt: null,
  lastPackage: null,
  lastError: null,
  pendingStagingCount: 0,
};

function nativeModule() {
  if (Platform.OS !== 'android') return null;
  return PaymentCaptureModule;
}

export function isPaymentCaptureSupported(): boolean {
  return nativeModule() !== null;
}

export function isNotificationListenerEnabled(): boolean {
  return nativeModule()?.isEnabled() ?? false;
}

export function getCaptureDiagnostics(): NativeCaptureDiagnostics {
  try {
    return nativeModule()?.getDiagnostics() ?? EMPTY_DIAGNOSTICS;
  } catch {
    return EMPTY_DIAGNOSTICS;
  }
}

export function requestListenerRebind(): boolean {
  try {
    return nativeModule()?.requestRebind() ?? false;
  } catch {
    return false;
  }
}

export function openCaptureSettings(target: CaptureSettingsTarget): boolean {
  try {
    return nativeModule()?.openSettings(target) ?? false;
  } catch {
    return false;
  }
}

export function drainNativeStagedEvents(): NativeStagedCaptureEvent[] {
  try {
    return nativeModule()?.drainStagedEvents() ?? [];
  } catch {
    return [];
  }
}

export function ackNativeDrainedEvents(ids: string[]): number {
  if (ids.length === 0) return 0;
  try {
    return nativeModule()?.ackDrainedEvents(ids) ?? 0;
  } catch {
    return 0;
  }
}

export function syncNativeRuntimeConfig(config: NativeRuntimeConfigSnapshot): boolean {
  try {
    return nativeModule()?.syncRuntimeConfig(config) ?? false;
  } catch {
    return false;
  }
}

export function emitNativeTestNotification(
  sampleId: CaptureTestSampleId,
): NativeTestNotificationResult {
  try {
    return nativeModule()?.emitTestNotification(sampleId) ?? { ok: false, reason: 'unsupported' };
  } catch {
    return { ok: false, reason: 'native_error' };
  }
}
