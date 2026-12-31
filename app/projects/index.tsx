import { useEffect, useMemo, useRef, useState } from 'react';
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
import { useRouter } from 'expo-router';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DatePickerField } from '@/components/date-picker';
import { scheduleAfterFrames } from '@/lib/after-frames';
import { showDialog, showToast } from '@/components/dialog';
import { ActionButton } from '@/components/form/action-button';
import { confirmDiscard } from '@/components/form/confirm-discard';
import { FormActionBar } from '@/components/form/form-action-bar';
import { formLabels } from '@/components/form/labels';
import { Icon, type IconName } from '@/components/Icon';
import { IconBubble } from '@/components/IconBubble';
import {
  SecondarySheetScreen,
  SheetHeaderIconButton,
} from '@/components/navigation/secondary-sheet-screen';
import { SingleLineTextInput } from '@/components/single-line-text-input';
import type { Project, ProjectStatus } from '@/db/schema';
import {
  clusterTransactionExpenseBaseCents,
  useArchiveProject,
  useAssignTransactions,
  useCreateProject,
  useDismissCluster,
  useDiscoverProjectClusters,
  useProjectsWithStats,
  useUpdateProject,
  type ProjectClusterSuggestion,
  type ProjectWithStats,
} from '@/features/projects';
import { zh } from '@/i18n/zh';
import { CATEGORY_ICON_KEYS, resolveIconKey } from '@/lib/iconResolvers';
import { formatCents, formatCentsWithSymbol, parseMoneyToCents } from '@/lib/money';
import { motion, useTheme, withAlpha } from '@/theme';

const COLOR_OPTIONS = [
  '#F97316',
  '#3B82F6',
  '#EC4899',
  '#8B5CF6',
  '#06B6D4',
  '#10B981',
  '#EF4444',
  '#F59E0B',
  '#9CA3AF',
];

const TAB_ORDER = ['active', 'completed', 'archived'] as const;
type HubTab = (typeof TAB_ORDER)[number];

export default function ProjectsScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const [editor, setEditor] = useState<{ editing: Project | null } | null>(null);
  const [tab, setTab] = useState<HubTab>('active');
  const [reviewing, setReviewing] = useState<ProjectClusterSuggestion | null>(null);
  const { data: projects = [], isPending } = useProjectsWithStats();
  // 聚类发现要读近 180 天未归集交易并在 JS 线程跑聚类（配置了识别服务时还会请求模型）：
  // 等首屏渲染完成后才启动，别让项目页首屏和它抢主线程/网络。
  const [discoveryReady, setDiscoveryReady] = useState(process.env.NODE_ENV === 'test');
  useEffect(() => {
    if (discoveryReady) return;
    return scheduleAfterFrames(350, () => setDiscoveryReady(true));
  }, [discoveryReady]);
  const { data: discovery, isFetching: discovering } = useDiscoverProjectClusters(discoveryReady);
  const archive = useArchiveProject();
  const dismiss = useDismissCluster();
  const suggestions = discovery?.suggestions ?? [];

  const counts = useMemo(
    () => ({
      active: projects.filter((p) => p.archived === 0 && p.status === 'active').length,
      completed: projects.filter((p) => p.archived === 0 && p.status === 'completed').length,
      archived: projects.filter((p) => p.archived === 1).length,
    }),
    [projects],
  );

  const visible = useMemo(
    () =>
      projects.filter((p) =>
        tab === 'archived' ? p.archived === 1 : p.archived === 0 && p.status === tab,
      ),
    [projects, tab],
  );

  function confirmArchive(project: Project) {
    showDialog(`${zh.projects.archive}「${project.name}」`, zh.projects.archiveConfirm, [
      { text: zh.common.cancel, style: 'cancel' },
      {
        text: zh.projects.archive,
        style: 'destructive',
        onPress: () => archive.mutate(project.id),
      },
    ]);
  }

  return (
    <SecondarySheetScreen title={zh.projects.title}>
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <View style={[styles.tabBar, { backgroundColor: colors.card }]}>
          {TAB_ORDER.map((item) => {
            const active = tab === item;
            return (
              <Pressable
                key={item}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={zh.projects.tabs[item]}
                onPress={() => setTab(item)}
                style={[
                  styles.tab,
                  { backgroundColor: active ? colors.primary : 'transparent' },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    color: active ? colors.onPrimary : colors.textSecondary,
                    fontSize: 13,
                    fontWeight: active ? '700' : '500',
                  }}
                >
                  {zh.projects.tabs[item]} {counts[item]}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent}>
          {suggestions.length > 0 && (
            <View style={[styles.section, { backgroundColor: colors.card }]}>
              <View style={styles.discoverHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                  <Icon name="sparkles" size={18} color={colors.primary} />
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>
                    {zh.projects.discoverTitle}
                  </Text>
                </View>
                {discovering ? (
                  <ActivityIndicator size="small" color={colors.textSecondary} />
                ) : null}
              </View>
              <Text style={[styles.subText, { color: colors.textSecondary }]}>
                {zh.projects.discoverSubtitle}
              </Text>
              {discovery?.failed ? (
                <Text style={{ color: colors.warning, fontSize: 12 }}>
                  {zh.projects.discoverFailure}
                </Text>
              ) : null}
              {suggestions.map((suggestion) => (
                <DiscoveryRow
                  key={suggestion.fingerprint}
                  suggestion={suggestion}
                  onOpen={() => setReviewing(suggestion)}
                  onDismiss={() => dismiss.mutate(suggestion.fingerprint, { onSuccess: () => showToast(zh.projects.discoverDismissed) })}
                />
              ))}
            </View>
          )}

          {isPending && projects.length === 0 && (
            <View style={styles.stateBlock}>
              <ActivityIndicator color={colors.primary} />
            </View>
          )}

          {!isPending && visible.length === 0 && (
            <View style={styles.stateBlock}>
              <IconBubble name="briefcase" color={colors.primary} size={56} />
              <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                {tab === 'active'
                  ? zh.projects.emptyActive
                  : tab === 'completed'
                    ? zh.projects.emptyCompleted
                    : zh.projects.emptyArchived}
              </Text>
              <Text
                style={{
                  color: colors.textSecondary,
                  textAlign: 'center',
                  fontSize: 12,
                  lineHeight: 18,
                  maxWidth: 260,
                }}
              >
                {zh.projects.emptyHint}
              </Text>
            </View>
          )}

          {visible.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              onOpen={() => router.push(`/projects/${project.id}`)}
              onEdit={() =>
                setEditor({
                  editing: {
                    id: project.id,
                    name: project.name,
                    icon: project.icon,
                    color: project.color,
                    sortOrder: project.sortOrder,
                    archived: project.archived,
                    status: project.status,
                    startDateKey: project.startDateKey,
                    endDateKey: project.endDateKey,
                    budgetCents: project.budgetCents,
                    createdAt: project.createdAt,
                    updatedAt: project.updatedAt,
                  },
                })
              }
              onArchive={() => confirmArchive(project)}
            />
          ))}
        </ScrollView>
        <FormActionBar
          label={zh.projects.add}
          icon="plus"
          onPress={() => setEditor({ editing: null })}
          keyboardAware={false}
        />
      </View>

      {editor && <ProjectEditor editing={editor.editing} onClose={() => setEditor(null)} />}
      {reviewing && (
        <ClusterReviewSheet
          key={reviewing.fingerprint}
          suggestion={reviewing}
          projects={projects}
          onClose={() => setReviewing(null)}
        />
      )}
    </SecondarySheetScreen>
  );
}
function DiscoveryRow({
  suggestion,
  onOpen,
  onDismiss,
}: {
  suggestion: ProjectClusterSuggestion;
  onOpen: () => void;
  onDismiss: () => void;
}) {
  const { colors } = useTheme();

  return (
    <View style={[styles.discoveryRow, { borderColor: colors.border }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <IconBubble
          name={resolveIconKey(suggestion.icon, 'category')}
          color={suggestion.color}
          size={36}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}
          >
            {suggestion.name}
          </Text>
          <Text
            numberOfLines={2}
            style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}
          >
            {suggestion.summary}
          </Text>
        </View>
      </View>
      <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 8 }}>
        {suggestion.startDateKey} ~ {suggestion.endDateKey} ·{' '}
        {zh.projects.txCount(suggestion.txCount)} ·{' '}
        {formatCentsWithSymbol(suggestion.expenseBaseCents)}
      </Text>
      <View style={styles.discoveryActions}>
        <View style={[styles.badge, { backgroundColor: withAlpha(suggestion.color, 0.14) }]}>
          <Text style={{ color: suggestion.color, fontSize: 11, fontWeight: '600' }}>
            {suggestion.source === 'ai' ? `${zh.projects.discoverSourceAi} · ` : ''}
            {zh.projects.discoverConfidence(Math.round(suggestion.confidence * 100))}
          </Text>
        </View>
        <View style={{ flex: 1 }} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${zh.projects.discoverDismiss} ${suggestion.name}`}
          onPress={() => onDismiss()}
          style={({ pressed }) => [styles.textBtn, { opacity: pressed ? 0.55 : 1 }]}
        >
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
            {zh.projects.discoverDismiss}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${zh.projects.discoverOpen} ${suggestion.name}`}
          onPress={() => onOpen()}
          style={({ pressed }) => [
            styles.primarySmallBtn,
            { backgroundColor: colors.primary, opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <Text style={{ color: colors.onPrimary, fontSize: 13, fontWeight: '700' }}>
            {zh.projects.discoverOpen}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function ProjectCard({
  project,
  onOpen,
  onEdit,
  onArchive,
}: {
  project: ProjectWithStats;
  onOpen: () => void;
  onEdit: () => void;
  onArchive: () => void;
}) {
  const { colors } = useTheme();
  const start = project.startDateKey ?? project.minDateKey;
  const end = project.endDateKey ?? project.maxDateKey;
  const span =
    start || end
      ? zh.projects.dateSpan(start ?? end ?? '', end ?? start ?? '')
      : zh.projects.noDateSpan;
  const budgetCents =
    project.budgetCents != null && project.budgetCents > 0 ? project.budgetCents : null;
  const usedPct =
    budgetCents != null
      ? Math.round((project.expenseBaseCents / budgetCents) * 1000) / 10
      : null;
  const remaining = budgetCents != null ? budgetCents - project.expenseBaseCents : null;
  const over = remaining != null && remaining < 0;
  const barColor = over
    ? colors.expense
    : (usedPct ?? 0) >= 80
      ? colors.warning
      : colors.primary;

  return (
    <View style={[styles.projectCard, { backgroundColor: colors.card }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${project.name} ${zh.projects.detailTitle}`}
        onPress={onOpen}
        style={({ pressed }) => [{ opacity: pressed ? 0.85 : 1 }]}
      >
        <View style={styles.projectTop}>
          <IconBubble
            name={resolveIconKey(project.icon, 'category')}
            color={project.color}
            size={40}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={[styles.projectName, { color: colors.text }]}>
              {project.name}
            </Text>
            <Text
              numberOfLines={1}
              style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}
            >
              {span} · {zh.projects.txCount(project.txCount)}
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
              {zh.projects.totalSpend}
            </Text>
            <Text style={[styles.projectTotal, { color: colors.text }]}>
              {formatCentsWithSymbol(project.expenseBaseCents)}
            </Text>
          </View>
        </View>
        {budgetCents != null && usedPct != null && remaining != null && (
          <View style={{ marginTop: 0, marginBottom: 12, paddingHorizontal: 14, gap: 5 }}>
            <View style={[styles.track, { backgroundColor: colors.rail }]}>
              <View
                style={[
                  styles.fill,
                  {
                    backgroundColor: barColor,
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
                  color: over ? colors.expense : colors.textSecondary,
                  fontSize: 11,
                }}
              >
                {over
                  ? zh.projects.budgetOver(formatCentsWithSymbol(-remaining))
                  : zh.projects.budgetRemaining(formatCentsWithSymbol(remaining))}
              </Text>
            </View>
          </View>
        )}
      </Pressable>
      <View style={[styles.cardActions, { borderTopColor: colors.border }]}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {project.archived === 0 && project.status === 'completed' ? (
            <View style={[styles.badge, { backgroundColor: colors.rail }]}>
              <Text style={{ color: colors.textSecondary, fontSize: 11, fontWeight: '600' }}>
                {zh.projects.statusCompleted}
              </Text>
            </View>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${zh.common.edit} ${project.name}`}
          onPress={onEdit}
          style={({ pressed }) => [styles.rowAction, { opacity: pressed ? 0.55 : 1 }]}
        >
          <Text style={{ color: colors.text, fontSize: 13 }}>{zh.common.edit}</Text>
        </Pressable>
        {project.archived === 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${zh.projects.archive} ${project.name}`}
            onPress={onArchive}
            style={({ pressed }) => [styles.rowAction, { opacity: pressed ? 0.55 : 1 }]}
          >
            <Text style={{ color: colors.expense, fontSize: 13 }}>{zh.projects.archive}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
function ClusterReviewSheet({
  suggestion,
  projects,
  onClose,
}: {
  suggestion: ProjectClusterSuggestion;
  projects: ProjectWithStats[];
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const create = useCreateProject();
  const assign = useAssignTransactions();
  const dismiss = useDismissCluster();
  const [name, setName] = useState(suggestion.name);
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(suggestion.transactionIds),
  );
  const [mergePicker, setMergePicker] = useState(false);
  const [pending, setPending] = useState(false);
  const activeProjects = projects.filter((p) => p.archived === 0 && p.status === 'active');

  const selectedIds = suggestion.transactionIds.filter((id) => selected.has(id));
  const selectedTxs = suggestion.transactions.filter((tx) => selected.has(tx.id));
  const selectedTotal = selectedTxs.reduce(
    (sum, tx) => sum + clusterTransactionExpenseBaseCents(tx),
    0,
  );
  const allSelected = selectedIds.length === suggestion.transactionIds.length;

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set<string>() : new Set(suggestion.transactionIds));
  }

  async function handleDismiss() {
    if (pending) return;
    setPending(true);
    try {
      await dismiss.mutateAsync(suggestion.fingerprint);
      showToast(zh.projects.discoverDismissed);
      onClose();
    } catch {
      onClose();
    } finally {
      setPending(false);
    }
  }

  async function handleCreate() {
    if (pending) return;
    if (selectedIds.length === 0) {
      showToast(zh.projects.discoverNoSelection);
      return;
    }
    setPending(true);
    try {
      const id = await create.mutateAsync({
        name: name.trim() || suggestion.name,
        icon: suggestion.icon,
        color: suggestion.color,
        status: 'active',
        startDateKey: suggestion.startDateKey,
        endDateKey: suggestion.endDateKey,
        budgetCents: null,
      });
      await assign.mutateAsync({ txIds: selectedIds, projectId: id });
      showToast(zh.projects.discoverCreated);
      onClose();
    } catch (error) {
      showDialog(zh.common.error, error instanceof Error ? error.message : zh.projects.saveFailed);
    } finally {
      setPending(false);
    }
  }

  async function handleMerge(projectId: string) {
    if (pending || selectedIds.length === 0) return;
    setPending(true);
    try {
      await assign.mutateAsync({ txIds: selectedIds, projectId });
      showToast(zh.projects.discoverMerged(selectedIds.length));
      onClose();
    } catch (error) {
      showDialog(zh.common.error, error instanceof Error ? error.message : zh.projects.saveFailed);
    } finally {
      setPending(false);
    }
  }

  function handleRequestClose() {
    if (mergePicker) setMergePicker(false);
    else onClose();
  }

  return (
    <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={handleRequestClose}>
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
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              style={[styles.sheetTitle, { color: colors.text }]}
            >
              {mergePicker ? zh.projects.discoverMergeTitle : suggestion.name}
            </Text>
            <SheetHeaderIconButton icon="x" label={zh.common.close} onPress={onClose} />
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ padding: 16, paddingTop: 4 }}
          >
            {mergePicker ? (
              <>
                <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 8 }}>
                  {zh.projects.discoverSelected(selectedIds.length, suggestion.transactionIds.length)}
                </Text>
                {activeProjects.length === 0 ? (
                  <Text
                    style={{
                      color: colors.textSecondary,
                      textAlign: 'center',
                      paddingVertical: 24,
                    }}
                  >
                    {zh.projects.discoverMergeEmpty}
                  </Text>
                ) : (
                  activeProjects.map((project) => (
                    <Pressable
                      key={project.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${zh.projects.discoverMerge} ${project.name}`}
                      disabled={pending}
                      onPress={() => void handleMerge(project.id)}
                      style={({ pressed }) => [
                        styles.mergeRow,
                        {
                          borderColor: colors.border,
                          opacity: pressed || pending ? 0.6 : 1,
                        },
                      ]}
                    >
                      <IconBubble
                        name={resolveIconKey(project.icon, 'category')}
                        color={project.color}
                        size={32}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          numberOfLines={1}
                          style={{ color: colors.text, fontSize: 14, fontWeight: '500' }}
                        >
                          {project.name}
                        </Text>
                        <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                          {zh.projects.txCount(project.txCount)} ·{' '}
                          {formatCentsWithSymbol(project.expenseBaseCents)}
                        </Text>
                      </View>
                      <Icon name="chevron-right" size={16} color={colors.textSecondary} />
                    </Pressable>
                  ))
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={zh.common.cancel}
                  onPress={() => setMergePicker(false)}
                  style={[styles.secondaryBtn, { borderColor: colors.border, marginTop: 8 }]}
                >
                  <Text style={{ color: colors.text, fontSize: 14 }}>{zh.common.cancel}</Text>
                </Pressable>
              </>
            ) : (
              <ClusterTransactionList
                suggestion={suggestion}
                name={name}
                onNameChange={setName}
                selected={selected}
                onToggle={toggle}
                allSelected={allSelected}
                onToggleAll={toggleAll}
                selectedIdsCount={selectedIds.length}
                selectedTotal={selectedTotal}
                pending={pending}
                onOpenMerge={() => setMergePicker(true)}
                onCreate={handleCreate}
                onDismiss={handleDismiss}
                colors={colors}
              />
            )}
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function ClusterTransactionList({
  suggestion,
  name,
  onNameChange,
  selected,
  onToggle,
  allSelected,
  onToggleAll,
  selectedIdsCount,
  selectedTotal,
  pending,
  onOpenMerge,
  onCreate,
  onDismiss,
  colors,
}: {
  suggestion: ProjectClusterSuggestion;
  name: string;
  onNameChange: (value: string) => void;
  selected: Set<string>;
  onToggle: (id: string) => void;
  allSelected: boolean;
  onToggleAll: () => void;
  selectedIdsCount: number;
  selectedTotal: number;
  pending: boolean;
  onOpenMerge: () => void;
  onCreate: () => void;
  onDismiss: () => void;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  return (
    <>
      <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>
        {suggestion.summary}
      </Text>
      <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
        {zh.projects.discoverNameLabel}
      </Text>
      <SingleLineTextInput
        accessibilityLabel={zh.projects.discoverNameLabel}
        value={name}
        onChangeText={onNameChange}
        placeholder={suggestion.name}
        placeholderTextColor={colors.textSecondary}
        returnKeyType="done"
        style={[
          styles.input,
          {
            color: colors.text,
            backgroundColor: colors.background,
            borderColor: colors.border,
          },
        ]}
      />
      <View style={styles.listToolbar}>
        <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
          {zh.projects.discoverSelected(selectedIdsCount, suggestion.transactionIds.length)}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={onToggleAll}
          style={({ pressed }) => [
            { paddingVertical: 6, paddingHorizontal: 8, opacity: pressed ? 0.6 : 1 },
          ]}
        >
          <Text style={{ color: colors.primary, fontSize: 13, fontWeight: '600' }}>
            {allSelected ? zh.projects.selectNone : zh.projects.selectAll}
          </Text>
        </Pressable>
      </View>
      {suggestion.transactions.map((tx) => {
        const checked = selected.has(tx.id);
        const category = tx.parentCategoryName
          ? `${tx.parentCategoryName} › ${tx.categoryName ?? ''}`
          : (tx.categoryName ?? zh.common.empty);
        return (
          <Pressable
            key={tx.id}
            accessibilityRole="checkbox"
            accessibilityState={{ checked }}
            accessibilityLabel={tx.note || category}
            onPress={() => onToggle(tx.id)}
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
              <Text numberOfLines={1} style={{ color: colors.textSecondary, fontSize: 11 }}>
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
      <View style={{ alignItems: 'flex-end', marginTop: 8 }}>
        <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
          {zh.projects.discoverTotal(formatCentsWithSymbol(selectedTotal))}
        </Text>
      </View>
      <View style={{ marginTop: 12, gap: 8 }}>
        <ActionButton
          label={zh.projects.discoverCreate(selectedIdsCount)}
          icon="sparkles"
          disabled={selectedIdsCount === 0}
          pending={pending}
          onPress={onCreate}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={zh.projects.discoverMerge}
          disabled={pending || selectedIdsCount === 0}
          onPress={onOpenMerge}
          style={({ pressed }) => [
            styles.secondaryBtn,
            {
              borderColor: colors.border,
              opacity: pressed || selectedIdsCount === 0 ? 0.5 : 1,
            },
          ]}
        >
          <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>
            {zh.projects.discoverMerge}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={zh.projects.discoverDismiss}
          disabled={pending}
          onPress={onDismiss}
          style={({ pressed }) => [styles.dismissBtn, { opacity: pressed ? 0.5 : 1 }]}
        >
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
            {zh.projects.discoverDismiss}
          </Text>
        </Pressable>
      </View>
    </>
  );
}
function ProjectEditor({
  editing,
  onClose,
}: {
  editing: Project | null;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const create = useCreateProject();
  const update = useUpdateProject();
  const initial = useMemo(
    () => ({
      name: editing?.name ?? '',
      icon: resolveIconKey(editing?.icon, 'category') as IconName,
      color: editing?.color ?? COLOR_OPTIONS[0]!,
      status: (editing?.status ?? 'active') as ProjectStatus,
      startDateKey: editing?.startDateKey ?? '',
      endDateKey: editing?.endDateKey ?? '',
      budgetText:
        editing?.budgetCents != null
          ? formatCents(editing.budgetCents, { grouping: false })
          : '',
    }),
    [editing],
  );
  const [name, setName] = useState(initial.name);
  const [icon, setIcon] = useState<IconName>(initial.icon);
  const [color, setColor] = useState(initial.color);
  const [status, setStatus] = useState<ProjectStatus>(initial.status);
  const [startDateKey, setStartDateKey] = useState(initial.startDateKey);
  const [endDateKey, setEndDateKey] = useState(initial.endDateKey);
  const [budgetText, setBudgetText] = useState(initial.budgetText);
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState(false);
  const locked = useRef(false);
  const checkingDismiss = useRef(false);

  const firstIcons = CATEGORY_ICON_KEYS.slice(0, 12);
  const visibleIcons = expanded
    ? CATEGORY_ICON_KEYS
    : firstIcons.includes(icon)
      ? firstIcons
      : [...firstIcons.slice(0, 11), icon];

  const dirty =
    name !== initial.name ||
    icon !== initial.icon ||
    color !== initial.color ||
    status !== initial.status ||
    startDateKey !== initial.startDateKey ||
    endDateKey !== initial.endDateKey ||
    budgetText !== initial.budgetText;

  async function close() {
    if (locked.current || checkingDismiss.current) return;
    checkingDismiss.current = true;
    try {
      if (!dirty || (await confirmDiscard())) onClose();
    } finally {
      checkingDismiss.current = false;
    }
  }

  async function save() {
    if (locked.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      showDialog(zh.common.error, zh.projects.nameRequired);
      return;
    }
    let budgetCents: number | null = null;
    if (budgetText.trim().length > 0) {
      const parsed = parseMoneyToCents(budgetText.trim());
      if (parsed === null || parsed <= 0) {
        showDialog(zh.common.error, zh.projects.budgetInvalid);
        return;
      }
      budgetCents = parsed;
    }
    if (startDateKey && endDateKey && startDateKey > endDateKey) {
      showDialog(zh.common.error, zh.projects.dateRangeInvalid);
      return;
    }
    locked.current = true;
    setPending(true);
    try {
      const input = {
        name: trimmed,
        icon,
        color,
        status,
        startDateKey: startDateKey || null,
        endDateKey: endDateKey || null,
        budgetCents,
      };
      if (editing) await update.mutateAsync({ id: editing.id, input });
      else await create.mutateAsync(input);
      onClose();
    } catch (error) {
      showDialog(zh.common.error, error instanceof Error ? error.message : zh.projects.saveFailed);
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  return (
    <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={() => void close()}>
      <KeyboardAvoidingView
        style={styles.modalRoot}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel={zh.common.close}
          onPress={() => void close()}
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
              {editing ? zh.projects.edit : zh.projects.add}
            </Text>
            <SheetHeaderIconButton icon="x" label={zh.common.close} onPress={() => void close()} />
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ padding: 20, paddingTop: 4 }}
          >
            <View style={[styles.preview, { backgroundColor: colors.background }]}>
              <IconBubble name={icon} color={color} size={48} />
              <Text
                numberOfLines={2}
                style={{ fontSize: 18, fontWeight: '600', flex: 1, color: colors.text }}
              >
                {name.trim() || zh.projects.namePlaceholder}
              </Text>
            </View>

            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
              {formLabels.name}
            </Text>
            <SingleLineTextInput
              accessibilityLabel={formLabels.name}
              value={name}
              onChangeText={setName}
              placeholder={zh.projects.namePlaceholder}
              placeholderTextColor={colors.textSecondary}
              returnKeyType="done"
              onSubmitEditing={() => {
                if (name.trim()) void save();
              }}
              style={[
                styles.input,
                {
                  color: colors.text,
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                },
              ]}
            />

            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
              {zh.projects.status}
            </Text>
            <View style={styles.statusRow}>
              {(['active', 'completed'] as const).map((option) => {
                const active = status === option;
                return (
                  <Pressable
                    key={option}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    accessibilityLabel={
                      option === 'active'
                        ? zh.projects.statusActive
                        : zh.projects.statusCompleted
                    }
                    onPress={() => setStatus(option)}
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
                        fontSize: 14,
                        fontWeight: active ? '700' : '500',
                      }}
                    >
                      {option === 'active'
                        ? zh.projects.statusActive
                        : zh.projects.statusCompleted}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.dateRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
                  {zh.projects.startDate}
                </Text>
                <DatePickerField
                  value={startDateKey}
                  onPick={setStartDateKey}
                  placeholder={zh.projects.startDatePlaceholder}
                  clearable
                  onClear={() => setStartDateKey('')}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
                  {zh.projects.endDate}
                </Text>
                <DatePickerField
                  value={endDateKey}
                  onPick={setEndDateKey}
                  placeholder={zh.projects.endDatePlaceholder}
                  clearable
                  onClear={() => setEndDateKey('')}
                />
              </View>
            </View>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
              {zh.projects.budget}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ color: colors.textSecondary, fontSize: 16 }}>¥</Text>
              <SingleLineTextInput
                accessibilityLabel={zh.projects.budget}
                value={budgetText}
                onChangeText={setBudgetText}
                keyboardType="decimal-pad"
                placeholder={zh.projects.budgetPlaceholder}
                placeholderTextColor={colors.textSecondary}
                style={[
                  styles.input,
                  {
                    flex: 1,
                    color: colors.text,
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                  },
                ]}
              />
            </View>

            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
              {formLabels.icon}
            </Text>
            <View style={styles.grid}>
              {visibleIcons.map((option) => (
                <Pressable
                  key={option}
                  accessibilityRole="radio"
                  accessibilityLabel={option}
                  accessibilityState={{ checked: icon === option }}
                  onPress={() => setIcon(option)}
                  style={({ pressed }) => [
                    styles.option,
                    {
                      borderColor: icon === option ? colors.primary : colors.border,
                      backgroundColor:
                        icon === option ? withAlpha(colors.primary, 0.12) : colors.background,
                      opacity: pressed ? 0.6 : 1,
                    },
                  ]}
                >
                  <Icon name={option} size={22} color={colors.text} />
                </Pressable>
              ))}
            </View>
            {CATEGORY_ICON_KEYS.length > 12 && (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                onPress={() => setExpanded(!expanded)}
                style={({ pressed }) => [styles.expand, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                  {expanded ? formLabels.fewerIcons : formLabels.moreIcons}
                </Text>
                <View style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }}>
                  <Icon name="chevron-down" size={16} color={colors.textSecondary} />
                </View>
              </Pressable>
            )}

            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
              {formLabels.color}
            </Text>
            <View style={styles.grid}>
              {COLOR_OPTIONS.map((option) => (
                <Pressable
                  key={option}
                  accessibilityRole="radio"
                  accessibilityLabel={`${formLabels.color} ${option}`}
                  accessibilityState={{ checked: color === option }}
                  onPress={() => setColor(option)}
                  style={({ pressed }) => [
                    styles.option,
                    {
                      borderColor: color === option ? colors.text : colors.border,
                      opacity: pressed ? 0.6 : 1,
                    },
                  ]}
                >
                  <View
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 16,
                      backgroundColor: option,
                    }}
                  />
                  {color === option && (
                    <View style={[styles.checkBadge, { backgroundColor: colors.card }]}>
                      <Icon name="check" size={12} color={colors.text} />
                    </View>
                  )}
                </Pressable>
              ))}
            </View>
          </ScrollView>
          <View style={styles.sheetActions}>
            <ActionButton
              label={zh.common.save}
              disabled={!name.trim()}
              pending={pending}
              onPress={save}
            />
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    flexDirection: 'row',
    margin: 12,
    marginBottom: 0,
    borderRadius: 16,
    padding: 3,
    gap: 3,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 40,
    borderRadius: 9,
    paddingHorizontal: 4,
  },
  scrollContent: { padding: 12, paddingBottom: 24 },
  section: { borderRadius: 16, padding: 14, marginBottom: 12, gap: 6 },
  discoverHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  subText: { fontSize: 12, lineHeight: 18 },
  discoveryRow: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, marginTop: 6 },
  discoveryActions: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, alignSelf: 'flex-start' },
  textBtn: { minHeight: 40, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
  primarySmallBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  projectCard: { borderRadius: 16, marginBottom: 10, overflow: 'hidden' },
  projectTop: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  projectName: { fontSize: 16, fontWeight: '600' },
  projectTotal: { fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  track: { height: 5, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 5, borderRadius: 3 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  rowAction: {
    minWidth: 48,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  stateBlock: { alignItems: 'center', padding: 32, gap: 12 },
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
  fieldLabel: { fontSize: 13, fontWeight: '600', marginTop: 16, marginBottom: 8 },
  input: { minHeight: 50, borderRadius: 16, borderWidth: 1, paddingHorizontal: 14, fontSize: 16 },
  statusRow: { flexDirection: 'row', gap: 10 },
  statusOption: {
    flex: 1,
    minHeight: 46,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateRow: { flexDirection: 'row', gap: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  option: {
    width: 48,
    height: 48,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBadge: { position: 'absolute', right: 1, bottom: 1, borderRadius: 8, padding: 2 },
  expand: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  sheetActions: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
  listToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 4,
  },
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
  secondaryBtn: {
    minHeight: 48,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  dismissBtn: { minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  mergeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 8,
  },
  preview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderRadius: 20,
    marginBottom: 4,
  },
});
