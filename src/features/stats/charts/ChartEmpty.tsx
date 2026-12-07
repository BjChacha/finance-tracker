import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';
import { zh } from '@/i18n/zh';
import { motion, useTheme } from '@/theme';

/** 图表空数据占位（带轻微淡入，避免图表区域硬切） */
export function ChartEmpty() {
  const theme = useTheme();
  return (
    <Animated.View
      entering={FadeIn.duration(motion.base).reduceMotion(ReduceMotion.System)}
      style={styles.box}
    >
      <Text style={{ color: theme.colors.textSecondary }}>{zh.common.empty}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: { height: 120, alignItems: 'center', justifyContent: 'center' },
});
