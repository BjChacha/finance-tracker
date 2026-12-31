import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Platform } from "react-native";
import { useRouter } from "expo-router";
import { openKeypad } from "@/lib/quickKeypad";
import { AddTransactionButton } from "../add-transaction-button";

jest.mock("expo-router", () => ({ useRouter: jest.fn() }));
jest.mock("@/components/Icon", () => ({ Icon: () => null }));
jest.mock("@/theme", () => ({
  motion: {
    press: 45,
    fast: 100,
    spring: { snappy: { damping: 18, stiffness: 320, mass: 0.8 } },
    hold: { quickEntryMs: 380 },
    curve: { out: [0.23, 1, 0.32, 1] },
  },
  useTheme: () => ({
    colors: {
      primary: "#008080",
      onPrimary: "#ffffff",
      card: "#ffffff",
      background: "#f5f5f4",
      border: "#e7e5e4",
      text: "#1c1917",
    },
  }),
}));
jest.mock("@/lib/haptics", () => ({
  fireSelectionHaptic: jest.fn(),
}));
jest.mock("@/lib/quickKeypad", () => ({
  isQuickKeypadAvailable: () => true,
  openKeypad: jest.fn(),
}));

it("long press opens only the text entry route; the next short press still opens the keypad", async () => {
  const originalOS = Platform.OS;
  Object.defineProperty(Platform, "OS", {
    configurable: true,
    value: "android",
  });
  const push = jest.fn();
  jest
    .mocked(useRouter)
    .mockReturnValue({ push } as unknown as ReturnType<typeof useRouter>);
  jest.mocked(openKeypad).mockResolvedValue(null);
  try {
    render(<AddTransactionButton />);
    const button = screen.getByRole("button");
    fireEvent(button, "pressIn");
    await act(async () => {
      fireEvent(button, "longPress");
    });
    await act(async () => {
      fireEvent.press(button);
    });
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith({
      pathname: "/natural-language-transaction",
      params: { source: "app" },
    });
    expect(openKeypad).not.toHaveBeenCalled();
    fireEvent(button, "pressIn");
    await act(async () => {
      fireEvent.press(button);
    });
    expect(openKeypad).toHaveBeenCalledTimes(1);
  } finally {
    Object.defineProperty(Platform, "OS", {
      configurable: true,
      value: originalOS,
    });
  }
});

it("omits type for positive keypad results and only locks income for negative amounts", async () => {
  const originalOS = Platform.OS;
  Object.defineProperty(Platform, "OS", {
    configurable: true,
    value: "android",
  });
  const push = jest.fn();
  jest
    .mocked(useRouter)
    .mockReturnValue({ push } as unknown as ReturnType<typeof useRouter>);
  jest
    .mocked(openKeypad)
    .mockResolvedValueOnce({ amountCents: 1500, currency: "CNY" })
    .mockResolvedValueOnce({ amountCents: -5000, currency: "USD" });
  try {
    render(<AddTransactionButton />);
    const button = screen.getByRole("button");
    fireEvent(button, "pressIn");
    await act(async () => {
      fireEvent.press(button);
    });
    fireEvent(button, "pressIn");
    await act(async () => {
      fireEvent.press(button);
    });
    expect(push).toHaveBeenNthCalledWith(1, {
      pathname: "/add-transaction",
      params: { amount: "1500", currency: "CNY" },
    });
    expect(push).toHaveBeenNthCalledWith(2, {
      pathname: "/add-transaction",
      params: { amount: "5000", currency: "USD", type: "income" },
    });
  } finally {
    Object.defineProperty(Platform, "OS", {
      configurable: true,
      value: originalOS,
    });
  }
});

it("shows the natural-language hint after hold grace and clears it on early release", async () => {
  jest.useFakeTimers();
  const originalOS = Platform.OS;
  Object.defineProperty(Platform, "OS", {
    configurable: true,
    value: "android",
  });
  const push = jest.fn();
  jest
    .mocked(useRouter)
    .mockReturnValue({ push } as unknown as ReturnType<typeof useRouter>);
  try {
    render(<AddTransactionButton />);
    const button = screen.getByRole("button");
    fireEvent(button, "pressIn");
    expect(screen.queryByText("一句话记账")).toBeNull();
    act(() => {
      jest.advanceTimersByTime(150);
    });
    expect(screen.getByText("一句话记账")).toBeTruthy();
    act(() => {
      fireEvent(button, "pressOut");
    });
    expect(screen.queryByText("一句话记账")).toBeNull();
    expect(push).not.toHaveBeenCalled();
  } finally {
    Object.defineProperty(Platform, "OS", {
      configurable: true,
      value: originalOS,
    });
    jest.useRealTimers();
  }
});
