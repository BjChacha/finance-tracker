import * as ExpoRouter from 'expo-router';

/**
 * 路由级页面聚焦状态：在导航容器内跟随当前路由焦点，
 * 在非导航器环境或部分路由 mock 的测试中安全降级为 `true`。
 */
export function useScreenFocused(): boolean {
  const hook = (ExpoRouter as { useIsFocused?: () => boolean }).useIsFocused;
  if (typeof hook !== 'function') return true;
  try {
    return hook();
  } catch {
    return true;
  }
}
