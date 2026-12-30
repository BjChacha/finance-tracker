import {
  dayFromEvidence,
  requiresDateConfirmation,
  resolveExplicitDateMs,
} from "../dates";

// 2026-10-18 is a Sunday (local time).
const NOW = new Date(2026, 9, 18, 14, 30, 0, 0).getTime();

function ymd(ms: number | null): string | null {
  if (ms === null) return null;
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

describe("natural-language dates", () => {
  it("resolves Arabic and Chinese month/day expressions", () => {
    expect(ymd(resolveExplicitDateMs("3月5日买咖啡 25", NOW))).toBe("2026-03-05");
    expect(ymd(resolveExplicitDateMs("3月5号打车 18", NOW))).toBe("2026-03-05");
    expect(ymd(resolveExplicitDateMs("十月一日聚餐 200", NOW))).toBe("2026-10-01");
    expect(ymd(resolveExplicitDateMs("2025-12-31跨年 188", NOW))).toBe("2025-12-31");
    expect(ymd(resolveExplicitDateMs("2025年8月9日买书 40", NOW))).toBe("2025-08-09");
  });

  it("rolls future month/day without year back to previous year", () => {
    expect(ymd(resolveExplicitDateMs("12月28日买礼物 99", NOW))).toBe("2025-12-28");
  });

  it("resolves relative Chinese weekdays with Monday-start weeks", () => {
    // 2026-10-18 is Sunday → 本周一=10-12, 本周五=10-16, 上周五=10-09, 上礼拜日=10-11
    expect(ymd(resolveExplicitDateMs("本周一午饭 20", NOW))).toBe("2026-10-12");
    expect(ymd(resolveExplicitDateMs("这周五买菜 45", NOW))).toBe("2026-10-16");
    expect(ymd(resolveExplicitDateMs("上周五午饭 30", NOW))).toBe("2026-10-09");
    expect(ymd(resolveExplicitDateMs("上礼拜日看电影 60", NOW))).toBe("2026-10-11");
  });

  it("applies explicit period words when resolving a date", () => {
    const ms = resolveExplicitDateMs("3月5日晚上超市 30", NOW);
    expect(ms).not.toBeNull();
    const d = new Date(ms!);
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(2);
    expect(d.getDate()).toBe(5);
    expect(d.getHours()).toBe(20);
    expect(d.getMinutes()).toBe(0);
  });

  it("returns null for invalid or conflicting dates", () => {
    expect(resolveExplicitDateMs("2月30日午饭 20", NOW)).toBeNull();
    expect(resolveExplicitDateMs("3月5日和3月6日午饭 20", NOW)).toBeNull();
    expect(resolveExplicitDateMs("午饭 20", NOW)).toBeNull();
  });

  it("keeps dayFromEvidence and requiresDateConfirmation backward-compatible", () => {
    expect(dayFromEvidence("昨天")).toBe("yesterday");
    expect(dayFromEvidence("2026/10/01")).toBe("unknown");
    expect(requiresDateConfirmation("周末")).toBe(true);
    expect(requiresDateConfirmation("上周五")).toBe(true);
  });
});
