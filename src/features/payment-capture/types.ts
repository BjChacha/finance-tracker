import type {
  CaptureAccountMapping,
  CaptureConfidence,
  CaptureDirection,
  CaptureInboxRow,
  CaptureInboxStatus,
  CaptureMatchKind,
  TransactionType,
} from '@/db/schema';

export type {
  CaptureAccountMapping,
  CaptureConfidence,
  CaptureDirection,
  CaptureInboxRow,
  CaptureInboxStatus,
  CaptureMatchKind,
};

export type CaptureChannelPackage = {
  id: string;
  label: string;
  description: string;
  packages: readonly string[];
  defaultEnabled: boolean;
  optionalCommerce?: boolean;
};

/**
 * Monitored Android package groups.
 * WeChat chats are hard-dropped inside Kotlin before logging or storage;
 * Meituan / JD stay OFF by default until the user opts in.
 */
export const CHANNEL_GROUPS: readonly CaptureChannelPackage[] = [
  {
    id: 'wechat',
    label: '微信支付',
    description: '仅读取微信支付、微信收款助手、服务通知；私聊与群聊在内存中立即丢弃',
    packages: ['com.tencent.mm'],
    defaultEnabled: true,
  },
  {
    id: 'alipay',
    label: '支付宝',
    description: '仅读取含交易动作的通知；自动过滤蚂蚁森林、领红包、优惠券等营销消息',
    packages: ['com.eg.android.AlipayGphone'],
    defaultEnabled: true,
  },
  {
    id: 'unionpay',
    label: '云闪付',
    description: '读取银联云闪付消费与收款通知',
    packages: ['com.unionpay'],
    defaultEnabled: true,
  },
  {
    id: 'bank_apps',
    label: '银行 App',
    description: '招行、工行、建行、农行、中行、交行、平安等银行客户端动账通知',
    packages: [
      'cmb.pb',
      'com.cmbchina.ccd.pluto.cmbActivity',
      'com.icbc',
      'com.chinamworld.main',
      'com.android.bankabc',
      'com.chinamworld.bocmbci',
      'com.bankcomm.Bankcomm',
      'com.pingan.paces.ccms',
    ],
    defaultEnabled: true,
  },
  {
    id: 'bank_sms',
    label: '银行动账短信',
    description: '通过通知栏读取银行短号/签名短信（无需短信权限）；验证码先于一切逻辑拦截',
    packages: ['com.android.mms', 'com.google.android.apps.messaging'],
    defaultEnabled: true,
  },
  {
    id: 'meituan',
    label: '美团（可选）',
    description: '默认关闭；开启后可辅助补全美团订单商户名',
    packages: ['com.sankuai.meituan'],
    defaultEnabled: false,
    optionalCommerce: true,
  },
  {
    id: 'jingdong',
    label: '京东（可选）',
    description: '默认关闭；开启后可辅助补全京东订单商户名',
    packages: ['com.jingdong.app.mall'],
    defaultEnabled: false,
    optionalCommerce: true,
  },
];

export const DEFAULT_ENABLED_PACKAGES: string[] = CHANNEL_GROUPS.filter(
  (g) => g.defaultEnabled,
).flatMap((g) => [...g.packages]);

export type CaptureConfig = {
  enabled: boolean;
  enabledPackages: string[];
  aiFallbackEnabled: boolean;
  notificationQuickConfirm: boolean;
};

export const DEFAULT_CAPTURE_CONFIG: CaptureConfig = {
  enabled: false,
  enabledPackages: DEFAULT_ENABLED_PACKAGES,
  aiFallbackEnabled: false,
  notificationQuickConfirm: false,
};

export const SOURCE_TOKEN_LABELS: Record<string, string> = {
  wechat: '微信',
  alipay: '支付宝',
  unionpay: '云闪付',
  meituan: '美团',
  jd: '京东',
  cmb_app: '招行',
  cmb_sms: '招行短信',
  icbc_app: '工行',
  icbc_sms: '工行短信',
  ccb_app: '建行',
  ccb_sms: '建行短信',
  abc_app: '农行',
  abc_sms: '农行短信',
  boc_app: '中行',
  boc_sms: '中行短信',
  bocom_app: '交行',
  bocom_sms: '交行短信',
  pingan_app: '平安',
  pingan_sms: '平安短信',
  spdb_sms: '浦发短信',
  citic_sms: '中信短信',
  cgb_sms: '广发短信',
  cib_sms: '兴业短信',
  cmbc_sms: '民生短信',
  ceb_sms: '光大短信',
  psbc_sms: '邮储短信',
  bank_sms: '银行短信',
  bank_app: '银行通知',
};

export function parseSourceChannels(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : [];
  } catch {
    return [];
  }
}

export function formatSourceBadges(row: Pick<CaptureInboxRow, 'sourceChannelsJson' | 'channelLabel'>): string {
  const tokens = parseSourceChannels(row.sourceChannelsJson);
  if (tokens.length === 0) return row.channelLabel;
  return tokens.map((t) => SOURCE_TOKEN_LABELS[t] ?? t).join(' + ');
}

export function captureDirectionToTxType(direction: CaptureDirection): TransactionType {
  if (direction === 'income' || direction === 'refund') return 'income';
  if (direction === 'transfer') return 'transfer';
  return 'expense';
}

export function captureDirectionLabel(direction: CaptureDirection): string {
  switch (direction) {
    case 'income':
      return '收入';
    case 'refund':
      return '退款';
    case 'transfer':
      return '转账';
    default:
      return '支出';
  }
}

export function captureStatusLabel(status: CaptureInboxStatus): string {
  switch (status) {
    case 'pending':
      return '待确认';
    case 'deferred':
      return '稍后处理';
    case 'quick_approved':
      return '自动入账中';
    case 'confirmed':
      return '已入账';
    case 'auto_merged':
      return '已合并';
    case 'dismissed':
      return '已忽略';
  }
}
