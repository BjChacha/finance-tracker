/**
 * 主题注册表：预设主题对象、类型与解析器。
 *
 * 视觉方向「墨蓝 · 黄铜」（Ink & Brass）：
 * - 深色（默认）：深墨蓝底 + 逐级抬升的蓝黑表面，古铜金 `#D6A54A` 作主强调色（只做描边/细线/小面积高光与主 CTA）；**不是纯黑背景**。
 * - 浅色：暖纸底色 + 纯白表面，主色改为深琥珀，保证作文字/图标时在白底上可读。
 *
 * 语义数据色（expense/income/transfer/warning）色相跨主题不变，但按底色深浅分两档：
 * 浅色用深一档（白底上 ≥4.5:1），深色用亮一档（深墨底上 ≥4.5:1）。
 */

import { withAlpha } from './color';

/** 用户主题偏好。`auto` 跟随系统深浅（仅 Light↔Dark）；其余为固定主题。 */
export type ThemePref = 'auto' | 'light' | 'tiffany' | 'mint' | 'dark';

/** 选择器中的展示顺序：深色主题（默认）排在最前 */
export const THEME_PREFS: ThemePref[] = ['dark', 'auto', 'light', 'tiffany', 'mint'];

/** 首次安装 / 未保存偏好时的默认主题：深色（深墨蓝，非黑） */
export const DEFAULT_THEME_PREF: ThemePref = 'dark';

/**
 * 基准色板（默认深色主题）；`src/theme/__tests__` 校验主色与语义色的对比度。
 * 保留导出名 `palette` 以兼容既有引用。
 */
export const palette = {
  primary: '#D6A54A',
  expense: '#F87171',
  income: '#34D399',
  transfer: '#60A5FA',
  /** 预算达阈值等告警色（黄） */
  warning: '#FACC15',
};

const lightSemantic = {
  expense: '#C81E1E',
  income: '#047857',
  transfer: '#2563EB',
  warning: '#8F5605',
} as const;

export type AppTheme = {
  dark: boolean;
  colors: {
    /** 画布底色（最底层） */
    background: string;
    /** 一级表面：卡片、分组列表、页签栏 */
    card: string;
    /** 二级表面：卡片内的浮起块、开关滑块 */
    raised: string;
    /** 不透明选中底（分段控件/页签胶囊/选中 chip）；禁止用 withAlpha(primary, …) 叠在深色底上（会发灰发褐） */
    selection: string;
    /** 半透明轨道底色（进度条轨道、刻度底轨） */
    rail: string;
    text: string;
    textSecondary: string;
    border: string;
    primary: string;
    /** primary 表面上的文字/图标色（按钮文字、选中态文字等） */
    onPrimary: string;
    expense: string;
    income: string;
    transfer: string;
    warning: string;
  };
};

/* --------------------------------- 预设主题 --------------------------------- */

const light: AppTheme = {
  dark: false,
  colors: {
    ...lightSemantic,
    primary: '#AD5008',
    onPrimary: '#FFFFFF',
    background: '#F4F2ED',
    card: '#FFFFFF',
    raised: '#FFFFFF',
    selection: '#F5EDE0',
    rail: withAlpha('#17202B', 0.08),
    text: '#17202B',
    textSecondary: '#5D6B7A',
    border: '#E5E1D8',
  },
};

const tiffany: AppTheme = {
  dark: false,
  colors: {
    ...lightSemantic,
    primary: '#0B6F6A',
    onPrimary: '#FFFFFF',
    background: '#EAF6F4',
    card: '#FFFFFF',
    raised: '#FFFFFF',
    selection: '#D6EFEB',
    rail: withAlpha('#0F3D3A', 0.1),
    text: '#0F3D3A',
    textSecondary: '#4F716D',
    border: '#CBE7E3',
  },
};

// 注意：mint 的 primary（#0B7A5A）与语义色 income（#047857）同为绿系。
// 两者语境不同（primary 用于 UI 外壳：按钮/选中态/强调；income 用于数据：图表柱、正数金额），
// 通过明度差（primary 更亮）保持可区分，按既定色板保留。
const mint: AppTheme = {
  dark: false,
  colors: {
    ...lightSemantic,
    primary: '#0B7A5A',
    onPrimary: '#FFFFFF',
    background: '#ECF7F1',
    card: '#FFFFFF',
    raised: '#FFFFFF',
    selection: '#E0F3E8',
    rail: withAlpha('#0B3B2C', 0.1),
    text: '#0B3B2C',
    textSecondary: '#4E7064',
    border: '#C8E8D9',
  },
};

/**
 * 默认深色主题：深墨蓝画布（#0E1827）→ 一级表面（#182840）→ 二级表面（#223452）。
 * 表面之间靠明度阶梯 + 发丝描边分层，而不是纯黑底上叠黑卡片。
 */
const dark: AppTheme = {
  dark: true,
  colors: {
    ...palette,
    onPrimary: '#101827',
    background: '#0E1827',
    card: '#182840',
    raised: '#223452',
    selection: '#263C5C',
    rail: withAlpha('#DCE8F7', 0.12),
    text: '#EEF4FB',
    textSecondary: '#93A7C0',
    border: '#2A3E5C',
  },
};

/**
 * 偏好 → 主题对象。`auto` 按 system 深浅在 Light↔Dark 间切换。
 * system 含 RN 0.86 的 'unspecified'（视为浅色）。
 */
export function resolveTheme(
  pref: ThemePref,
  system: 'light' | 'dark' | 'unspecified' | null | undefined,
): AppTheme {
  switch (pref) {
    case 'light':
      return light;
    case 'tiffany':
      return tiffany;
    case 'mint':
      return mint;
    case 'dark':
      return dark;
    case 'auto':
    default:
      return system === 'dark' ? dark : light;
  }
}
