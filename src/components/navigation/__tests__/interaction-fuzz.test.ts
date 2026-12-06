import {
  EDGE_DRAG_LIMIT,
  INITIAL_TAB_PAGER_STATE,
  TAB_DEFINITIONS,
  canonicalTabIndex,
  mountedTabNames,
  reduceTabPager,
  type TabPagerEvent,
  type TabPagerState,
  type TabRouteName,
} from "../tab-pager-machine";
import {
  INITIAL_HOLD_STATE,
  reduceHoldToConfirm,
  type HoldEvent,
  type HoldState,
} from "../../form/hold-to-confirm-machine";

function createPrng(initialSeed: number) {
  let seed = initialSeed >>> 0;
  return {
    nextInt(max: number): number {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % max;
    },
    nextFloat(min: number, max: number): number {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return min + (seed / 0xffffffff) * (max - min);
    },
    nextBool(): boolean {
      return this.nextInt(2) === 1;
    },
  };
}

const VALID_TABS: readonly TabRouteName[] = TAB_DEFINITIONS.map((d) => d.name);

function assertPagerInvariants(state: TabPagerState): void {
  expect(VALID_TABS).toContain(state.anchorName);
  expect(Number.isFinite(state.displacement)).toBe(true);
  expect(Math.abs(state.displacement)).toBeLessThanOrEqual(
    1 + EDGE_DRAG_LIMIT + 1e-9,
  );

  const mounted = mountedTabNames(state);
  const anchorIdx = canonicalTabIndex(state.anchorName);
  for (const def of TAB_DEFINITIONS) {
    if (Math.abs(canonicalTabIndex(def.name) - anchorIdx) <= 1) {
      expect(mounted).toContain(def.name);
    }
  }
}

function recoverPagerToIdle(state: TabPagerState): TabPagerState {
  let current = state;
  if (current.phase === "dragging") {
    current = reduceTabPager(current, {
      type: "GESTURE_CANCEL",
      transitionId: current.transitionId,
      reducedMotion: false,
    }).state;
  }
  if (current.phase === "animating" || current.phase === "returning") {
    current = reduceTabPager(current, {
      type: "ANIMATION_COMPLETE",
      transitionId: current.transitionId,
    }).state;
  }
  if (current.phase !== "idle") {
    current = reduceTabPager(current, {
      type: "EXTERNAL_NAVIGATION",
      name: current.anchorName,
    }).state;
  }
  return current;
}

describe("Interaction recovery fuzzing", () => {
  it("keeps TabPager state machine bounded and recoverable across 300 random interruptions", () => {
    const rng = createPrng(0x20261206);
    let state = INITIAL_TAB_PAGER_STATE;

    for (let step = 0; step < 300; step += 1) {
      const staleId = Math.max(0, state.transitionId - rng.nextInt(3));
      const useValidId = rng.nextBool();
      const transitionId = useValidId ? state.transitionId : staleId;
      const tab = VALID_TABS[rng.nextInt(VALID_TABS.length)]!;
      const kind = rng.nextInt(7);

      let event: TabPagerEvent;
      switch (kind) {
        case 0:
          event = {
            type: "PRESS",
            name: tab,
            reducedMotion: rng.nextBool(),
          };
          break;
        case 1:
          event = {
            type: "GESTURE_START",
            displacement: rng.nextFloat(-1.1, 1.1),
          };
          break;
        case 2:
          event = {
            type: "GESTURE_UPDATE",
            transitionId,
            displacement: rng.nextFloat(-1.5, 1.5),
            intentDisplacement: rng.nextFloat(-1.5, 1.5),
          };
          break;
        case 3:
          event = {
            type: "GESTURE_END",
            transitionId,
            displacement: rng.nextFloat(-1.5, 1.5),
            intentDisplacement: rng.nextFloat(-1.5, 1.5),
            velocity: rng.nextFloat(-1800, 1800),
            widthPx: rng.nextInt(2) === 0 ? 390 : 0,
            reducedMotion: rng.nextBool(),
          };
          break;
        case 4:
          event = {
            type: "GESTURE_CANCEL",
            transitionId,
            reducedMotion: rng.nextBool(),
          };
          break;
        case 5:
          event = {
            type: "ANIMATION_COMPLETE",
            transitionId,
          };
          break;
        default:
          event = {
            type: "EXTERNAL_NAVIGATION",
            name: tab,
          };
          break;
      }

      state = reduceTabPager(state, event).state;
      assertPagerInvariants(state);

      if (step % 25 === 24) {
        const recovered = recoverPagerToIdle(state);
        expect(recovered.phase).toBe("idle");
        assertPagerInvariants(recovered);

        const nextTarget =
          VALID_TABS[
            (canonicalTabIndex(recovered.anchorName) + 1) % VALID_TABS.length
          ]!;
        const nextTransition = reduceTabPager(recovered, {
          type: "PRESS",
          name: nextTarget,
          reducedMotion: false,
        });
        expect(nextTransition.state.phase).toBe("animating");
        expect(nextTransition.state.targetName).toBe(nextTarget);
        state = recoverPagerToIdle(nextTransition.state);
      }
    }
  });

  it("never confirms on early release and never wedges HoldToConfirm across 300 random sequences", () => {
    const rng = createPrng(0x9e3779b9);
    let state: HoldState = INITIAL_HOLD_STATE;
    let nowMs = 1000;

    for (let step = 0; step < 300; step += 1) {
      nowMs += rng.nextInt(500);
      const kind = rng.nextInt(5);
      let event: HoldEvent;

      switch (kind) {
        case 0:
          event = { type: "PRESS_IN", nowMs, disabled: rng.nextInt(5) === 0 };
          break;
        case 1: {
          const special = rng.nextInt(8);
          const progress =
            special === 0
              ? Number.NaN
              : special === 1
                ? Number.POSITIVE_INFINITY
                : special === 2
                  ? -0.4
                  : special === 3
                    ? 1.5
                    : rng.nextFloat(0, 1.15);
          event = { type: "TICK", progress };
          break;
        }
        case 2:
          event = { type: "PRESS_OUT", nowMs };
          break;
        case 3:
          event = { type: "CANCEL" };
          break;
        default:
          event = { type: "RESET" };
          break;
      }

      const prevPhase = state.phase;
      const prevConfirmCount = state.confirmCount;
      const result = reduceHoldToConfirm(state, event);
      state = result.state;

      expect(Number.isFinite(state.progress)).toBe(true);
      expect(state.progress).toBeGreaterThanOrEqual(0);
      expect(state.progress).toBeLessThanOrEqual(1);

      if (event.type === "PRESS_OUT" || event.type === "CANCEL") {
        expect(result.commands.some((c) => c.type === "CONFIRM")).toBe(false);
        expect(state.confirmCount).toBe(prevConfirmCount);
        if (prevPhase === "holding") {
          expect(state.phase).toBe("idle");
          expect(state.progress).toBe(0);
        }
      }

      const confirmsEmitted = result.commands.filter(
        (c) => c.type === "CONFIRM",
      ).length;
      expect(confirmsEmitted).toBeLessThanOrEqual(1);
      expect(state.confirmCount - prevConfirmCount).toBe(confirmsEmitted);

      if (step % 30 === 29) {
        state = reduceHoldToConfirm(state, { type: "CANCEL" }).state;
        state = reduceHoldToConfirm(state, { type: "RESET" }).state;
        expect(state.phase).toBe("idle");
        expect(state.progress).toBe(0);

        const started = reduceHoldToConfirm(state, {
          type: "PRESS_IN",
          nowMs: nowMs + 10,
        });
        expect(started.state.phase).toBe("holding");
        const completed = reduceHoldToConfirm(started.state, {
          type: "TICK",
          progress: 1,
        });
        expect(completed.state.phase).toBe("completed");
        expect(completed.commands).toEqual([{ type: "CONFIRM" }]);
        state = reduceHoldToConfirm(completed.state, { type: "RESET" }).state;
      }
    }
  });
});
