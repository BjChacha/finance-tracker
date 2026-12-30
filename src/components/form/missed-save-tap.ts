import type { ActionBarRect } from "./form-action-bar";

/** 手指按下的位置（相对表单根节点）与时刻 */
export type TapPoint = { x: number; y: number; at: number };

/** 超过这个时长的按下不再算「刚才点保存」：键盘随后收起另有原因 */
export const MISSED_SAVE_TAP_WINDOW_MS = 800;

/**
 * 键盘收起时判断：刚才那一记按下是否落在保存栏上（保存栏 rect 与根节点原点均为窗口坐标）。
 * 纯函数，便于单测；命中即视为一次被键盘收起吞掉的保存点击。
 */
export function isTapOnSaveBar(
  touch: TapPoint,
  rect: ActionBarRect,
  rootOrigin: { x: number; y: number },
  now: number,
): boolean {
  if (now - touch.at > MISSED_SAVE_TAP_WINDOW_MS) return false;
  const x = touch.x + rootOrigin.x;
  const y = touch.y + rootOrigin.y;
  return x >= rect.left && x <= rect.left + rect.width
    && y >= rect.top && y <= rect.top + rect.height;
}

/**
 * 是否应尝试补救被键盘收起吞掉的保存栏点击：
 * - 类型切换动画进行中不响应；
 * - 草稿模式（onAction）只收起草稿，不要求表单可保存；
 * - 普通保存仍需表单校验通过（canSave）。
 */
export function shouldRescueMissedSaveTap(input: {
  hasAction: boolean;
  canSave: boolean;
  typeTransitioning: boolean;
}): boolean {
  if (input.typeTransitioning) return false;
  return input.hasAction || input.canSave;
}
