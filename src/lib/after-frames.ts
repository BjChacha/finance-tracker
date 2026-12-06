/**
 * 在两次动画帧之后再延迟 `delayMs` 毫秒执行回调，用于把非关键后台任务错开首屏渲染与转场。
 * 返回取消函数，在 React effect 清理阶段调用。
 */
export function scheduleAfterFrames(delayMs: number, task: () => void): () => void {
  let cancelled = false;
  let firstFrame: number | null = null;
  let secondFrame: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  firstFrame = requestAnimationFrame(() => {
    firstFrame = null;
    if (cancelled) return;
    secondFrame = requestAnimationFrame(() => {
      secondFrame = null;
      if (cancelled) return;
      timer = setTimeout(() => {
        timer = null;
        if (!cancelled) task();
      }, delayMs);
    });
  });

  return () => {
    cancelled = true;
    if (firstFrame !== null) cancelAnimationFrame(firstFrame);
    if (secondFrame !== null) cancelAnimationFrame(secondFrame);
    if (timer !== null) clearTimeout(timer);
  };
}
