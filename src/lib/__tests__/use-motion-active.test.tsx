import { act, renderHook } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";

const mockUseReducedMotion = jest.fn(() => false);

jest.mock("react-native-reanimated", () => {
  const actual = jest.requireActual("react-native-reanimated");
  return {
    ...actual,
    useReducedMotion: () => mockUseReducedMotion(),
  };
});

import { useMotionActive } from "../use-motion-active";

describe("useMotionActive", () => {
  beforeEach(() => {
    mockUseReducedMotion.mockReturnValue(false);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("pauses when AppState leaves active and resumes when active returns", () => {
    let listener: ((state: AppStateStatus) => void) | undefined;
    const remove = jest.fn();
    Object.defineProperty(AppState, "currentState", {
      configurable: true,
      value: "active",
    });
    jest.spyOn(AppState, "addEventListener").mockImplementation((_type, cb) => {
      listener = cb;
      return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
    });

    const { result, unmount } = renderHook(() => useMotionActive());
    expect(result.current).toBe(true);

    act(() => {
      listener?.("background");
    });
    expect(result.current).toBe(false);

    act(() => {
      listener?.("inactive");
    });
    expect(result.current).toBe(false);

    act(() => {
      listener?.("active");
    });
    expect(result.current).toBe(true);

    unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("stays false when paused, unfocused, or reduced motion is enabled", () => {
    Object.defineProperty(AppState, "currentState", {
      configurable: true,
      value: "active",
    });
    jest.spyOn(AppState, "addEventListener").mockImplementation(() => ({
      remove: jest.fn(),
    } as unknown as ReturnType<typeof AppState.addEventListener>));

    const { result, rerender } = renderHook(
      ({ paused, focused }: { paused?: boolean; focused?: boolean }) =>
        useMotionActive({ paused, focused }),
      { initialProps: { paused: true, focused: true } },
    );
    expect(result.current).toBe(false);

    rerender({ paused: false, focused: true });
    expect(result.current).toBe(true);

    rerender({ paused: false, focused: false });
    expect(result.current).toBe(false);

    mockUseReducedMotion.mockReturnValue(true);
    rerender({ paused: false, focused: true });
    expect(result.current).toBe(false);
  });
});
