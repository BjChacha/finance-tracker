export type HoldPhase = "idle" | "holding" | "completed";

export type HoldState = {
  phase: HoldPhase;
  progress: number;
  startedAtMs: number | null;
  confirmCount: number;
};

export const INITIAL_HOLD_STATE: HoldState = {
  phase: "idle",
  progress: 0,
  startedAtMs: null,
  confirmCount: 0,
};

export type HoldEvent =
  | { type: "PRESS_IN"; nowMs: number; disabled?: boolean }
  | { type: "TICK"; progress: number }
  | { type: "PRESS_OUT"; nowMs: number }
  | { type: "CANCEL" }
  | { type: "RESET" };

export type HoldCommand =
  | { type: "START_FILL" }
  | { type: "REBOUND" }
  | { type: "SHOW_SHORT_TAP_HINT" }
  | { type: "CONFIRM" };

export type HoldResult = {
  state: HoldState;
  commands: readonly HoldCommand[];
};

const SHORT_TAP_THRESHOLD_MS = 240;
const NO_COMMANDS: readonly HoldCommand[] = [];

/**
 * 长按确认按钮纯状态机：保证提前松手、并发重入或任意中断都不会遗留卡死态或误触发确认。
 */
export function reduceHoldToConfirm(
  state: HoldState,
  event: HoldEvent,
): HoldResult {
  switch (event.type) {
    case "PRESS_IN": {
      if (event.disabled || state.phase !== "idle") {
        return { state, commands: NO_COMMANDS };
      }
      return {
        state: {
          ...state,
          phase: "holding",
          progress: 0,
          startedAtMs: Number.isFinite(event.nowMs) ? event.nowMs : 0,
        },
        commands: [{ type: "START_FILL" }],
      };
    }

    case "TICK": {
      if (state.phase !== "holding" || !Number.isFinite(event.progress)) {
        return { state, commands: NO_COMMANDS };
      }
      const clamped = Math.min(1, Math.max(0, event.progress));
      if (clamped >= 1) {
        return {
          state: {
            ...state,
            phase: "completed",
            progress: 1,
            confirmCount: state.confirmCount + 1,
          },
          commands: [{ type: "CONFIRM" }],
        };
      }
      return {
        state: { ...state, progress: clamped },
        commands: NO_COMMANDS,
      };
    }

    case "PRESS_OUT": {
      if (state.phase !== "holding") {
        return { state, commands: NO_COMMANDS };
      }
      const elapsed =
        state.startedAtMs !== null && Number.isFinite(event.nowMs)
          ? event.nowMs - state.startedAtMs
          : SHORT_TAP_THRESHOLD_MS;
      const commands: HoldCommand[] = [{ type: "REBOUND" }];
      if (elapsed < SHORT_TAP_THRESHOLD_MS) {
        commands.push({ type: "SHOW_SHORT_TAP_HINT" });
      }
      return {
        state: {
          ...state,
          phase: "idle",
          progress: 0,
          startedAtMs: null,
        },
        commands,
      };
    }

    case "CANCEL": {
      if (state.phase !== "holding") {
        return { state, commands: NO_COMMANDS };
      }
      return {
        state: {
          ...state,
          phase: "idle",
          progress: 0,
          startedAtMs: null,
        },
        commands: [{ type: "REBOUND" }],
      };
    }

    case "RESET": {
      if (state.phase === "idle" && state.progress === 0 && state.startedAtMs === null) {
        return { state, commands: NO_COMMANDS };
      }
      return {
        state: {
          ...state,
          phase: "idle",
          progress: 0,
          startedAtMs: null,
        },
        commands: [{ type: "REBOUND" }],
      };
    }
  }
}
