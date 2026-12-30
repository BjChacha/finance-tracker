import type { Project } from '@/db/schema';

/**
 * 活跃项目的轻量自动归集（零模型调用、纯函数）。
 *
 * 规则按优先级匹配（全部要求 `status === 'active'` 且未归档）：
 * 1. 交易日期落在项目 `[startDateKey, endDateKey]` 内（缺省边界视为开放）；
 * 2. 外币交易（非 CNY）与项目的主币种一致，且日期在项目最近一笔交易 ±3 天内；
 * 3. 备注包含项目名称。
 */

/** `predictActiveProject` 只需要项目的最少字段；完整的 Project 行天然满足。 */
export type AutoTagProject = Pick<
  Project,
  'id' | 'name' | 'status' | 'archived' | 'startDateKey' | 'endDateKey'
>;

export type ProjectAutoTagStats = {
  /** 项目最近交易的主要币种（按笔数，外币优先） */
  dominantCurrency?: string | null;
  /** 项目最近一笔交易的日期（'YYYY-MM-DD'） */
  latestDateKey?: string | null;
  /** 兼容 ProjectWithStats 的 maxDateKey 字段 */
  maxDateKey?: string | null;
};

export type PredictActiveProjectInput = {
  dateKey: string;
  currency: string;
  note: string;
  /** 以项目 id 为键的统计（可选；缺省时规则 2 不生效） */
  projectStats?:
    | Readonly<Record<string, ProjectAutoTagStats>>
    | ReadonlyMap<string, ProjectAutoTagStats>;
};

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 'YYYY-MM-DD' → 自 1970-01-01 起的天数；非法返回 null */
export function autoTagDayNumber(dateKey: string | null | undefined): number | null {
  if (typeof dateKey !== 'string') return null;
  const match = DATE_KEY_RE.exec(dateKey.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utc = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(utc)) return null;
  return Math.floor(utc / 86_400_000);
}

function statsFor(
  stats: PredictActiveProjectInput['projectStats'],
  projectId: string,
): ProjectAutoTagStats | undefined {
  if (!stats) return undefined;
  if (stats instanceof Map) return stats.get(projectId);
  return (stats as Readonly<Record<string, ProjectAutoTagStats>>)[projectId];
}

function normalizeCurrency(value: string | null | undefined): string {
  return (value ?? '').trim().toUpperCase();
}

/** 项目最近交易（`latestDateKey` 或 `maxDateKey`） */
export function projectLatestDateKey(stats: ProjectAutoTagStats): string | null {
  return stats.latestDateKey ?? stats.maxDateKey ?? null;
}

export function predictActiveProject(
  activeProjects: readonly AutoTagProject[],
  input: PredictActiveProjectInput,
): AutoTagProject | null {
  const active = activeProjects.filter(
    (project) => project.status === 'active' && project.archived === 0,
  );
  if (active.length === 0) return null;

  const inputDay = autoTagDayNumber(input.dateKey);
  const currency = normalizeCurrency(input.currency) || 'CNY';
  const note = (input.note ?? '').trim().toLowerCase();

  // 规则 1：处于项目起止日期内
  if (inputDay !== null) {
    for (const project of active) {
      const start = autoTagDayNumber(project.startDateKey);
      const end = autoTagDayNumber(project.endDateKey);
      if (start === null && end === null) continue;
      if (start !== null && inputDay < start) continue;
      if (end !== null && inputDay > end) continue;
      return project;
    }
  }

  // 规则 2：外币主币种 + 距项目最近交易 ≤3 天
  if (currency !== 'CNY' && inputDay !== null) {
    for (const project of active) {
      const stats = statsFor(input.projectStats, project.id);
      if (!stats) continue;
      if (normalizeCurrency(stats.dominantCurrency) !== currency) continue;
      const latestKey = projectLatestDateKey(stats);
      const latestDay = autoTagDayNumber(latestKey);
      if (latestDay === null) continue;
      if (Math.abs(inputDay - latestDay) <= 3) return project;
    }
  }

  // 规则 3：备注包含项目名称
  if (note) {
    for (const project of active) {
      const name = project.name.trim().toLowerCase();
      if (name.length > 0 && note.includes(name)) return project;
    }
  }

  return null;
}
