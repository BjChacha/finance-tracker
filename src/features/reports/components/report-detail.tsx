import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, {
	useAnimatedStyle,
	useReducedMotion,
	useSharedValue,
	withDelay,
	withSpring,
} from "react-native-reanimated";
import { useRouter } from "expo-router";
import { Icon } from "@/components/Icon";
import { showDialog } from "@/components/dialog";
import { ChartStage } from "@/components/motion/chart-stage";
import { GeometricLoader } from "@/components/motion/geometric-loader";
import { GrowBar } from "@/components/motion/grow-bar";
import { RollingNumber } from "@/components/motion/rolling-number";
import { ScalePressable } from "@/components/motion/scale-pressable";
import { StaggerItem } from "@/components/motion/stagger-item";
import { Card, dashboardStyles } from "@/features/dashboard/components";
import { ParseError, type ParseFailure } from "@/features/llm/chat";
import { formatCostYuan } from "@/features/llm-usage/pricing";
import {
	ActivityRingsChart,
	CalendarHeat,
	CategoryTreemap,
	CompareBarChart,
	DialGaugeChart,
	DonutChart,
	ShareBarChart,
	TrendLineChart,
	WeekdayBars,
	type ActivityRing,
	type HeatDay,
	type LinePoint,
	type ShareBarChartItem,
} from "@/features/stats/charts";
import type { CategorySlice } from "@/features/stats/repository";
import { transactionParams } from "@/features/transactions/filters";
import { zh } from "@/i18n/zh";
import { dayjs, formatPeriodTitle, periodRange, todayKey } from "@/lib/date";
import { resolveIconKey } from "@/lib/iconResolvers";
import { formatCentsWithSymbol } from "@/lib/money";
import { motion, useTheme, withAlpha } from "@/theme";
import type { ReportAnalysis, ReportAnalysisItem } from "../analysis-contract";
import { EmptyPeriodError } from "../errors";
import {
	isBudgetPlan,
	nextPeriodKeyFor,
	resolveActionPlan,
	suggestionGoalId,
	type ResolvedActionPlan,
} from "../goal-plan";
import { useAdoptReportSuggestion, useGenerateReport, useReportGoals, useStoredReport } from "../hooks";
import { reportValueMeta, reportsText as copy } from "../labels";
import type { StoredReport } from "../repository";
import type { ReportSnapshot } from "../snapshot";

function failureLabel(failure: ParseFailure): string {
	switch (failure) {
		case "missing_key":
			return copy.missingKey;
		case "unauthorized":
			return copy.unauthorized;
		case "rate_limited":
			return copy.rateLimited;
		case "timeout":
			return copy.timeout;
		case "server":
			return copy.server;
		case "network":
			return copy.network;
		default:
			return copy.invalidResponse;
	}
}

function errorLabel(error: unknown): string {
	if (error instanceof EmptyPeriodError) return copy.emptyPeriod;
	if (error instanceof ParseError) return failureLabel(error.failure);
	return copy.failed;
}

const RING_FALLBACK_COLORS = (colors: ReturnType<typeof useTheme>["colors"]) => [
	colors.primary,
	colors.income,
	colors.transfer,
	colors.warning,
];

/* --------------------------------- 基础区块 --------------------------------- */

function SectionCard({
	title,
	subtitle,
	action,
	children,
}: {
	title: string;
	subtitle?: string;
	action?: ReactNode;
	children: ReactNode;
}) {
	const { colors } = useTheme();
	return (
		<View style={[styles.section, { backgroundColor: colors.card }]}>
			<View style={dashboardStyles.between}>
				<View style={styles.sectionTitleRow}>
					<View style={[styles.sectionTick, { backgroundColor: colors.primary }]} />
					<View style={{ flex: 1, gap: 2 }}>
						<Text
							accessibilityRole="header"
							style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}
						>
							{title}
						</Text>
						{subtitle ? (
							<Text style={{ color: colors.textSecondary, fontSize: 11, lineHeight: 16 }}>
								{subtitle}
							</Text>
						) : null}
					</View>
				</View>
				{action}
			</View>
			{children}
		</View>
	);
}

function SegmentedToggle({
	options,
	value,
	onChange,
}: {
	options: { id: string; label: string }[];
	value: string;
	onChange: (id: string) => void;
}) {
	const { colors } = useTheme();
	return (
		<View style={[styles.segmentTrack, { backgroundColor: colors.background }]}>
			{options.map((option) => {
				const active = option.id === value;
				return (
					<ScalePressable
						key={option.id}
						accessibilityRole="tab"
						accessibilityState={{ selected: active }}
						accessibilityLabel={option.label}
						onPress={() => onChange(option.id)}
						pressedScale={0.96}
						style={[
							styles.segmentItem,
							{ backgroundColor: active ? colors.primary : "transparent" },
						]}
					>
						<Text
							numberOfLines={1}
							style={{
								color: active ? colors.onPrimary : colors.textSecondary,
								fontSize: 11,
								fontWeight: active ? "600" : "400",
							}}
						>
							{option.label}
						</Text>
					</ScalePressable>
				);
			})}
		</View>
	);
}

/* --------------------------------- 情绪 / 主视觉 --------------------------------- */

function MoodSegment({
	index,
	filled,
	color,
	track,
}: {
	index: number;
	filled: boolean;
	color: string;
	track: string;
}) {
	const reducedMotion = useReducedMotion();
	const grow = useSharedValue(filled && !reducedMotion ? 0.25 : 1);

	useEffect(() => {
		if (!filled || reducedMotion) {
			grow.value = 1;
			return;
		}
		grow.value = 0.25;
		grow.value = withDelay(index * 55, withSpring(1, motion.spring.bouncy));
	}, [filled, index, reducedMotion, grow]);

	const animatedStyle = useAnimatedStyle(() => ({
		transform: [{ scaleX: grow.value }],
		opacity: filled ? 1 : 0.9,
	}));

	return (
		<Animated.View
			style={[
				styles.moodSegment,
				{ backgroundColor: filled ? color : track },
				animatedStyle,
			]}
		/>
	);
}

/** Five-step animated emotion bar + narrative. */
function MoodScale({ analysis }: { analysis: ReportAnalysis }) {
	const { colors } = useTheme();
	const { score, label, narrative } = analysis.mood;
	const safeScore = Math.min(5, Math.max(1, score));
	return (
		<View style={styles.moodCard}>
			<View style={dashboardStyles.between}>
				<Text style={{ color: colors.textSecondary, fontSize: 11 }}>
					{copy.moodTitle}
				</Text>
				<Text style={{ color: colors.textSecondary, fontSize: 11 }}>
					{safeScore}/5
				</Text>
			</View>
			<View style={styles.moodBars}>
				{Array.from({ length: 5 }, (_, index) => (
					<MoodSegment
						key={index}
						index={index}
						filled={index < safeScore}
						color={colors.primary}
						track={colors.rail}
					/>
				))}
			</View>
			<View style={styles.moodHeadline}>
				<Text style={{ color: colors.primary, fontSize: 20, fontWeight: "700" }}>
					{label}
				</Text>
				<Text style={{ color: colors.textSecondary, fontSize: 12 }}>
					{copy.moodScale[safeScore - 1] ?? ""}
				</Text>
			</View>
			<Text style={{ color: colors.text, fontSize: 13, lineHeight: 21 }}>
				{narrative}
			</Text>
		</View>
	);
}

function ChangePill({ pct }: { pct: number | null }) {
	const { colors } = useTheme();
	if (pct == null) {
		return (
			<Text style={{ color: colors.textSecondary, fontSize: 10 }}>—</Text>
		);
	}
	const rising = pct > 0;
	const flat = pct === 0;
	const color = flat ? colors.textSecondary : rising ? colors.expense : colors.income;
	const arrow = flat ? "→" : rising ? "↑" : "↓";
	return (
		<View style={[styles.changePill, { backgroundColor: withAlpha(color, 0.12) }]}>
			<Text style={{ color, fontSize: 10, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
				{arrow} {Math.abs(pct).toFixed(1)}%
			</Text>
		</View>
	);
}

function KpiCell({
	label,
	value,
	accent,
	hint,
	rollValue,
	rollFormatted,
}: {
	label: string;
	value?: string;
	accent?: string;
	hint?: ReactNode;
	rollValue?: number;
	rollFormatted?: string;
}) {
	const { colors } = useTheme();
	return (
		<View
			style={[
				styles.kpiCell,
				{ backgroundColor: colors.background, borderColor: colors.border },
			]}
		>
			<Text style={{ color: colors.textSecondary, fontSize: 10 }}>{label}</Text>
			{rollValue != null && rollFormatted ? (
				<RollingNumber
					value={rollValue}
					formatted={rollFormatted}
					fontSize={17}
					fontWeight="700"
					color={accent ?? colors.text}
					style={{ maxWidth: "100%" }}
				/>
			) : (
				<Text
					numberOfLines={1}
					adjustsFontSizeToFit
					style={{
						color: accent ?? colors.text,
						fontSize: 17,
						fontWeight: "700",
						fontVariant: ["tabular-nums"],
					}}
				>
					{value}
				</Text>
			)}
			{hint}
		</View>
	);
}

function EditorialHero({ report }: { report: StoredReport }) {
	const { colors } = useTheme();
	const { analysis, snapshot } = report;
	const { totals } = snapshot;
	const savings =
		totals.savingsRatePct != null ? `${totals.savingsRatePct}%` : "—";
	return (
		<View style={[styles.hero, { backgroundColor: colors.card }]}>
			<View style={dashboardStyles.between}>
				<View style={[styles.periodBadge, { backgroundColor: colors.background }]}>
					<Text style={{ color: colors.textSecondary, fontSize: 11, fontWeight: "600" }}>
						{formatPeriodTitle(report.period, report.periodKey)}
					</Text>
				</View>
				{snapshot.isPartial ? (
					<Text style={{ color: colors.textSecondary, fontSize: 10 }}>
						{copy.partial}
					</Text>
				) : null}
			</View>
			<Text style={{ color: colors.text, fontSize: 23, fontWeight: "700", lineHeight: 32 }}>
				{analysis.headline}
			</Text>
			<MoodScale analysis={analysis} />
			<View style={styles.kpiGrid}>
				<KpiCell
					label={copy.totalExpense}
					accent={colors.expense}
					rollValue={totals.expenseCents}
					rollFormatted={formatCentsWithSymbol(totals.expenseCents)}
					hint={
						<View style={styles.kpiHintRow}>
							<Text style={{ color: colors.textSecondary, fontSize: 10 }}>
								{copy.versusPrevious}
							</Text>
							<ChangePill pct={snapshot.comparison.expenseChangePct} />
						</View>
					}
				/>
				<KpiCell
					label={copy.totalIncome}
					value={formatCentsWithSymbol(totals.incomeCents)}
					accent={colors.income}
				/>
				<KpiCell label={copy.savingsRate} value={savings} />
				<KpiCell
					label={copy.dailyAverage}
					value={formatCentsWithSymbol(totals.dailyAverageCents)}
				/>
			</View>
		</View>
	);
}

/* --------------------------------- 上期目标复盘 --------------------------------- */

function goalRingValue(goal: ReportSnapshot["previousGoalsOutcome"][number]): {
	value: number;
	target: number;
	formatted: string;
	targetLabel: string;
} {
	const raw = goal.metric === "amount" ? goal.actualCents : goal.actualCount;
	if (goal.metric === "amount") {
		const target =
			goal.targetCents ?? goal.baselineCents ?? Math.max(goal.actualCents, 1);
		return {
			value: goal.achieved ? target : raw,
			target,
			formatted: formatCentsWithSymbol(goal.actualCents),
			targetLabel:
				goal.targetCents != null
					? `${copy.goalTarget} ${formatCentsWithSymbol(goal.targetCents)}`
					: `${copy.goalTarget} ${formatCentsWithSymbol(target)}`,
		};
	}
	const target = goal.targetCount ?? Math.max(goal.actualCount, 1);
	return {
		value: goal.achieved ? target : raw,
		target,
		formatted: copy.goalCountUnit(goal.actualCount),
		targetLabel: `${copy.goalTarget} ${copy.goalCountUnit(target)}`,
	};
}

function GoalsReviewCard({ snapshot }: { snapshot: ReportSnapshot }) {
	const { colors } = useTheme();
	const outcomes = snapshot.previousGoalsOutcome;
	if (outcomes.length === 0) return null;
	const achievedCount = outcomes.filter((goal) => goal.achieved).length;
	const ringColors = RING_FALLBACK_COLORS(colors);
	const rings: ActivityRing[] = outcomes.slice(0, 4).map((goal, index) => {
		const category = snapshot.categories.find((row) => row.id === goal.categoryId);
		const ring = goalRingValue(goal);
		return {
			id: goal.id,
			label: goal.title,
			value: ring.value,
			target: ring.target,
			color: category?.color ?? ringColors[index % ringColors.length]!,
			formatted: ring.formatted,
			targetLabel: ring.targetLabel,
		};
	});
	return (
		<SectionCard title={copy.goalsReviewTitle}>
			<ActivityRingsChart
				rings={rings}
				size={156}
				centerLabel={copy.goalRingsCenter}
				centerFormatted={`${achievedCount}/${outcomes.length}`}
				centerValue={achievedCount}
			/>
			<View style={{ gap: 10 }}>
				{outcomes.map((goal, index) => {
					const category = snapshot.categories.find((row) => row.id === goal.categoryId);
					const color = category?.color ?? ringColors[index % ringColors.length]!;
					const tone = goal.achieved ? colors.income : colors.warning;
					const targetText =
						goal.metric === "amount"
							? goal.targetCents != null
								? formatCentsWithSymbol(goal.targetCents)
								: goal.baselineCents != null
									? formatCentsWithSymbol(goal.baselineCents)
									: "—"
							: goal.targetCount != null
								? copy.goalCountUnit(goal.targetCount)
								: "—";
					const actualText =
						goal.metric === "amount"
							? formatCentsWithSymbol(goal.actualCents)
							: copy.goalCountUnit(goal.actualCount);
					return (
						<StaggerItem key={goal.id} index={index} stagger={45} maxDelay={180}>
							<View style={[styles.goalRow, { backgroundColor: colors.background }]}>
								<View style={[styles.goalDot, { backgroundColor: color }]} />
								<View style={{ flex: 1, gap: 3 }}>
									<View style={dashboardStyles.between}>
										<Text
											numberOfLines={1}
											style={{ color: colors.text, fontSize: 13, fontWeight: "600", flex: 1 }}
										>
											{goal.title}
										</Text>
										<View
											style={[
												styles.goalBadge,
												{ backgroundColor: withAlpha(tone, 0.14) },
											]}
										>
											<Text style={{ color: tone, fontSize: 10, fontWeight: "600" }}>
												{goal.achieved ? copy.goalAchieved : copy.goalMissed}
											</Text>
										</View>
									</View>
									<Text style={{ color: colors.textSecondary, fontSize: 11 }}>
										{goal.categoryName ?? copy.goalTotalScope} · {copy.goalActual} {actualText} ·{" "}
										{copy.goalTarget} {targetText}
										{goal.savedCents > 0
											? ` · ${copy.goalSaved} ${formatCentsWithSymbol(goal.savedCents)}`
											: ""}
									</Text>
								</View>
							</View>
						</StaggerItem>
					);
				})}
			</View>
		</SectionCard>
	);
}

/* --------------------------------- 收支节奏与对比 --------------------------------- */

function TrendDirectionCard({ report }: { report: StoredReport }) {
	const { colors } = useTheme();
	const { snapshot } = report;
	const [monthView, setMonthView] = useState<"curve" | "calendar">("curve");
	const isMonth = snapshot.period === "month";
	const canCalendar = isMonth && snapshot.dailyExpenses.length > 0;

	if (snapshot.period === "year") {
		const compareData = snapshot.incomeSeries.length
			? snapshot.incomeSeries.map((row) => ({
					label: row.label,
					income: row.incomeCents,
					expense: row.expenseCents,
				}))
			: snapshot.series.map((row) => ({
					label: row.label,
					income: 0,
					expense: row.expenseCents,
				}));
		return (
			<View style={{ gap: 14 }}>
				<CompareBarChart
					data={compareData}
					incomeLabel={copy.compareIncome}
					expenseLabel={copy.compareExpense}
					height={190}
					dimLast={snapshot.isPartial}
				/>
			</View>
		);
	}

	const points: LinePoint[] = snapshot.series.map((row) => ({
		label: row.label,
		detailLabel: row.label,
		primary: row.expenseCents,
	}));
	const ghostValues = snapshot.series.map(
		(_, index) => snapshot.previousSeries[index]?.expenseCents ?? 0,
	);
	const hasGhost = ghostValues.some((value) => value > 0);
	const calendarCells: HeatDay[] = snapshot.dailyExpenses.map((row) => ({
		dateKey: row.dateKey,
		expense: row.totalCents,
		income: 0,
	}));

	return (
		<View style={{ gap: 12 }}>
			<View style={dashboardStyles.between}>
				<Text style={{ color: colors.textSecondary, fontSize: 11 }}>
					{snapshot.periodLabel}
				</Text>
				{canCalendar ? (
					<SegmentedToggle
						options={[
							{ id: "curve", label: copy.trendTabCurve },
							{ id: "calendar", label: copy.trendTabCalendar },
						]}
						value={monthView}
						onChange={(id) => setMonthView(id as "curve" | "calendar")}
					/>
				) : null}
			</View>
			{isMonth && monthView === "calendar" && canCalendar ? (
				<ChartStage variant="fade">
					<CalendarHeat monthKey={snapshot.periodKey} cells={calendarCells} />
				</ChartStage>
			) : (
				<TrendLineChart
					points={points}
					primaryColor={colors.primary}
					primaryLabel={copy.trendPrimary}
					fillPrimary
					height={190}
					ghost={
						hasGhost
							? { values: ghostValues, color: colors.textSecondary }
							: undefined
					}
				/>
			)}
		</View>
	);
}

function BudgetDialSection({ snapshot }: { snapshot: ReportSnapshot }) {
	const { colors } = useTheme();
	const budget = snapshot.budgetExecution;
	const hasTotal = budget.totalBudgetCents > 0;
	if (!hasTotal && budget.categories.length === 0) return null;
	const spent = budget.totalSpentCents;
	const remaining = Math.max(0, budget.totalBudgetCents - spent);
	const max = Math.max(100, Math.ceil(budget.totalPct / 20) * 20);
	return (
		<View style={{ gap: 12 }}>
			{hasTotal ? (
				<DialGaugeChart
					value={budget.totalPct}
					min={0}
					max={max}
					warningAt={80}
					dangerAt={100}
					target={100}
					label={copy.budgetGaugeLabel}
					formatted={`${Math.round(budget.totalPct)}%`}
					hint={`${formatCentsWithSymbol(budget.totalBudgetCents)} · ${copy.budgetRemaining} ${formatCentsWithSymbol(remaining)}`}
					height={190}
				/>
			) : null}
			{budget.categories.length > 0 ? (
				<View style={{ gap: 8 }}>
					{budget.categories.slice(0, 4).map((row, index) => (
						<StaggerItem key={row.categoryId} index={index} stagger={40} maxDelay={160}>
							<View style={{ gap: 4 }}>
								<View style={dashboardStyles.between}>
									<Text style={{ color: colors.text, fontSize: 12 }}>{row.name}</Text>
									<Text
										style={{
											color: row.pct > 100 ? colors.expense : colors.textSecondary,
											fontSize: 11,
											fontVariant: ["tabular-nums"],
										}}
									>
										{formatCentsWithSymbol(row.spentCents)} /{" "}
										{formatCentsWithSymbol(row.budgetCents)} · {Math.round(row.pct)}%
									</Text>
								</View>
								<GrowBar
									percent={Math.min(100, row.pct)}
									color={row.pct > 100 ? colors.expense : row.color}
									height={4}
									minPercent={row.pct > 0 ? 2 : 0}
									trackColor={colors.rail}
								/>
							</View>
						</StaggerItem>
					))}
				</View>
			) : null}
		</View>
	);
}

/* --------------------------------- 支出结构透视 --------------------------------- */

function StructureCard({
	snapshot,
	onOpenCategory,
}: {
	snapshot: ReportSnapshot;
	onOpenCategory: (categoryId: string, name: string) => void;
}) {
	const { colors } = useTheme();
	const [view, setView] = useState<"donut" | "treemap">("donut");
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const categories = snapshot.categories;
	const shareItems: ShareBarChartItem[] = useMemo(
		() =>
			categories.map((row) => ({
				id: row.id,
				label: row.name,
				value: row.totalCents,
				color: row.color,
			})),
		[categories],
	);
	const donutData = useMemo(
		() =>
			categories.map((row) => ({
				id: row.id,
				label: row.name,
				value: row.totalCents,
				color: row.color,
				pct: row.pct,
			})),
		[categories],
	);
	const treemapItems: CategorySlice[] = useMemo(
		() =>
			categories.map((row) => ({
				categoryId: row.id,
				name: row.name,
				icon: row.icon,
				color: row.color,
				total: row.totalCents,
				pct: row.pct,
			})),
		[categories],
	);
	const selected = categories.find((row) => row.id === selectedId) ?? null;
	const isRealCategory =
		selected != null && selected.id !== "__other__" && !selected.id.startsWith("__");
	const open = (categoryId: string) => {
		const category = categories.find((row) => row.id === categoryId);
		if (!category || category.id === "__other__") return;
		onOpenCategory(category.id, category.name);
	};
	return (
		<SectionCard
			title={copy.structureTitle}
			action={
				<SegmentedToggle
					options={[
						{ id: "donut", label: copy.structureDonut },
						{ id: "treemap", label: copy.structureTreemap },
					]}
					value={view}
					onChange={(id) => setView(id as "donut" | "treemap")}
				/>
			}
		>
			<ShareBarChart
				items={shareItems}
				selectedId={selectedId}
				onSelect={setSelectedId}
				showList
				height={14}
			/>
			{view === "donut" ? (
				<DonutChart
					data={donutData}
					centerLabel={copy.structureCenter}
					selectedId={selectedId}
					onSelect={setSelectedId}
					onDetails={(id) => open(id)}
				/>
			) : (
				<CategoryTreemap
					items={treemapItems}
					selectedId={selectedId}
					onSelect={setSelectedId}
					onPress={(item) => {
						if (item.categoryId === "__other__") return;
						open(item.categoryId);
					}}
					onShowAll={() => setView("donut")}
				/>
			)}
			{selected ? (
				<View style={dashboardStyles.between}>
					<Text style={{ color: colors.textSecondary, fontSize: 11, flex: 1 }}>
						{isRealCategory ? copy.structureSelectedHint : copy.structureDrillHint}
					</Text>
					{isRealCategory ? (
						<ScalePressable
							accessibilityRole="button"
							accessibilityLabel={`${copy.historyOpen} ${selected.name}`}
							onPress={() => open(selected.id)}
							pressedScale={0.96}
							style={[styles.detailLink, { backgroundColor: withAlpha(colors.primary, 0.12) }]}
						>
							<Text style={{ color: colors.primary, fontSize: 11, fontWeight: "600" }}>
								{copy.historyOpen} {selected.name}
							</Text>
							<Icon name="chevron-right" size={12} color={colors.primary} />
						</ScalePressable>
					) : null}
				</View>
			) : (
				<Text style={{ color: colors.textSecondary, fontSize: 11 }}>
					{copy.structureDrillHint}
				</Text>
			)}
		</SectionCard>
	);
}

/* --------------------------------- 消费习惯指纹 --------------------------------- */

function HabitCard({ snapshot }: { snapshot: ReportSnapshot }) {
	const { colors } = useTheme();
	const recurring = snapshot.recurringBreakdown;
	const weekdayTotal = snapshot.weekdaySeries.reduce((sum, row) => sum + row.totalCents, 0);
	const splitItems: ShareBarChartItem[] = [
		{
			id: "recurring",
			label: copy.habitFixed,
			value: recurring.recurringCents,
			color: colors.primary,
		},
		{
			id: "discretionary",
			label: copy.habitDiscretionary,
			value: recurring.discretionaryCents,
			color: colors.transfer,
		},
	];
	const bucketItems: ShareBarChartItem[] = snapshot.amountBuckets.map((bucket, index) => ({
		id: `${bucket.label}-${index}`,
		label: bucket.label,
		value: bucket.totalCents,
		color: [colors.primary, colors.income, colors.transfer, colors.warning][index % 4]!,
	}));
	const hasWeekday = snapshot.weekdaySeries.some((row) => row.totalCents > 0);
	const hasBuckets = bucketItems.some((item) => item.value > 0);
	const hasRecurring = recurring.recurringCents + recurring.discretionaryCents > 0;
	if (!hasWeekday && !hasBuckets && !hasRecurring) return null;
	return (
		<SectionCard title={copy.habitTitle}>
			{hasWeekday ? (
				<View style={{ gap: 8 }}>
					<View style={dashboardStyles.between}>
						<Text style={{ color: colors.textSecondary, fontSize: 11 }}>
							{copy.habitWeekday}
						</Text>
						{weekdayTotal > 0 ? (
							<Text style={{ color: colors.textSecondary, fontSize: 11 }}>
								{copy.habitWeekday2} {snapshot.weekdayPattern.weekdayPct}% ·{" "}
								{copy.habitWeekend} {snapshot.weekdayPattern.weekendPct}%
							</Text>
						) : null}
					</View>
					<WeekdayBars
						data={snapshot.weekdaySeries.map((row) => ({
							label: row.label,
							value: row.totalCents,
						}))}
						height={160}
						reference={{
							value: snapshot.totals.dailyAverageCents,
							label: copy.habitWeekdayAverage,
						}}
					/>
				</View>
			) : null}
			{hasBuckets ? (
				<View style={{ gap: 8 }}>
					<Text style={{ color: colors.textSecondary, fontSize: 11 }}>
						{copy.habitBucket}
					</Text>
					<ShareBarChart
						items={bucketItems}
						showList
						height={12}
					/>
				</View>
			) : null}
			{hasRecurring ? (
				<View style={{ gap: 8 }}>
					<View style={dashboardStyles.between}>
						<Text style={{ color: colors.textSecondary, fontSize: 11 }}>
							{copy.habitFixed} · {copy.habitDiscretionary}
						</Text>
						<Text style={{ color: colors.textSecondary, fontSize: 11 }}>
							{copy.habitFixedMeta(recurring.recurringCount)}
						</Text>
					</View>
					<ShareBarChart items={splitItems} showList height={12} />
				</View>
			) : null}
		</SectionCard>
	);
}

/* --------------------------------- 洞察 / 看点 --------------------------------- */

/** Two-column "原来如此" metrics; the value string is model text, never parsed for layout. */
function DataPointGrid({ points }: { points: ReportAnalysis["dataPoints"] }) {
	const { colors } = useTheme();
	return (
		<View style={styles.grid}>
			{points.map((point, index) => (
				<StaggerItem key={`${point.label}-${index}`} index={index} stagger={40} maxDelay={160} style={styles.gridItem}>
					<View
						style={[
							styles.gridCell,
							{ backgroundColor: colors.background, borderColor: colors.border },
						]}
					>
						<Text style={{ color: colors.textSecondary, fontSize: 10 }}>{point.label}</Text>
						<Text
							numberOfLines={1}
							adjustsFontSizeToFit
							style={{
								color: colors.text,
								fontSize: 18,
								fontWeight: "700",
								fontVariant: ["tabular-nums"],
							}}
						>
							{point.value}
						</Text>
						<Text style={{ color: colors.textSecondary, fontSize: 11, lineHeight: 16 }}>
							{point.note}
						</Text>
					</View>
				</StaggerItem>
			))}
		</View>
	);
}

/** One insight = one category: the value it reflects plus the emotion it brings,
 * matched back to the snapshot so it keeps the user's own colors/icons. */
function InsightList({
	insights,
	categories,
	onOpenCategory,
}: {
	insights: ReportAnalysis["insights"];
	categories: ReportSnapshot["categories"];
	onOpenCategory: (categoryId: string, name: string) => void;
}) {
	const { colors } = useTheme();
	return (
		<View style={{ gap: 10 }}>
			{insights.map((insight, index) => {
				const category = categories.find((row) => row.name === insight.category);
				const color = category?.color ?? colors.primary;
				const icon = resolveIconKey(category?.icon ?? "package", "category");
				const meta = reportValueMeta[insight.valueId];
				const toneColor = colors[meta.tone];
				const tappable =
					category != null && category.id !== "__other__" && !category.id.startsWith("__");
				const row = (
					<View style={[styles.storyRow, { backgroundColor: colors.background }]}>
						<View style={[styles.storyIcon, { backgroundColor: withAlpha(color, 0.14) }]}>
							<Icon name={icon} size={16} color={color} />
						</View>
						<View style={{ flex: 1, gap: 6 }}>
							<View style={dashboardStyles.between}>
								<View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
									<Text
										numberOfLines={1}
										style={{ color: colors.text, fontSize: 13, fontWeight: "600", flexShrink: 1 }}
									>
										{insight.category}
									</Text>
									<View
										style={[
											styles.valuePill,
											{ backgroundColor: withAlpha(toneColor, 0.12) },
										]}
									>
										<Icon
											name={resolveIconKey(meta.icon, "category")}
											size={11}
											color={toneColor}
										/>
										<Text style={{ color: toneColor, fontSize: 10, fontWeight: "600" }}>
											{meta.label}
										</Text>
									</View>
								</View>
								<Text style={{ color, fontSize: 11, fontWeight: "600" }}>
									{insight.emotion}
								</Text>
							</View>
							{category ? (
								<View style={{ gap: 3 }}>
									<GrowBar
										percent={category.pct}
										color={color}
										height={3}
										minPercent={category.pct > 0 ? 2 : 0}
										trackColor={withAlpha(color, 0.12)}
									/>
									<View style={dashboardStyles.between}>
										<Text
											style={{
												color: colors.textSecondary,
												fontSize: 11,
												fontVariant: ["tabular-nums"],
											}}
										>
											{formatCentsWithSymbol(category.totalCents)} · {category.pct}%
										</Text>
										{tappable ? (
											<Icon name="chevron-right" size={12} color={colors.textSecondary} />
										) : null}
									</View>
								</View>
							) : null}
							<Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 19 }}>
								{insight.narrative}
							</Text>
						</View>
					</View>
				);
				return tappable ? (
					<ScalePressable
						key={`${insight.category}-${index}`}
						accessibilityRole="button"
						accessibilityLabel={`${insight.category} ${copy.historyOpen}`}
						onPress={() => onOpenCategory(category.id, category.name)}
						pressedScale={0.985}
					>
						{row}
					</ScalePressable>
				) : (
					<View key={`${insight.category}-${index}`}>{row}</View>
				);
			})}
		</View>
	);
}

/* --------------------------------- 建议采纳 --------------------------------- */

function planTargetLabel(
	plan: ResolvedActionPlan,
	suggestion: ReportAnalysisItem,
): string {
	if (plan.kind === "set_total_budget") return copy.goalTotalScope;
	return plan.categoryName ?? suggestion.title;
}

function SuggestionList({
	snapshot,
	suggestions,
}: {
	snapshot: ReportSnapshot;
	suggestions: ReportAnalysis["suggestions"];
}) {
	const { colors } = useTheme();
	const goals = useReportGoals();
	const adopt = useAdoptReportSuggestion();
	const [pendingId, setPendingId] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [messages, setMessages] = useState<Record<string, string>>({});
	const goalById = useMemo(() => {
		const map = new Map<string, NonNullable<typeof goals.data>[number]>();
		for (const goal of goals.data ?? []) map.set(goal.id, goal);
		return map;
	}, [goals.data]);

	const confirm = async (goalId: string, suggestion: ReportAnalysisItem) => {
		setBusyId(goalId);
		try {
			const result = await adopt.mutateAsync({ snapshot, suggestion });
			setPendingId(null);
			if (result.budgetError) {
				setMessages((current) => ({
					...current,
					[goalId]: copy.adoptBudgetFailed(result.budgetError!),
				}));
			} else {
				setMessages((current) => {
					const next = { ...current };
					delete next[goalId];
					return next;
				});
			}
		} catch (error) {
			setMessages((current) => ({
				...current,
				[goalId]:
					error instanceof Error ? error.message : copy.failed,
			}));
		} finally {
			setBusyId(null);
		}
	};

	return (
		<View style={{ gap: 10 }}>
			{suggestions.map((item, index) => {
				const plan = resolveActionPlan(snapshot, item);
				const goalId = suggestionGoalId(snapshot, item);
				const existing = goalById.get(goalId);
				const budget = isBudgetPlan(plan);
				const adoptedLabel =
					budget && existing?.budgetId ? copy.adoptedBudget : copy.adoptedTrack;
				const pending = pendingId === goalId;
				const targetLabel = planTargetLabel(plan, item);
				const amount = plan.targetCents != null ? formatCentsWithSymbol(plan.targetCents) : "";
				const nextLabel = formatPeriodTitle(
					snapshot.period,
					nextPeriodKeyFor(snapshot.period, snapshot.periodKey),
				);
				return (
					<StaggerItem key={`${item.title}-${index}`} index={index} stagger={50} maxDelay={200}>
						<View style={[styles.suggestion, { backgroundColor: colors.background }]}>
							<View style={styles.suggestionHead}>
								<View style={[styles.suggestionIndex, { backgroundColor: colors.primary }]}>
									<Text style={{ color: colors.onPrimary, fontSize: 12, fontWeight: "700" }}>
										{index + 1}
									</Text>
								</View>
								<View style={{ flex: 1, gap: 4 }}>
									<Text style={{ color: colors.text, fontSize: 14, fontWeight: "600" }}>
										{item.title}
									</Text>
									<Text style={{ color: colors.text, fontSize: 12, lineHeight: 19 }}>
										{item.action}
									</Text>
									<View style={styles.suggestionMeta}>
										<Text style={{ color: colors.primary, fontSize: 11 }}>
											{copy.targetLabel}：{item.target}
										</Text>
										<Text style={{ color: colors.income, fontSize: 11 }}>
											{copy.impactLabel}：{item.impact}
										</Text>
									</View>
								</View>
							</View>
							{existing ? (
								<View
									style={[
										styles.adoptedBadge,
										{ backgroundColor: withAlpha(colors.income, 0.14) },
									]}
								>
									<Icon name="check" size={13} color={colors.income} />
									<Text style={{ color: colors.income, fontSize: 11, fontWeight: "600" }}>
										{adoptedLabel} · {copy.adoptNextHint(nextLabel)}
									</Text>
								</View>
							) : pending ? (
								<View style={[styles.confirmBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
									<Text style={{ color: colors.text, fontSize: 12, fontWeight: "600" }}>
										{budget ? copy.adoptConfirmBudgetTitle : copy.adoptConfirmTrackTitle}
									</Text>
									<Text style={{ color: colors.textSecondary, fontSize: 11, lineHeight: 17 }}>
										{budget
											? copy.adoptConfirmBudgetBody(targetLabel, amount)
											: copy.adoptConfirmTrackBody(targetLabel)}
									</Text>
									<View style={styles.confirmActions}>
										<Pressable
											accessibilityRole="button"
											accessibilityLabel={copy.adoptConfirmCancel}
											onPress={() => setPendingId(null)}
											style={[styles.confirmSecondary, { borderColor: colors.border }]}
										>
											<Text style={{ color: colors.textSecondary, fontSize: 12 }}>
												{copy.adoptConfirmCancel}
											</Text>
										</Pressable>
										<Pressable
											accessibilityRole="button"
											accessibilityLabel={
												budget ? copy.adoptConfirmBudgetAction : copy.adoptConfirmTrackAction
											}
											disabled={busyId === goalId}
											onPress={() => void confirm(goalId, item)}
											style={[
												styles.confirmPrimary,
												{
													backgroundColor: colors.primary,
													opacity: busyId === goalId ? 0.6 : 1,
												},
											]}
										>
											<Text style={{ color: colors.onPrimary, fontSize: 12, fontWeight: "700" }}>
												{busyId === goalId
													? copy.adopting
													: budget
														? copy.adoptConfirmBudgetAction
														: copy.adoptConfirmTrackAction}
											</Text>
										</Pressable>
									</View>
								</View>
							) : (
								<ScalePressable
										accessibilityRole="button"
										accessibilityLabel={budget ? copy.adoptBudget : copy.adoptTrack}
										onPress={() => setPendingId(goalId)}
										pressedScale={0.97}
										style={[
											styles.adoptButton,
											{
												backgroundColor: budget
													? colors.primary
													: withAlpha(colors.primary, 0.12),
											},
										]}
									>
										<Icon
											name={budget ? "target" : "circle-check-big"}
											size={14}
											color={budget ? colors.onPrimary : colors.primary}
										/>
										<Text
											style={{
												color: budget ? colors.onPrimary : colors.primary,
												fontSize: 12,
												fontWeight: "700",
											}}
										>
											{budget ? copy.adoptBudget : copy.adoptTrack}
									</Text>
								</ScalePressable>
							)}
							{messages[goalId] ? (
								<Text style={{ color: colors.warning, fontSize: 11, lineHeight: 16 }}>
									{messages[goalId]}
								</Text>
							) : null}
						</View>
					</StaggerItem>
				);
			})}
		</View>
	);
}

/* --------------------------------- 主组件 --------------------------------- */

/** Pure renderer for one stored report; screens own data loading and regeneration. */
export function ReportDetail({
	report,
	onRegenerate,
	regenerating,
	loaderPaused = false,
}: {
	report: StoredReport;
	onRegenerate?: () => void;
	regenerating?: boolean;
	loaderPaused?: boolean;
}) {
	const { colors } = useTheme();
	const router = useRouter();
	const { analysis, snapshot } = report;

	const drillRange = useMemo(() => {
		const [start, fullEnd] = periodRange(report.period, report.periodKey);
		const today = todayKey();
		return { start, end: fullEnd > today ? today : fullEnd };
	}, [report.period, report.periodKey]);

	const openCategory = (categoryId: string, name: string) => {
		router.push({
			pathname: "/transactions",
			params: transactionParams(
				{
					range: drillRange,
					type: "expense",
					categoryId,
					includeChildren: true,
				},
				name,
			),
		});
	};

	const hasGoals = snapshot.previousGoalsOutcome.length > 0;

	return (
		<View style={{ gap: 16 }}>
			<EditorialHero report={report} />

			{hasGoals ? (
				<GoalsReviewCard snapshot={snapshot} />
			) : null}
			{hasGoals && analysis.goalReview ? (
				<View
					style={[
						styles.goalReviewNote,
						{ backgroundColor: withAlpha(colors.primary, 0.1) },
					]}
				>
					<Icon name="sparkles" size={14} color={colors.primary} />
					<Text style={{ color: colors.text, fontSize: 12, lineHeight: 19, flex: 1 }}>
						{analysis.goalReview}
					</Text>
				</View>
			) : null}

			<SectionCard title={copy.trendTitle}>
				<TrendDirectionCard report={report} />
				<BudgetDialSection snapshot={snapshot} />
			</SectionCard>

			<StructureCard snapshot={snapshot} onOpenCategory={openCategory} />

			<HabitCard snapshot={snapshot} />

			<SectionCard title={copy.dataTitle}>
				<DataPointGrid points={analysis.dataPoints} />
			</SectionCard>

			<SectionCard title={copy.insightsTitle}>
				<InsightList
					insights={analysis.insights}
					categories={snapshot.categories}
					onOpenCategory={openCategory}
				/>
			</SectionCard>

			<SectionCard title={copy.suggestionsTitle}>
				<SuggestionList snapshot={snapshot} suggestions={analysis.suggestions} />
				{analysis.savingPotentialYuan > 0 && (
					<View style={[styles.saving, { backgroundColor: withAlpha(colors.income, 0.12) }]}>
						<Text style={{ color: colors.income, fontSize: 12 }}>
							{copy.savingPotential}
						</Text>
						<Text style={{ color: colors.income, fontSize: 18, fontWeight: "700" }}>
							¥{Math.round(analysis.savingPotentialYuan)}
						</Text>
					</View>
				)}
			</SectionCard>

			<View style={{ gap: 4 }}>
				<Text style={{ color: colors.textSecondary, fontSize: 11 }}>
					{copy.generatedAt} {dayjs(report.generatedAt).format("YYYY-MM-DD HH:mm")} ·{" "}
					{copy.costLabel} {formatCostYuan(report.costMicros)}
				</Text>
				<Text style={{ color: colors.textSecondary, fontSize: 11, lineHeight: 17 }}>
					{copy.privacy}
				</Text>
			</View>

			{onRegenerate &&
				(regenerating ? (
					<View style={styles.inline}>
						<GeometricLoader variant="paper-fold" size={28} paused={loaderPaused} />
						<Text style={{ color: colors.textSecondary, fontSize: 12 }}>
							{copy.generating}
						</Text>
					</View>
				) : (
					<View style={{ gap: 6 }}>
						<Pressable
							accessibilityRole="button"
							accessibilityLabel={copy.regenerate}
							accessibilityHint={copy.regenerateHint}
							onPress={onRegenerate}
							style={({ pressed }) => [
								styles.regenerate,
								{ borderColor: colors.border, opacity: pressed ? 0.6 : 1 },
							]}
						>
							<Icon name="rotate-ccw" size={14} color={colors.textSecondary} />
							<Text style={{ color: colors.text, fontSize: 13 }}>{copy.regenerate}</Text>
						</Pressable>
						<Text style={{ color: colors.textSecondary, fontSize: 11, lineHeight: 16 }}>
							{copy.regenerateHint}
						</Text>
					</View>
				))}
		</View>
	);
}

/**
 * Loads the persisted report for a fixed period. Viewing never regenerates: the stored row is the
 * source of truth, and regeneration stays an explicit, billed action.
 */
export function ReportDetailScreen({
	period,
	periodKey,
	loaderPaused = false,
}: {
	period: StoredReport["period"];
	periodKey: string;
	loaderPaused?: boolean;
}) {
	const stored = useStoredReport({ period, key: periodKey });
	const generate = useGenerateReport();
	const { colors } = useTheme();
	const regenerating =
		generate.isPending &&
		generate.variables?.period === period &&
		generate.variables.key === periodKey;

	const requestRegenerate = () =>
		showDialog(copy.regenerate, copy.regenerateHint, [
			{ text: zh.common.cancel, style: "cancel" },
			{
				text: copy.regenerateConfirm,
				onPress: () => generate.mutate({ period, key: periodKey }),
			},
		]);

	if (stored.isPending) {
		return (
			<View style={styles.stateBlock}>
				<ActivityIndicator color={colors.primary} />
			</View>
		);
	}
	if (stored.data) {
		return (
			<ScrollView
				style={{ backgroundColor: colors.background }}
				contentContainerStyle={[dashboardStyles.content, { paddingBottom: 40 }]}
			>
				<ReportDetail
					report={stored.data}
					regenerating={regenerating}
					loaderPaused={loaderPaused}
					onRegenerate={requestRegenerate}
				/>
			</ScrollView>
		);
	}
	return (
		<ScrollView
			style={{ backgroundColor: colors.background }}
			contentContainerStyle={[dashboardStyles.content, { paddingBottom: 40 }]}
		>
			<Card title={formatPeriodTitle(period, periodKey)}>
				<Text style={{ color: colors.text, fontSize: 14, fontWeight: "600" }}>
					{copy.pendingTitle}
				</Text>
				<Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 19 }}>
					{copy.pendingBody}
				</Text>
				{generate.isError && (
					<Text style={{ color: colors.expense, fontSize: 12 }}>
						{errorLabel(generate.error)}
					</Text>
				)}
				{regenerating ? (
					<View style={styles.inline}>
						<GeometricLoader variant="paper-fold" size={28} paused={loaderPaused} />
						<Text style={{ color: colors.textSecondary, fontSize: 12 }}>
							{copy.generating}
						</Text>
					</View>
				) : (
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={copy.generate}
						onPress={() => generate.mutate({ period, key: periodKey })}
						style={({ pressed }) => [
							styles.primaryButton,
							{ backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 },
						]}
					>
						<Text style={{ color: colors.onPrimary, fontSize: 14, fontWeight: "700" }}>
							{copy.generate}
						</Text>
					</Pressable>
				)}
			</Card>
		</ScrollView>
	);
}

const styles = StyleSheet.create({
	hero: { borderRadius: 22, padding: 18, gap: 12 },
	periodBadge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
	moodCard: {
		borderRadius: 16,
		padding: 14,
		gap: 8,
		backgroundColor: "transparent",
	},
	moodBars: { flexDirection: "row", gap: 4, alignItems: "center" },
	moodSegment: { flex: 1, height: 6, borderRadius: 3 },
	moodHeadline: { flexDirection: "row", alignItems: "baseline", gap: 8 },
	kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
	kpiCell: {
		flexGrow: 1,
		flexBasis: "45%",
		minWidth: 130,
		borderRadius: 16,
		borderWidth: StyleSheet.hairlineWidth,
		padding: 12,
		gap: 4,
	},
	kpiHintRow: { flexDirection: "row", alignItems: "center", gap: 6 },
	changePill: { borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
	section: { borderRadius: 20, padding: 16, gap: 14 },
	sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
	sectionTick: { width: 3, height: 18, borderRadius: 2 },
	segmentTrack: { flexDirection: "row", borderRadius: 10, padding: 2, gap: 2 },
	segmentItem: {
		minWidth: 54,
		alignItems: "center",
		justifyContent: "center",
		paddingHorizontal: 10,
		paddingVertical: 6,
		borderRadius: 8,
	},
	goalRow: {
		flexDirection: "row",
		gap: 10,
		borderRadius: 16,
		padding: 12,
		alignItems: "flex-start",
	},
	goalDot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
	goalBadge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
	goalReviewNote: {
		flexDirection: "row",
		alignItems: "flex-start",
		gap: 8,
		borderRadius: 16,
		padding: 12,
	},
	grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
	gridItem: { width: "47%", flexGrow: 1 },
	gridCell: {
		borderRadius: 16,
		borderWidth: StyleSheet.hairlineWidth,
		padding: 12,
		gap: 3,
	},
	storyRow: { flexDirection: "row", gap: 10, borderRadius: 16, padding: 12, alignItems: "flex-start" },
	storyIcon: { width: 30, height: 30, borderRadius: 10, alignItems: "center", justifyContent: "center" },
	valuePill: {
		flexDirection: "row",
		alignItems: "center",
		gap: 4,
		borderRadius: 999,
		paddingHorizontal: 7,
		paddingVertical: 2,
	},
	detailLink: {
		flexDirection: "row",
		alignItems: "center",
		gap: 2,
		borderRadius: 999,
		paddingHorizontal: 10,
		paddingVertical: 6,
	},
	suggestion: { borderRadius: 16, padding: 12, gap: 10 },
	suggestionHead: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
	suggestionIndex: { width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
	suggestionMeta: { gap: 2 },
	adoptButton: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "center",
		gap: 6,
		borderRadius: 16,
		paddingVertical: 10,
		paddingHorizontal: 12,
	},
	adoptedBadge: {
		flexDirection: "row",
		alignItems: "center",
		gap: 6,
		borderRadius: 16,
		paddingVertical: 9,
		paddingHorizontal: 12,
	},
	confirmBox: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 12, gap: 8 },
	confirmActions: { flexDirection: "row", gap: 8, marginTop: 2 },
	confirmSecondary: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
		borderWidth: StyleSheet.hairlineWidth,
		borderRadius: 10,
		paddingVertical: 9,
	},
	confirmPrimary: {
		flex: 1.4,
		alignItems: "center",
		justifyContent: "center",
		borderRadius: 10,
		paddingVertical: 9,
	},
	saving: { borderRadius: 16, padding: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
	inline: { flexDirection: "row", alignItems: "center", gap: 8 },
	regenerate: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "center",
		gap: 6,
		borderWidth: StyleSheet.hairlineWidth,
		borderRadius: 16,
		paddingVertical: 12,
	},
	primaryButton: { alignItems: "center", justifyContent: "center", borderRadius: 16, paddingVertical: 12 },
	stateBlock: { paddingVertical: 48, alignItems: "center" },
});
