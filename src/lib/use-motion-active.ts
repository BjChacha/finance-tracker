import { useEffect, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

/**
 * 循环/持续型动画的统一激活开关：
 * 仅在 App 处于前台 (`active`)、外部未声明失焦/暂停、且未开启系统「减弱动态效果」时返回 `true`。
 */
export function useMotionActive(options?: {
  paused?: boolean;
  focused?: boolean;
}): boolean {
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === 'active',
  );
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const subscription = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        setAppActive(nextState === 'active');
      },
    );
    return () => subscription.remove();
  }, []);

  const focused = options?.focused ?? true;
  return appActive && focused && !reducedMotion && !options?.paused;
}
