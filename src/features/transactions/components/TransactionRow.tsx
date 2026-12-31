import { memo, useMemo } from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { Icon } from '@/components/Icon';
import { IconBubble } from '@/components/IconBubble';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { useResidentEditor } from '@/components/navigation/resident-editor-sheet-host';
import { zh } from '@/i18n/zh';
import { dayjs, formatTime, todayKey, yesterdayKey } from '@/lib/date';
import { resolveIconKey } from '@/lib/iconResolvers';
import { formatCentsWithSymbol } from '@/lib/money';
import { radius, typography, useTheme, withAlpha, type AppTheme } from '@/theme';
import { usePrefetchTransaction } from '../hooks';
import type { TxListItem } from '../repository';
import { dashboardText as copy } from '@/features/dashboard/labels';
import { TagChips } from './TagChips';

type Props = {
  tx: TxListItem;
  /** 同组内非末行显示底部分隔线 */
  showDivider?: boolean;
  style?: ViewStyle;
  expenseContribution?: boolean;
  showBaseAmount?: boolean;
  /** 在项目详情页内隐藏项目胶囊（列表本身已限定在该项目内） */
  hideProjectChip?: boolean;
};

/**
 * 单条交易行：左图标、中标题+副标题（时间·账户·备注）、右金额。
 * 「最近交易」与「全部交易」共用，保证两处元素与点击交互完全一致；
 * 点击通过 resident editor 打开交易详情。
 */
function TransactionRowImpl({ tx, showDivider = true, style, expenseContribution, showBaseAmount, hideProjectChip = false }: Props) {
  const theme = useTheme();
  const { colors } = theme;
  const { openTransaction } = useResidentEditor();
  const prefetchTransaction = usePrefetchTransaction();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  const isTransfer = tx.type === 'transfer';
  const feeOnly = isTransfer && expenseContribution;
  const displayAmount = feeOnly ? tx.fee : tx.amount;
  const baseAmount = feeOnly ? Math.round(tx.fee * tx.exchangeRate / 1_000_000) : tx.amountBaseCents;
  const amountColor =
    tx.type === 'expense' ? colors.expense : tx.type === 'income' ? colors.income : colors.transfer;
  const title = isTransfer
    ? `${tx.accountName ?? '?'} → ${tx.toAccountName ?? '?'}`
    : (tx.categoryName ?? zh.common.empty);
  // 今日/昨日显示时分；更早显示 MM-DD（与「最近交易」一致）
  const timeLabel =
    tx.dateKey === todayKey() || tx.dateKey === yesterdayKey()
      ? formatTime(tx.date)
      : dayjs(tx.date).format('MM-DD');
  const categoryLabel = tx.categoryName
    ? tx.parentCategoryName
      ? `${tx.parentCategoryName} › ${tx.categoryName}`
      : tx.categoryName
    : zh.common.empty;
  const sub = isTransfer
    ? [timeLabel, categoryLabel, tx.note].filter(Boolean).join(' · ')
    : `${timeLabel} · ${tx.accountName ?? ''}${tx.note ? ` · ${tx.note}` : ''}`;
  const sign = feeOnly || tx.type === 'expense' ? '-' : tx.type === 'income' ? '+' : '';
  const projectColor = tx.projectColor ?? colors.primary;

  return (
    <ScalePressable
      style={[styles.row, showDivider && styles.rowBorder, style]}
      pressedScale={0.985}
      onPressIn={() => prefetchTransaction(tx)}
      onPress={() => openTransaction(tx.id)}
    >
      {isTransfer ? (
        <View style={styles.leadIcon}>
          <Icon name="arrow-left-right" size={22} color={colors.textSecondary} />
        </View>
      ) : (
        <IconBubble
          name={resolveIconKey(tx.categoryIcon, 'category')}
          color={tx.categoryColor ?? colors.primary}
          size={36}
        />
      )}
      <View style={{ flex: 1 }}>
        <View style={styles.titleRow}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <TagChips tags={tx.tags} />
          {!hideProjectChip && tx.projectName ? (
            <View style={[styles.projectChip, { backgroundColor: withAlpha(projectColor, 0.14) }]}>
              <Icon name={resolveIconKey(tx.projectIcon, 'category')} size={10} color={projectColor} />
              <Text numberOfLines={1} style={[styles.projectChipText, { color: projectColor }]}>
                {tx.projectName}
              </Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.sub} numberOfLines={1}>
          {sub}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 3 }}>
      {feeOnly && <Text style={{ color: colors.textSecondary, fontSize: 11 }}>{copy.fee}</Text>}
      <Text style={[styles.amount, { color: feeOnly ? colors.expense : amountColor }]}>
        {sign}
        {formatCentsWithSymbol(displayAmount, tx.currency)}
      </Text>
      {showBaseAmount && tx.currency !== 'CNY' && (!isTransfer || feeOnly) &&
        <Text style={{ color: colors.textSecondary, ...typography.caption }}>{formatCentsWithSymbol(baseAmount)}</Text>}
      </View>
    </ScalePressable>
  );
}

/**
 * 列表行是 FlashList 的高频复用单元：data 不变时父级重渲染（例如折叠分组、主题无关状态）
 * 不应重算每一行的主题样式与文本布局。tx 来自 react-query 缓存，引用稳定，可用浅比较 memo。
 */
export const TransactionRow = memo(TransactionRowImpl);

function makeStyles({ colors }: AppTheme) {
  return StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, gap: 12 },
    rowBorder: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    leadIcon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    title: { color: colors.text, fontSize: 15, fontWeight: '500', flexShrink: 1 },
    sub: { color: colors.textSecondary, ...typography.footnote, marginTop: 2 },
    amount: { fontSize: 16, fontWeight: '700', letterSpacing: -0.2, fontVariant: ['tabular-nums'] },
    projectChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: radius.xs,
      flexShrink: 1,
      maxWidth: 110,
    },
    projectChipText: { fontSize: 10, fontWeight: '600' },
  });
}
