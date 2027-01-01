import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { createRef } from "react";
import { Keyboard, Platform } from "react-native";
import { zh } from "@/i18n/zh";
import { formLabels } from "@/components/form/labels";
import { isTapOnSaveBar, shouldRescueMissedSaveTap } from "@/components/form/missed-save-tap";
import { pickAutoSelect } from "@/features/suggestions";
import { useAccountBalances } from "@/features/accounts";
import { useCategoryTree } from "@/features/categories";
import { showDialog, showToast } from "@/components/dialog";

import { TransactionForm, type TransactionFormHandle } from "../components/TransactionForm";

jest.mock("react-native-reanimated", () => {
	const actual = jest.requireActual("react-native-reanimated");
	return {
		...actual,
		__esModule: true,
		default: actual.default,
		withTiming: <T,>(toValue: T) => toValue,
	};
});

jest.mock("expo-router/react-navigation", () => ({
	usePreventRemove: jest.fn(),
}));

jest.mock("@/features/accounts", () => ({
	useAccountBalances: jest.fn(() => ({ data: [], isFetched: true })),
}));

jest.mock("@/features/categories", () => ({
	useCategoryTree: jest.fn(() => ({ data: [], isFetched: true })),
}));

jest.mock("@/features/projects", () => ({
	useProjects: () => ({ data: [], isFetched: true }),
}));

jest.mock("@/features/currency", () => ({
	useRates: () => ({ data: { rates: {} }, isFetched: true }),
	resolveExchangeRate: () => 1_000_000,
}));

jest.mock("@/features/rules", () => ({
	keywordFromNote: (note: string) => note.trim().slice(0, 20),
	recordCategoryOutcome: jest.fn(async () => undefined),
	rulesText: {
		createFromTx: "记住这个分类规则",
		createFromTxDesc: (k: string, c: string) => `${k}->${c}`,
		ruleHint: (name: string) => name,
	},
	touchRuleMatch: jest.fn(async () => undefined),
	useRuleSuggestion: () => null,
	useUpsertRule: () => ({ mutate: jest.fn(), isPending: false }),
}));

jest.mock("@/features/suggestions", () => ({
	orderByScore: <T,>(items: readonly T[]) => items,
	pickAutoSelect: jest.fn(() => null),
	transferDestinationScores: () => new Map(),
	transferSourceScores: () => new Map(),
	useTransactionSuggestion: jest.fn(() => null),
}));

jest.mock("@/components/dialog", () => ({
	showDialog: jest.fn(),
	showToast: jest.fn(),
}));

jest.mock("@/lib/quickKeypad", () => ({
	isQuickKeypadAvailable: () => false,
	openKeypad: jest.fn(),
}));

jest.mock("../components/CategoryPickerModal", () => ({
	CategoryPickerModal: () => null,
}));


const initial = {
  type: "expense" as const,
  amount: 1234,
  fee: 0,
  accountId: "account-1",
  categoryId: "category-1",
  note: "Original",
  dateMs: new Date(2026, 9, 15, 12).getTime(),
};

describe("Transaction editor submission", () => {
  afterEach(() => {
    jest.mocked(useAccountBalances).mockReturnValue({ data: [], isFetched: true } as unknown as ReturnType<typeof useAccountBalances>);
    jest.mocked(useCategoryTree).mockReturnValue({ data: [], isFetched: true } as unknown as ReturnType<typeof useCategoryTree>);
    jest.mocked(pickAutoSelect).mockReset();
    jest.restoreAllMocks();
  });

  it('leaves missing preview fields empty even with available fallback candidates', async () => {
    jest.mocked(useAccountBalances).mockReturnValue({ data: [{ id: 'fallback-account', name: 'Cash', currency: 'CNY' }], isFetched: true } as unknown as ReturnType<typeof useAccountBalances>);
    jest.mocked(useCategoryTree).mockReturnValue({ data: [{ id: 'fallback-category', name: 'Other', icon: 'wallet', color: '#000000', children: [] }], isFetched: true } as unknown as ReturnType<typeof useCategoryTree>);
    jest.mocked(pickAutoSelect).mockReturnValue({ categoryId: 'fallback-category', expandParentId: null });
    const submit = jest.fn();
    const ref = createRef<TransactionFormHandle>();
    jest.mocked(showDialog).mockImplementation(() => {});
    render(<TransactionForm ref={ref} mode="create" prefillPolicy="explicit" initialValues={{ type: 'expense', amount: 1200 }} onSubmit={submit} />);
    await act(async () => { expect(await ref.current!.save()).toBe(false); });
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByTestId('transaction-save')).toBeDisabled();
  });

  it('blocks unresolved review requirements without losing manual edits', async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();
    jest.mocked(showDialog).mockImplementation(() => {});
    const { rerender } = render(<TransactionForm ref={ref} mode="create" prefillPolicy="explicit" saveBlockedReason="Confirm date" initialValues={initial} onSubmit={submit} />);
    fireEvent.changeText(screen.getByPlaceholderText(zh.tx.notePlaceholder), 'Reviewed note');
    await act(async () => { expect(await ref.current!.save()).toBe(false); });
    expect(submit).not.toHaveBeenCalled();
    rerender(<TransactionForm ref={ref} mode="create" prefillPolicy="explicit" initialValues={initial} onSubmit={submit} />);
    await act(async () => { expect(await ref.current!.save()).toBe(true); });
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ note: 'Reviewed note' }));
  });

  it('protects unsaved changes in a new explicit preview', async () => {
    const alert = jest.mocked(showDialog).mockClear().mockImplementation(() => {});
    const ref = createRef<TransactionFormHandle>();
    render(<TransactionForm ref={ref} mode="create" prefillPolicy="explicit" initialValues={initial} onSubmit={jest.fn()} />);
    fireEvent.changeText(screen.getByPlaceholderText(zh.tx.notePlaceholder), 'Unsaved preview');
    const decision = ref.current!.prepareDismiss();
    expect(alert).toHaveBeenCalledWith(formLabels.discardTitle, formLabels.discardMessage, expect.any(Array), expect.any(Object));
    alert.mock.calls[0]![2]![0]!.onPress!();
    expect(await decision).toBe(false);
  });

  it('hydrates a prepared editor before permitting a reviewed save', async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();
    const hydrated = jest.fn();
    const { rerender } = render(<TransactionForm ref={ref} mode="create" prefillPolicy="explicit" sessionKey="preparing:one" saveBlockedReason="Pending recognition" onSubmit={submit} onSessionHydrated={hydrated} />);
    expect(screen.getByTestId('transaction-save')).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
    rerender(<TransactionForm ref={ref} mode="create" prefillPolicy="explicit" sessionKey="one" initialValues={{ ...initial, amount: 3000 }} onSubmit={submit} onSessionHydrated={hydrated} />);
    expect(hydrated).toHaveBeenLastCalledWith('one');
    await act(async () => { expect(await ref.current!.save()).toBe(true); });
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ amount: 3000, categoryId: 'category-1', accountId: 'account-1' }));
  });

  it("preserves a supplied category against late recommendations in create sessions", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <TransactionForm mode="create" sessionKey="first" initialValues={initial} onSubmit={submit} />,
    );
    jest.mocked(pickAutoSelect).mockReturnValue({ categoryId: "recommended", expandParentId: null });
    rerender(
      <TransactionForm mode="create" sessionKey="second" initialValues={{ ...initial, categoryId: "recognized" }} onSubmit={submit} />,
    );
    await act(async () => fireEvent.press(screen.getByTestId("transaction-save")));
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ categoryId: "recognized" }));
  });

  it("saves the current note from the bottom action and dismisses the keyboard in one tap", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const saved = jest.fn();
    jest.spyOn(Keyboard, "dismiss").mockImplementation(() => {});
    render(<TransactionForm mode="edit" initialValues={initial} onSubmit={submit} onSaved={saved} />);
    fireEvent.changeText(screen.getByPlaceholderText(zh.tx.notePlaceholder), "Updated");
    await act(async () => fireEvent.press(screen.getByTestId("transaction-save")));
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ note: "Updated", amount: 1234 }));
    expect(Keyboard.dismiss).toHaveBeenCalled();
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("prevents concurrent submissions while persistence is pending", async () => {
    let complete!: () => void;
    const submit = jest.fn(() => new Promise<void>((resolve) => { complete = resolve; }));
    const ref = createRef<TransactionFormHandle>();
    render(<TransactionForm ref={ref} mode="edit" initialValues={initial} onSubmit={submit} />);
    let first!: Promise<boolean>;
    await act(async () => {
      first = ref.current!.save();
      expect(await ref.current!.save()).toBe(false);
    });
    expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => { complete(); await first; });
  });

  it("shows a toast once a save succeeds", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    jest.mocked(showToast).mockClear();
    const created = render(<TransactionForm mode="create" initialValues={initial} onSubmit={submit} />);
    await act(async () => fireEvent.press(created.getByTestId("transaction-save")));
    expect(showToast).toHaveBeenCalledWith(zh.tx.addSuccess);
    created.unmount();
    jest.mocked(showToast).mockClear();
    render(<TransactionForm mode="edit" initialValues={{ ...initial, note: "Edited" }} onSubmit={submit} />);
    await act(async () => fireEvent.press(screen.getByTestId("transaction-save")));
    expect(showToast).toHaveBeenCalledWith(formLabels.savedChanges);
  });

  describe("a save tap swallowed by keyboard dismissal", () => {
    const keyboard = { endCoordinates: { screenY: 500, height: 300, screenX: 0, width: 400 } };
    // 保存栏只在 Android 上跟踪键盘位置
    const originalOS = Platform.OS;
    beforeEach(() => {
      Object.defineProperty(Platform, "OS", { value: "android", configurable: true, writable: true });
    });
    afterEach(() => {
      Object.defineProperty(Platform, "OS", { value: originalOS, configurable: true, writable: true });
    });
    // jest 环境里的 Keyboard 没有 emit：拦下 addListener，手动派发键盘事件
    let listeners: Record<string, Array<(event: typeof keyboard) => void>>;
    beforeEach(() => {
      listeners = {};
      jest.spyOn(Keyboard, "addListener").mockImplementation(((event: string, handler: (event: typeof keyboard) => void) => {
        (listeners[event] ??= []).push(handler);
        return { remove: () => { listeners[event] = listeners[event]!.filter((h) => h !== handler); } };
      }) as unknown as typeof Keyboard.addListener);
    });
    const emit = (event: string) => act(async () => { (listeners[event] ?? []).forEach((handler) => handler(keyboard)); });
    const keyboardUp = () => emit("keyboardDidShow");
    const keyboardDown = () => emit("keyboardDidHide");
    const touch = (x: number, y: number) => fireEvent(screen.getByTestId("transaction-form-root"), "touchStart", { nativeEvent: { locationX: x, locationY: y } });

    // 命中判定是纯函数：保存栏在窗口里占 x∈[0,400] y∈[100,180]，表单根节点原点 (0,60)
    const rect = { left: 0, top: 100, width: 400, height: 80 };
    const origin = { x: 0, y: 60 };

    it("counts a recent press inside the save bar as a save tap", () => {
      expect(isTapOnSaveBar({ x: 200, y: 80, at: 1000 }, rect, origin, 1500)).toBe(true);
    });

    it("ignores presses outside the save bar or too long before the keyboard closed", () => {
      expect(isTapOnSaveBar({ x: 200, y: 20, at: 1000 }, rect, origin, 1500)).toBe(false);
      expect(isTapOnSaveBar({ x: 450, y: 80, at: 1000 }, rect, origin, 1500)).toBe(false);
      expect(isTapOnSaveBar({ x: 200, y: 80, at: 1000 }, rect, origin, 5000)).toBe(false);
    });

    it("allows the draft action tap even when the form is incomplete", () => {
      expect(
        shouldRescueMissedSaveTap({
          hasAction: true,
          canSave: false,
          typeTransitioning: false,
        }),
      ).toBe(true);
      expect(
        shouldRescueMissedSaveTap({
          hasAction: true,
          canSave: false,
          typeTransitioning: true,
        }),
      ).toBe(false);
      expect(
        shouldRescueMissedSaveTap({
          hasAction: false,
          canSave: false,
          typeTransitioning: false,
        }),
      ).toBe(false);
      expect(
        shouldRescueMissedSaveTap({
          hasAction: false,
          canSave: true,
          typeTransitioning: false,
        }),
      ).toBe(true);
    });

    it("does not save twice when the press itself already saved", async () => {
      const submit = jest.fn().mockResolvedValue(undefined);
      const saved = jest.fn();
      jest.spyOn(Keyboard, "dismiss").mockImplementation(() => {});
      render(<TransactionForm mode="edit" initialValues={initial} onSubmit={submit} onSaved={saved} />);
      await keyboardUp();
      touch(200, 140);
      await act(async () => fireEvent.press(screen.getByTestId("transaction-save")));
      await keyboardDown();
      expect(submit).toHaveBeenCalledTimes(1);
      expect(saved).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps edits and reports a failed save without closing", async () => {
    const alert = jest.mocked(showDialog).mockClear().mockImplementation(() => {});
    const submit = jest.fn().mockRejectedValue(new Error("Storage unavailable"));
    const saved = jest.fn();
    render(<TransactionForm mode="edit" initialValues={initial} onSubmit={submit} onSaved={saved} />);
    fireEvent.changeText(screen.getByPlaceholderText(zh.tx.notePlaceholder), "Keep this draft");
    await act(async () => fireEvent.press(screen.getByTestId("transaction-save")));
    expect(alert).toHaveBeenCalledWith(zh.common.error, "Storage unavailable");
    expect(saved).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("Keep this draft")).toBeTruthy();
    expect(screen.getByTestId("transaction-save")).not.toBeDisabled();
  });

  it("protects unsaved edits when dismissing a create form with the default prefill policy", async () => {
    const alert = jest.mocked(showDialog).mockClear().mockImplementation(() => {});
    const ref = createRef<TransactionFormHandle>();
    render(
      <TransactionForm
        ref={ref}
        mode="create"
        initialValues={{ type: "expense", amount: 1200 }}
        onSubmit={jest.fn()}
      />,
    );
    expect(await ref.current!.prepareDismiss()).toBe(true);
    fireEvent.changeText(
      screen.getByPlaceholderText(zh.tx.notePlaceholder),
      "Unsaved new draft",
    );
    const decision = ref.current!.prepareDismiss();
    expect(alert).toHaveBeenCalledWith(
      formLabels.discardTitle,
      formLabels.discardMessage,
      expect.any(Array),
      expect.any(Object),
    );
    alert.mock.calls[0]![2]![0]!.onPress!();
    expect(await decision).toBe(false);
  });

  it("protects dirty edits and lets the user keep editing", async () => {
    const alert = jest.mocked(showDialog).mockClear().mockImplementation(() => {});
    const ref = createRef<TransactionFormHandle>();
    render(<TransactionForm ref={ref} mode="edit" initialValues={initial} onSubmit={jest.fn()} />);
    expect(await ref.current!.prepareDismiss()).toBe(true);
    fireEvent.changeText(screen.getByPlaceholderText(zh.tx.notePlaceholder), "Unsaved");
    const decision = ref.current!.prepareDismiss();
    expect(alert).toHaveBeenCalledWith(formLabels.discardTitle, formLabels.discardMessage, expect.any(Array), expect.any(Object));
    alert.mock.calls[0]![2]![0]!.onPress!();
    expect(await decision).toBe(false);
  });

  it("resets dirty state when the resident editor changes sessions", async () => {
    const alert = jest.mocked(showDialog).mockClear().mockImplementation(() => {});
    const ref = createRef<TransactionFormHandle>();
    const submit = jest.fn();
    const { rerender } = render(<TransactionForm ref={ref} sessionKey="one" mode="edit" initialValues={initial} onSubmit={submit} />);
    fireEvent.changeText(screen.getByPlaceholderText(zh.tx.notePlaceholder), "Unsaved");
    rerender(<TransactionForm ref={ref} sessionKey="two" mode="edit" initialValues={{ ...initial, note: "Second" }} onSubmit={submit} />);
    expect(screen.getByDisplayValue("Second")).toBeTruthy();
    expect(await ref.current!.prepareDismiss()).toBe(true);
    expect(alert).not.toHaveBeenCalled();
  });
});
