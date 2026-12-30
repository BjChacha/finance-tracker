import { NativeModule, requireOptionalNativeModule } from "expo";

export type CaptureSettingsTarget =
  | "notification_listener"
  | "app_details"
  | "battery"
  | "autostart"
  | "notifications";

export type CaptureTestSampleId = "wechat_expense" | "cmb_sms" | "merged_pair";

export type NativeCaptureDiagnostics = {
  permissionGranted: boolean;
  listenerConnected: boolean;
  notificationPermissionGranted: boolean;
  batteryOptimizationIgnored: boolean;
  sdkInt: number;
  maskedNotificationsCount: number;
  droppedOtpCount: number;
  droppedChatCount: number;
  droppedDedupCount: number;
  lastConnectedAt: number | null;
  lastEventAt: number | null;
  lastPackage: string | null;
  lastError: string | null;
  pendingStagingCount: number;
};

export type NativeStagedCaptureEvent = {
  id: string;
  notificationId: number;
  status: "pending" | "deferred" | "quick_approved" | "dismissed";
  sourcePackage: string;
  channelGroup: "wallet_app" | "bank_app" | "bank_sms" | "commerce_app";
  channelLabel: string;
  sourceChannels: string[];
  occurredAt: number;
  amountCents: number;
  currency: string;
  direction: "expense" | "income" | "transfer" | "refund";
  merchant: string | null;
  institution: string | null;
  cardLast4: string | null;
  walletHint: string | null;
  confidence: "high" | "medium" | "low";
  rawPreview: string;
  matchedAccountId: string | null;
  matchedCategoryId: string | null;
  createdAt: number;
  updatedAt: number;
};

export type NativeRuntimeConfigSnapshot = {
  enabled: boolean;
  enabledPackages: string[];
  notificationQuickConfirm: boolean;
  accounts: {
    id: string;
    name: string;
    type: string;
    currency: string;
  }[];
  mappings: {
    matchKind: "card_last4" | "wallet_hint" | "institution";
    institution: string;
    matchKey: string;
    accountId: string;
  }[];
  rules: {
    keyword: string;
    matchType: string | null;
    amountMin: number | null;
    amountMax: number | null;
    categoryId: string;
  }[];
};

export type NativeTestNotificationResult = {
  ok: boolean;
  merged?: boolean;
  eventId?: string | null;
  channelLabel?: string | null;
  reason?: string;
};

declare class PaymentCaptureModule extends NativeModule {
  isEnabled(): boolean;
  getDiagnostics(): NativeCaptureDiagnostics;
  requestRebind(): boolean;
  openSettings(target: CaptureSettingsTarget): boolean;
  drainStagedEvents(): NativeStagedCaptureEvent[];
  ackDrainedEvents(ids: string[]): number;
  syncRuntimeConfig(config: NativeRuntimeConfigSnapshot): boolean;
  emitTestNotification(sampleId: CaptureTestSampleId): NativeTestNotificationResult;
}

export default requireOptionalNativeModule<PaymentCaptureModule>("PaymentCapture");
