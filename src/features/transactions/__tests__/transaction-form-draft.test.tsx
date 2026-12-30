import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { showDialog, showToast } from "@/components/dialog";
import { zh } from "@/i18n/zh";
import { useAccountBalances } from "@/features/accounts";
import { useCategoryTree } from "@/features/categories";
import { TransactionForm } from "../components/TransactionForm";
import { SMART_TAG } from "../tags";
import type { TransactionFormDraft } from "../transaction-draft";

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
	pickAutoSelect: () => null,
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

function makeDraft(overrides: Partial<TransactionFormDraft> = {}): TransactionFormDraft {
	return {
		type: "expense",
		amountText: "12+3",
		feeText: "",
		accountId: "account-1",
		toAccountId: null,
		categoryId: "category-1",
		projectId: null,
		dateText: "2026-07-10",
		timeText: "08:30",
		dateSelected: true,
		note: "咖啡",
		tags: [SMART_TAG],
		currency: "PEN",
		categorySource: "nl",
		...overrides,
	};
}

function lastDraft(callback: jest.Mock): TransactionFormDraft {
	const call = callback.mock.calls[callback.mock.calls.length - 1];
	expect(call).toBeDefined();
	return call![0] as TransactionFormDraft;
}

describe("TransactionForm embedded draft mode", () => {
	beforeEach(() => {
		jest.mocked(showDialog).mockReset();
		jest.mocked(showToast).mockClear();
		jest.mocked(useAccountBalances).mockReturnValue({
			data: [],
			isFetched: true,
		} as unknown as ReturnType<typeof useAccountBalances>);
		jest.mocked(useCategoryTree).mockReturnValue({
			data: [],
			isFetched: true,
		} as unknown as ReturnType<typeof useCategoryTree>);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("initializes from the raw draft and reports the full snapshot", async () => {
		const draft = makeDraft();
		const onDraftChange = jest.fn();
		const submit = jest.fn();
		render(
			<TransactionForm
				mode="create"
				prefillPolicy="explicit"
				initialDraft={draft}
				onDraftChange={onDraftChange}
				onSubmit={submit}
			/>,
		);
		await act(async () => {});

		const snapshot = lastDraft(onDraftChange);
		expect(snapshot).toEqual(draft);
		// 保留用户原始输入表达式，不折叠为 15.00
		expect(snapshot.amountText).toBe("12+3");
		expect(snapshot.currency).toBe("PEN");
		expect(snapshot.dateSelected).toBe(true);
		expect(snapshot.tags).toEqual([SMART_TAG]);
		expect(snapshot.categorySource).toBe("nl");
		expect(screen.getByText("12+3")).toBeTruthy();
		expect(submit).not.toHaveBeenCalled();
	});

	it("reports note and type edits, then restores them from the latest snapshot on remount", async () => {
		const onDraftChange = jest.fn();
		const { unmount } = render(
			<TransactionForm
				mode="create"
				prefillPolicy="explicit"
				initialDraft={makeDraft()}
				onDraftChange={onDraftChange}
				onSubmit={jest.fn()}
			/>,
		);
		await act(async () => {});
		expect(lastDraft(onDraftChange).type).toBe("expense");

		fireEvent.changeText(screen.getByPlaceholderText(zh.tx.notePlaceholder), "改成晚餐");
		fireEvent.press(screen.getByRole("tab", { name: "收入" }));
		await act(async () => {});

		const latest = lastDraft(onDraftChange);
		expect(latest.note).toBe("改成晚餐");
		expect(latest.type).toBe("income");
		// 切换类型后分类被清空，来源随之清空；原始金额文本保留
		expect(latest.categoryId).toBeNull();
		expect(latest.categorySource).toBeNull();
		expect(latest.amountText).toBe("12+3");
		unmount();

		const restored = jest.fn();
		render(
			<TransactionForm
				mode="create"
				prefillPolicy="explicit"
				initialDraft={latest}
				onDraftChange={restored}
				onSubmit={jest.fn()}
			/>,
		);
		await act(async () => {});
		expect(lastDraft(restored)).toEqual(latest);
		expect(screen.getByRole("tab", { name: "收入" }).props.accessibilityState).toEqual({
			selected: true,
		});
		expect(screen.getByDisplayValue("改成晚餐")).toBeTruthy();
	});

	it("prefers initialDraft over initialValues on mount and session hydration", async () => {
		const onDraftChange = jest.fn();
		const draft = makeDraft({ amountText: "12+3", note: "草稿备注" });
		const legacyValues = {
			type: "income" as const,
			amount: 9900,
			accountId: "legacy-account",
			categoryId: "legacy-category",
			note: "旧初值",
			dateMs: new Date(2026, 6, 10, 9, 0).getTime(),
		};
		const { rerender } = render(
			<TransactionForm
				mode="create"
				prefillPolicy="explicit"
				sessionKey="review:1"
				initialDraft={draft}
				initialValues={legacyValues}
				onDraftChange={onDraftChange}
				onSubmit={jest.fn()}
			/>,
		);
		await act(async () => {});

		expect(lastDraft(onDraftChange)).toEqual(draft);
		expect(screen.getByRole("tab", { name: "支出" }).props.accessibilityState).toEqual({
			selected: true,
		});
		expect(screen.getByDisplayValue("草稿备注")).toBeTruthy();
		expect(screen.queryByDisplayValue("旧初值")).toBeNull();

		const second = makeDraft({
			type: "income",
			amountText: "88",
			note: "第二笔草稿",
			categoryId: "category-2",
			dateText: "2026-07-11",
			timeText: "19:45",
		});
		rerender(
			<TransactionForm
				mode="create"
				prefillPolicy="explicit"
				sessionKey="review:2"
				initialDraft={second}
				initialValues={legacyValues}
				onDraftChange={onDraftChange}
				onSubmit={jest.fn()}
			/>,
		);
		await act(async () => {});

		expect(lastDraft(onDraftChange)).toEqual(second);
		expect(screen.getByDisplayValue("第二笔草稿")).toBeTruthy();
	});

	it("reports dateSelected from the date picker and clears the review block hint", async () => {
		const onDraftChange = jest.fn();
		render(
			<TransactionForm
				mode="create"
				prefillPolicy="explicit"
				initialDraft={makeDraft({ dateSelected: false })}
				dateSelectionRequiredMessage="请确认日期"
				onDraftChange={onDraftChange}
				onSubmit={jest.fn()}
			/>,
		);
		await act(async () => {});
		expect(lastDraft(onDraftChange).dateSelected).toBe(false);
		expect(screen.getByText("请确认日期")).toBeTruthy();

		fireEvent.press(screen.getByRole("button", { name: `${zh.tx.date} 2026-07-10` }));
		await act(async () => {});
		fireEvent.press(screen.getByText(zh.common.done));
		await act(async () => {});

		expect(lastDraft(onDraftChange).dateSelected).toBe(true);
		expect(screen.queryByText("请确认日期")).toBeNull();
	});

	it("overrides the action bar and invokes onAction without validation, submit or toast", async () => {
		const onAction = jest.fn();
		const submit = jest.fn();
		render(
			<TransactionForm
				mode="create"
				prefillPolicy="explicit"
				initialDraft={makeDraft({ amountText: "" })}
				actionLabel="完成，收起"
				actionHint="只更新这一笔的草稿"
				onAction={onAction}
				onSubmit={submit}
			/>,
		);
		await act(async () => {});

		const button = screen.getByTestId("transaction-save");
		expect(screen.getByText("完成，收起")).toBeTruthy();
		expect(screen.getByText("只更新这一笔的草稿")).toBeTruthy();
		expect(button).not.toBeDisabled();

		await act(async () => {
			fireEvent.press(button);
		});
		expect(onAction).toHaveBeenCalledTimes(1);
		expect(submit).not.toHaveBeenCalled();
		expect(showToast).not.toHaveBeenCalled();
		expect(showDialog).not.toHaveBeenCalled();
	});

	it("keeps the normal save button and submission path when onAction is absent", async () => {
		const submit = jest.fn().mockResolvedValue(undefined);
		render(
			<TransactionForm
				mode="create"
				prefillPolicy="explicit"
				initialDraft={makeDraft({ amountText: "15", note: "午饭" })}
				actionLabel="完成，收起"
				actionHint="只更新这一笔的草稿"
				onSubmit={submit}
			/>,
		);
		await act(async () => {});

		expect(screen.getByText(zh.common.save)).toBeTruthy();
		expect(screen.queryByText("完成，收起")).toBeNull();
		expect(screen.queryByText("只更新这一笔的草稿")).toBeNull();

		await act(async () => {
			fireEvent.press(screen.getByTestId("transaction-save"));
		});
		expect(submit).toHaveBeenCalledWith(
			expect.objectContaining({
				amount: 1500,
				note: "午饭",
				accountId: "account-1",
				categoryId: "category-1",
			}),
		);
		expect(showToast).toHaveBeenCalledWith(zh.tx.addSuccess);
	});
});
