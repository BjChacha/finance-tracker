import { act, render } from "@testing-library/react-native";
import { AppState, Platform, type AppStateStatus } from "react-native";
import { useQuickActionsBootstrap } from "../useQuickActions";

const mockReplace = jest.fn();
const mockNavigate = jest.fn();
const mockDismissAll = jest.fn();
const mockCanDismiss = jest.fn(() => false);
const mockDismissResidentEditor = jest.fn();
const mockDispatch = jest.fn();
const mockGetNavigateAction = jest.fn();
let mockNavigationRef: { isReady: jest.Mock; dispatch: jest.Mock } = {
  isReady: jest.fn(() => true),
  dispatch: mockDispatch,
};
let mockPathname = "/";
let mockParams: { handoffId?: string } = {};
let mockPendingNaturalLanguage = false;

let mockPendingLaunch: {
  amountCents: number;
  currency: string;
  type: "expense" | "income";
  handoffId: string;
} | null = null;

jest.mock("expo-router", () => ({
  useRouter: () => ({
    replace: mockReplace,
    dismissAll: mockDismissAll,
    canDismiss: mockCanDismiss,
    navigate: mockNavigate,
  }),
  usePathname: () => mockPathname,
  useGlobalSearchParams: () => mockParams,
  useRootNavigationState: () => ({ key: "root" }),
  useNavigationContainerRef: () => mockNavigationRef,
}));

jest.mock("expo-router/build/global-state/store", () => ({
  store: {
    get navigationRef() {
      return mockNavigationRef;
    },
  },
}));

jest.mock("expo-router/build/global-state/getNavigationAction", () => ({
  getNavigateAction: (...args: unknown[]) => mockGetNavigateAction(...args),
}));

jest.mock("expo-quick-actions", () => ({
  initial: null,
  setItems: jest.fn(async () => {}),
  addListener: jest.fn(() => ({ remove: jest.fn() })),
}));

jest.mock("@/components/navigation/resident-editor-sheet-host", () => ({
  useResidentEditorDismiss: () => mockDismissResidentEditor,
}));

jest.mock("@/lib/quickKeypad", () => ({
  getPendingQuickAddLaunch: () => mockPendingLaunch,
  // One-shot like the native side: reading clears the flag.
  consumePendingNaturalLanguageLaunch: () => {
    const pending = mockPendingNaturalLanguage;
    mockPendingNaturalLanguage = false;
    return pending;
  },
}));

function Harness() {
  useQuickActionsBootstrap();
  return null;
}

const LAUNCH = {
  amountCents: 1234,
  currency: "CNY",
  type: "expense" as const,
  handoffId: "handoff-1",
};

const appStateListeners = new Set<(state: AppStateStatus) => void>();

function foreground() {
  act(() => {
    for (const listener of [...appStateListeners]) listener("active");
  });
}

describe("useQuickActionsBootstrap (android)", () => {
  beforeAll(() => {
    Object.defineProperty(Platform, "OS", {
      get: () => "android",
      configurable: true,
    });
    jest
      .spyOn(AppState, "addEventListener")
      .mockImplementation((_type, listener) => {
        appStateListeners.add(listener as (state: AppStateStatus) => void);
        return {
          remove: () =>
            appStateListeners.delete(
              listener as (state: AppStateStatus) => void,
            ),
        };
      });
  });

  beforeEach(() => {
    mockPendingLaunch = null;
    mockPendingNaturalLanguage = false;
    mockPathname = "/";
    mockParams = {};
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockDismissAll.mockClear();
    mockCanDismiss.mockClear().mockReturnValue(false);
    mockDismissResidentEditor.mockClear();
    mockDispatch.mockClear();
    mockGetNavigateAction.mockReset().mockImplementation(
      (
        href: string,
        options: { event?: string },
        type: string,
      ) => ({
        type,
        payload: { href, event: options.event },
      }),
    );
    mockNavigationRef = {
      isReady: jest.fn(() => true),
      dispatch: mockDispatch,
    };
    appStateListeners.clear();
  });

  it("collapses the resident editor before replacing the stack", () => {
    mockPendingLaunch = LAUNCH;
    const order: string[] = [];
    mockDismissResidentEditor.mockImplementation(() => order.push("dismiss"));
    mockDispatch.mockImplementation(() => order.push("dispatch"));

    render(<Harness />);

    expect(mockDismissResidentEditor).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["dismiss", "dispatch"]);
    expect(mockDismissAll).not.toHaveBeenCalled();
    expect(mockCanDismiss).not.toHaveBeenCalled();
    expect(mockGetNavigateAction).toHaveBeenCalledWith(
      "/quick-add-transaction?amount=1234&currency=CNY&handoffId=handoff-1",
      { event: "REPLACE" },
      "REPLACE",
    );
    expect(mockDispatch).toHaveBeenCalledTimes(1);
  });

  it("includes an explicit income type only for negative keypad launches", () => {
    mockPendingLaunch = { ...LAUNCH, amountCents: 5000, type: "income" };

    render(<Harness />);

    expect(mockGetNavigateAction).toHaveBeenCalledWith(
      "/quick-add-transaction?amount=5000&currency=CNY&type=income&handoffId=handoff-1",
      { event: "REPLACE" },
      "REPLACE",
    );
  });

  it("replaces directly even when the router could dismiss a stacked route", () => {
    mockPendingLaunch = LAUNCH;
    mockCanDismiss.mockReturnValue(true);

    render(<Harness />);

    expect(mockDismissAll).not.toHaveBeenCalled();
    expect(mockCanDismiss).not.toHaveBeenCalled();
    expect(mockDispatch).toHaveBeenCalledTimes(1);
  });

  it("does not mutate navigation when the matching deep link is already active", () => {
    mockPendingLaunch = LAUNCH;
    mockPathname = "/quick-add-transaction";
    mockParams = { handoffId: LAUNCH.handoffId };

    const view = render(<Harness />);

    expect(mockDismissResidentEditor).not.toHaveBeenCalled();
    expect(mockDismissAll).not.toHaveBeenCalled();
    expect(mockDispatch).not.toHaveBeenCalled();

    mockPathname = "/";
    mockParams = {};
    view.rerender(<Harness />);

    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("routes once when the same handoff is pulled again on foreground", () => {
    mockPendingLaunch = LAUNCH;
    render(<Harness />);
    expect(mockDispatch).toHaveBeenCalledTimes(1);

    foreground();

    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDismissResidentEditor).toHaveBeenCalledTimes(1);
  });

  it("routes a new handoff pulled on foreground after the previous one", () => {
    mockPendingLaunch = LAUNCH;
    render(<Harness />);

    mockPendingLaunch = {
      ...LAUNCH,
      amountCents: 5678,
      handoffId: "handoff-2",
    };
    foreground();

    expect(mockDispatch).toHaveBeenCalledTimes(2);
    expect(mockGetNavigateAction).toHaveBeenLastCalledWith(
      "/quick-add-transaction?amount=5678&currency=CNY&handoffId=handoff-2",
      { event: "REPLACE" },
      "REPLACE",
    );
    expect(mockDismissResidentEditor).toHaveBeenCalledTimes(2);
  });

  it("does nothing when no launch is pending", () => {
    render(<Harness />);
    foreground();

    expect(mockDismissResidentEditor).not.toHaveBeenCalled();
    expect(mockDispatch).not.toHaveBeenCalled();
    expect(mockGetNavigateAction).not.toHaveBeenCalled();
  });

  it("routes the natural-language sheet when its deep link was dropped", () => {
    mockPendingNaturalLanguage = true;

    render(<Harness />);

    expect(mockDismissResidentEditor).toHaveBeenCalledTimes(1);
    expect(mockGetNavigateAction).toHaveBeenCalledWith(
      "/natural-language-transaction?source=launcher",
      { event: "NAVIGATE" },
      "NAVIGATE",
    );
    expect(mockDispatch).toHaveBeenCalledTimes(1);
  });

  it("consumes the natural-language flag without navigating when the deep link landed", () => {
    mockPendingNaturalLanguage = true;
    mockPathname = "/natural-language-transaction";

    render(<Harness />);

    expect(mockDispatch).not.toHaveBeenCalled();
    expect(mockDismissResidentEditor).not.toHaveBeenCalled();
    // Flag is one-shot: a later foreground pull must not route.
    foreground();
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("waits for the navigation container ref to become ready before routing a handoff", () => {
    jest.useFakeTimers();
    try {
      mockPendingLaunch = LAUNCH;
      mockNavigationRef.isReady.mockReturnValue(false);

      render(<Harness />);
      expect(mockDispatch).not.toHaveBeenCalled();
      expect(mockDismissResidentEditor).not.toHaveBeenCalled();

      act(() => {
        jest.advanceTimersByTime(120);
      });
      expect(mockDispatch).not.toHaveBeenCalled();

      mockNavigationRef.isReady.mockReturnValue(true);
      act(() => {
        jest.advanceTimersByTime(120);
      });
      expect(mockDispatch).toHaveBeenCalledTimes(1);
      expect(mockDismissResidentEditor).toHaveBeenCalledTimes(1);
      expect(mockGetNavigateAction).toHaveBeenLastCalledWith(
        "/quick-add-transaction?amount=1234&currency=CNY&handoffId=handoff-1",
        { event: "REPLACE" },
        "REPLACE",
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("retries routing a handoff after navigation fails before the root mounts", () => {
    jest.useFakeTimers();
    try {
      mockPendingLaunch = LAUNCH;
      mockDispatch.mockImplementationOnce(() => {
        throw new Error(
          "Attempted to navigate before mounting the Root Layout component",
        );
      });
      mockDispatch.mockImplementation(() => {});

      render(<Harness />);
      expect(mockDispatch).toHaveBeenCalledTimes(1);

      act(() => {
        jest.advanceTimersByTime(119);
      });
      expect(mockDispatch).toHaveBeenCalledTimes(1);

      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(mockDispatch).toHaveBeenCalledTimes(2);
      expect(mockGetNavigateAction).toHaveBeenLastCalledWith(
        "/quick-add-transaction?amount=1234&currency=CNY&handoffId=handoff-1",
        { event: "REPLACE" },
        "REPLACE",
      );

      // Once accepted, later foreground pulls of the same handoff must stay de-duplicated.
      foreground();
      expect(mockDispatch).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it("retries the natural-language fallback when navigation throws", () => {
    jest.useFakeTimers();
    try {
      mockPendingNaturalLanguage = true;
      mockDispatch.mockImplementationOnce(() => {
        throw new Error(
          "Attempted to navigate before mounting the Root Layout component",
        );
      });
      mockDispatch.mockImplementation(() => {});

      render(<Harness />);
      expect(mockDispatch).toHaveBeenCalledTimes(1);

      act(() => {
        jest.advanceTimersByTime(120);
      });
      expect(mockDispatch).toHaveBeenCalledTimes(2);
      expect(mockGetNavigateAction).toHaveBeenLastCalledWith(
        "/natural-language-transaction?source=launcher",
        { event: "NAVIGATE" },
        "NAVIGATE",
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("pulls a natural-language launch that arrived while backgrounded", () => {
    render(<Harness />);
    expect(mockDispatch).not.toHaveBeenCalled();

    mockPendingNaturalLanguage = true;
    foreground();

    expect(mockDispatch).toHaveBeenCalledTimes(1);
  });

  it("ignores a stale root's foreground listener after a new root owns navigation", () => {
    jest.useFakeTimers();
    try {
      // Old MainActivity root: its navigation ref is still ready while CLEAR_TASK tears it down.
      const staleRef = { isReady: jest.fn(() => true), dispatch: mockDispatch };
      mockNavigationRef = staleRef;
      render(<Harness />);

      // Fresh root mounts with a new, not-yet-ready navigation ref and the pending handoff.
      const freshRef = { isReady: jest.fn(() => false), dispatch: mockDispatch };
      mockNavigationRef = freshRef;
      mockPendingLaunch = LAUNCH;
      render(<Harness />);

      // AppState goes active for the new activity while both root listeners are attached.
      foreground();
      expect(mockDispatch).not.toHaveBeenCalled();
      expect(mockDismissResidentEditor).not.toHaveBeenCalled();

      freshRef.isReady.mockReturnValue(true);
      act(() => {
        jest.advanceTimersByTime(120);
      });
      expect(mockDispatch).toHaveBeenCalledTimes(1);
      expect(mockDispatch.mock.calls[0][0]).toEqual({
        type: "REPLACE",
        payload: {
          href: "/quick-add-transaction?amount=1234&currency=CNY&handoffId=handoff-1",
          event: "REPLACE",
        },
      });
      expect(mockDismissResidentEditor).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
