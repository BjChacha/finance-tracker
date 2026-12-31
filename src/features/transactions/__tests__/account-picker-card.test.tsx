import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { Keyboard, StyleSheet } from "react-native";
import { zh } from "@/i18n/zh";
import { DEFAULT_THEME_PREF, resolveTheme } from "@/theme";
import {
  AccountPickerCard,
  type AccountPickerOption,
} from "../components/AccountPickerCard";

const sixAccounts: AccountPickerOption[] = [
  { id: "a1", name: "微信钱包", icon: "wallet" },
  { id: "a2", name: "现金", icon: "banknote" },
  { id: "a3", name: "支付宝", icon: "smartphone" },
  { id: "a4", name: "CMB 信用卡", icon: "credit-card" },
  { id: "a5", name: "招商银行储蓄卡（非常非常长的工资卡账户名称测试）", icon: "landmark" },
  { id: "a6", name: "工商银行储蓄卡（房贷）", icon: "landmark" },
];

function ControlledCard(props: {
  accounts?: AccountPickerOption[];
  initialSelectedId?: string | null;
  visibleCount?: number;
  showAllButton?: boolean;
  accentColor?: string;
  initialExpanded?: boolean;
  initialQuery?: string;
  onSelect?: (id: string) => void;
  onExpandedChange?: (expanded: boolean) => void;
  onQueryChange?: (query: string) => void;
  onSearchFocus?: jest.Mock;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(
    props.initialSelectedId ?? "a1",
  );
  const [expanded, setExpanded] = useState(props.initialExpanded ?? false);
  const [query, setQuery] = useState(props.initialQuery ?? "");

  return (
    <AccountPickerCard
      label={zh.tx.account}
      accounts={props.accounts ?? sixAccounts}
      selectedId={selectedId}
      visibleCount={props.visibleCount ?? 4}
      showAllButton={props.showAllButton ?? true}
      accentColor={props.accentColor ?? "#3B82F6"}
      expanded={expanded}
      query={query}
      onExpandedChange={(next) => {
        setExpanded(next);
        props.onExpandedChange?.(next);
      }}
      onQueryChange={(next) => {
        setQuery(next);
        props.onQueryChange?.(next);
      }}
      onSelect={(id) => {
        setSelectedId(id);
        props.onSelect?.(id);
      }}
      onSearchFocus={props.onSearchFocus}
      testIDPrefix="source-account"
    />
  );
}

describe("AccountPickerCard", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("收起态只渲染前 visibleCount 个，选中项在前缀外时顶替末位", () => {
    render(<ControlledCard initialSelectedId="a5" visibleCount={4} />);

    expect(screen.getByRole("radio", { name: sixAccounts[0]!.name })).toBeTruthy();
    expect(screen.getByRole("radio", { name: sixAccounts[1]!.name })).toBeTruthy();
    expect(screen.getByRole("radio", { name: sixAccounts[2]!.name })).toBeTruthy();
    expect(screen.getByRole("radio", { name: sixAccounts[4]!.name })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: sixAccounts[3]!.name })).toBeNull();
    expect(screen.queryByRole("radio", { name: sixAccounts[5]!.name })).toBeNull();
  });

  it("恰好 4 个账户时不显示全部按钮，超过 4 个且允许时才显示", () => {
    const four = render(
      <ControlledCard accounts={sixAccounts.slice(0, 4)} visibleCount={4} showAllButton />,
    );
    expect(four.queryByText(zh.tx.accountAll(4))).toBeNull();
    four.unmount();

    const hidden = render(<ControlledCard visibleCount={4} showAllButton={false} />);
    expect(hidden.queryByText(zh.tx.accountAll(6))).toBeNull();
    hidden.unmount();

    render(<ControlledCard visibleCount={4} showAllButton />);
    expect(screen.getByText(zh.tx.accountAll(6))).toBeTruthy();
  });

  it("点击全部后卡片内展开搜索框与全部账户，且搜索框不自动抢焦点", () => {
    const onExpandedChange = jest.fn();
    render(<ControlledCard onExpandedChange={onExpandedChange} />);

    fireEvent.press(screen.getByTestId("source-account-all"));

    expect(onExpandedChange).toHaveBeenCalledWith(true);
    expect(screen.getByRole("button", { name: zh.tx.accountCollapse })).toBeTruthy();
    const searchInput = screen.getByPlaceholderText(zh.tx.accountSearch);
    expect(searchInput.props.autoFocus).toBeFalsy();
    for (const account of sixAccounts) {
      expect(screen.getByRole("radio", { name: account.name })).toBeTruthy();
    }
  });

  it("纯空白搜索展示全部账户，无匹配时显示空态，清空按钮重置查询", () => {
    const onQueryChange = jest.fn();
    render(<ControlledCard initialExpanded onQueryChange={onQueryChange} />);

    const searchInput = screen.getByPlaceholderText(zh.tx.accountSearch);
    fireEvent.changeText(searchInput, "   ");
    for (const account of sixAccounts) {
      expect(screen.getByRole("radio", { name: account.name })).toBeTruthy();
    }
    expect(screen.queryByText(zh.tx.accountSearchEmpty)).toBeNull();

    fireEvent.changeText(searchInput, "不存在的账户");
    expect(screen.getByText(zh.tx.accountSearchEmpty)).toBeTruthy();

    fireEvent.press(screen.getByRole("button", { name: zh.txList.clearSearch }));
    expect(onQueryChange).toHaveBeenLastCalledWith("");
    expect(screen.getByRole("radio", { name: sixAccounts[0]!.name })).toBeTruthy();
  });

  it("聚焦搜索框触发 onSearchFocus，点击收起清空查询并收起键盘", () => {
    const dismissSpy = jest.spyOn(Keyboard, "dismiss").mockImplementation(() => {});
    const onExpandedChange = jest.fn();
    const onQueryChange = jest.fn();
    const onSearchFocus = jest.fn();
    render(
      <ControlledCard
        initialExpanded
        initialQuery="招"
        onExpandedChange={onExpandedChange}
        onQueryChange={onQueryChange}
        onSearchFocus={onSearchFocus}
      />,
    );

    fireEvent(screen.getByPlaceholderText(zh.tx.accountSearch), "focus");
    expect(onSearchFocus).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByRole("button", { name: zh.tx.accountCollapse }));
    expect(onQueryChange).toHaveBeenCalledWith("");
    expect(onExpandedChange).toHaveBeenCalledWith(false);
    expect(dismissSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByPlaceholderText(zh.tx.accountSearch)).toBeNull();
  });

  it("展开态选中任意账户（含当前已选账户）均自动收起、清空搜索并收起键盘", () => {
    const dismissSpy = jest.spyOn(Keyboard, "dismiss").mockImplementation(() => {});
    const onSelect = jest.fn();
    const onExpandedChange = jest.fn();
    const onQueryChange = jest.fn();
    render(
      <ControlledCard
        initialSelectedId="a1"
        initialExpanded
        initialQuery="微"
        onSelect={onSelect}
        onExpandedChange={onExpandedChange}
        onQueryChange={onQueryChange}
      />,
    );

    fireEvent.press(screen.getByRole("radio", { name: sixAccounts[0]!.name }));

    expect(onSelect).toHaveBeenCalledWith("a1");
    expect(onQueryChange).toHaveBeenCalledWith("");
    expect(onExpandedChange).toHaveBeenCalledWith(false);
    expect(dismissSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByPlaceholderText(zh.tx.accountSearch)).toBeNull();
  });

  it("选中胶囊用 selection 底 + accentColor 描边并正确暴露无障碍状态，长名称限宽且单行省略", () => {
    render(
      <ControlledCard initialSelectedId="a5" accentColor="#3B82F6" visibleCount={4} />,
    );

    const selectedChip = screen.getByRole("radio", { name: sixAccounts[4]!.name });
    expect(selectedChip.props.accessibilityState).toEqual({ checked: true });
    const chipStyle = StyleSheet.flatten(selectedChip.props.style);
    const theme = resolveTheme(DEFAULT_THEME_PREF, "light");
    expect(chipStyle.backgroundColor).toBe(theme.colors.selection);
    expect(chipStyle.borderColor).toBe("#3B82F6");
    expect(chipStyle.maxWidth).toBe("100%");

    const labelText = screen.getByText(sixAccounts[4]!.name);
    expect(labelText.props.numberOfLines).toBe(1);

    const unselectedChip = screen.getByRole("radio", { name: sixAccounts[0]!.name });
    expect(unselectedChip.props.accessibilityState).toEqual({ checked: false });
  });
});
