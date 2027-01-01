import { useMemo, useRef } from 'react';
import { PanResponder, type GestureResponderEvent } from 'react-native';

type Options = {
  enabled: boolean;
  /** 横向拖动/点按回调，坐标为相对挂载视图的 x/y（与旧 RNGH event.x/y 一致） */
  onScrub: (x: number, y: number) => void;
};

/**
 * 图表扫动交互（横向拖动选点 + 点按选点）。
 *
 * 不用 react-native-gesture-handler 的全屏 Pan：RNGH 在 Android 根视图拦截触摸流，
 * 图表外层是普通 RN ScrollView（不是 RNGH 原生手势包装），纵向滑动会被图表手势吞掉，
 * 页面无法正常滚动。这里改用 JS 响应者：
 * - 触摸按下先成为响应者（与 Pressable 相同），纵向拖动由原生 ScrollView 拦截并终止
 *   （onPanResponderTerminationRequest 返回 true），滚动不受影响；
 * - 仅在横向位移超过 8px 且明显大于纵向位移时才触发扫动选点；
 * - 未发生拖动即抬起视为点按，选中该位置。
 */
export function useHorizontalScrubPanResponder({ enabled, onScrub }: Options) {
  const latestRef = useRef({ enabled, onScrub });
  latestRef.current = { enabled, onScrub };
  const startRef = useRef({ x: 0, y: 0 });
  const activeRef = useRef(false);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => latestRef.current.enabled,
        onMoveShouldSetPanResponder: () => false,
        onPanResponderGrant: (event: GestureResponderEvent) => {
          const native = event.nativeEvent;
          startRef.current = { x: native.locationX, y: native.locationY };
          activeRef.current = false;
        },
        onPanResponderMove: (_event, gesture) => {
          if (!latestRef.current.enabled) return;
          if (!activeRef.current) {
            if (
              Math.abs(gesture.dx) < 8 ||
              Math.abs(gesture.dx) <= Math.abs(gesture.dy)
            ) {
              return;
            }
            activeRef.current = true;
          }
          latestRef.current.onScrub(
            startRef.current.x + gesture.dx,
            startRef.current.y + gesture.dy,
          );
        },
        onPanResponderRelease: (_event, gesture) => {
          if (latestRef.current.enabled) {
            if (activeRef.current) {
              latestRef.current.onScrub(
                startRef.current.x + gesture.dx,
                startRef.current.y + gesture.dy,
              );
            } else if (Math.abs(gesture.dx) < 8 && Math.abs(gesture.dy) < 8) {
              latestRef.current.onScrub(startRef.current.x, startRef.current.y);
            }
          }
          activeRef.current = false;
        },
        onPanResponderTerminate: () => {
          activeRef.current = false;
        },
        onPanResponderTerminationRequest: () => true,
      }),
    [],
  );

  return responder.panHandlers;
}
