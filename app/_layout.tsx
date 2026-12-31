import {
	QueryClient,
	QueryClientProvider,
	useQueryClient,
} from "@tanstack/react-query";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { scheduleAfterFrames } from "@/lib/after-frames";
import { useAppLaunchGate } from "@/components/navigation/app-launch-gate";
import { DialogHost } from "@/components/dialog";
import { ResidentEditorSheetProvider } from "@/components/navigation/resident-editor-sheet-host";
import { migrationError } from "@/db/migrate";
import { migrateMealCategoriesOnce, seedIfEmpty } from "@/db/seed";
import { getRatesSync, isStale, refreshRates } from "@/features/currency";
import { CategorySuggestionsRunner, migrateCategoryConsolidationOnce } from "@/features/categories";
import { runCatchUpIfNeeded } from "@/features/recurring";
import { useLatestRelease } from "@/features/update";
import { useQuickActionsBootstrap } from "@/features/quick-actions/useQuickActions";
import { invalidateTransactionData, SmartTagMigrationRunner } from "@/features/transactions";
import { AutomaticBackupRunner } from "@/features/backup/AutomaticBackupRunner";
import { ReportsRunner } from "@/features/reports";
import { InsightRunner } from "@/features/insights";
import { PaymentCaptureRunner } from "@/features/payment-capture";
import { SuggestionCalibrationRunner } from "@/features/suggestions";
import { zh } from "@/i18n/zh";
import { ThemeProvider, useTheme } from "@/theme";

/** 全局错误边界：渲染异常时给出中文提示与重试，避免白屏 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
	const theme = useTheme();
	return (
		<View
			style={[
				styles.center,
				{ backgroundColor: theme.colors.background, padding: 24 },
			]}
		>
			<Text
				style={{ color: theme.colors.expense, fontSize: 16, fontWeight: "600" }}
			>
				{zh.common.error}
			</Text>
			<Text
				style={{
					color: theme.colors.textSecondary,
					marginTop: 8,
					textAlign: "center",
				}}
			>
				{error.message}
			</Text>
			<Pressable
				onPress={retry}
				style={{
					marginTop: 16,
					paddingHorizontal: 24,
					paddingVertical: 10,
					borderRadius: 8,
					backgroundColor: theme.colors.primary,
				}}
			>
				<Text style={{ color: theme.colors.onPrimary, fontWeight: "600" }}>
					{zh.common.retry}
				</Text>
			</Pressable>
		</View>
	);
}

const queryClient = new QueryClient({
	defaultOptions: { queries: { staleTime: Infinity, gcTime: 5 * 60 * 1000 } },
});

/**
 * 首次启动播种 + 一次性分类数据迁移：幂等、后台执行，不阻塞渲染（非首次启动为几次轻量查询）。
 * 播种先跑（首屏分类/账户可能依赖它立刻可见），两个一次性迁移排到首帧绘制之后：
 * 它们只在升级后首次启动做什么也不做（已记 setting 标记），不该跟首帧抢 JS 线程。
 */
function Seeder() {
	useEffect(() => {
		let cancelled = false;
		let cancelMigrations: (() => void) | null = null;
		void (async () => {
			await seedIfEmpty().catch(() => {
				/* 播种失败不阻塞 UI；下次启动会重试 */
			});
			if (cancelled) return;
			// 迁移串行执行：后者依赖前者的最终态（迁移本身幂等，失败下次启动重试）
			cancelMigrations = scheduleAfterFrames(0, () => {
				void (async () => {
					await migrateMealCategoriesOnce().catch(() => {});
					await migrateCategoryConsolidationOnce().catch(() => {});
				})();
			});
		})();
		return () => {
			cancelled = true;
			cancelMigrations?.();
		};
	}, []);
	return null;
}

/** 注册桌面快捷方式并把命中动作路由到对应页面（无 UI）。 */
function QuickActionsGate() {
	useQuickActionsBootstrap();
	return null;
}

/** 周期记账补账：迁移+种子完成后跑一次，AppState 回前台再跑（同一天节流） */
function RecurringCatchUpRunner() {
	const qc = useQueryClient();

	useEffect(() => {
		const run = () => {
			void runCatchUpIfNeeded().then((result) => {
				if (!result) return;
				if (result.created > 0) void invalidateTransactionData(qc);
				void qc.invalidateQueries({ queryKey: ["recurring"] });
			});
		};
		// 冷启动补账可能批量写入交易（同步 SQLite 写）：让首帧与启动动画先落地，
		// 再检查到期规则；回前台仍立即触发（用户已看到界面）。
		const cancelDeferred = scheduleAfterFrames(400, run);
		const sub = AppState.addEventListener("change", (state) => {
			if (state === "active") run();
		});
		return () => {
			cancelDeferred();
			sub.remove();
		};
	}, [qc]);

	return null;
}

const STARTUP_NETWORK_DEFER_MS = 5_000;

/** 汇率表后台自动刷新：首屏交互稳定后再做首次拉取（避免冷启加载 WebView CookieManager），回前台时按 24h 节流刷新。 */
function RatesAutoRefresh() {
	const qc = useQueryClient();

	useEffect(() => {
		let cancelled = false;
		const run = () => {
			if (cancelled || !isStale(getRatesSync())) return;
			void refreshRates()
				.then(() => qc.invalidateQueries({ queryKey: ["rates"] }))
				.catch(() => {
					/* 静默失败，保留旧缓存/默认值，下次回前台再试 */
				});
		};
		const cancelDeferred = scheduleAfterFrames(STARTUP_NETWORK_DEFER_MS + 500, run);
		const sub = AppState.addEventListener("change", (state) => {
			if (state === "active") run();
		});
		return () => {
			cancelled = true;
			cancelDeferred();
			sub.remove();
		};
	}, [qc]);

	return null;
}

/** 启动时后台静默检查更新：延后到首屏交互稳定后执行，避免冷启触发 WebView 加载；结果供个人页更新卡片与更新页共用（6h 缓存）。 */
function UpdateCheckRunner() {
	const [ready, setReady] = useState(false);

	useEffect(() => {
		return scheduleAfterFrames(STARTUP_NETWORK_DEFER_MS, () => setReady(true));
	}, []);

	useLatestRelease(ready);
	return null;
}

/** 主题门之内的应用主体：迁移已在模块加载时完成，此处仅做失败兜底 + 渲染路由栈 */
function AppShell() {
	const theme = useTheme();
	const onAppLayout = useAppLaunchGate({
		navigationFallbackReady: Boolean(migrationError),
	});
	const sheetOptions = {
		presentation: "transparentModal" as const,
		headerShown: false,
		animation: "none" as const,
		gestureEnabled: false,
		contentStyle: { backgroundColor: "transparent" },
	};

	// 迁移已在模块加载时完成（@/db/migrate，top-level await）；此处仅处理失败兜底。
	if (migrationError) {
		return (
			<View
				onLayout={onAppLayout}
				style={[styles.center, { backgroundColor: theme.colors.background }]}
			>
				<Text style={{ color: theme.colors.expense, fontSize: 16 }}>
					{zh.db.migrateError}
				</Text>
				<Text style={{ color: theme.colors.textSecondary, marginTop: 8 }}>
					{migrationError.message}
				</Text>
			</View>
		);
	}

	return (
		<View
			style={[styles.appRoot, { backgroundColor: theme.colors.background }]}
			onLayout={onAppLayout}
		>
			<ResidentEditorSheetProvider>
				<Seeder />
				<RecurringCatchUpRunner />
				<SmartTagMigrationRunner />
				<RatesAutoRefresh />
				<AutomaticBackupRunner />
				<ReportsRunner />
				<InsightRunner />
				<PaymentCaptureRunner />
				<SuggestionCalibrationRunner />
				<CategorySuggestionsRunner />
				<QuickActionsGate />
				<UpdateCheckRunner />
				<StatusBar style={theme.dark ? "light" : "dark"} />
				<Stack
					screenOptions={{
						headerStyle: { backgroundColor: theme.colors.card },
						headerTintColor: theme.colors.text,
						contentStyle: { backgroundColor: theme.colors.background },
					}}
				>
					<Stack.Screen name="(tabs)" options={{ headerShown: false }} />
					<Stack.Screen name="transactions/index" options={sheetOptions} />
					<Stack.Screen name="assets" options={sheetOptions} />
					<Stack.Screen name="stats" options={sheetOptions} />
					<Stack.Screen name="reports/index" options={sheetOptions} />
					<Stack.Screen name="reports/detail" options={sheetOptions} />
					<Stack.Screen name="transactions/search" options={sheetOptions} />
					<Stack.Screen name="add-transaction" options={sheetOptions} />
					<Stack.Screen name="quick-add-transaction" options={sheetOptions} />
					<Stack.Screen name="natural-language-transaction" options={sheetOptions} />
					<Stack.Screen name="transaction/[id]" options={sheetOptions} />
					<Stack.Screen name="accounts/index" options={sheetOptions} />
					<Stack.Screen name="accounts/edit" options={sheetOptions} />
					<Stack.Screen name="categories/index" options={sheetOptions} />
					<Stack.Screen name="projects/index" options={sheetOptions} />
					<Stack.Screen name="projects/[id]" options={sheetOptions} />
					<Stack.Screen name="budgets" options={sheetOptions} />
					<Stack.Screen name="appearance" options={sheetOptions} />
					<Stack.Screen name="rates" options={sheetOptions} />
					<Stack.Screen name="rules" options={sheetOptions} />
					<Stack.Screen name="voice-model" options={sheetOptions} />
					<Stack.Screen name="update" options={sheetOptions} />
					<Stack.Screen name="backup/index" options={sheetOptions} />
					<Stack.Screen name="import/index" options={{ title: zh.imp.title }} />
					<Stack.Screen name="recurring/index" options={sheetOptions} />
					<Stack.Screen name="recurring/edit" options={sheetOptions} />
					<Stack.Screen name="personal-assets/edit" options={sheetOptions} />
					<Stack.Screen name="personal-assets/[id]" options={sheetOptions} />
					<Stack.Screen name="personal-assets/candidates" options={sheetOptions} />
					<Stack.Screen name="auto-capture/index" options={sheetOptions} />
					<Stack.Screen name="auto-capture/inbox" options={sheetOptions} />
					<Stack.Screen name="auto-capture/review" options={sheetOptions} />
					<Stack.Screen name="auto-capture/mappings" options={sheetOptions} />
					<Stack.Screen name="auto-capture/diagnostics" options={sheetOptions} />
				</Stack>
				{/* 主题化弹窗/轻提示：必须排在 Stack 之后才能盖住路由页面与底部页签 */}
				<DialogHost />
			</ResidentEditorSheetProvider>
		</View>
	);
}

export default function RootLayout() {
	return (
		<GestureHandlerRootView style={{ flex: 1 }}>
			<QueryClientProvider client={queryClient}>
				<ThemeProvider>
					<AppShell />
				</ThemeProvider>
			</QueryClientProvider>
		</GestureHandlerRootView>
	);
}

const styles = StyleSheet.create({
	appRoot: { flex: 1 },
	center: { flex: 1, alignItems: "center", justifyContent: "center" },
});
