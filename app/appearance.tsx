import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { SecondarySheetScreen } from '@/components/navigation/secondary-sheet-screen';
import { zh } from '@/i18n/zh';
import {
  fireHapticForLevel,
  getHapticLevelSync,
  setHapticLevel,
  type HapticLevel,
} from '@/lib/haptics';
import {
  radius,
  resolveTheme,
  typography,
  useTheme,
  useThemePref,
  type ThemePref,
} from '@/theme';

/** 主主题行：默认深色排第一 */
const ROWS: { pref: ThemePref; label: string }[] = [
  { pref: 'dark', label: zh.appearance.dark },
  { pref: 'auto', label: zh.appearance.followSystem },
  { pref: 'light', label: zh.appearance.light },
];

/** 额外配色风格（保留旧主题，但在品牌主选项之后单独成组） */
const EXTRA_ROWS: { pref: ThemePref; label: string }[] = [
  { pref: 'tiffany', label: zh.appearance.tiffany },
  { pref: 'mint', label: zh.appearance.mint },
];

/** 按键震动档位行：关闭 / 轻柔 / 强烈 */
const HAPTIC_ROWS: { level: HapticLevel; label: string }[] = [
  { level: 0, label: zh.appearance.hapticOff },
  { level: 1, label: zh.appearance.hapticLight },
  { level: 2, label: zh.appearance.hapticStrong },
];

/** 色块预览：画布 | 主色（各一半）；auto 用 浅色画布 | 深色画布 表达“随系统” */
function ThemeSwatch({ pref, borderColor }: { pref: ThemePref; borderColor: string }) {
  const segments: { flex: number; backgroundColor: string }[] = [];
  if (pref === 'auto') {
    const l = resolveTheme('light', 'light').colors;
    const d = resolveTheme('dark', 'dark').colors;
    segments.push(
      { flex: 1, backgroundColor: l.background },
      { flex: 1, backgroundColor: d.background },
    );
  } else {
    const c = resolveTheme(pref, null).colors;
    segments.push(
      { flex: 1, backgroundColor: c.background },
      { flex: 1, backgroundColor: c.primary },
    );
  }
  return (
    <View style={[styles.swatch, { borderColor }]}>
      {segments.map((h, i) => (
        <View key={i} style={h} />
      ))}
    </View>
  );
}

export default function AppearanceScreen() {
  const theme = useTheme();
  const { colors } = theme;
  const { pref, setPref } = useThemePref();
  const [hapticLevel, setHapticLevelState] = useState<HapticLevel>(getHapticLevelSync);
  const cardChrome = {
    backgroundColor: colors.card,
    borderColor: colors.border,
  };

  return (
    <SecondarySheetScreen title={zh.appearance.title}>
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
      >
        <View style={[styles.card, cardChrome]}>
          {ROWS.map((row, i) => {
            const selected = row.pref === pref;
            return (
              <ScalePressable
                key={row.pref}
                pressedScale={0.99}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={row.label}
                style={[
                  styles.row,
                  i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
                ]}
                onPress={() => setPref(row.pref)}
              >
                <ThemeSwatch pref={row.pref} borderColor={colors.border} />
                <Text style={{ color: colors.text, ...typography.bodyStrong, flex: 1 }}>
                  {row.label}
                </Text>
                {selected ? <Icon name="check" size={20} color={colors.primary} /> : null}
              </ScalePressable>
            );
          })}
        </View>

        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          {zh.appearance.moreTitle}
        </Text>
        <View style={[styles.card, cardChrome]}>
          {EXTRA_ROWS.map((row, i) => {
            const selected = row.pref === pref;
            return (
              <ScalePressable
                key={row.pref}
                pressedScale={0.99}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={row.label}
                style={[
                  styles.row,
                  i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
                ]}
                onPress={() => setPref(row.pref)}
              >
                <ThemeSwatch pref={row.pref} borderColor={colors.border} />
                <Text style={{ color: colors.text, ...typography.bodyStrong, flex: 1 }}>
                  {row.label}
                </Text>
                {selected ? <Icon name="check" size={20} color={colors.primary} /> : null}
              </ScalePressable>
            );
          })}
        </View>

        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          {zh.appearance.hapticTitle}
        </Text>
        <View style={[styles.card, cardChrome]}>
          {HAPTIC_ROWS.map((row, i) => {
            const selected = row.level === hapticLevel;
            return (
              <ScalePressable
                key={row.level}
                pressedScale={0.99}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={row.label}
                style={[
                  styles.row,
                  i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
                ]}
                onPress={() => {
                  setHapticLevelState(row.level);
                  fireHapticForLevel(row.level);
                  void setHapticLevel(row.level);
                }}
              >
                <Text style={{ color: colors.text, ...typography.bodyStrong, flex: 1 }}>
                  {row.label}
                </Text>
                {selected ? <Icon name="check" size={20} color={colors.primary} /> : null}
              </ScalePressable>
            );
          })}
        </View>
      </ScrollView>
    </SecondarySheetScreen>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  swatch: {
    width: 64,
    height: 28,
    borderRadius: radius.xs,
    flexDirection: 'row',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  sectionTitle: {
    ...typography.caption,
    letterSpacing: 0.4,
    fontWeight: '600',
    marginTop: 24,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
});
