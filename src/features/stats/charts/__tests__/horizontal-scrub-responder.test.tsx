import { renderHook } from "@testing-library/react-native";
import { PanResponder, type GestureResponderHandlers } from "react-native";
import { useHorizontalScrubPanResponder } from "../use-horizontal-scrub-pan-responder";

describe("useHorizontalScrubPanResponder", () => {
  beforeEach(() => {
    // Expose the raw panResponder config so tests can drive dx/dy deterministically
    // without fabricating native touch history.
    jest.spyOn(PanResponder, "create").mockImplementation(
      (config) =>
        ({ panHandlers: config }) as unknown as ReturnType<
          typeof PanResponder.create
        >,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function setup(enabled = true) {
    const onScrub = jest.fn();
    const { result } = renderHook(() =>
      useHorizontalScrubPanResponder({ enabled, onScrub }),
    );
    return { handlers: result.current, onScrub };
  }

  /** Drive the PanResponder handlers the same way RN does during a touch. */
  function touch(handlers: GestureResponderHandlers) {
    const map = handlers as unknown as Record<
      string,
      (...args: unknown[]) => unknown
    >;
    const grant = map.onResponderGrant ?? map.onPanResponderGrant;
    const move = map.onResponderMove ?? map.onPanResponderMove;
    const release = map.onResponderRelease ?? map.onPanResponderRelease;
    const terminate = map.onResponderTerminate ?? map.onPanResponderTerminate;
    const request =
      map.onResponderTerminationRequest ?? map.onPanResponderTerminationRequest;
    const startShould =
      map.onStartShouldSetResponder ?? map.onStartShouldSetPanResponder;
    return {
      start: () => startShould?.({ nativeEvent: {} }, { dx: 0, dy: 0 }),
      grant: (x: number, y: number) =>
        grant?.({ nativeEvent: { locationX: x, locationY: y } }, { dx: 0, dy: 0 }),
      move: (dx: number, dy: number) =>
        move?.(
          { nativeEvent: { locationX: 0, locationY: 0 } },
          { dx, dy, vx: 0, vy: 0 },
        ),
      release: (dx: number, dy: number) =>
        release?.(
          { nativeEvent: { locationX: 0, locationY: 0 } },
          { dx, dy, vx: 0, vy: 0 },
        ),
      terminate: () => terminate?.(),
      requestTermination: () => request?.({ nativeEvent: {} }, { dx: 0, dy: 0 }),
    };
  }

  it("claims the touch on press so taps and horizontal drags both work", () => {
    const { handlers } = setup();
    const t = touch(handlers);
    expect(t.start()).toBe(true);
  });

  it("treats a tap without drag as a scrub at the press point", () => {
    const { handlers, onScrub } = setup();
    const t = touch(handlers);
    t.grant(120, 30);
    t.release(2, 3);
    expect(onScrub).toHaveBeenCalledTimes(1);
    expect(onScrub).toHaveBeenCalledWith(120, 30);
  });

  it("only scrubs after horizontal movement exceeds the threshold", () => {
    const { handlers, onScrub } = setup();
    const t = touch(handlers);
    t.grant(100, 20);
    t.move(4, 0);
    t.move(6, 0);
    expect(onScrub).not.toHaveBeenCalled();
    t.move(8, 0);
    expect(onScrub).toHaveBeenCalledWith(108, 20);
  });

  it("lets vertical scroll take over instead of scrubbing", () => {
    const { handlers, onScrub } = setup();
    const t = touch(handlers);
    t.grant(100, 20);
    t.move(2, 40);
    t.release(2, 40);
    expect(onScrub).not.toHaveBeenCalled();
    expect(t.requestTermination()).toBe(true);
  });

  it("returns to the start point on release after scrubbing and ignores disabled state", () => {
    const { handlers, onScrub } = setup();
    const t = touch(handlers);
    t.grant(100, 20);
    t.move(30, 0);
    t.release(32, 0);
    expect(onScrub).toHaveBeenLastCalledWith(132, 20);

    const disabled = setup(false);
    const td = touch(disabled.handlers);
    td.grant(100, 20);
    td.move(30, 0);
    td.release(30, 0);
    expect(disabled.onScrub).not.toHaveBeenCalled();
  });
});
