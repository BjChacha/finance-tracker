import { useMemo, useRef, type ReactElement } from "react";
import {
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  type TextInput,
  View,
} from "react-native";
import { Icon } from "@/components/Icon";
import { ScalePressable } from "@/components/motion/scale-pressable";
import { SingleLineTextInput } from "@/components/single-line-text-input";
import { zh } from "@/i18n/zh";
import { resolveIconKey } from "@/lib/iconResolvers";
import { useTheme, type AppTheme } from "@/theme";
import {
  buildVisibleAccounts,
  filterAccountsByQuery,
} from "../visible-accounts";

export type AccountPickerOption = {
  id: string;
  name: string;
  icon: string;
};

export type AccountPickerCardProps = {
  label: string;
  accounts: readonly AccountPickerOption[];
  selectedId: string | null;
  visibleCount: number;
  showAllButton: boolean;
  accentColor: string;
  expanded: boolean;
  query: string;
  onExpandedChange: (expanded: boolean) => void;
  onQueryChange: (query: string) => void;
  onSelect: (accountId: string) => void;
  onSearchFocus?: (input: TextInput | null) => void;
  testIDPrefix?: string;
};

export function AccountPickerCard({
  label,
  accounts,
  selectedId,
  visibleCount,
  showAllButton,
  accentColor,
  expanded,
  query,
  onExpandedChange,
  onQueryChange,
  onSelect,
  onSearchFocus,
  testIDPrefix,
}: AccountPickerCardProps): ReactElement {
  const theme = useTheme();
  const { colors } = theme;
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const searchInputRef = useRef<TextInput>(null);

  const displayedAccounts = useMemo(
    () =>
      expanded
        ? filterAccountsByQuery(accounts, query)
        : buildVisibleAccounts(accounts, visibleCount, selectedId),
    [accounts, expanded, query, selectedId, visibleCount],
  );

  function collapse() {
    onQueryChange("");
    onExpandedChange(false);
    Keyboard.dismiss();
  }

  function handleSelect(accountId: string) {
    onSelect(accountId);
    if (expanded) {
      collapse();
    }
  }

  const canExpand = !expanded && showAllButton && accounts.length > visibleCount;

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.sectionLabel}>{label}</Text>
        {expanded && (
          <Pressable
            testID={testIDPrefix ? `${testIDPrefix}-collapse` : undefined}
            accessibilityRole="button"
            accessibilityLabel={zh.tx.accountCollapse}
            hitSlop={8}
            style={styles.collapseBtn}
            onPress={collapse}
          >
            <Text style={styles.collapseText}>{zh.tx.accountCollapse}</Text>
            <Icon name="chevron-up" size={14} color={colors.textSecondary} />
          </Pressable>
        )}
      </View>

      {expanded && (
        <View style={styles.searchBox}>
          <Icon name="search" size={16} color={colors.textSecondary} />
          <SingleLineTextInput
            ref={searchInputRef}
            testID={testIDPrefix ? `${testIDPrefix}-search` : undefined}
            style={styles.searchInput}
            value={query}
            onChangeText={onQueryChange}
            placeholder={zh.tx.accountSearch}
            placeholderTextColor={colors.textSecondary}
            autoFocus={false}
            returnKeyType="search"
            onFocus={() => onSearchFocus?.(searchInputRef.current)}
          />
          {query.length > 0 && (
            <Pressable
              testID={testIDPrefix ? `${testIDPrefix}-clear-search` : undefined}
              accessibilityRole="button"
              accessibilityLabel={zh.txList.clearSearch}
              hitSlop={8}
              onPress={() => onQueryChange("")}
            >
              <Icon name="x" size={16} color={colors.textSecondary} />
            </Pressable>
          )}
        </View>
      )}

      {expanded && displayedAccounts.length === 0 ? (
        <Text style={styles.emptyText}>{zh.tx.accountSearchEmpty}</Text>
      ) : (
        <View style={styles.chipGrid}>
          {displayedAccounts.map((account) => {
            const selected = selectedId === account.id;
            const foreground = colors.text;
            return (
              <ScalePressable
                key={account.id}
                pressedScale={0.97}
                testID={
                  testIDPrefix
                    ? `${testIDPrefix}-chip-${account.id}`
                    : undefined
                }
                accessibilityRole="radio"
                accessibilityLabel={account.name}
                accessibilityState={{ checked: selected }}
                style={[
                  styles.chip,
                  selected && {
                    backgroundColor: colors.selection,
                    borderColor: accentColor,
                  },
                ]}
                onPress={() => handleSelect(account.id)}
              >
                <Icon
                  name={resolveIconKey(account.icon, "account")}
                  size={14}
                  color={selected ? accentColor : foreground}
                />
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={[styles.chipText, { color: foreground }]}
                >
                  {account.name}
                </Text>
              </ScalePressable>
            );
          })}
        </View>
      )}

      {canExpand && (
        <Pressable
          testID={testIDPrefix ? `${testIDPrefix}-all` : undefined}
          accessibilityRole="button"
          accessibilityLabel={zh.tx.accountAll(accounts.length)}
          style={styles.allBtn}
          onPress={() => onExpandedChange(true)}
        >
          <Icon name="search" size={16} color={colors.textSecondary} />
          <Text style={styles.allBtnText}>
            {zh.tx.accountAll(accounts.length)}
          </Text>
          <Icon name="chevron-right" size={16} color={colors.textSecondary} />
        </Pressable>
      )}
    </View>
  );
}

function makeStyles({ colors }: AppTheme) {
  return StyleSheet.create({
    card: {
      backgroundColor: colors.card,
      borderRadius: 16,
      padding: 12,
      marginBottom: 12,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 8,
    },
    sectionLabel: {
      color: colors.textSecondary,
      fontSize: 13,
    },
    collapseBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
    },
    collapseText: {
      color: colors.textSecondary,
      fontSize: 12,
    },
    searchBox: {
      minHeight: 40,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 10,
      marginBottom: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
    },
    searchInput: {
      flex: 1,
      height: 24,
      color: colors.text,
      fontSize: 14,
    },
    chipGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chip: {
      minHeight: 44,
      maxWidth: "100%",
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
    },
    chipText: {
      flexShrink: 1,
      fontSize: 13,
    },
    emptyText: {
      color: colors.textSecondary,
      fontSize: 13,
      textAlign: "center",
      paddingVertical: 14,
    },
    allBtn: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      marginTop: 8,
      paddingTop: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    allBtnText: {
      color: colors.textSecondary,
      fontSize: 13,
      fontWeight: "500",
    },
  });
}
