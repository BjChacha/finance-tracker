/**
 * 非颜色设计令牌：间距、圆角、字体阶梯、投影。
 *
 * 颜色仍随主题走 `useTheme().colors`；这些与主题无关的量统一从这里取，
 * 避免各页面各自手写 12/14/16/28 等魔法数字。UI 改动前先读 DESIGN.md。
 */

import type { TextStyle } from 'react-native';

/** 4pt 基准间距阶梯 */
export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

/** 圆角阶梯：md 用于控件，lg 用于卡片，xl 用于浮层/主视觉卡，xxl 用于 sheet，pill 用于胶囊 */
export const radius = {
  xs: 6,
  sm: 10,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
  pill: 999,
} as const;

/**
 * 字体阶梯。数字一律 tabular-nums，金额不抖动；
 * 大字号收紧字距（负 tracking），小字号微松（正 tracking）。
 */
export const typography = {
  largeTitle: { fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.4 },
  display: { fontSize: 36, lineHeight: 42, fontWeight: '700', letterSpacing: -0.8, fontVariant: ['tabular-nums'] },
  hero: { fontSize: 30, lineHeight: 36, fontWeight: '700', letterSpacing: -0.6, fontVariant: ['tabular-nums'] },
  heading: { fontSize: 20, lineHeight: 26, fontWeight: '700', letterSpacing: -0.3 },
  section: { fontSize: 17, lineHeight: 24, fontWeight: '700', letterSpacing: -0.2 },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '600', letterSpacing: -0.1 },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' },
  bodyStrong: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
  callout: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
  calloutStrong: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  subhead: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  footnote: { fontSize: 12, lineHeight: 17, fontWeight: '400' },
  caption: { fontSize: 11, lineHeight: 15, fontWeight: '500', letterSpacing: 0.2 },
  overline: { fontSize: 11, lineHeight: 14, fontWeight: '600', letterSpacing: 0.6 },
} satisfies Record<string, TextStyle>;

/** 投影：卡片几乎不投影（靠表面明度分层）；浮层/页签栏/弹窗才用明显投影 */
export const elevation = {
  card: '0 1px 2px rgba(0, 0, 0, 0.06)',
  raised: '0 10px 30px rgba(0, 0, 0, 0.18)',
  overlay: '0 16px 48px rgba(0, 0, 0, 0.30)',
  sheet: '0 -10px 36px rgba(0, 0, 0, 0.22)',
} as const;
