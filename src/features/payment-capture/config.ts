import { getSetting, setSetting } from '@/db/settings';
import {
  DEFAULT_CAPTURE_CONFIG,
  DEFAULT_ENABLED_PACKAGES,
  type CaptureConfig,
} from './types';

export const CAPTURE_SETTINGS_KEYS = {
  enabled: 'capture.enabled',
  enabledPackages: 'capture.enabledPackages',
  aiFallbackEnabled: 'capture.aiFallbackEnabled',
  notificationQuickConfirm: 'capture.notificationQuickConfirm',
} as const;

export async function loadCaptureConfig(): Promise<CaptureConfig> {
  const [enabled, enabledPackages, aiFallbackEnabled, notificationQuickConfirm] =
    await Promise.all([
      getSetting<boolean>(CAPTURE_SETTINGS_KEYS.enabled),
      getSetting<string[]>(CAPTURE_SETTINGS_KEYS.enabledPackages),
      getSetting<boolean>(CAPTURE_SETTINGS_KEYS.aiFallbackEnabled),
      getSetting<boolean>(CAPTURE_SETTINGS_KEYS.notificationQuickConfirm),
    ]);

  return {
    enabled: enabled === true,
    enabledPackages: Array.isArray(enabledPackages)
      ? enabledPackages.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : [...DEFAULT_ENABLED_PACKAGES],
    // Strictly opt-in defaults: both stay false until explicitly enabled by the user.
    aiFallbackEnabled: aiFallbackEnabled === true,
    notificationQuickConfirm: notificationQuickConfirm === true,
  };
}

export async function saveCaptureConfig(patch: Partial<CaptureConfig>): Promise<CaptureConfig> {
  const current = await loadCaptureConfig();
  const next: CaptureConfig = {
    enabled: patch.enabled ?? current.enabled,
    enabledPackages: patch.enabledPackages ?? current.enabledPackages,
    aiFallbackEnabled: patch.aiFallbackEnabled ?? current.aiFallbackEnabled,
    notificationQuickConfirm: patch.notificationQuickConfirm ?? current.notificationQuickConfirm,
  };

  await Promise.all([
    setSetting(CAPTURE_SETTINGS_KEYS.enabled, next.enabled),
    setSetting(CAPTURE_SETTINGS_KEYS.enabledPackages, next.enabledPackages),
    setSetting(CAPTURE_SETTINGS_KEYS.aiFallbackEnabled, next.aiFallbackEnabled),
    setSetting(CAPTURE_SETTINGS_KEYS.notificationQuickConfirm, next.notificationQuickConfirm),
  ]);
  return next;
}

export function isConfigDefault(config: CaptureConfig): boolean {
  return (
    config.enabled === DEFAULT_CAPTURE_CONFIG.enabled &&
    config.aiFallbackEnabled === DEFAULT_CAPTURE_CONFIG.aiFallbackEnabled &&
    config.notificationQuickConfirm === DEFAULT_CAPTURE_CONFIG.notificationQuickConfirm
  );
}
