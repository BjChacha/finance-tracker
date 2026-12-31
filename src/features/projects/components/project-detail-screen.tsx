import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { showDialog, showToast } from '@/components/dialog';
import { ActionButton } from '@/components/form/action-button';
import { Icon } from '@/components/Icon';
import { IconBubble } from '@/components/IconBubble';
import { SheetHeaderIconButton } from '@/components/navigation/secondary-sheet-screen';
import type { ProjectStatus } from '@/db/schema';
import { ParseError, type ParseFailure } from '@/features/llm/chat';
import { formatCostYuan } from '@/features/llm-usage/pricing';
import {
  EmptyProjectError,
  useAssignTransactions,
  useGenerateProjectReview,
  useProjectDetail,
  useStoredProjectReview,
  useUnlinkedTransactions,
  useUpdateProject,
  type ProjectDetailStats,
  type StoredProjectReview,
} from '@/features/projects';
import {
  DonutChart,
  HBarList,
  ShareBarChart,
  TrendLineChart,
  type DonutSlice,
  type HBarItem,
} from '@/features/stats/charts';
import { TransactionRow } from '@/features/transactions/components/TransactionRow';
import { zh } from '@/i18n/zh';
import { dayjs, formatDayHeader } from '@/lib/date';
import { resolveIconKey } from '@/lib/iconResolvers';
import { formatCentsWithSymbol } from '@/lib/money';
import { motion, useTheme, withAlpha } from '@/theme';

const CURRENCY_COLORS = [
  '#3B82F6',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#8B5CF6',
  '#06B6D4',
  '#EF4444',
  '#9CA3AF',
];

const TOP_BAR_COLORS = [
  '#EF4444',
  '#F97316',
  '#F59E0B',
  '#8B5CF6',
  '#3B82F6',
  '#10B981',
];

function failureLabel(failure: ParseFailure): string {
  switch (failure) {
    case 'missing_key':
      return zh.projects.reviewFailures.missing_key;
    case 'unauthorized':
      return zh.projects.reviewFailures.unauthorized;
    case 'rate_limited':
      return zh.projects.reviewFailures.rate_limited;
    case 'timeout':
      return zh.projects.reviewFailures.timeout;
    case 'server':
      return zh.projects.reviewFailures.server;
    case 'network':
      return zh.projects.reviewFailures.network;
    default:
      return zh.projects.reviewFailures.invalid_response;
  }
}

function reviewErrorLabel(error: unknown): string {
  if (error instanceof EmptyProjectError) return zh.projects.reviewEmptyProject;
  if (error instanceof ParseError) return failureLabel(error.failure);
  return zh.projects.reviewFailed;
}

export function ProjectDetailScreen({ projectId }: { projectId: string }) {
  const { colors } = useTheme();
  const detail = useProjectDetail(projectId);

  if (detail.isPending) {
    return (
      <View style={styles.stateBlock}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (!detail.data) {
    return (
      <View style={styles.stateBlock}>
        <Text style={{ color: colors.textSecondary, fontSize: 14 }}>{zh.projects.notFound}</Text>
      </View>
    );
  }
  return <ProjectDetailContent stats={detail.data} />;
}

function ProjectDetailContent({ stats }: { stats: ProjectDetailStats }) {
  const { colors } = useTheme();
  const { project } = stats;
  const storedReview = useStoredProjectReview(project.id);
  const generateReview = useGenerateProjectReview();
  const updateProject = useUpdateProject();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);

  const groups = useMemo(() => {
    const out: { dateKey: string; items: ProjectDetailStats['transactions'] }[] = [];
    for (const tx of stats.transactions) {
      const last = out[out.length - 1];
      if (last && last.dateKey === tx.dateKey) last.items.push(tx);
      else out.push({ dateKey: tx.dateKey, items: [tx] });
    }
    return out;
  }, [stats.transactions]);

  const budgetCents =
    project.budgetCents != null && project.budgetCents > 0 ? project.budgetCents : null;
  const usedPct =
    budgetCents != null
      ? Math.round((stats.expenseBaseCents / budgetCents) * 1000) / 10
      : 0;
  const remaining = budgetCents != null ? budgetCents - stats.expenseBaseCents : 0;
  const overBudget = remaining < 0;
  const budgetBarColor = overBudget
    ? colors.expense
    : usedPct >= 80
      ? colors.warning
      : colors.primary;
  const foreignCurrencies = stats.currencies.filter((item) => item.currency !== 'CNY');
  const review = storedReview.data ?? null;
  const generating = generateReview.isPending;
  const dateSpan =
    stats.startDateKey || stats.endDateKey
      ? zh.projects.dateSpan(stats.startDateKey ?? '—', stats.endDateKey ?? '—')
      : zh.projects.noDateSpan;

  function handleStatus(next: ProjectStatus) {
    if (next === project.status || updateProject.isPending) return;
    updateProject.mutate({
      id: project.id,
      input: {
        name: project.name,
        icon: project.icon,
        color: project.color,
        status: next,
        startDateKey: project.startDateKey,
        endDateKey: project.endDateKey,
        budgetCents: project.budgetCents,
      },
    });
  }

  async function handleGenerateReview() {
    if (stats.txCount === 0 || generating) return;
    setReviewError(null);
    try {
      await generateReview.mutateAsync(project.id);
    } catch (error) {
      setReviewError(reviewErrorLabel(error));
    }
  }

  return (
    <>
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentContainerStyle={styles.scrollContent}
      >
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.heroTop}>
            <IconBubble
              name={resolveIconKey(project.icon, 'category')}
              color={project.color}
              size={44}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={2} style={[styles.heroName, { color: colors.text }]}>
                {project.name}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 3 }}>
                {dateSpan} · {zh.projects.durationDays(stats.durationDays)}
              </Text>
            </View>
          </View>

          <Text style={[styles.metricLabel, { color: colors.textSecondary }]}>
            {zh.projects.totalSpend}
          </Text>
          <Text style={[styles.heroTotal, { color: colors.text }]}>
            {formatCentsWithSymbol(stats.expenseBaseCents)}
          </Text>

          <View style={styles.metricsRow}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                {zh.projects.dailyAverage}
              </Text>
              <Text style={[styles.metricValue, { color: colors.text }]}>
                {formatCentsWithSymbol(stats.dailyAverageCents)}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                {zh.projects.txCountLabel}
              </Text>
              <Text style={[styles.metricValue, { color: colors.text }]}>
                {zh.projects.txCount(stats.txCount)}
              </Text>
            </View>
            {stats.incomeBaseCents > 0 && (
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                  {zh.projects.totalIncome}
                </Text>
                <Text style={[styles.metricValue, { color: colors.income }]}>
                  {formatCentsWithSymbol(stats.incomeBaseCents)}
                </Text>
              </View>
            )}
          </View>

          {foreignCurrencies.length > 0 && (
            <View style={styles.pillWrap}>
              {foreignCurrencies.map((item) => (
                <View
                  key={item.currency}
                  style={[
                    styles.currencyPill,
                    { backgroundColor: colors.background, borderColor: colors.border },
                  ]}
                >
                  <Text style={{ color: colors.text, fontSize: 12, fontWeight: '600' }}>
                    {item.currency} {formatCentsWithSymbol(item.amountCents, item.currency)}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {budgetCents != null && (
            <View style={{ marginTop: 14, gap: 5 }}>
              <View style={[styles.track, { backgroundColor: colors.rail }]}>
                <View
                  style={[
                    styles.fill,
                    {
                      backgroundColor: budgetBarColor,
                      width: `${Math.min(100, Math.max(0, usedPct))}%`,
                    },
                  ]}
                />
              </View>
              <View style={styles.between}>
                <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                  {zh.projects.budgetUsed(usedPct)}
                </Text>
                <Text
                  style={{
                    color: overBudget ? colors.expense : colors.textSecondary,
                    fontSize: 11,
                  }}
                >
                  {overBudget
                    ? zh.projects.budgetOver(formatCentsWithSymbol(-remaining))
                    : zh.projects.budgetRemaining(formatCentsWithSymbol(remaining))}
                </Text>
              </View>
            </View>
          )}

          <View style={{ marginTop: 14 }}>
            <Text style={{ color: colors.textSecondary, fontSize: 11, marginBottom: 6 }}>
              {zh.projects.statusToggleLabel}
            </Text>
            <View style={styles.statusRow}>
              {(['active', 'completed'] as const).map((option) => {
                const active = project.status === option;
                return (
                  <Pressable
                    key={option}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    accessibilityLabel={
                      option === 'active' ? zh.projects.statusActive : zh.projects.statusCompleted
                    }
                    disabled={updateProject.isPending}
                    onPress={() => handleStatus(option)}
                    style={[
                      styles.statusOption,
                      {
                        borderColor: active ? colors.primary : colors.border,
                        backgroundColor: active
                          ? withAlpha(colors.primary, 0.16)
                          : colors.background,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? colors.text : colors.textSecondary,
                        fontSize: 13,
                        fontWeight: active ? '700' : '500',
                      }}
                    >
                      {option === 'active' ? zh.projects.statusActive : zh.projects.statusCompleted}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={zh.projects.collectMore}
              onPress={() => setPickerOpen(true)}
              style={({ pressed }) => [
                styles.outlineBtn,
                { borderColor: colors.border, flex: 1, opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Icon name="plus" size={16} color={colors.text} />
              <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>
                {zh.projects.collectMore}
              </Text>
            </Pressable>
          </View>
        </View>

        {stats.categories.length > 0 && (
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {zh.projects.categoryBreakdown}
            </Text>
            <ShareBarChart
              items={stats.categories.map((item) => ({
                id: item.id,
                label: item.name,
                value: item.totalCents,
                color: item.color,
              }))}
              selectedId={selectedCategoryId}
              onSelect={setSelectedCategoryId}
              formatValue={(value) => formatCentsWithSymbol(value)}
            />
            <DonutChart
              data={stats.categories.map<DonutSlice>((item) => ({
                id: item.id,
                label: item.name,
                value: item.totalCents,
                color: item.color,
                icon: item.icon,
                pct: item.pct,
              }))}
              centerLabel={zh.projects.categoryShareCenter}
              selectedId={selectedCategoryId}
              onSelect={setSelectedCategoryId}
            />
          </View>
        )}

        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>{zh.projects.dailySpend}</Text>
          <TrendLineChart
            points={stats.dailySeries.map((point) => ({
              label: point.label,
              detailLabel: point.detailLabel,
              primary: point.expenseCents,
            }))}
            primaryColor={colors.expense}
            primaryLabel={zh.projects.dailySpend}
            height={180}
            curved
            fillPrimary
          />
        </View>

        {stats.currencies.length > 1 && (
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {zh.projects.currencyMix}
            </Text>
            <ShareBarChart
              items={stats.currencies.map((item, index) => ({
                id: item.currency,
                label: item.currency,
                value: item.totalCents,
                color: CURRENCY_COLORS[index % CURRENCY_COLORS.length]!,
              }))}
              formatValue={(value) => formatCentsWithSymbol(value)}
            />
            {stats.currencies.map((item) => (
              <View key={item.currency} style={styles.between}>
                <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>
                  {item.currency}
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  {formatCentsWithSymbol(item.amountCents, item.currency)} ≈{' '}
                  {formatCentsWithSymbol(item.totalCents)}
                </Text>
              </View>
            ))}
          </View>
        )}

        {stats.topExpenses.length > 0 && (
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {zh.projects.topExpenses}
            </Text>
            <HBarList
              items={stats.topExpenses.map<HBarItem>((item, index) => ({
                id: item.id,
                name: `${item.categoryName}${item.note ? ` · ${item.note}` : ''}${
                  item.currency !== 'CNY'
                    ? ` (${formatCentsWithSymbol(item.amountCents, item.currency)})`
                    : ''
                }`,
                icon: 'package',
                color: TOP_BAR_COLORS[index % TOP_BAR_COLORS.length]!,
                total: item.amountBaseCents,
                pct:
                  stats.expenseBaseCents > 0
                    ? Math.round((item.amountBaseCents / stats.expenseBaseCents) * 1000) / 10
                    : 0,
              }))}
            />
          </View>
        )}

        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.between}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {zh.projects.reviewTitle}
            </Text>
            <Icon name="sparkles" size={18} color={colors.primary} />
          </View>
          <Text style={[styles.reviewHint, { color: colors.textSecondary }]}>
            {zh.projects.reviewHint}
          </Text>
          {review ? (
            <ReviewBody review={review} />
          ) : (
            <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 19 }}>
              {zh.projects.reviewPending}
            </Text>
          )}
          {reviewError ? (
            <Text style={{ color: colors.expense, fontSize: 12 }}>{reviewError}</Text>
          ) : null}
          {generating ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 }}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                {zh.projects.reviewGenerating}
              </Text>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={review ? zh.projects.reviewRegenerate : zh.projects.reviewGenerate}
              accessibilityState={{ disabled: stats.txCount === 0 }}
              disabled={stats.txCount === 0}
              onPress={() => void handleGenerateReview()}
              style={({ pressed }) => [
                review ? styles.outlineBtn : styles.primaryBtn,
                {
                  borderColor: review ? colors.border : 'transparent',
                  backgroundColor: review ? 'transparent' : colors.primary,
                  opacity: stats.txCount === 0 ? 0.45 : pressed ? 0.8 : 1,
                },
              ]}
            >
              <Icon name="sparkles" size={16} color={review ? colors.text : colors.onPrimary} />
              <Text
                style={{
                  color: review ? colors.text : colors.onPrimary,
                  fontSize: 14,
                  fontWeight: '700',
                }}
              >
                {review ? zh.projects.reviewRegenerate : zh.projects.reviewGenerate}
              </Text>
            </Pressable>
          )}
          {stats.txCount === 0 && (
            <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
              {zh.projects.reviewEmptyProject}
            </Text>
          )}
        </View>

        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.between}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {zh.projects.linkedTransactions}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
              {zh.projects.txCount(stats.txCount)}
            </Text>
          </View>
          {groups.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: 20, gap: 6 }}>
              <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>
                {zh.projects.emptyProject}
              </Text>
              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 12,
                  textAlign: 'center',
                  lineHeight: 18,
                }}
              >
                {zh.projects.emptyProjectHint}
              </Text>
            </View>
          ) : (
            groups.map((group) => (
              <View key={group.dateKey} style={{ marginTop: 8 }}>
                <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 2 }}>
                  {formatDayHeader(group.dateKey)}
                </Text>
                {group.items.map((tx, index) => (
                  <TransactionRow
                    key={tx.id}
                    tx={tx}
                    showDivider={index < group.items.length - 1}
                    showBaseAmount
                    hideProjectChip
                  />
                ))}
              </View>
            ))
          )}
        </View>
      </ScrollView>

      {pickerOpen && (
        <CollectMoreModal projectId={project.id} onClose={() => setPickerOpen(false)} />
      )}
    </>
  );
}

function ReviewBody({ review }: { review: StoredProjectReview }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <Text style={[styles.reviewHeadline, { color: colors.text }]}>
        {review.analysis.headline}
      </Text>
      <Text style={{ color: colors.text, fontSize: 13, lineHeight: 20 }}>
        {review.analysis.verdict}
      </Text>
      <View style={{ gap: 2 }}>
        <Text style={[styles.reviewLabel, { color: colors.textSecondary }]}>
          {zh.projects.reviewCostStructure}
        </Text>
        <Text style={[styles.reviewText, { color: colors.text }]}>
          {review.analysis.costStructureHighlight}
        </Text>
      </View>
      <View style={{ gap: 2 }}>
        <Text style={[styles.reviewLabel, { color: colors.textSecondary }]}>
          {zh.projects.reviewSurprise}
        </Text>
        <Text style={[styles.reviewText, { color: colors.text }]}>
          {review.analysis.biggestSurprise}
        </Text>
      </View>
      <View style={{ gap: 4 }}>
        <Text style={[styles.reviewLabel, { color: colors.textSecondary }]}>
          {zh.projects.reviewLessons}
        </Text>
        {review.analysis.lessonsForNextTime.map((lesson, index) => (
          <View key={index} style={{ flexDirection: 'row', gap: 6 }}>
            <Text style={{ color: colors.primary, fontSize: 13, lineHeight: 20 }}>•</Text>
            <Text style={[styles.reviewText, { color: colors.text, flex: 1 }]}>{lesson}</Text>
          </View>
        ))}
      </View>
      <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
        {zh.projects.reviewGeneratedAt(dayjs(review.generatedAt).format('YYYY-MM-DD HH:mm'))}
        {review.costMicros > 0
          ? ` · ${zh.projects.reviewCost(formatCostYuan(review.costMicros))}`
          : ''}
      </Text>
    </View>
  );
}

function CollectMoreModal({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { data: rows = [], isPending } = useUnlinkedTransactions(true);
  const assign = useAssignTransactions();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [pending, setPending] = useState(false);
  const selectedIds = rows.filter((tx) => selected.has(tx.id)).map((tx) => tx.id);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleAssign() {
    if (pending || selectedIds.length === 0) return;
    setPending(true);
    try {
      await assign.mutateAsync({ txIds: selectedIds, projectId });
      showToast(zh.projects.collectSuccess(selectedIds.length));
      onClose();
    } catch (error) {
      showDialog(zh.common.error, error instanceof Error ? error.message : zh.projects.saveFailed);
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.modalRoot}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel={zh.common.close}
          onPress={onClose}
        />
        <Animated.View
          entering={FadeInDown.duration(motion.enter)}
          accessibilityViewIsModal
          style={[
            styles.sheet,
            { backgroundColor: colors.card, paddingBottom: Math.max(insets.bottom, 12) },
          ]}
        >
          <View style={styles.handleRow}>
            <View style={[styles.handle, { backgroundColor: colors.border }]} />
          </View>
          <View style={styles.sheetHeader}>
            <Text accessibilityRole="header" style={[styles.sheetTitle, { color: colors.text }]}>
              {zh.projects.collectTitle}
            </Text>
            <SheetHeaderIconButton icon="x" label={zh.common.close} onPress={onClose} />
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 12, paddingHorizontal: 16 }}>
            {zh.projects.collectSearchHint}
          </Text>
          <ScrollView
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ padding: 16, paddingTop: 8 }}
          >
            {isPending ? (
              <View style={{ paddingVertical: 16, alignItems: 'center' }}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : null}
            {!isPending && rows.length === 0 ? (
              <Text
                style={{
                  color: colors.textSecondary,
                  textAlign: 'center',
                  paddingVertical: 24,
                }}
              >
                {zh.projects.collectEmpty}
              </Text>
            ) : null}
            {rows.map((tx) => {
              const checked = selected.has(tx.id);
              const category =
                tx.type === 'transfer'
                  ? zh.tx.transfer
                  : tx.parentCategoryName
                    ? `${tx.parentCategoryName} › ${tx.categoryName ?? ''}`
                    : (tx.categoryName ?? zh.common.empty);
              return (
                <Pressable
                  key={tx.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={tx.note || category}
                  onPress={() => toggle(tx.id)}
                  style={({ pressed }) => [
                    styles.checkRow,
                    { borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <View
                    style={[
                      styles.checkbox,
                      {
                        borderColor: checked ? colors.primary : colors.border,
                        backgroundColor: checked ? colors.primary : 'transparent',
                      },
                    ]}
                  >
                    {checked ? <Icon name="check" size={12} color={colors.onPrimary} /> : null}
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: colors.text, fontSize: 14 }}>
                      {category}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={{ color: colors.textSecondary, fontSize: 11 }}
                    >
                      {tx.dateKey}
                      {tx.note ? ` · ${tx.note}` : ''}
                    </Text>
                  </View>
                  <Text
                    style={{
                      color: colors.text,
                      fontSize: 14,
                      fontWeight: '600',
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {formatCentsWithSymbol(tx.amount, tx.currency)}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
            <ActionButton
              label={zh.projects.collectConfirm(selectedIds.length)}
              icon="plus"
              disabled={selectedIds.length === 0}
              pending={pending}
              onPress={handleAssign}
            />
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  stateBlock: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  scrollContent: { padding: 12, paddingBottom: 36 },
  card: { borderRadius: 16, padding: 14, marginBottom: 12, gap: 10 },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroName: { fontSize: 19, fontWeight: '700' },
  metricLabel: { fontSize: 12, marginTop: 4 },
  heroTotal: { fontSize: 32, fontWeight: '700', fontVariant: ['tabular-nums'] },
  metricsRow: { flexDirection: 'row', gap: 12, marginTop: 2 },
  metricValue: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'], marginTop: 2 },
  pillWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  currencyPill: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  statusRow: { flexDirection: 'row', gap: 8 },
  statusOption: {
    flex: 1,
    minHeight: 42,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineBtn: {
    minHeight: 46,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  primaryBtn: {
    minHeight: 46,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  reviewHint: { fontSize: 11, lineHeight: 17 },
  reviewHeadline: { fontSize: 17, fontWeight: '700' },
  reviewLabel: { fontSize: 12, fontWeight: '600' },
  reviewText: { fontSize: 13, lineHeight: 20 },
  modalRoot: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { maxHeight: '90%', borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' },
  handleRow: { alignItems: 'center', paddingTop: 10 },
  handle: { width: 32, height: 4, borderRadius: 2 },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 20,
    paddingRight: 8,
    paddingVertical: 4,
  },
  sheetTitle: { flex: 1, fontSize: 18, fontWeight: '700' },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
