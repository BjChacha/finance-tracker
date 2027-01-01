import { fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { AddTransactionFlow } from "../components/AddTransactionFlow";
import type { TxFormInitialValues } from "../components/TransactionForm";

const mockPrepareDismiss = jest.fn();
const mockDismiss = jest.fn();
let mockBeforeDismiss:
  | (() => boolean | Promise<boolean>)
  | undefined;
let mockFormInitial: Partial<TxFormInitialValues> | undefined;

jest.mock("../hooks", () => ({
  useCreateTransaction: () => ({
    isPending: false,
    mutateAsync: jest.fn(async () => undefined),
  }),
}));

jest.mock("../components/TransactionForm", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  return {
    TransactionForm: React.forwardRef(
      (props: { initialValues?: Partial<TxFormInitialValues> }, ref) => {
        const { Text } = jest.requireActual<typeof import("react-native")>(
          "react-native",
        );
        mockFormInitial = props.initialValues;
        React.useImperativeHandle(ref, () => ({
          prepareDismiss: mockPrepareDismiss,
        }));
        return React.createElement(
          Text,
          { testID: "transaction-form" },
          "form",
        );
      },
    ),
  };
});

jest.mock("../components/AmountKeypadPanel", () => {
  const { Pressable, Text } = jest.requireActual<
    typeof import("react-native")
  >("react-native");
  return {
    AmountKeypadPanel: (props: {
      onKey: (key: string) => void;
      onDone: () => void;
    }) => (
      <>
        <Pressable testID="key-1" onPress={() => props.onKey("1")}>
          <Text>1</Text>
        </Pressable>
        <Pressable testID="key-2" onPress={() => props.onKey("2")}>
          <Text>2</Text>
        </Pressable>
        <Pressable testID="keypad-done" onPress={props.onDone}>
          <Text>确定</Text>
        </Pressable>
      </>
    ),
  };
});

jest.mock("../components/CurrencyPickerModal", () => ({
  CurrencyPickerModal: () => null,
}));

jest.mock("@/components/navigation/secondary-sheet-screen", () => {
  const { Pressable, Text } = jest.requireActual<
    typeof import("react-native")
  >("react-native");
  return {
    SecondarySheetScreen: (props: {
      title?: string;
      onBeforeDismiss?: () => boolean | Promise<boolean>;
      onDismiss?: () => void;
      children: (value: { dismiss: (after?: () => void) => void }) => React.ReactNode;
    }) => {
      mockBeforeDismiss = props.onBeforeDismiss;
      return (
        <>
          <Text testID="sheet-title">{props.title ?? "keypad"}</Text>
          <Pressable testID="sheet-close" onPress={props.onDismiss}>
            <Text>关闭</Text>
          </Pressable>
          {props.children({ dismiss: mockDismiss })}
        </>
      );
    },
  };
});

beforeEach(() => {
  jest.clearAllMocks();
  mockBeforeDismiss = undefined;
  mockFormInitial = undefined;
});

describe("AddTransactionFlow deep-link launch", () => {
  it("keeps an explicit transfer type when confirming from the keypad stage", () => {
    render(
      <AddTransactionFlow
        initialAmountCents={null}
        initialCurrency="CNY"
        initialType="transfer"
        initialTypeExplicit
        onClose={jest.fn()}
        onCreated={jest.fn()}
      />,
    );

    fireEvent.press(screen.getByTestId("key-1"));
    fireEvent.press(screen.getByTestId("key-2"));
    fireEvent.press(screen.getByTestId("keypad-done"));

    expect(screen.getByTestId("transaction-form")).toBeTruthy();
    expect(mockFormInitial).toEqual(
      expect.objectContaining({
        type: "transfer",
        amount: 1200,
        typeLocked: true,
      }),
    );
  });

  it("keeps explicit income and unlocks the default expense for amount-only launches", () => {
    mockFormInitial = undefined;
    const { unmount } = render(
      <AddTransactionFlow
        initialAmountCents={null}
        initialCurrency="CNY"
        initialType="income"
        initialTypeExplicit
        onClose={jest.fn()}
        onCreated={jest.fn()}
      />,
    );
    fireEvent.press(screen.getByTestId("key-1"));
    fireEvent.press(screen.getByTestId("keypad-done"));
    expect(mockFormInitial).toEqual(
      expect.objectContaining({
        type: "income",
        amount: 100,
        typeLocked: true,
      }),
    );
    unmount();

    mockFormInitial = undefined;
    render(
      <AddTransactionFlow
        initialAmountCents={null}
        initialCurrency="CNY"
        initialType="expense"
        initialTypeExplicit={false}
        onClose={jest.fn()}
        onCreated={jest.fn()}
      />,
    );
    fireEvent.press(screen.getByTestId("key-1"));
    fireEvent.press(screen.getByTestId("keypad-done"));
    expect(mockFormInitial).toEqual(
      expect.objectContaining({
        type: "expense",
        amount: 100,
        typeLocked: false,
      }),
    );
  });

  it("asks the form before dismissing a dirty create sheet", async () => {
    render(
      <AddTransactionFlow
        initialAmountCents={1200}
        initialCurrency="CNY"
        initialType="expense"
        initialTypeExplicit={false}
        onClose={jest.fn()}
        onCreated={jest.fn()}
      />,
    );

    expect(mockBeforeDismiss).toBeDefined();
    mockPrepareDismiss.mockResolvedValueOnce(false);
    await expect(mockBeforeDismiss!()).resolves.toBe(false);
    expect(mockPrepareDismiss).toHaveBeenCalledTimes(1);

    mockPrepareDismiss.mockResolvedValueOnce(true);
    await expect(mockBeforeDismiss!()).resolves.toBe(true);
    expect(mockPrepareDismiss).toHaveBeenCalledTimes(2);
  });
});
