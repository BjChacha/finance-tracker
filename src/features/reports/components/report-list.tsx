import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Icon } from "@/components/Icon";
import { GeometricLoader } from "@/components/motion/geometric-loader";
import { ScalePressable } from "@/components/motion/scale-pressable";
import { StaggerItem } from "@/components/motion/stagger-item";
import { Card, dashboardStyles } from "@/features/dashboard/components";
import { dayjs, formatPeriodTitle, todayKey } from "@/lib/date";
import type { BudgetPeriod } from "@/lib/date";
import { useTheme } from "@/theme";
import { useReportList } from "../hooks";
import { reportsText as copy } from "../labels";
import { closedPeriodSelections } from "../periods";
import type { ReportSummary } from "../repository";

type YearGroup = { year: string; reports: ReportSummary[] };

const PERIODS: BudgetPeriod[] = ["month", "quarter", "year"];

/** Newest first, grouped by calendar year of the period (not of generation). */
function groupByYear(reports: ReportSummary[]): YearGroup[] {
	const groups: YearGroup[] = [];
	for (const report of reports) {
		const year = report.periodKey.slice(0, 4);
		const current = groups[groups.length - 1];
		if (current?.year === year) current.reports.push(report);
		else groups.push({ year, reports: [report] });
	}
	return groups;
}

export function ReportList({
	onOpen,
	onOpenPeriod,
}: {
	onOpen: (report: ReportSummary) => void;
	onOpenPeriod?: (period: BudgetPeriod, key: string) => void;
}) {
	const { colors } = useTheme();
	const list = useReportList();
	const [period, setPeriod] = useState<BudgetPeriod>("month");
	const groups = useMemo(
		() =>
			groupByYear(
				(list.data ?? []).filter((report) => report.period === period),
			),
		[list.data, period],
	);
	const closedKey =
		closedPeriodSelections(todayKey()).find((item) => item.period === period)?.key ?? "";

	if (list.isPending) {
		return (
			<View style={{ paddingVertical: 48, alignItems: "center" }}>
				<GeometricLoader variant="paper-fold" size={34} />
			</View>
		);
	}

	return (
		<View style={{ gap: 16 }}>
			<View style={[styles.tabs, { backgroundColor: colors.card, borderColor: colors.border }]}>
				{PERIODS.map((item) => {
					const selected = item === period;
					const label = copy.periodType[item];
					return (
						<ScalePressable
							key={item}
							accessibilityRole="button"
							accessibilityLabel={label}
							accessibilityState={{ selected }}
							onPress={() => setPeriod(item)}
							pressedScale={0.97}
							style={[
								styles.tab,
								selected && { backgroundColor: colors.primary },
							]}
						>
							<Text
								style={{
									color: selected ? colors.onPrimary : colors.textSecondary,
									fontSize: 13,
									fontWeight: selected ? "700" : "500",
								}}
							>
								{label}
							</Text>
						</ScalePressable>
					);
				})}
			</View>
			<Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>
				{copy.autoScheduleHint}
			</Text>
			{groups.length === 0 ? (
				<Card>
					<View style={{ gap: 12 }}>
						<Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 20 }}>
							{copy.historyEmpty}
						</Text>
						{onOpenPeriod && closedKey ? (
							<ScalePressable
								accessibilityRole="button"
								accessibilityLabel={copy.openPeriod(copy.periodType[period])}
								onPress={() => onOpenPeriod(period, closedKey)}
								pressedScale={0.97}
								style={[
									styles.openPeriod,
									{ borderColor: colors.border, backgroundColor: colors.card },
								]}
							>
								<Text style={{ color: colors.text, fontSize: 13, fontWeight: "600" }}>
									{copy.openPeriod(copy.periodType[period])}
								</Text>
								<Icon name="chevron-right" size={16} color={colors.textSecondary} />
							</ScalePressable>
						) : null}
					</View>
				</Card>
			) : (
				groups.map((group, groupIndex) => (
					<StaggerItem key={group.year} index={groupIndex} stagger={60} maxDelay={240}>
					<View style={{ gap: 8 }}>
						<Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: "600", paddingHorizontal: 4 }}>
							{group.year}
						</Text>
						<View style={[styles.card, { backgroundColor: colors.card }]}>
							{group.reports.map((report, index) => (
								<ScalePressable
									key={`${report.period}-${report.periodKey}`}
									accessibilityRole="button"
									accessibilityLabel={formatPeriodTitle(report.period, report.periodKey)}
									onPress={() => onOpen(report)}
									pressedScale={0.985}
									style={[
										styles.row,
										index > 0 && {
											borderTopWidth: 0.5,
											borderTopColor: colors.border,
										},
									]}
								>
									<View style={{ flex: 1, gap: 3 }}>
										<View style={styles.titleRow}>
											<Text style={{ color: colors.text, fontSize: 14, fontWeight: "600" }}>
												{formatPeriodTitle(report.period, report.periodKey)}
											</Text>
											<View style={[styles.moodChip, { backgroundColor: colors.border }]}>
												<Text style={{ color: colors.text, fontSize: 10 }}>
													{report.moodLabel}
												</Text>
											</View>
										</View>
										<Text
											numberOfLines={1}
											style={{ color: colors.textSecondary, fontSize: 12 }}
										>
											{report.headline}
										</Text>
										<Text style={{ color: colors.textSecondary, fontSize: 10 }}>
											{copy.generatedAt}{" "}
											{dayjs(report.generatedAt).format("YYYY-MM-DD HH:mm")}
										</Text>
									</View>
									<Icon name="chevron-right" size={18} color={colors.textSecondary} />
								</ScalePressable>
							))}
						</View>
					</View>
					</StaggerItem>
				))
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	card: { borderRadius: 16, overflow: "hidden" },
	tabs: {
		flexDirection: "row",
		borderRadius: 14,
		borderWidth: StyleSheet.hairlineWidth,
		padding: 4,
		gap: 4,
	},
	tab: {
		flex: 1,
		minHeight: 36,
		borderRadius: 10,
		alignItems: "center",
		justifyContent: "center",
	},
	openPeriod: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		borderRadius: 12,
		borderWidth: StyleSheet.hairlineWidth,
		paddingHorizontal: 12,
		minHeight: 44,
	},
	row: {
		flexDirection: "row",
		alignItems: "center",
		gap: 10,
		paddingHorizontal: 14,
		paddingVertical: 12,
	},
	titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
	moodChip: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
});
