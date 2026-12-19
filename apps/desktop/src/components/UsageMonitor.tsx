import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  UsageAggregateBucket,
  UsageDashboardResponse,
  UsageModelBreakdownItem,
  UsageQuotaBucket,
} from "@workbench/contracts";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Gauge,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { workbenchApi } from "../api";

type PeriodKey = "month" | "week" | "today";

interface UsageMonitorProps {
  dark: boolean;
  conversationId: string;
  isStreaming: boolean;
  liveContext?: { used: number; size: number } | null;
  detailsOpen: boolean;
  onDetailsOpenChange: (open: boolean) => void;
}

function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  return String(Math.round(n));
}

function formatWindowSize(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_048_576;
    return Math.abs(m - Math.round(m)) < 0.08
      ? `${Math.round(m)}M`
      : `${(n / 1_000_000).toFixed(1)}M`;
  }
  return formatTokens(n);
}

function formatUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0.00";
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

function formatPct(fraction: number, digits = 1): string {
  const clamped = Math.max(0, Math.min(1, fraction));
  return `${(clamped * 100).toFixed(digits)}%`;
}

function formatCountdown(resetTime: string | null, compact = false): string {
  if (!resetTime) return "";
  const diffMs = new Date(resetTime).getTime() - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return compact ? "即将刷新" : "即将重置";
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (compact) {
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
  }
  if (days > 0) return `${days}天 ${hours}小时`;
  if (hours > 0) return `${hours}小时 ${minutes}分`;
  return `${minutes}分钟`;
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return "尚未记录";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 15) return "刚刚";
  if (diffSec < 60) return `${diffSec}s 前`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  return `${Math.floor(hr / 24)} 天前`;
}

/**
 * 计算周期内“按匀速消耗应剩余的配速基准线（0..1）”，用于对齐图二/图三的安全线刻度
 */
function computeRemainingPacingMark(bucket: UsageQuotaBucket): number | null {
  if (!bucket.resetTime) return null;
  const windowMs =
    bucket.window === "5h"
      ? 5 * 60 * 60 * 1000
      : bucket.window === "weekly" || bucket.window === "7d"
        ? 7 * 24 * 60 * 60 * 1000
        : null;
  if (!windowMs) return null;
  const remainingMs = new Date(bucket.resetTime).getTime() - Date.now();
  if (!Number.isFinite(remainingMs) || remainingMs <= 0 || remainingMs >= windowMs) {
    return null;
  }
  return Math.max(0.03, Math.min(0.97, remainingMs / windowMs));
}

function getQuotaBarColor(remainingFraction: number): string {
  if (remainingFraction <= 0.15) return "bg-red-500";
  if (remainingFraction <= 0.35) return "bg-amber-500";
  return "bg-emerald-500";
}

function getQuotaTextColor(remainingFraction: number): string {
  if (remainingFraction <= 0.15) return "text-red-500";
  if (remainingFraction <= 0.35) return "text-amber-500";
  return "text-emerald-500";
}

function SpeedSparkline({
  points,
  dark,
}: {
  points: Array<{ timestamp: string; tokPerSec: number }>;
  dark: boolean;
}) {
  if (points.length === 0) {
    return (
      <div
        className={`flex h-11 w-28 items-center justify-center rounded-md border border-dashed text-[10px] ${
          dark
            ? "border-zinc-800 text-zinc-500"
            : "border-zinc-200 text-zinc-400"
        }`}
      >
        暂无速度样本
      </div>
    );
  }

  const width = 120;
  const height = 42;
  const padX = 5;
  const padY = 6;
  const values = points.map((p) => p.tokPerSec);
  const minVal = Math.min(...values, 0);
  const maxVal = Math.max(...values, 10);
  const span = Math.max(1, maxVal - minVal);

  const coords = points.map((p, idx) => {
    const x =
      points.length === 1
        ? width - padX
        : padX + (idx / (points.length - 1)) * (width - padX * 2);
    const y =
      height - padY - ((p.tokPerSec - minVal) / span) * (height - padY * 2);
    return { x, y };
  });

  const pathD = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const last = coords[coords.length - 1];

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 overflow-visible"
      aria-label="输出速度趋势图"
    >
      <path
        d={pathD}
        fill="none"
        stroke={dark ? "#a1a1aa" : "#71717a"}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {last && (
        <circle
          cx={last.x}
          cy={last.y}
          r="3"
          fill="#3b82f6"
          stroke={dark ? "#18181b" : "#ffffff"}
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}

export function UsageMonitor({
  dark,
  conversationId,
  isStreaming,
  liveContext,
  detailsOpen,
  onDetailsOpenChange,
}: UsageMonitorProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [period, setPeriod] = useState<PeriodKey>("today");
  const [showTurnsDetail, setShowTurnsDetail] = useState(false);
  const [showAllModels, setShowAllModels] = useState(false);
  const [collapsed, setCollapsed] = useState({
    session: false,
    speed: false,
    quota: false,
    period: false,
  });

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const queryClient = useQueryClient();

  const dashboardQuery = useQuery({
    queryKey: ["usage-dashboard", conversationId],
    queryFn: () => workbenchApi.getUsageDashboard(conversationId, false),
    refetchInterval: popoverOpen || detailsOpen ? 30_000 : 90_000,
  });

  // 点击浮窗外部自动关闭浮窗
  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setPopoverOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [popoverOpen]);

  // ESC 关闭详情抽屉
  useEffect(() => {
    if (!detailsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDetailsOpenChange(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [detailsOpen, onDetailsOpenChange]);

  const handleForceRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const fresh = await workbenchApi.getUsageDashboard(conversationId, true);
      queryClient.setQueryData(["usage-dashboard", conversationId], fresh);
    } finally {
      setRefreshing(false);
    }
  };

  const data: UsageDashboardResponse | undefined = dashboardQuery.data;
  const quota = data?.quota;
  const session = data?.activeSession ?? null;
  const gemini5h = quota?.groups
    .find((g) => g.label === "Gemini")
    ?.buckets.find((b) => b.window === "5h");

  const effectiveContextUsed =
    liveContext && liveContext.used > 0
      ? liveContext.used
      : (session?.contextUsed ?? 0);
  const effectiveContextSize =
    liveContext && liveContext.size > 0
      ? liveContext.size
      : (session?.contextSize ?? 1_048_576);
  const contextRatio =
    effectiveContextSize > 0
      ? Math.min(1, effectiveContextUsed / effectiveContextSize)
      : 0;

  const periodStats: UsageAggregateBucket = useMemo(() => {
    if (!data) {
      return {
        turns: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedReadTokens: 0,
        thoughtTokens: 0,
        totalTokens: 0,
        cacheHitRate: 0,
        estimatedCostUsd: 0,
        estimatedSavedUsd: 0,
      };
    }
    return data.periods[period];
  }, [data, period]);

  const periodModels: UsageModelBreakdownItem[] = useMemo(() => {
    if (!data) return [];
    return data.modelBreakdownByPeriod[period];
  }, [data, period]);

  const dailySeries = data?.dailySeries ?? [];
  const maxDailyValue = useMemo(() => {
    let m = 0;
    for (const item of dailySeries) {
      const v = item.estimatedCostUsd > 0 ? item.estimatedCostUsd : item.totalTokens;
      if (v > m) m = v;
    }
    return m || 1;
  }, [dailySeries]);

  const palette = dark
    ? {
        popover: "bg-zinc-900 border-zinc-800 text-zinc-100 shadow-2xl",
        drawer: "bg-zinc-950 border-zinc-800 text-zinc-100",
        card: "bg-zinc-900/90 border-zinc-800",
        subtleCard: "bg-zinc-900/60 border-zinc-800/80",
        muted: "text-zinc-400",
        faint: "text-zinc-500",
        track: "bg-zinc-800",
        divider: "border-zinc-800",
        hover: "hover:bg-zinc-800/80",
        pill: "bg-indigo-500/20 text-indigo-300 border-indigo-500/30",
      }
    : {
        popover: "bg-white border-zinc-200 text-zinc-900 shadow-xl",
        drawer: "bg-white border-zinc-200 text-zinc-900",
        card: "bg-zinc-50/90 border-zinc-200/80",
        subtleCard: "bg-zinc-100/70 border-zinc-200/70",
        muted: "text-zinc-500",
        faint: "text-zinc-400",
        track: "bg-zinc-200",
        divider: "border-zinc-200",
        hover: "hover:bg-zinc-100",
        pill: "bg-indigo-50 text-indigo-600 border-indigo-200",
      };

  const visibleModels = showAllModels ? periodModels : periodModels.slice(0, 3);
  const hiddenModelCount = Math.max(0, periodModels.length - 3);

  // 上下文组成拆解（参考图二：历史缓存 / 新增输入 / 思考过程 / 模型回复）
  const lastTurn = session?.lastTurn ?? null;
  const ctxCached = lastTurn?.cachedReadTokens ?? 0;
  const ctxNewInput = lastTurn?.inputTokens ?? 0;
  const ctxThought = lastTurn?.thoughtTokens ?? 0;
  const ctxOutput = Math.max(0, (lastTurn?.outputTokens ?? 0) - ctxThought);
  const ctxBreakdownTotal = Math.max(
    1,
    ctxCached + ctxNewInput + ctxThought + ctxOutput,
  );

  return (
    <div ref={popoverRef} className="relative">
      {/* 左下角入口按钮（点击弹出图三风格的轻量用量浮窗） */}
      <button
        type="button"
        onClick={() => setPopoverOpen((v) => !v)}
        className={`mt-2 flex w-full items-center justify-between rounded-md border px-2 py-1 text-[11px] transition ${
          dark
            ? "border-zinc-800 bg-zinc-950/70 hover:border-indigo-500/50"
            : "border-zinc-200 bg-white hover:border-indigo-400/70"
        }`}
        title="查看官方额度、缓存命中率与上下文遥测"
      >
        <span className="inline-flex items-center gap-1.5">
          <Gauge className="h-3.5 w-3.5 text-indigo-500" />
          <span>用量与缓存</span>
        </span>
        <span className="inline-flex items-center gap-1 font-mono text-[10px]">
          {gemini5h ? (
            <span className={getQuotaTextColor(gemini5h.remainingFraction)}>
              {Math.round(gemini5h.remainingFraction * 100)}%
            </span>
          ) : (
            <span className={palette.muted}>查看</span>
          )}
          {session && session.stats.turns > 0 && (
            <span className={palette.faint}>
              · {Math.round(session.stats.cacheHitRate * 100)}%
            </span>
          )}
        </span>
      </button>

      {/* 第一层：对齐图三（qianyu 风格）的紧凑用量浮窗 */}
      {popoverOpen && (
        <div
          className={`absolute bottom-full left-0 z-40 mb-2 w-[286px] rounded-2xl border p-3.5 ${palette.popover}`}
        >
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-indigo-500" />
              <span className="text-sm font-semibold">
                {quota?.provider ?? "Antigravity"}
              </span>
              <span
                className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${palette.pill}`}
              >
                {quota?.tierName ?? "Pro"}
              </span>
            </div>
            {isStreaming && (
              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-500">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                运行中
              </span>
            )}
          </div>

          <div className={`space-y-2.5 rounded-xl border p-3 ${palette.card}`}>
            {quota?.groups && quota.groups.length > 0 ? (
              quota.groups.flatMap((group) =>
                group.buckets.map((bucket) => {
                  const pct = Math.round(bucket.remainingFraction * 100);
                  const windowLabel =
                    bucket.window === "5h"
                      ? "5h"
                      : bucket.window === "weekly"
                        ? "7d"
                        : bucket.window;
                  const countdown = formatCountdown(bucket.resetTime, true);
                  const pacingMark = computeRemainingPacingMark(bucket);

                  return (
                    <div
                      key={bucket.id}
                      className="grid grid-cols-[72px_50px_1fr_34px] items-center gap-2 text-xs"
                    >
                      <span className="truncate font-medium">
                        {group.label} · {windowLabel}
                      </span>
                      <span
                        className={`text-right font-mono text-[10px] ${palette.muted}`}
                      >
                        {countdown}
                      </span>
                      <div
                        className={`relative h-1.5 w-full overflow-hidden rounded-full ${palette.track}`}
                      >
                        <div
                          className={`h-full rounded-full transition-all ${getQuotaBarColor(bucket.remainingFraction)}`}
                          style={{ width: `${pct}%` }}
                        />
                        {pacingMark !== null && (
                          <div
                            className={`absolute top-0 bottom-0 w-[1.5px] ${
                              dark ? "bg-zinc-200/80" : "bg-zinc-900/75"
                            }`}
                            style={{ left: `${pacingMark * 100}%` }}
                            title={`当前时间基准剩余 ${Math.round(pacingMark * 100)}%`}
                          />
                        )}
                      </div>
                      <span
                        className={`text-right font-mono text-xs font-semibold ${getQuotaTextColor(bucket.remainingFraction)}`}
                      >
                        {pct}%
                      </span>
                    </div>
                  );
                }),
              )
            ) : (
              <div className={`py-2 text-center text-[11px] ${palette.muted}`}>
                {quota?.error ?? (dashboardQuery.isLoading ? "正在读取官方额度..." : "暂无额度数据")}
              </div>
            )}
          </div>

          {/* 轻量遥测速览条：展示缓存命中率与当前上下文 */}
          {session && session.stats.turns > 0 && (
            <div
              className={`mt-2.5 flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] ${palette.subtleCard}`}
            >
              <span className={palette.muted}>
                缓存命中{" "}
                <strong className="font-mono text-blue-500">
                  {formatPct(session.stats.cacheHitRate, 1)}
                </strong>
              </span>
              <span className={`font-mono ${palette.muted}`}>
                上下文{" "}
                <strong
                  className={
                    contextRatio >= 0.7 ? "text-amber-500" : undefined
                  }
                >
                  {formatTokens(effectiveContextUsed)}
                </strong>
                /{formatWindowSize(effectiveContextSize)}
              </span>
            </div>
          )}

          {/* 底部操作栏：对齐图三的「用量详情」+ 刷新按钮 */}
          <div
            className={`mt-3 flex items-center justify-between border-t pt-2.5 ${palette.divider}`}
          >
            <button
              type="button"
              onClick={() => {
                setPopoverOpen(false);
                onDetailsOpenChange(true);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium transition ${palette.hover}`}
            >
              <BarChart3 className="h-3.5 w-3.5 text-indigo-500" />
              <span>用量详情</span>
            </button>
            <div className="flex items-center gap-1">
              <span className={`text-[10px] ${palette.faint}`}>
                {quota?.fetchedAt ? formatRelativeTime(quota.fetchedAt) : ""}
              </span>
              <button
                type="button"
                onClick={() => void handleForceRefresh()}
                disabled={refreshing}
                className={`rounded-lg p-1.5 transition ${palette.hover}`}
                title="立即刷新官方限额"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${palette.muted} ${refreshing ? "animate-spin" : ""}`}
                />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 第二层：融合图一 + 图二的「用量详情」侧边抽屉 */}
      {detailsOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]">
          <button
            type="button"
            aria-label="关闭用量详情背景遮罩"
            className="flex-1 cursor-default"
            onClick={() => onDetailsOpenChange(false)}
          />
          <aside
            className={`flex h-full w-[440px] max-w-[92vw] flex-col border-l shadow-2xl ${palette.drawer}`}
          >
            {/* 顶部栏 */}
            <header
              className={`flex shrink-0 items-center justify-between border-b px-4 py-3 ${palette.divider}`}
            >
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-indigo-500" />
                <span className="text-sm font-semibold">Antigravity 用量</span>
                <span
                  className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${palette.pill}`}
                >
                  {quota?.tierName ?? "Pro"}
                </span>
                {isStreaming && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-blue-500">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-500" />
                    运行中
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <span className={`text-[11px] ${palette.faint}`}>
                  {quota?.fetchedAt ? formatRelativeTime(quota.fetchedAt) : ""}
                </span>
                <button
                  type="button"
                  onClick={() => void handleForceRefresh()}
                  disabled={refreshing}
                  className={`rounded-md p-1.5 transition ${palette.hover}`}
                  title="刷新官方额度与遥测数据"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${palette.muted} ${refreshing ? "animate-spin" : ""}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => onDetailsOpenChange(false)}
                  className={`rounded-md p-1.5 transition ${palette.hover}`}
                  title="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            {/* 可滚动主体 */}
            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3.5">
              {/* 区块 1：当前会话（图二核心区） */}
              <section className={`border-b pb-4 ${palette.divider}`}>
                <button
                  type="button"
                  onClick={() =>
                    setCollapsed((c) => ({ ...c, session: !c.session }))
                  }
                  className="mb-2 flex w-full items-center justify-between text-left"
                >
                  <span className="inline-flex items-center gap-1 text-xs font-semibold">
                    <span>当前会话</span>
                    {collapsed.session ? (
                      <ChevronRight className="h-3.5 w-3.5 opacity-60" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                    )}
                  </span>
                  {session && (
                    <span className={`font-mono text-[11px] ${palette.faint}`}>
                      {session.conversationId.slice(-8)} ·{" "}
                      {formatRelativeTime(session.lastTurn?.timestamp ?? null)}
                    </span>
                  )}
                </button>

                {!collapsed.session &&
                  (session ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                          <span className="truncate text-xs font-medium">
                            {session.projectName} / {session.threadTitle}
                          </span>
                        </div>
                        <span className={`shrink-0 text-[11px] font-medium ${palette.muted}`}>
                          {session.modelName}
                        </span>
                      </div>

                      <div className="flex items-end justify-between">
                        <div className="flex items-baseline gap-2">
                          <span className="font-mono text-2xl font-bold tracking-tight">
                            {formatUsd(session.stats.estimatedCostUsd)}
                          </span>
                          <span className={`text-[10px] ${palette.faint}`}>
                            等效 API 估算
                          </span>
                        </div>
                        <span className={`text-[11px] ${palette.muted}`}>
                          桌面 · {session.stats.turns} 轮
                        </span>
                      </div>

                      {/* 3 列 Token 指标 */}
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <div className={`flex items-center gap-1 text-[11px] ${palette.muted}`}>
                            <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                            <span>新增输入</span>
                          </div>
                          <div className="mt-0.5 font-mono text-sm font-semibold">
                            {formatTokens(session.stats.inputTokens)}
                          </div>
                        </div>
                        <div>
                          <div className={`flex items-center gap-1 text-[11px] ${palette.muted}`}>
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            <span>输出</span>
                          </div>
                          <div className="mt-0.5 font-mono text-sm font-semibold">
                            {formatTokens(session.stats.outputTokens)}
                          </div>
                        </div>
                        <div>
                          <div className={`flex items-center gap-1 text-[11px] ${palette.muted}`}>
                            <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
                            <span>缓存命中</span>
                          </div>
                          <div className="mt-0.5 font-mono text-sm font-semibold text-blue-500">
                            {formatTokens(session.stats.cachedReadTokens)}
                          </div>
                        </div>
                      </div>

                      {/* 缓存命中率条 */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className={palette.muted}>缓存命中率</span>
                          <span className="font-mono">
                            {session.stats.estimatedSavedUsd > 0 && (
                              <span className={`mr-1.5 ${palette.faint}`}>
                                省 {formatUsd(session.stats.estimatedSavedUsd)}
                              </span>
                            )}
                            <strong className="font-semibold">
                              {formatPct(session.stats.cacheHitRate, 1)}
                            </strong>
                          </span>
                        </div>
                        <div
                          className={`h-1.5 w-full overflow-hidden rounded-full ${palette.track}`}
                        >
                          <div
                            className="h-full rounded-full bg-blue-500 transition-all"
                            style={{
                              width: `${Math.min(100, session.stats.cacheHitRate * 100)}%`,
                            }}
                          />
                        </div>
                      </div>

                      {/* 上下文窗口占用与防降智提醒 */}
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium">上下文</span>
                            {contextRatio >= 0.7 ? (
                              <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-500">
                                <AlertTriangle className="h-2.5 w-2.5" />
                                建议新开会话防降智
                              </span>
                            ) : (
                              <span className={palette.faint}>健康区间</span>
                            )}
                          </div>
                          <span className="font-mono text-[11px]">
                            <strong>{formatTokens(effectiveContextUsed)}</strong>{" "}
                            <span className={palette.faint}>
                              / {formatWindowSize(effectiveContextSize)} · 峰值{" "}
                              {formatTokens(session.peakContextUsed)}
                            </span>
                          </span>
                        </div>

                        <div
                          className={`flex h-1.5 w-full overflow-hidden rounded-full ${palette.track}`}
                        >
                          <div
                            className="bg-blue-500 transition-all"
                            style={{
                              width: `${Math.min(100, contextRatio * 100 * (ctxCached / ctxBreakdownTotal))}%`,
                            }}
                          />
                          <div
                            className="bg-zinc-500 transition-all"
                            style={{
                              width: `${Math.min(100, contextRatio * 100 * (ctxNewInput / ctxBreakdownTotal))}%`,
                            }}
                          />
                          <div
                            className="bg-amber-500 transition-all"
                            style={{
                              width: `${Math.min(100, contextRatio * 100 * (ctxThought / ctxBreakdownTotal))}%`,
                            }}
                          />
                          <div
                            className="bg-emerald-500 transition-all"
                            style={{
                              width: `${Math.min(100, contextRatio * 100 * (ctxOutput / ctxBreakdownTotal))}%`,
                            }}
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
                          <div className="flex items-center justify-between">
                            <span className={`inline-flex items-center gap-1.5 ${palette.muted}`}>
                              <span className="h-2 w-2 rounded-sm bg-blue-500" />
                              历史缓存
                            </span>
                            <span className="font-mono">
                              {formatTokens(ctxCached)}{" "}
                              <span className={palette.faint}>
                                {Math.round((ctxCached / ctxBreakdownTotal) * 100)}%
                              </span>
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className={`inline-flex items-center gap-1.5 ${palette.muted}`}>
                              <span className="h-2 w-2 rounded-sm bg-zinc-500" />
                              新增输入
                            </span>
                            <span className="font-mono">
                              {formatTokens(ctxNewInput)}{" "}
                              <span className={palette.faint}>
                                {Math.round((ctxNewInput / ctxBreakdownTotal) * 100)}%
                              </span>
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className={`inline-flex items-center gap-1.5 ${palette.muted}`}>
                              <span className="h-2 w-2 rounded-sm bg-amber-500" />
                              思考过程
                            </span>
                            <span className="font-mono">
                              {formatTokens(ctxThought)}{" "}
                              <span className={palette.faint}>
                                {Math.round((ctxThought / ctxBreakdownTotal) * 100)}%
                              </span>
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className={`inline-flex items-center gap-1.5 ${palette.muted}`}>
                              <span className="h-2 w-2 rounded-sm bg-emerald-500" />
                              模型回复
                            </span>
                            <span className="font-mono">
                              {formatTokens(ctxOutput)}{" "}
                              <span className={palette.faint}>
                                {Math.round((ctxOutput / ctxBreakdownTotal) * 100)}%
                              </span>
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* 单次请求明细折叠 */}
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => setShowTurnsDetail((v) => !v)}
                          className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs transition ${palette.hover}`}
                        >
                          <span className="inline-flex items-center gap-1 font-medium">
                            <span>单次请求明细</span>
                            {showTurnsDetail ? (
                              <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 opacity-60" />
                            )}
                          </span>
                          <span className="font-mono text-[11px]">
                            <span className="text-amber-500">
                              最贵 {formatUsd(session.mostExpensiveTurnUsd)}
                            </span>
                            <span className={`ml-1.5 ${palette.faint}`}>
                              · {session.stats.turns} 轮
                            </span>
                          </span>
                        </button>

                        {showTurnsDetail && (
                          <div
                            className={`mt-1.5 max-h-48 space-y-1.5 overflow-y-auto rounded-lg border p-2 ${palette.subtleCard}`}
                          >
                            {session.recentTurns.map((turn) => {
                              const denom =
                                turn.inputTokens + turn.cachedReadTokens;
                              const hitRate =
                                denom > 0 ? turn.cachedReadTokens / denom : 0;
                              return (
                                <div
                                  key={turn.id}
                                  className={`rounded-md border px-2 py-1.5 text-[11px] ${palette.card}`}
                                >
                                  <div className="flex items-center justify-between">
                                    <span className="truncate font-medium">
                                      {turn.modelName}
                                    </span>
                                    <span className="font-mono font-semibold">
                                      {formatUsd(turn.estimatedCostUsd)}
                                    </span>
                                  </div>
                                  <div
                                    className={`mt-0.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] ${palette.muted}`}
                                  >
                                    <span>
                                      入 {formatTokens(turn.inputTokens)} · 缓{" "}
                                      {formatTokens(turn.cachedReadTokens)} (
                                      {Math.round(hitRate * 100)}%) · 出{" "}
                                      {formatTokens(turn.outputTokens)}
                                    </span>
                                    <span>
                                      {turn.tokensPerSec
                                        ? `${turn.tokensPerSec} tok/s`
                                        : "--"}{" "}
                                      ·{" "}
                                      {turn.ttftMs
                                        ? `TTFT ${(turn.ttftMs / 1000).toFixed(1)}s`
                                        : "--"}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div
                      className={`rounded-lg border border-dashed p-3 text-center text-xs ${palette.muted} ${palette.divider}`}
                    >
                      在工作台发送第一条 ACP 对话后，这里会自动记录缓存命中率、上下文构成与单次明细。
                    </div>
                  ))}
              </section>

              {/* 区块 2：输出速度 & TTFT（图二中段） */}
              <section className={`border-b pb-4 ${palette.divider}`}>
                <button
                  type="button"
                  onClick={() =>
                    setCollapsed((c) => ({ ...c, speed: !c.speed }))
                  }
                  className="mb-2 flex w-full items-center justify-between text-left"
                >
                  <span className="inline-flex items-center gap-1 text-xs font-semibold">
                    <span>输出速度</span>
                    {collapsed.speed ? (
                      <ChevronRight className="h-3.5 w-3.5 opacity-60" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                    )}
                  </span>
                  <span className={`inline-flex items-center gap-1 text-[11px] ${palette.muted}`}>
                    <Activity className="h-3 w-3 text-emerald-500" />
                    {data?.speed.lastTurnAt
                      ? formatRelativeTime(data.speed.lastTurnAt)
                      : "等待样本"}
                  </span>
                </button>

                {!collapsed.speed && (
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-baseline gap-1.5">
                        <span className="font-mono text-2xl font-bold">
                          {data?.speed.currentTokPerSec ?? "--"}
                        </span>
                        <span className={`text-xs ${palette.muted}`}>
                          tok/s
                        </span>
                        <span className={`text-xs ${palette.faint}`}>·</span>
                        <span className={`font-mono text-xs ${palette.muted}`}>
                          TTFT{" "}
                          {data?.speed.avgTtftMs
                            ? `${(data.speed.avgTtftMs / 1000).toFixed(1)}s`
                            : "--"}
                        </span>
                      </div>
                      <div className={`mt-0.5 text-[11px] ${palette.faint}`}>
                        最近 {data?.speed.sparkline.length ?? 0} 轮 ·{" "}
                        {data?.speed.lastModelName ?? "Antigravity ACP"}
                      </div>
                    </div>
                    <SpeedSparkline
                      points={data?.speed.sparkline ?? []}
                      dark={dark}
                    />
                  </div>
                )}
              </section>

              {/* 区块 3：官方用量限额（5 小时 / 本周） */}
              <section className={`border-b pb-4 ${palette.divider}`}>
                <button
                  type="button"
                  onClick={() =>
                    setCollapsed((c) => ({ ...c, quota: !c.quota }))
                  }
                  className="mb-2.5 flex w-full items-center justify-between text-left"
                >
                  <span className="inline-flex items-center gap-1 text-xs font-semibold">
                    <span>用量限额（账号全局剩余）</span>
                    {collapsed.quota ? (
                      <ChevronRight className="h-3.5 w-3.5 opacity-60" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                    )}
                  </span>
                  <span className={`text-[11px] ${palette.faint}`}>
                    官方 agy usage
                  </span>
                </button>

                {!collapsed.quota && (
                  <div className="space-y-3.5">
                    {quota?.groups && quota.groups.length > 0 ? (
                      quota.groups.map((group) => (
                        <div key={group.name} className="space-y-2.5">
                          <div
                            className={`text-xs font-semibold ${
                              group.label === "Gemini"
                                ? "text-blue-500"
                                : "text-indigo-500"
                            }`}
                          >
                            {group.label === "Gemini" ? "Gemini" : "第三方模型"}
                          </div>
                          {group.buckets.map((bucket) => {
                            const remainingPct = Math.round(
                              bucket.remainingFraction * 100,
                            );
                            const pacingMark = computeRemainingPacingMark(bucket);
                            const title =
                              bucket.window === "5h"
                                ? "5 小时"
                                : bucket.window === "weekly"
                                  ? "本周"
                                  : bucket.name;
                            const countdown = formatCountdown(
                              bucket.resetTime,
                              false,
                            );
                            return (
                              <div key={bucket.id} className="space-y-1">
                                <div className="flex items-center justify-between text-xs">
                                  <span className="font-medium">{title}</span>
                                  <span
                                    className={`font-mono font-semibold ${getQuotaTextColor(bucket.remainingFraction)}`}
                                  >
                                    剩余 {remainingPct}%
                                  </span>
                                </div>
                                <div
                                  className={`relative h-1.5 w-full overflow-hidden rounded-full ${palette.track}`}
                                >
                                  <div
                                    className={`h-full rounded-full transition-all ${getQuotaBarColor(bucket.remainingFraction)}`}
                                    style={{ width: `${remainingPct}%` }}
                                  />
                                  {pacingMark !== null && (
                                    <div
                                      className={`absolute top-0 bottom-0 w-[1.5px] ${
                                        dark ? "bg-zinc-200/80" : "bg-zinc-900/75"
                                      }`}
                                      style={{ left: `${pacingMark * 100}%` }}
                                    />
                                  )}
                                </div>
                                <div
                                  className={`flex items-center justify-between text-[10px] ${palette.faint}`}
                                >
                                  <span>
                                    {pacingMark !== null
                                      ? `时间配速基准 ${Math.round(pacingMark * 100)}%`
                                      : "满额待激活"}
                                  </span>
                                  <span>
                                    {countdown
                                      ? `重置倒计时 ${countdown}`
                                      : "未激活"}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ))
                    ) : (
                      <div className={`text-xs ${palette.muted}`}>
                        {quota?.error ?? "暂未获取到官方额度"}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* 区块 4：本期消耗 + 14 天趋势 + 按模型拆解（图一 + 图二底部） */}
              <section className="space-y-3 pb-2">
                <button
                  type="button"
                  onClick={() =>
                    setCollapsed((c) => ({ ...c, period: !c.period }))
                  }
                  className="flex w-full items-center justify-between text-left"
                >
                  <span className="inline-flex items-center gap-1 text-xs font-semibold">
                    <span>本期消耗（工作台账本）</span>
                    {collapsed.period ? (
                      <ChevronRight className="h-3.5 w-3.5 opacity-60" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                    )}
                  </span>
                  <span className={`font-mono text-[11px] ${palette.faint}`}>
                    累计 {data?.totalRecordedTurns ?? 0} 次请求
                  </span>
                </button>

                {!collapsed.period && (
                  <div className="space-y-3">
                    {/* 周期切换 Tab */}
                    <div
                      className={`grid grid-cols-3 rounded-lg p-0.5 text-xs ${
                        dark ? "bg-zinc-900" : "bg-zinc-100"
                      }`}
                    >
                      {(
                        [
                          { id: "month", label: "近 30 天" },
                          { id: "week", label: "近 7 天" },
                          { id: "today", label: "今日" },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setPeriod(tab.id);
                            setShowAllModels(false);
                          }}
                          className={`rounded-md py-1 text-center font-medium transition ${
                            period === tab.id
                              ? dark
                                ? "bg-zinc-800 text-zinc-100 shadow-sm"
                                : "bg-white text-zinc-900 shadow-sm"
                              : palette.muted
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {/* 总额 + 14 天迷你柱状图 */}
                    <div className="flex items-end justify-between gap-3">
                      <div>
                        <div className="font-mono text-2xl font-bold tracking-tight">
                          {formatUsd(periodStats.estimatedCostUsd)}
                        </div>
                        <div className={`text-[11px] ${palette.faint}`}>
                          {period === "today"
                            ? "今日等效消耗"
                            : period === "week"
                              ? "近 7 天等效消耗"
                              : "近 30 天等效消耗"}
                        </div>
                      </div>

                      <div className="flex h-11 items-end gap-1">
                        {dailySeries.map((item, idx) => {
                          const raw =
                            item.estimatedCostUsd > 0
                              ? item.estimatedCostUsd
                              : item.totalTokens;
                          const heightPct =
                            raw > 0
                              ? Math.max(14, Math.round((raw / maxDailyValue) * 100))
                              : 8;
                          const isToday = idx === dailySeries.length - 1;
                          return (
                            <div
                              key={item.date}
                              className={`w-1.5 rounded-t transition-all ${
                                isToday
                                  ? "bg-blue-500"
                                  : dark
                                    ? "bg-zinc-700"
                                    : "bg-zinc-300"
                              }`}
                              style={{ height: `${heightPct}%` }}
                              title={`${item.date}: ${item.turns} 次 · ${formatTokens(item.totalTokens)} tokens · ${formatUsd(item.estimatedCostUsd)}`}
                            />
                          );
                        })}
                      </div>
                    </div>

                    {/* 周期汇总行 */}
                    <div className="flex items-center justify-between text-[11px]">
                      <span>
                        <span className={palette.muted}>总 Tokens </span>
                        <strong className="font-mono">
                          {formatTokens(periodStats.totalTokens)}
                        </strong>
                      </span>
                      <span>
                        <span className={palette.muted}>请求 </span>
                        <strong className="font-mono">
                          {periodStats.turns}
                        </strong>
                      </span>
                      <span>
                        <span className={palette.muted}>缓存省 </span>
                        <strong className="font-mono text-emerald-500">
                          {formatUsd(periodStats.estimatedSavedUsd)}
                        </strong>
                      </span>
                    </div>

                    {/* 新增输入 / 输出 / 缓存命中 */}
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <div className={`text-[10px] ${palette.muted}`}>
                          ● 新增输入
                        </div>
                        <div className="font-mono text-xs font-semibold">
                          {formatTokens(periodStats.inputTokens)}
                        </div>
                      </div>
                      <div>
                        <div className={`text-[10px] ${palette.muted}`}>
                          ● 输出
                        </div>
                        <div className="font-mono text-xs font-semibold">
                          {formatTokens(periodStats.outputTokens)}
                        </div>
                      </div>
                      <div>
                        <div className={`text-[10px] ${palette.muted}`}>
                          <span className="text-blue-500">●</span> 缓存命中
                        </div>
                        <div className="font-mono text-xs font-semibold text-blue-500">
                          {formatTokens(periodStats.cachedReadTokens)}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className={palette.muted}>周期缓存命中率</span>
                        <strong className="font-mono">
                          {formatPct(periodStats.cacheHitRate, 1)}
                        </strong>
                      </div>
                      <div
                        className={`h-1.5 w-full overflow-hidden rounded-full ${palette.track}`}
                      >
                        <div
                          className="h-full rounded-full bg-blue-500 transition-all"
                          style={{
                            width: `${Math.min(100, periodStats.cacheHitRate * 100)}%`,
                          }}
                        />
                      </div>
                    </div>

                    {/* 按模型拆解（对齐图一） */}
                    <div className={`border-t pt-3 ${palette.divider}`}>
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="font-semibold">按模型拆解</span>
                        <span className={`font-mono text-[11px] ${palette.faint}`}>
                          {periodModels.length} 个模型
                        </span>
                      </div>
                      {visibleModels.length > 0 ? (
                        <div className="space-y-2">
                          {visibleModels.map((m) => (
                            <div
                              key={m.modelId}
                              className={`rounded-lg border px-2.5 py-2 text-xs ${palette.card}`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate font-medium">
                                  {m.modelName}
                                </span>
                                <span className="shrink-0 font-mono font-semibold">
                                  {formatUsd(m.estimatedCostUsd)}
                                </span>
                              </div>
                              <div
                                className={`mt-1 flex items-center justify-between font-mono text-[10px] ${palette.muted}`}
                              >
                                <span>
                                  {m.turns} 次 · {formatTokens(m.totalTokens)}{" "}
                                  tokens
                                </span>
                                <span>
                                  缓存 {Math.round(m.cacheHitRate * 100)}% · 占{" "}
                                  {Math.round(m.share * 100)}%
                                </span>
                              </div>
                            </div>
                          ))}
                          {hiddenModelCount > 0 && (
                            <button
                              type="button"
                              onClick={() => setShowAllModels((v) => !v)}
                              className={`w-full rounded-lg py-1 text-center text-[11px] font-medium transition ${palette.muted} ${palette.hover}`}
                            >
                              {showAllModels
                                ? "收起其他模型"
                                : `展开其余 ${hiddenModelCount} 个模型明细`}
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className={`text-xs ${palette.faint}`}>
                          该周期暂无工作台调用记录
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </section>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
