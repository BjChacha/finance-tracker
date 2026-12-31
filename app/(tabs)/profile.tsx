import { useRouter, type Href } from "expo-router";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useState } from "react";
import { Icon, type IconName } from "@/components/Icon";
import { ScalePressable } from "@/components/motion/scale-pressable";
import { useFloatingTabBarInset } from "@/components/navigation/floating-tab-bar";
import { SmartRecognitionCard } from "@/features/llm-usage/smart-recognition-card";
import { captureLabels } from "@/features/payment-capture/labels";
import { useTransactionSummary } from "@/features/stats";
import { useAllTimeSummary } from "@/features/transactions";
import {
	deriveUpdateStatus,
	dismissUpdate,
	isUpdateDismissed,
	useLatestRelease,
} from "@/features/update";
import { zh } from "@/i18n/zh";
import { dayjs } from "@/lib/date";
import { formatCentsWithSymbol } from "@/lib/money";
import { radius, typography, useTheme } from "@/theme";

type Entry = { icon: IconName; label: string; href: Href | null };
type Group = { title: string; items: Entry[] };

/** Groups an integer with thousands separators (Hermes lacks full Intl grouping). */
function groupDigits(n: number): string {
	return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 顶部记录概览：起始日 / 笔数 + 全部时间收入 / 支出 / 结余（原流水页签的合计看板迁到此） */
function ProfileSummaryCard() {
	const { colors } = useTheme();
	const summary = useTransactionSummary();
	const totals = useAllTimeSummary();
	const data = summary.data;
	const money = totals.data;
	const moneyCells = [
		{
			label: zh.profile.summaryIncome,
			value: money ? formatCentsWithSymbol(money.income) : "—",
			color: money && money.income > 0 ? colors.income : colors.textSecondary,
		},
		{
			label: zh.profile.summaryExpense,
			value: money ? formatCentsWithSymbol(money.expense) : "—",
			color: money && money.expense > 0 ? colors.expense : colors.textSecondary,
		},
		{
			label: zh.profile.summaryBalance,
			value: money
				? formatCentsWithSymbol(money.income - money.expense)
				: "—",
			color:
				money && money.income - money.expense !== 0
					? colors.text
					: colors.textSecondary,
		},
	];
	return (
		<View
			style={[
				styles.summaryCard,
				{ backgroundColor: colors.card, borderColor: colors.border },
			]}
		>
			<View style={styles.summaryMetaRow}>
				<Text style={[styles.summaryMeta, { color: colors.textSecondary }]}>
					{zh.profile.summarySince}{" "}
					{data?.firstDate
						? dayjs(data.firstDate).format("YYYY.MM.DD")
						: "—"}
				</Text>
				<Text style={[styles.summaryMeta, { color: colors.textSecondary }]}>
					{zh.profile.summaryCount} {data ? groupDigits(data.count) : "—"}
				</Text>
			</View>
			<View style={styles.summaryRow}>
				{moneyCells.map((cell, index) => (
					<View
						key={cell.label}
						style={[
							styles.summaryCell,
							index > 0 && {
								borderLeftWidth: StyleSheet.hairlineWidth,
								borderLeftColor: colors.border,
							},
						]}
					>
						<Text
							style={[styles.summaryLabel, { color: colors.textSecondary }]}
						>
							{cell.label}
						</Text>
						<Text
							style={[
								styles.summaryValue,
								{ color: cell.color },
							]}
							numberOfLines={1}
							adjustsFontSizeToFit
							minimumFontScale={0.6}
						>
							{cell.value}
						</Text>
					</View>
				))}
			</View>
		</View>
	);
}

/** 新版本提醒卡片：启动检查发现新版且未被忽略时显示在页顶，点击进更新页。 */
function UpdateCard() {
	const theme = useTheme();
	const { colors } = theme;
	const router = useRouter();
	const status = deriveUpdateStatus(useLatestRelease());
	// 本地 visible 态：点「忽略」当次渲染立即隐藏，模块级标记跨页面生效
	const [hidden, setHidden] = useState(false);

	if (status.state !== "available") return null;
	const { release } = status;
	if (isUpdateDismissed(release.version) || hidden) return null;

	return (
		<View
			style={[
				styles.updateCard,
				{ backgroundColor: colors.card, borderColor: colors.border },
			]}
		>
			<ScalePressable
				pressedScale={0.985}
				accessibilityRole="button"
				accessibilityLabel={zh.update.foundTitle(release.version)}
				style={styles.updateMain}
				onPress={() => router.push("/update")}
			>
				<Icon name="sparkles" size={20} color={colors.primary} />
				<View style={{ flex: 1 }}>
					<Text style={{ color: colors.text, fontSize: 14, fontWeight: "600" }}>
						{zh.update.foundTitle(release.version)}
					</Text>
					<Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>
						{zh.update.cardDesc}
					</Text>
				</View>
				<Icon name="chevron-right" size={18} color={colors.textSecondary} />
			</ScalePressable>
			<ScalePressable
				accessibilityRole="button"
				accessibilityLabel={zh.common.close}
				hitSlop={8}
				onPress={() => {
					dismissUpdate(release.version);
				setHidden(true);
				}}
				style={styles.updateClose}
			>
				<Icon name="x" size={16} color={colors.textSecondary} />
			</ScalePressable>
		</View>
	);
}

export default function ProfileScreen() {
	const { colors } = useTheme();
	const router = useRouter();
	const tabBarInset = useFloatingTabBarInset();

	const groups: Group[] = [
		{
			title: zh.settings.groups.appearance,
			items: [
				{ icon: "palette", label: zh.appearance.title, href: "/appearance" },
				{ icon: "settings", label: zh.profile.dashboardModules, href: "/dashboard-settings" },
			],
		},
		{
			title: zh.settings.groups.accountsCats,
			items: [
				{ icon: "credit-card", label: zh.profile.accounts, href: "/accounts" },
				{ icon: "tag", label: zh.profile.categories, href: "/categories" },
				{ icon: "briefcase", label: zh.profile.projects, href: "/projects" },
				{ icon: "coins", label: zh.profile.rates, href: "/rates" },
			],
		},
		{
			title: zh.settings.groups.data,
			items: [
				{ icon: "target", label: zh.budgets.title, href: "/budgets" },
				{ icon: "repeat", label: zh.profile.recurring, href: "/recurring" },
				{ icon: "sparkles", label: zh.profile.rules, href: "/rules" },
				{ icon: "headphones", label: "离线语音", href: "/voice-model" },
				{ icon: "smartphone", label: captureLabels.title, href: "/auto-capture" },
			],
		},
		{
			title: zh.settings.groups.importExport,
			items: [
				{ icon: "cloud", label: zh.profile.backup, href: "/backup" },
				{ icon: "download", label: zh.profile.import, href: "/import" },
			],
		},
		{
			title: zh.settings.groups.about,
			items: [
				{ icon: "rotate-ccw", label: zh.profile.update, href: "/update" },
			],
		},
	];

	return (
		<ScrollView
			style={{ flex: 1, backgroundColor: colors.background }}
			contentContainerStyle={{
				padding: 16,
				gap: 20,
				paddingBottom: tabBarInset,
			}}
		>
			<ProfileSummaryCard />
			<UpdateCard />
			<SmartRecognitionCard />
			{groups.map((g) => (
				<View key={g.title}>
					<Text style={[styles.groupTitle, { color: colors.textSecondary }]}>
						{g.title}
					</Text>
					<View
						style={[
							styles.card,
							{
								backgroundColor: colors.card,
								borderColor: colors.border,
							},
						]}
					>
						{g.items.map((entry, i) => {
							const disabled = entry.href === null;
							return (
								<ScalePressable
									key={entry.label}
									pressedScale={0.985}
									accessibilityRole="button"
									accessibilityLabel={entry.label}
									style={[
										styles.row,
										i > 0 && {
											borderTopWidth: StyleSheet.hairlineWidth,
											borderTopColor: colors.border,
										},
										disabled && { opacity: 0.4 },
									]}
									disabled={disabled}
									onPress={() => entry.href && router.push(entry.href)}
								>
									<Icon
										name={entry.icon}
										size={20}
										color={colors.textSecondary}
									/>
									<Text style={{ color: colors.text, ...typography.bodyStrong, flex: 1 }}>
										{entry.label}
									</Text>
									{disabled ? (
										<Text style={{ color: colors.textSecondary, ...typography.footnote }}>
											{zh.profile.comingSoon}
										</Text>
									) : (
										<Icon
											name="chevron-right"
											size={18}
											color={colors.textSecondary}
										/>
									)}
								</ScalePressable>
							);
						})}
					</View>
				</View>
			))}
		</ScrollView>
	);
}

const styles = StyleSheet.create({
	groupTitle: {
		...typography.caption,
		letterSpacing: 0.4,
		fontWeight: "600",
		marginBottom: 8,
		marginLeft: 4,
	},
	card: {
		borderRadius: radius.lg,
		overflow: "hidden",
		borderWidth: StyleSheet.hairlineWidth,
	},
	row: {
		flexDirection: "row",
		alignItems: "center",
		gap: 12,
		minHeight: 54,
		paddingHorizontal: 16,
		paddingVertical: 14,
	},
	summaryCard: {
		borderRadius: radius.xl,
		paddingVertical: 16,
		paddingHorizontal: 10,
		gap: 12,
		borderWidth: StyleSheet.hairlineWidth,
	},
	summaryMetaRow: {
		flexDirection: "row",
		justifyContent: "space-between",
		paddingHorizontal: 8,
	},
	summaryMeta: { ...typography.caption, fontVariant: ["tabular-nums"] },
	summaryRow: { flexDirection: "row" },
	updateCard: {
		flexDirection: "row",
		alignItems: "center",
		borderRadius: radius.lg,
		borderWidth: StyleSheet.hairlineWidth,
		marginBottom: 0,
		overflow: "hidden",
	},
	updateMain: {
		flex: 1,
		flexDirection: "row",
		alignItems: "center",
		gap: 12,
		paddingHorizontal: 16,
		paddingVertical: 14,
	},
	updateClose: { paddingVertical: 14, paddingRight: 12 },
	summaryCell: { flex: 1, alignItems: "center", gap: 4, paddingHorizontal: 6 },
	summaryLabel: { ...typography.caption },
	summaryValue: {
		fontSize: 17,
		fontWeight: "700",
		letterSpacing: -0.2,
		fontVariant: ["tabular-nums"],
	},
});
