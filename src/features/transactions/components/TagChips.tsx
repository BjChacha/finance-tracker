import { useEffect } from 'react';
import { StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  ReduceMotion,
  ZoomIn,
  ZoomOut,
} from 'react-native-reanimated';
import { useShakeAnimation } from '@/components/motion/use-shake-animation';
import { motion, useTheme } from '@/theme';

type Props = {
  /** 交易标签（≤2 字短词，如「智能」）；空数组时什么都不渲染 */
  tags: readonly string[];
  /** 扩展位：外部校验拒绝（如重复标签）时触发一次轻抖 */
  rejected?: boolean;
  style?: StyleProp<ViewStyle>;
};

/**
 * 交易标签胶囊：交易实体属性 `tags` 的唯一展示形态。
 * 明细行、搜索结果与详情/编辑表单共用，保证同一笔交易在哪都长得一样。
 */
export function TagChips({ tags, rejected = false, style }: Props) {
  const { colors } = useTheme();
  const shake = useShakeAnimation();

  useEffect(() => {
    if (rejected) shake.trigger();
  }, [rejected, shake]);

  if (tags.length === 0) return null;

  return (
    <Animated.View style={[styles.row, shake.animatedStyle, style]}>
      {tags.map((tag) => (
        <Animated.View
          key={tag}
          entering={ZoomIn.duration(motion.base).reduceMotion(ReduceMotion.System)}
          exiting={ZoomOut.duration(motion.fast).reduceMotion(ReduceMotion.System)}
          style={[styles.chip, { borderColor: colors.primary }]}
        >
          <Text style={[styles.label, { color: colors.primary }]} numberOfLines={1}>
            {tag}
          </Text>
        </Animated.View>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  chip: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  label: { fontSize: 10, fontWeight: '600' },
});
