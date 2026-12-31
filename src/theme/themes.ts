/**
 * 主题注册表：预设主题对象、类型与解析器。
 *
 * 默认深色「石墨 · 雾蓝」（Graphite / Mist Blue）：
 * - 中性石墨灰画布 `#16181B` + 逐级抬升的灰阶表面 `#1E2125` / `#262A30`，
 *   低饱和雾蓝 `#9DB4CE` 只做强调；整体低彩度，**不是纯黑背景**。
 * - 另两套同系低饱和深灰方向：板岩 · 灰绿（slate）、石墨 · 银白（mono）。
 * - 保留「墨蓝 · 黄铜」（ink，pref key `dark`）作为可选深色主题。
 * - 浅色主题保持暖纸底 + 深琥珀 primary，保证主色作文字/图标时在白底上可读。
 *
 * 语义数据色（expense/income/transfer/warning）色相跨主题一致，但按底色深浅分档：
 * 浅色用深一档（白底上 ≥4.5:1），深色用低饱和亮一档（深灰底上 ≥4.5:1）。
 */

import { withAlpha } from './color';

/** 用户主题偏好。`auto` 跟随系统深浅（Light↔默认深色 Graphite）；其余为固定主题。 */
export type ThemePref =
  | 'graphite'
  | 'slate'
  | 'mono'
  | 'dark'
  | 'auto'
  | 'light'
  | 'tiffany'
  | 'mint';

/** 选择器中的展示顺序：默认深色（石墨 · 雾蓝）排在最前 */
export const THEME_PREFS: ThemePref[] = [
  'graphite',
  'slate',
  'mono',
  'dark',
  'auto',
  'light',
  'tiffany',
  'mint',
];

/** 首次安装 / 未保存偏好时的默认主题：石墨 · 雾蓝（低饱和深灰，非纯黑） */
export const DEFAULT_THEME_PREF: ThemePref = 'graphite';

/**
 * 基准色板（默认深色「石墨 · 雾蓝」）；`src/theme/__tests__` 校验主色与语义色的对比度。
 * 保留导出名 `palette` 以兼容既有引用。
 */
export const palette = {
  primary: '#9DB4CE',
  expense: '#D48F88',
  income: '#8FB7A2',
  transfer: '#7E9BC0',
  /** 预算达阈值等告警色（低饱和琥珀黄） */
  warning: '#C9B780',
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
    /** 不透明选中底（分段控件/页签胶囊/选中 chip）；禁止用 withAlpha(primary, …) 叠在深色底上（会发灰） */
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

/* --------------------------------- 浅色主题 --------------------------------- */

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

/* --------------------------------- 深色主题 --------------------------------- */

/** 方向 A（默认）：石墨 · 雾蓝 — 中性石墨灰底 + 低饱和雾蓝点缀 */
const graphite: AppTheme = {
  dark: true,
  colors: {
    ...palette,
    onPrimary: '#14171B',
    background: '#16181B',
    card: '#1E2125',
    raised: '#262A30',
    selection: '#2D323A',
    rail: withAlpha('#E8EBEF', 0.12),
    text: '#E8EBEF',
    textSecondary: '#9AA3AE',
    border: '#343942',
  },
};

/** 方向 C：板岩 · 灰绿 — 微冷板岩灰底 + 低饱和灰绿点缀 */
const slate: AppTheme = {
  dark: true,
  colors: {
    onPrimary: '#101716',
    background: '#141819',
    card: '#1C2223',
    raised: '#252C2D',
    selection: '#2D3535',
    rail: withAlpha('#E8EFED', 0.12),
    text: '#E8EFED',
    textSecondary: '#96A5A1',
    border: '#343E3E',
    primary: '#94B5A5',
    expense: '#D28F86',
    income: '#8DB89D',
    transfer: '#8AA7C0',
    warning: '#C8B47F',
  },
};

/** 方向 D：石墨 · 银白 — 纯中性灰阶 + 银白强调，几乎无彩度 */
const mono: AppTheme = {
  dark: true,
  colors: {
    onPrimary: '#16181B',
    background: '#131415',
    card: '#1B1C1E',
    raised: '#242629',
    selection: '#2C2F33',
    rail: withAlpha('#ECEDEF', 0.12),
    text: '#ECEDEF',
    textSecondary: '#A0A4AB',
    border: '#35383D',
    primary: '#D2D5DA',
    expense: '#CF918B',
    income: '#8DB29D',
    transfer: '#8FA7C2',
    warning: '#C8B580',
  },
};

/**
 * 可选深色主题「墨蓝 · 黄铜」（Ink & Brass，pref key `dark`）：
 * 深墨蓝画布（#0E1827）→ 一级表面（#182840）→ 二级表面（#223452），古铜金 #D6A54A 强调。
 */
const dark: AppTheme = {
  dark: true,
  colors: {
    onPrimary: '#101827',
    background: '#0E1827',
    card: '#182840',
    raised: '#223452',
    selection: '#263C5C',
    rail: withAlpha('#DCE8F7', 0.12),
    text: '#EEF4FB',
    textSecondary: '#93A7C0',
    border: '#2A3E5C',
    primary: '#D6A54A',
    expense: '#F87171',
    income: '#34D399',
    transfer: '#60A5FA',
    warning: '#FACC15',
  },
};

/**
 * 偏好 → 主题对象。`auto` 按 system 深浅在 Light↔默认深色（石墨 · 雾蓝）间切换。
 * system 含 RN 0.86 的 'unspecified'（视为浅色）。
 */
export function resolveTheme(
  pref: ThemePref,
  system: 'light' | 'dark' | 'unspecified' | null | undefined,
): AppTheme {
  switch (pref) {
    case 'graphite':
      return graphite;
    case 'slate':
      return slate;
    case 'mono':
      return mono;
    case 'dark':
      return dark;
    case 'light':
      return light;
    case 'tiffany':
      return tiffany;
    case 'mint':
      return mint;
    case 'auto':
    default:
      return system === 'dark' ? graphite : light;
  }
}
