import { ParseError } from "@/features/llm/chat";
import { decodeReportAnalysis } from "../analysis-contract";

const valid = {
	headline: "  这个月的钱，花在了让周五更好过  ",
	mood: {
		label: "松弛",
		score: 4,
		narrative: " 娱乐支出占三成，周末花得比工作日多 ",
	},
	insights: [
		{
			category: "餐饮",
			valueId: "self_care",
			emotion: "日常慰藉",
			narrative: " 工作日午餐是稳定支出，支撑了每一个工作日 ",
		},
		{
			category: "娱乐",
			valueId: "social",
			emotion: "周末充电",
			narrative: " 聚餐占了娱乐的一半 ",
		},
	],
	dataPoints: [
		{ label: "外卖频次", value: "18 次", note: "几乎每个工作日一次" },
		{ label: "周末占比", value: "62%", note: "周末花得比工作日多" },
	],
	suggestions: [
		{
			title: "工作日午餐",
			action: "把每周三次外卖改成自带两次",
			target: "本月外卖≤8次",
			impact: "预计每月省下180元",
		},
		{
			title: "周末预算",
			action: "出门前给周末设一个上限",
			target: "周末单日≤300元",
			impact: "预计每月省下240元",
		},
	],
	savingPotentialYuan: 420,
};

it("trims and returns a contract-valid analysis (legacy v3 payload stays valid)", () => {
	const analysis = decodeReportAnalysis(JSON.stringify(valid));
	expect(analysis.headline).toBe("这个月的钱，花在了让周五更好过");
	expect(analysis.mood).toEqual({
		label: "松弛",
		score: 4,
		narrative: "娱乐支出占三成，周末花得比工作日多",
	});
	expect(analysis.insights[0]).toEqual({
		category: "餐饮",
		valueId: "self_care",
		emotion: "日常慰藉",
		narrative: "工作日午餐是稳定支出，支撑了每一个工作日",
	});
});

it("strips unknown keys instead of persisting them", () => {
	const analysis = decodeReportAnalysis(
		JSON.stringify({ ...valid, extra: "ignored", styleTags: ["old contract"] }),
	);
	expect(analysis).not.toHaveProperty("extra");
	expect(analysis).not.toHaveProperty("styleTags");
	expect(Object.keys(analysis).sort()).toEqual([
		"dataPoints",
		"headline",
		"insights",
		"mood",
		"savingPotentialYuan",
		"suggestions",
	]);
});

it.each([
	["non-JSON output", "not json"],
	["an array", "[]"],
	["a missing field", JSON.stringify({ headline: "x", mood: valid.mood })],
	[
		"a mood score outside 1..5",
		JSON.stringify({ ...valid, mood: { ...valid.mood, score: 6 } }),
	],
	[
		"an unknown value id",
		JSON.stringify({
			...valid,
			insights: [{ ...valid.insights[0], valueId: "luxury" }],
		}),
	],
	[
		"too many suggestions",
		JSON.stringify({
			...valid,
			suggestions: Array.from({ length: 5 }, () => valid.suggestions[0]),
		}),
	],
	[
		"an over-long action",
		JSON.stringify({
			...valid,
			suggestions: [
				{ ...valid.suggestions[0], action: "x".repeat(161) },
			],
		}),
	],
	[
		"too few data points",
		JSON.stringify({ ...valid, dataPoints: [valid.dataPoints[0]] }),
	],
])("rejects %s", (_label, content) => {
	expect(() => decodeReportAnalysis(content)).toThrow(ParseError);
	try {
		decodeReportAnalysis(content);
	} catch (error) {
		expect((error as ParseError).failure).toBe("invalid_response");
	}
});

it("rejects output larger than the contract limit", () => {
	expect(() => decodeReportAnalysis("x".repeat(32_769))).toThrow(ParseError);
});


it("decodes v4 actionPlan and goalReview fields", () => {
	const analysis = decodeReportAnalysis(
		JSON.stringify({
			...valid,
			goalReview: "  上期目标达成一半，节奏稳住了  ",
			suggestions: [
				{
					...valid.suggestions[0],
					actionPlan: {
						kind: "set_category_budget",
						categoryName: "  餐饮  ",
						targetCents: 80000,
						metric: "amount",
					},
				},
				{
					...valid.suggestions[1],
					actionPlan: {
						kind: "track_goal",
						targetCount: 8,
						metric: "count",
					},
				},
			],
		}),
	);
	expect(analysis.goalReview).toBe("上期目标达成一半，节奏稳住了");
	expect(analysis.suggestions[0]?.actionPlan).toEqual({
		kind: "set_category_budget",
		categoryName: "餐饮",
		targetCents: 80000,
		metric: "amount",
	});
	expect(analysis.suggestions[1]?.actionPlan).toEqual({
		kind: "track_goal",
		targetCount: 8,
		metric: "count",
	});
});

it.each([
	["an unknown actionPlan kind", { kind: "delete_budget", metric: "amount" }],
	["a zero targetCents", { kind: "set_total_budget", targetCents: 0, metric: "amount" }],
	[
		"an oversized targetCents",
		{ kind: "set_total_budget", targetCents: 100_000_001, metric: "amount" },
	],
	["an invalid metric", { kind: "track_goal", metric: "percent" }],
	[
		"a too-long goalReview",
		{ ...valid, goalReview: "x".repeat(141) },
	],
])("rejects %s", (_label, patch) => {
	const payload =
		typeof patch === "object" && patch !== null && "goalReview" in (patch as object)
			? patch
			: {
					...valid,
					suggestions: [{ ...valid.suggestions[0], actionPlan: patch }],
				};
	expect(() => decodeReportAnalysis(JSON.stringify(payload))).toThrow(ParseError);
});
