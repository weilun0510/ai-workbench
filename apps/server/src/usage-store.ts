import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  AccountQuotaSnapshot,
  SessionUsageSummary,
  UsageAggregateBucket,
  UsageDailySeriesItem,
  UsageDashboardResponse,
  UsageModelBreakdownItem,
  UsageQuotaBucket,
  UsageQuotaGroup,
  UsageTurnRecord,
} from "@workbench/contracts";
import { detectLocalAcpAgents } from "./acp-detector.js";
import { WORKSPACE_ROOT } from "./workspace.js";

const execFileAsync = promisify(execFile);

const LEDGER_PATH = path.join(WORKSPACE_ROOT, "memory/usage-ledger.json");
const MAX_LEDGER_TURNS = 2500;
const QUOTA_CACHE_TTL_MS = 45_000;

interface UsageLedgerFile {
  version: 1;
  tierName: string | null;
  tierId: string | null;
  turns: UsageTurnRecord[];
}

interface ModelRate {
  inputPerM: number;
  outputPerM: number;
  cachedReadPerM: number;
}

function getModelRate(modelId: string, modelName: string): ModelRate {
  const key = `${modelId} ${modelName}`.toLowerCase();
  if (key.includes("opus")) {
    return { inputPerM: 5.0, outputPerM: 25.0, cachedReadPerM: 0.5 };
  }
  if (key.includes("sonnet")) {
    return { inputPerM: 3.0, outputPerM: 15.0, cachedReadPerM: 0.3 };
  }
  if (key.includes("carbon") || key.includes("flash")) {
    return { inputPerM: 0.5, outputPerM: 3.0, cachedReadPerM: 0.05 };
  }
  if (key.includes("hydrogen") || key.includes("lite")) {
    return { inputPerM: 0.15, outputPerM: 0.6, cachedReadPerM: 0.02 };
  }
  if (key.includes("neon") || key.includes("pro") || key.includes("gemini")) {
    return { inputPerM: 2.5, outputPerM: 15.0, cachedReadPerM: 0.25 };
  }
  return { inputPerM: 2.5, outputPerM: 12.0, cachedReadPerM: 0.25 };
}

export function estimateTurnCostUsd(
  modelId: string,
  modelName: string,
  inputTokens: number,
  outputTokens: number,
  cachedReadTokens: number,
): { estimatedCostUsd: number; estimatedSavedUsd: number } {
  const rate = getModelRate(modelId, modelName);
  const cost =
    (inputTokens * rate.inputPerM +
      outputTokens * rate.outputPerM +
      cachedReadTokens * rate.cachedReadPerM) /
    1_000_000;
  const saved =
    (cachedReadTokens * Math.max(0, rate.inputPerM - rate.cachedReadPerM)) /
    1_000_000;
  return {
    estimatedCostUsd: Number(cost.toFixed(6)),
    estimatedSavedUsd: Number(saved.toFixed(6)),
  };
}

let cachedLedger: UsageLedgerFile | null = null;
let cachedQuota: { snapshot: AccountQuotaSnapshot; fetchedAtMs: number } | null =
  null;

async function readLedger(): Promise<UsageLedgerFile> {
  if (cachedLedger) return cachedLedger;
  try {
    const raw = await fs.readFile(LEDGER_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Partial<UsageLedgerFile>;
    cachedLedger = {
      version: 1,
      tierName: typeof parsed.tierName === "string" ? parsed.tierName : null,
      tierId: typeof parsed.tierId === "string" ? parsed.tierId : null,
      turns: Array.isArray(parsed.turns) ? parsed.turns : [],
    };
    return cachedLedger;
  } catch {
    cachedLedger = {
      version: 1,
      tierName: null,
      tierId: null,
      turns: [],
    };
    return cachedLedger;
  }
}

async function writeLedger(ledger: UsageLedgerFile): Promise<void> {
  cachedLedger = ledger;
  await fs.mkdir(path.dirname(LEDGER_PATH), { recursive: true });
  await fs.writeFile(LEDGER_PATH, `${JSON.stringify(ledger, null, 2)}\n`, "utf-8");
}

export async function recordAccountTier(
  tierName: string,
  tierId?: string | null,
): Promise<void> {
  if (!tierName.trim()) return;
  const ledger = await readLedger();
  if (ledger.tierName === tierName && ledger.tierId === (tierId ?? null)) {
    return;
  }
  ledger.tierName = tierName;
  ledger.tierId = tierId ?? null;
  await writeLedger(ledger);
}

export async function recordUsageTurn(turn: UsageTurnRecord): Promise<void> {
  const ledger = await readLedger();
  ledger.turns.push(turn);
  if (ledger.turns.length > MAX_LEDGER_TURNS) {
    ledger.turns = ledger.turns.slice(-MAX_LEDGER_TURNS);
  }
  await writeLedger(ledger);
}

function buildExecEnv(): NodeJS.ProcessEnv {
  const home = process.env.HOME ?? "";
  const extraDirs = [
    path.join(home, ".local/bin"),
    path.join(home, ".cargo/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  const mergedPath = [...extraDirs, ...(process.env.PATH ?? "").split(":")]
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .join(":");

  return {
    ...process.env,
    PATH: mergedPath,
  };
}

interface RawAgyUsageBucket {
  id?: string;
  name?: string;
  description?: string;
  window?: string;
  remaining_fraction?: number;
  reset_time?: string;
}

interface RawAgyUsageGroup {
  name?: string;
  description?: string;
  buckets?: RawAgyUsageBucket[];
}

interface RawAgyUsageResponse {
  status?: string;
  command?: {
    name?: string;
    data?: {
      description?: string;
      groups?: RawAgyUsageGroup[];
    };
  };
}

function shortenGroupLabel(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("gemini")) return "Gemini";
  if (lower.includes("claude") || lower.includes("gpt") || lower.includes("3p")) {
    return "第三方";
  }
  return name;
}

function sortBuckets(buckets: UsageQuotaBucket[]): UsageQuotaBucket[] {
  const order = (window: string) => {
    if (window === "5h") return 0;
    if (window === "weekly" || window === "7d") return 1;
    return 2;
  };
  return [...buckets].sort((a, b) => order(a.window) - order(b.window));
}

export async function fetchAccountQuota(
  forceRefresh = false,
): Promise<AccountQuotaSnapshot> {
  const ledger = await readLedger();
  const tierName = ledger.tierName ?? "Antigravity";
  const tierId = ledger.tierId;

  if (
    !forceRefresh &&
    cachedQuota &&
    Date.now() - cachedQuota.fetchedAtMs < QUOTA_CACHE_TTL_MS
  ) {
    return {
      ...cachedQuota.snapshot,
      tierName,
      tierId,
    };
  }

  const agents = detectLocalAcpAgents();
  const agy = agents.find((a) => a.id === "antigravity-acp");
  const fetchedAt = new Date().toISOString();

  if (!agy?.installed || !agy.resolvedPath) {
    return {
      provider: "Antigravity",
      tierName,
      tierId,
      fetchedAt,
      error: "本机未检测到 agy CLI，暂无法同步官方额度。",
      groups: [],
    };
  }

  try {
    const { stdout } = await execFileAsync(agy.resolvedPath, ["usage", "--json"], {
      env: buildExecEnv(),
      timeout: 15_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout.trim()) as RawAgyUsageResponse;
    const rawGroups = parsed.command?.data?.groups ?? [];
    const groups: UsageQuotaGroup[] = rawGroups.map((group) => {
      const name = group.name ?? "Models";
      const buckets: UsageQuotaBucket[] = (group.buckets ?? []).map((b) => ({
        id: b.id ?? `${name}-${b.window ?? "window"}`,
        name: b.name ?? b.window ?? "Limit",
        window: b.window ?? "unknown",
        remainingFraction:
          typeof b.remaining_fraction === "number"
            ? Math.max(0, Math.min(1, b.remaining_fraction))
            : 1,
        resetTime: typeof b.reset_time === "string" && b.reset_time ? b.reset_time : null,
        description: b.description,
      }));
      return {
        name,
        label: shortenGroupLabel(name),
        description: group.description,
        buckets: sortBuckets(buckets),
      };
    });

    const snapshot: AccountQuotaSnapshot = {
      provider: "Antigravity",
      tierName,
      tierId,
      fetchedAt,
      error: null,
      groups,
    };
    cachedQuota = { snapshot, fetchedAtMs: Date.now() };
    return snapshot;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const friendly = /sign in|login|auth/i.test(message)
      ? "请先在终端完成 agy login 登录后查看官方限额"
      : `刷新官方限额失败：${message.slice(0, 140)}`;
    if (cachedQuota) {
      return {
        ...cachedQuota.snapshot,
        tierName,
        tierId,
        error: friendly,
      };
    }
    return {
      provider: "Antigravity",
      tierName,
      tierId,
      fetchedAt,
      error: friendly,
      groups: [],
    };
  }
}

function aggregateTurns(turns: UsageTurnRecord[]): UsageAggregateBucket {
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedReadTokens = 0;
  let thoughtTokens = 0;
  let totalTokens = 0;
  let estimatedCostUsd = 0;
  let estimatedSavedUsd = 0;

  for (const t of turns) {
    inputTokens += t.inputTokens;
    outputTokens += t.outputTokens;
    cachedReadTokens += t.cachedReadTokens;
    thoughtTokens += t.thoughtTokens;
    totalTokens += t.totalTokens;
    estimatedCostUsd += t.estimatedCostUsd;
    estimatedSavedUsd += t.estimatedSavedUsd;
  }

  const promptDenom = inputTokens + cachedReadTokens;
  const cacheHitRate = promptDenom > 0 ? cachedReadTokens / promptDenom : 0;

  return {
    turns: turns.length,
    inputTokens,
    outputTokens,
    cachedReadTokens,
    thoughtTokens,
    totalTokens,
    cacheHitRate,
    estimatedCostUsd: Number(estimatedCostUsd.toFixed(4)),
    estimatedSavedUsd: Number(estimatedSavedUsd.toFixed(4)),
  };
}

function buildModelBreakdown(
  turns: UsageTurnRecord[],
): UsageModelBreakdownItem[] {
  const byModel = new Map<
    string,
    {
      modelId: string;
      modelName: string;
      turns: number;
      inputTokens: number;
      cachedReadTokens: number;
      totalTokens: number;
      estimatedCostUsd: number;
    }
  >();

  let totalCost = 0;
  let totalTok = 0;

  for (const t of turns) {
    const key = t.modelId || t.modelName || "unknown";
    const existing = byModel.get(key) ?? {
      modelId: t.modelId || key,
      modelName: t.modelName || t.modelId || "Unknown",
      turns: 0,
      inputTokens: 0,
      cachedReadTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    };
    existing.turns += 1;
    existing.inputTokens += t.inputTokens;
    existing.cachedReadTokens += t.cachedReadTokens;
    existing.totalTokens += t.totalTokens;
    existing.estimatedCostUsd += t.estimatedCostUsd;
    byModel.set(key, existing);

    totalCost += t.estimatedCostUsd;
    totalTok += t.totalTokens;
  }

  return [...byModel.values()]
    .map((m) => {
      const promptDenom = m.inputTokens + m.cachedReadTokens;
      const share =
        totalCost > 0
          ? m.estimatedCostUsd / totalCost
          : totalTok > 0
            ? m.totalTokens / totalTok
            : 0;
      return {
        modelId: m.modelId,
        modelName: m.modelName,
        turns: m.turns,
        totalTokens: m.totalTokens,
        cachedReadTokens: m.cachedReadTokens,
        cacheHitRate: promptDenom > 0 ? m.cachedReadTokens / promptDenom : 0,
        estimatedCostUsd: Number(m.estimatedCostUsd.toFixed(4)),
        share,
      };
    })
    .sort(
      (a, b) =>
        b.estimatedCostUsd - a.estimatedCostUsd ||
        b.totalTokens - a.totalTokens,
    );
}

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function buildDailySeries(turns: UsageTurnRecord[], days = 14): UsageDailySeriesItem[] {
  const now = new Date();
  const bucketMap = new Map<string, UsageDailySeriesItem>();
  const orderedKeys: string[] = [];

  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = toLocalDateKey(dt);
    orderedKeys.push(key);
    bucketMap.set(key, {
      date: key,
      label: `${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")}`,
      turns: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    });
  }

  for (const t of turns) {
    const dt = new Date(t.timestamp);
    if (Number.isNaN(dt.getTime())) continue;
    const key = toLocalDateKey(dt);
    const bucket = bucketMap.get(key);
    if (!bucket) continue;
    bucket.turns += 1;
    bucket.totalTokens += t.totalTokens;
    bucket.estimatedCostUsd = Number(
      (bucket.estimatedCostUsd + t.estimatedCostUsd).toFixed(4),
    );
  }

  return orderedKeys
    .map((key) => bucketMap.get(key))
    .filter((item): item is UsageDailySeriesItem => Boolean(item));
}

function buildSessionSummary(
  turns: UsageTurnRecord[],
  conversationId?: string,
): SessionUsageSummary | null {
  if (turns.length === 0) return null;

  let targetId = conversationId;
  let sessionTurns = targetId
    ? turns.filter((t) => t.conversationId === targetId)
    : [];

  if (sessionTurns.length === 0) {
    const latest = turns[turns.length - 1];
    if (!latest) return null;
    targetId = latest.conversationId;
    sessionTurns = turns.filter((t) => t.conversationId === targetId);
  }

  const lastTurn = sessionTurns[sessionTurns.length - 1] ?? null;
  if (!lastTurn) return null;

  let peakContextUsed = 0;
  let mostExpensiveTurnUsd = 0;
  for (const t of sessionTurns) {
    if (t.contextUsed > peakContextUsed) peakContextUsed = t.contextUsed;
    if (t.estimatedCostUsd > mostExpensiveTurnUsd) {
      mostExpensiveTurnUsd = t.estimatedCostUsd;
    }
  }

  return {
    conversationId: lastTurn.conversationId,
    threadTitle: lastTurn.threadTitle,
    projectName: lastTurn.projectName,
    modelName: lastTurn.modelName,
    stats: aggregateTurns(sessionTurns),
    contextUsed: lastTurn.contextUsed,
    contextSize: lastTurn.contextSize > 0 ? lastTurn.contextSize : 1_048_576,
    peakContextUsed,
    lastTurn,
    mostExpensiveTurnUsd: Number(mostExpensiveTurnUsd.toFixed(4)),
    recentTurns: [...sessionTurns].reverse().slice(0, 30),
  };
}

function buildActivityHeatmap(
  turns: UsageTurnRecord[],
  weeks = 39,
): UsageDailySeriesItem[] {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // 周一=0 .. 周日=6，让热力图对齐完整 7 行周视图，最后一列截止到本周
  const todayDayOfWeek = (today.getDay() + 6) % 7;
  const totalDays = (weeks - 1) * 7 + (todayDayOfWeek + 1);
  return buildDailySeries(turns, totalDays);
}

export async function getUsageDashboard(options?: {
  conversationId?: string;
  forceRefreshQuota?: boolean;
}): Promise<UsageDashboardResponse> {
  const [quota, ledger] = await Promise.all([
    fetchAccountQuota(options?.forceRefreshQuota ?? false),
    readLedger(),
  ]);

  const turns = ledger.turns;
  const now = new Date();
  const startOfTodayMs = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const oneDayAgoMs = now.getTime() - 24 * 60 * 60 * 1000;
  const sevenDaysAgoMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const thirtyDaysAgoMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;

  const todayTurns: UsageTurnRecord[] = [];
  const weekTurns: UsageTurnRecord[] = [];
  const monthTurns: UsageTurnRecord[] = [];
  let last24hTokens = 0;

  for (const t of turns) {
    const ts = new Date(t.timestamp).getTime();
    if (Number.isNaN(ts)) continue;
    if (ts >= oneDayAgoMs) {
      last24hTokens += t.totalTokens;
    }
    if (ts >= thirtyDaysAgoMs) {
      monthTurns.push(t);
      if (ts >= sevenDaysAgoMs) {
        weekTurns.push(t);
        if (ts >= startOfTodayMs) {
          todayTurns.push(t);
        }
      }
    }
  }

  const speedSamples = turns
    .filter((t) => typeof t.tokensPerSec === "number" && t.tokensPerSec > 0)
    .slice(-16);
  const latestSpeedTurn = speedSamples[speedSamples.length - 1] ?? null;
  const ttftSamples = turns
    .slice(-8)
    .map((t) => t.ttftMs)
    .filter((v): v is number => typeof v === "number" && v > 0);
  const avgTtftMs =
    ttftSamples.length > 0
      ? Math.round(
          ttftSamples.reduce((acc, v) => acc + v, 0) / ttftSamples.length,
        )
      : null;

  return {
    quota,
    activeSession: buildSessionSummary(turns, options?.conversationId),
    speed: {
      currentTokPerSec: latestSpeedTurn?.tokensPerSec ?? null,
      avgTtftMs,
      lastModelName: latestSpeedTurn?.modelName ?? null,
      lastTurnAt: latestSpeedTurn?.timestamp ?? null,
      sparkline: speedSamples.map((s) => ({
        timestamp: s.timestamp,
        tokPerSec: s.tokensPerSec ?? 0,
        ttftMs: s.ttftMs,
      })),
    },
    periods: {
      today: aggregateTurns(todayTurns),
      week: aggregateTurns(weekTurns),
      month: aggregateTurns(monthTurns),
    },
    last24hTokens,
    dailySeries: buildDailySeries(turns, 30),
    activityHeatmap: buildActivityHeatmap(turns, 39),
    modelBreakdownByPeriod: {
      today: buildModelBreakdown(todayTurns),
      week: buildModelBreakdown(weekTurns),
      month: buildModelBreakdown(monthTurns),
    },
    totalRecordedTurns: turns.length,
  };
}
