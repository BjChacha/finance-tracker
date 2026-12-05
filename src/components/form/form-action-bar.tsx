import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { Keyboard, StyleSheet, Text, View } from "react-native";
import { useTheme } from "@/theme";
import { ActionButton } from "./action-button";

export type ActionBarRect = { left: number; top: number; width: number; height: number };

type Props = ComponentProps<typeof ActionButton> & {
  hint?: string;
  keyboardAware?: boolean;
  /**
   * 键盘弹出期间保存栏在窗口中的位置（窗口坐标），每次布局都会重新上报；
   * 键盘收起后不再上报（由调用方决定何时作废）。
   * 调用方用它判断「落在保存栏上的点击是否被键盘收起动画吞掉」。
   */
  onKeyboardRect?: (rect: ActionBarRect | null) => void;
};

export function FormActionBar({ hint, keyboardAware = true, onKeyboardRect, ...action }: Props) {
  const { colors } = useTheme();
  const anchor = useRef<View>(null);
  const keyboardTop = useRef<number | null>(null);
  const insetRef = useRef(0);
  const [inset, setInset] = useState(0);
  const onKeyboardRectRef = useRef(onKeyboardRect);
  onKeyboardRectRef.current = onKeyboardRect;

  const updatePosition = useCallback(() => {
    anchor.current?.measureInWindow((left, top, width, height) => {
      const overlap = keyboardAware && keyboardTop.current !== null
        ? Math.max(0, top + height + insetRef.current - keyboardTop.current)
        : 0;
      insetRef.current = overlap;
      setInset(overlap);
      if (keyboardTop.current !== null) onKeyboardRectRef.current?.({ left, top, width, height });
    });
  }, [keyboardAware]);

  useEffect(() => {
    if (!keyboardAware) return;
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      keyboardTop.current = event.endCoordinates.screenY;
      updatePosition();
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      keyboardTop.current = null;
      insetRef.current = 0;
      setInset(0);
    });
    const metrics = Keyboard.metrics();
    if (metrics) { keyboardTop.current = metrics.screenY; updatePosition(); }
    return () => { show.remove(); hide.remove(); };
  }, [keyboardAware, updatePosition]);

  return (
    <View ref={anchor} testID="form-action-bar-anchor" collapsable={false} onLayout={updatePosition} style={{ marginBottom: inset }}>
      <View style={[styles.bar, { backgroundColor: colors.card, borderTopColor: colors.border }]}>
        {hint ? <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: colors.textSecondary }]}>{hint}</Text> : null}
        <ActionButton {...action} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
  hint: { fontSize: 12, lineHeight: 18, textAlign: "center" },
});
