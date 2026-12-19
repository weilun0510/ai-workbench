import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  UsageAggregateBucket,
  UsageDailySeriesItem,
  UsageDashboardResponse,
  UsageModelBreakdownItem,
  UsageQuotaBucket,
} from "@workbench/contracts";
import {
  Activity,
  AlertTriangle,
  AlignLeft,
  ChevronDown,
  ChevronRight,
  Gauge,
  RefreshCw,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { workbenchApi } from "../api";

type PeriodKey = "month" | "week" | "today";
type PopoverTab = "overview" | "antigravity" | "cache";

interface UsageMonitorProps {
  dark: boolean;
  conversationId: string;
  isStreaming: boolean;
  liveContext?: { used: number; size: number } | null;
  detailsOpen: boolean;
  onDetailsOpenChange: (open: boolean) => void;
  compactTrigger?: boolean;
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

function formatQuotaPct(fraction: number): string {
  const pct = Math.max(0, Math.min(100, fraction * 100));
  if (pct >= 99.95) return "100%";
  if (pct <= 0.05) return "0%";
  const rounded1 = Math.round(pct * 10) / 10;
  return Number.isInteger(rounded1) ? `${rounded1}%` : `${rounded1.toFixed(1)}%`;
}

function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return "--:--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function formatCountdown(resetTime: string | null, compact = false): string {
  if (!resetTime) return "";
  const diffMs = new Date(resetTime).getTime() - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0)
    return compact ? "即将刷新" : "即将重置";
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
  const diffSec = Math.max(
    0,
    Math.floor((Date.now() - new Date(iso).getTime()) / 1000),
  );
  if (diffSec < 15) return "刚刚";
  if (diffSec < 60) return `${diffSec}s 前`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  return `${Math.floor(hr / 24)} 天前`;
}

/**
 * 计算周期内“按匀速消耗应剩余的配速基准线（0..1）”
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
  if (
    !Number.isFinite(remainingMs) ||
    remainingMs <= 0 ||
    remainingMs >= windowMs
  ) {
    return null;
  }
  return Math.max(0.03, Math.min(0.97, remainingMs / windowMs));
}

function getQuotaBarColor(remainingFraction: number): string {
  if (remainingFraction <= 0.15) return "bg-rose-500";
  if (remainingFraction <= 0.35) return "bg-amber-400";
  return "bg-emerald-400";
}

function getQuotaTextColor(remainingFraction: number, dark: boolean): string {
  if (remainingFraction <= 0.15) return "text-rose-400";
  if (remainingFraction <= 0.35) return "text-amber-400";
  return dark ? "text-emerald-400" : "text-emerald-600";
}

function AntigravityGlyph({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="ag-arch-grad" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#3b82f6" />
          <stop offset="50%" stopColor="#6366f1" />
          <stop offset="100%" stopColor="#ec4899" />
        </linearGradient>
      </defs>
      <path
        d="M5.2 19.2c1.8-4.7 3.8-11.2 6.8-14.2 3 3 5 9.5 6.8 14.2-2.2-1.4-4.2-4.6-6.8-4.6s-4.6 3.2-6.8 4.6Z"
        fill="url(#ag-arch-grad)"
      />
    </svg>
  );
}

function ProviderBadge({
  dark,
  size = "md",
}: {
  dark: boolean;
  size?: "sm" | "md";
}) {
  const cls =
    size === "sm" ? "h-4 w-4 rounded-[4px]" : "h-5 w-5 rounded-[6px]";
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center ${cls} ${
        dark ? "bg-white shadow-sm" : "border border-zinc-200 bg-white shadow-sm"
      }`}
    >
      <AntigravityGlyph className={size === "sm" ? "h-3 w-3" : "h-3.5 w-3.5"} />
    </span>
  );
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

/**
 * 30 天本机用量柱状图（对齐 qianyu 新版 UI：空天为细横线，有量天为圆角竖柱）
 */
function LocalUsageBars({
  series,
  dark,
}: {
  series: UsageDailySeriesItem[];
  dark: boolean;
}) {
  const padded = useMemo(() => {
    if (series.length >= 30) return series.slice(-30);
    const missing = 30 - series.length;
    const filler: UsageDailySeriesItem[] = Array.from(
      { length: missing },
      (_, idx) => ({
        date: `empty_${idx}`,
        label: "",
        turns: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      }),
    );
    return [...filler, ...series];
  }, [series]);

  const maxTokens = useMemo(() => {
    let m = 0;
    for (const d of padded) {
      if (d.totalTokens > m) m = d.totalTokens;
    }
    return m;
  }, [padded]);

  const lastActiveIdx = useMemo(() => {
    for (let i = padded.length - 1; i >= 0; i -= 1) {
      if ((padded[i]?.totalTokens ?? 0) > 0) return i;
    }
    return -1;
  }, [padded]);

  return (
    <div className="flex h-11 flex-1 items-end justify-between gap-[3px] px-1">
      {padded.map((day, idx) => {
        const hasData = day.totalTokens > 0 && maxTokens > 0;
        const heightPct = hasData
          ? Math.max(18, Math.round((day.totalTokens / maxTokens) * 100))
          : 0;
        const isPeak = hasData && day.totalTokens === maxTokens;
        const isLatestActive = idx === lastActiveIdx;

        return (
          <div
            key={day.date}
            className="flex h-full flex-1 items-end justify-center"
            title={
              day.label
                ? `${day.date}: ${day.turns} 次 · ${formatTokens(day.totalTokens)} tokens`
                : undefined
            }
          >
            {hasData ? (
              <div
                className={`w-full max-w-[4.5px] rounded-full transition-all ${
                  isPeak || isLatestActive
                    ? dark
                      ? "bg-zinc-100"
                      : "bg-zinc-900"
                    : dark
                      ? "bg-zinc-500/80"
                      : "bg-zinc-400"
                }`}
                style={{ height: `${heightPct}%` }}
              />
            ) : (
              <div
                className={`h-[2.5px] w-full max-w-[4.5px] rounded-full ${
                  dark ? "bg-white/15" : "bg-zinc-300/80"
                }`}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * GitHub 风格 Token 活动热力图（对齐 qianyu 新版 UI）
 */
function TokenActivityHeatmap({
  data,
  dark,
}: {
  data: UsageDailySeriesItem[];
  dark: boolean;
}) {
  const [hovered, setHovered] = useState<UsageDailySeriesItem | null>(null);

  const { columns, maxVal, monthLabels } = useMemo(() => {
    const items = data.length > 0 ? data : [];
    const cols: Array<Array<UsageDailySeriesItem | null>> = [];
    for (let i = 0; i < items.length; i += 7) {
      const slice: Array<UsageDailySeriesItem | null> = items.slice(i, i + 7);
      while (slice.length < 7) slice.push(null);
      cols.push(slice);
    }

    let max = 0;
    for (const d of items) {
      if (d.totalTokens > max) max = d.totalTokens;
    }

    // 计算每一列底部对应的月份标签，确保清晰不重叠
    const labels: Array<{ colIdx: number; label: string }> = [];
    let lastMonth = -1;
    cols.forEach((col, colIdx) => {
      const firstValid = col.find((c): c is UsageDailySeriesItem => Boolean(c));
      if (!firstValid) return;
      const dt = new Date(`${firstValid.date}T00:00:00`);
      if (Number.isNaN(dt.getTime())) return;
      const m = dt.getMonth() + 1;
      if (m !== lastMonth) {
        // 避免首列和次列太挤
        const prev = labels[labels.length - 1];
        if (!prev || colIdx - prev.colIdx >= 3) {
          labels.push({ colIdx, label: `${m}月` });
          lastMonth = m;
        }
      }
    });

    return { columns: cols, maxVal: max, monthLabels: labels };
  }, [data]);

  const getCellLevel = (tokens: number): 0 | 1 | 2 | 3 | 4 => {
    if (tokens <= 0 || maxVal <= 0) return 0;
    const ratio = tokens / maxVal;
    if (ratio >= 0.78) return 4;
    if (ratio >= 0.5) return 3;
    if (ratio >= 0.24) return 2;
    return 1;
  };

  const levelClasses = dark
    ? [
        "bg-white/[0.06]",
        "bg-zinc-500/45",
        "bg-zinc-400/70",
        "bg-zinc-200/85",
        "bg-zinc-50",
      ]
    : [
        "bg-zinc-200/75",
        "bg-emerald-200",
        "bg-emerald-400",
        "bg-emerald-500",
        "bg-emerald-700",
      ];

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold">Token 活动</span>
          {hovered && (
            <span
              className={`font-mono text-[10px] ${
                dark ? "text-zinc-300" : "text-zinc-600"
              }`}
            >
              {hovered.date.slice(5)} · {formatTokens(hovered.totalTokens)}
            </span>
          )}
        </div>
        <div
          className={`flex items-center gap-1 text-[10px] ${
            dark ? "text-zinc-400" : "text-zinc-500"
          }`}
        >
          <span>少</span>
          {levelClasses.map((cls, idx) => (
            <span
              key={idx}
              className={`h-[9px] w-[9px] rounded-[2px] ${cls}`}
            />
          ))}
          <span>多</span>
        </div>
      </div>

      {columns.length > 0 ? (
        <div className="space-y-1.5">
          <div className="flex justify-between gap-[2.5px]">
            {columns.map((col, colIdx) => (
              <div key={colIdx} className="flex flex-1 flex-col gap-[2.5px]">
                {col.map((cell, rowIdx) => {
                  if (!cell) {
                    return (
                      <div
                        key={`pad_${colIdx}_${rowIdx}`}
                        className="aspect-square w-full rounded-[2px] bg-transparent"
                      />
                    );
                  }
                  const lvl = getCellLevel(cell.totalTokens);
                  return (
                    <button
                      key={cell.date}
                      type="button"
                      onMouseEnter={() => setHovered(cell)}
                      onMouseLeave={() => setHovered(null)}
                      title={`${cell.date}: ${cell.turns} 次 · ${formatTokens(cell.totalTokens)} tokens · ${formatUsd(cell.estimatedCostUsd)}`}
                      className={`aspect-square w-full rounded-[2px] transition-transform hover:scale-125 ${levelClasses[lvl]}`}
                    />
                  );
                })}
              </div>
            ))}
          </div>

          {/* 月份标签 */}
          <div className="relative h-3.5 w-full">
            {monthLabels.map((m) => (
              <span
                key={`${m.colIdx}_${m.label}`}
                className={`absolute top-0 text-[10px] whitespace-nowrap ${
                  dark ? "text-zinc-400" : "text-zinc-500"
                }`}
                style={{
                  left: `${(m.colIdx / Math.max(1, columns.length)) * 100}%`,
                }}
              >
                {m.label}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div
          className={`rounded-lg border border-dashed py-4 text-center text-[11px] ${
            dark
              ? "border-zinc-700 text-zinc-500"
              : "border-zinc-200 text-zinc-400"
          }`}
        >
          发送首条对话后自动点亮活动热力图
        </div>
      )}
    </div>
  );
}

export function UsageMonitor({
  dark,
  conversationId,
  isStreaming,
  liveContext,
  detailsOpen,
  onDetailsOpenChange,
  compactTrigger = false,
}: UsageMonitorProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PopoverTab>("overview");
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

  const geminiGroup = quota?.groups.find((g) => g.label === "Gemini");
  const thirdPartyGroup = quota?.groups.find((g) => g.label !== "Gemini");
  const gemini5h = geminiGroup?.buckets.find((b) => b.window === "5h");

  // 对齐 qianyu 新版 UI 行名称：Google 模型 / 其他模型
  const overviewRows = useMemo(() => {
    const rows: Array<{
      id: string;
      label: string;
      bucket5h: UsageQuotaBucket | null;
      bucket7d: UsageQuotaBucket | null;
    }> = [];
    if (geminiGroup) {
      rows.push({
        id: "google",
        label: "Google 模型",
        bucket5h: geminiGroup.buckets.find((b) => b.window === "5h") ?? null,
        bucket7d:
          geminiGroup.buckets.find(
            (b) => b.window === "weekly" || b.window === "7d",
          ) ?? null,
      });
    }
    if (thirdPartyGroup) {
      rows.push({
        id: "other",
        label: "其他模型",
        bucket5h:
          thirdPartyGroup.buckets.find((b) => b.window === "5h") ?? null,
        bucket7d:
          thirdPartyGroup.buckets.find(
            (b) => b.window === "weekly" || b.window === "7d",
          ) ?? null,
      });
    }
    return rows;
  }, [geminiGroup, thirdPartyGroup]);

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
  const last30dTokens = data?.periods.month.totalTokens ?? 0;
  const last24hTokens =
    data?.last24hTokens ?? data?.periods.today.totalTokens ?? 0;

  const maxDailyValue = useMemo(() => {
    let m = 0;
    for (const item of dailySeries) {
      const v =
        item.estimatedCostUsd > 0 ? item.estimatedCostUsd : item.totalTokens;
      if (v > m) m = v;
    }
    return m || 1;
  }, [dailySeries]);

  const palette = dark
    ? {
        popover:
          "bg-[#262a32]/95 border-white/[0.11] text-[#eef1f6] shadow-2xl backdrop-blur-2xl",
        tabShell: "bg-black/25 border-white/[0.08]",
        tabActive:
          "bg-white/[0.12] text-[#eef1f6] border border-white/[0.14] shadow-sm",
        tabIdle: "text-[#b2bac6] hover:text-[#eef1f6] border border-transparent",
        drawer: "bg-[#141518] border-white/[0.09] text-[#eef1f6]",
        card: "bg-white/[0.035] border-white/[0.075]",
        subtleCard: "bg-black/20 border-white/[0.06]",
        muted: "text-[#b2bac6]",
        faint: "text-[#747d8c]",
        track: "bg-white/[0.09]",
        divider: "border-white/[0.075]",
        hover: "hover:bg-white/[0.06]",
        pill: "bg-indigo-500/20 text-indigo-300 border-indigo-500/30",
      }
    : {
        popover:
          "bg-white/95 border-slate-900/[0.11] text-[#111827] shadow-2xl backdrop-blur-2xl",
        tabShell: "bg-[#f2f4f7] border-slate-900/[0.08]",
        tabActive:
          "bg-white text-[#111827] border border-slate-900/[0.1] shadow-sm",
        tabIdle: "text-[#4b5563] hover:text-[#111827] border border-transparent",
        drawer: "bg-white border-slate-900/[0.09] text-[#111827]",
        card: "bg-[#f7f8fa] border-slate-900/[0.08]",
        subtleCard: "bg-[#eef0f4]/70 border-slate-900/[0.07]",
        muted: "text-[#4b5563]",
        faint: "text-[#8c95a3]",
        track: "bg-slate-900/[0.09]",
        divider: "border-slate-900/[0.08]",
        hover: "hover:bg-slate-900/[0.05]",
        pill: "bg-indigo-50 text-indigo-600 border-indigo-200",
      };

  const visibleModels = showAllModels ? periodModels : periodModels.slice(0, 3);
  const hiddenModelCount = Math.max(0, periodModels.length - 3);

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
      {/* 左下角触发按钮：支持底栏紧凑图标态（对齐 qianyu 极简底栏）与卡片态 */}
      {compactTrigger ? (
        <button
          type="button"
          onClick={() => setPopoverOpen((v) => !v)}
          className={`relative rounded-[10px] p-1.5 transition ${
            popoverOpen
              ? dark
                ? "bg-white/[0.1] text-[#eef1f6]"
                : "bg-slate-900/[0.08] text-[#111827]"
              : dark
                ? "text-[#b2bac6] hover:bg-white/[0.05] hover:text-[#eef1f6]"
                : "text-[#4b5563] hover:bg-slate-900/[0.045] hover:text-[#111827]"
          }`}
          title={
            gemini5h
              ? `用量与缓存（5h 剩余 ${formatQuotaPct(gemini5h.remainingFraction)}${
                  session && session.stats.turns > 0
                    ? ` · 缓存命中 ${Math.round(session.stats.cacheHitRate * 100)}%`
                    : ""
                }）`
              : "查看订阅套餐剩余、本机用量与 Token 活动"
          }
        >
          <Gauge className="h-4 w-4" strokeWidth={1.65} />
          {gemini5h && (
            <span
              className={`absolute top-1 right-1 h-1.5 w-1.5 rounded-full ${getQuotaBarColor(gemini5h.remainingFraction)}`}
            />
          )}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setPopoverOpen((v) => !v)}
          className={`flex w-full items-center justify-between rounded-[10px] border px-2.5 py-1.5 text-[11px] transition ${
            dark
              ? "border-white/[0.075] bg-white/[0.035] hover:border-emerald-400/40"
              : "border-slate-900/[0.08] bg-[#f7f8fa] hover:border-emerald-400/60"
          }`}
          title="查看订阅套餐剩余、本机用量与 Token 活动"
        >
          <span className="inline-flex items-center gap-1.5">
            <Gauge className="h-3.5 w-3.5 text-emerald-500" />
            <span>用量与缓存</span>
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[10px]">
            {gemini5h ? (
              <span
                className={getQuotaTextColor(gemini5h.remainingFraction, dark)}
              >
                {formatQuotaPct(gemini5h.remainingFraction)}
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
      )}

      {/* 第一层：对齐 qianyu 新版 UI 的用量总览浮窗 */}
      {popoverOpen && (
        <div
          className={`fixed bottom-12 left-3 z-40 w-[412px] max-w-[calc(100vw-24px)] rounded-[20px] border p-4 ${palette.popover}`}
        >
          {/* 顶部胶囊分段 Tab 栏 */}
          <div
            className={`mb-4 grid grid-cols-3 gap-1 rounded-xl border p-1 ${palette.tabShell}`}
          >
            <button
              type="button"
              onClick={() => setActiveTab("overview")}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                activeTab === "overview" ? palette.tabActive : palette.tabIdle
              }`}
            >
              <AlignLeft className="h-3.5 w-3.5" />
              <span>总览</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("antigravity")}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                activeTab === "antigravity"
                  ? palette.tabActive
                  : palette.tabIdle
              }`}
            >
              <AntigravityGlyph className="h-3.5 w-3.5" />
              <span>Antigravity</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("cache")}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                activeTab === "cache" ? palette.tabActive : palette.tabIdle
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              <span>缓存与速度</span>
            </button>
          </div>

          {/* Tab 1: 总览（像素级对齐 qianyu 新版截图） */}
          {activeTab === "overview" && (
            <div className="space-y-4">
              {/* 区块 A：订阅套餐 */}
              <div className="space-y-2.5">
                <div className="grid grid-cols-[120px_1fr_1fr] items-center gap-3 text-[11px]">
                  <span className="text-xs font-semibold">订阅套餐</span>
                  <span className={`text-right ${palette.muted}`}>
                    5 小时剩余
                  </span>
                  <span className={`text-right ${palette.muted}`}>
                    每周剩余
                  </span>
                </div>

                {overviewRows.length > 0 ? (
                  <div className="space-y-2.5">
                    {overviewRows.map((row) => (
                      <div
                        key={row.id}
                        className="grid grid-cols-[120px_1fr_1fr] items-center gap-3"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <ProviderBadge dark={dark} />
                          <span className="truncate text-xs font-medium">
                            {row.label}
                          </span>
                        </div>

                        {/* 5 小时剩余 */}
                        {row.bucket5h ? (
                          <div className="flex items-center gap-2">
                            <div
                              className={`h-[7px] flex-1 overflow-hidden rounded-full ${palette.track}`}
                            >
                              <div
                                className={`h-full rounded-full transition-all ${getQuotaBarColor(row.bucket5h.remainingFraction)}`}
                                style={{
                                  width: `${Math.max(4, Math.round(row.bucket5h.remainingFraction * 100))}%`,
                                }}
                              />
                            </div>
                            <span
                              className={`w-[42px] text-right font-mono text-xs font-semibold ${getQuotaTextColor(row.bucket5h.remainingFraction, dark)}`}
                            >
                              {formatQuotaPct(row.bucket5h.remainingFraction)}
                            </span>
                          </div>
                        ) : (
                          <span
                            className={`text-right font-mono text-xs ${palette.faint}`}
                          >
                            —
                          </span>
                        )}

                        {/* 每周剩余 */}
                        {row.bucket7d ? (
                          <div className="flex items-center gap-2">
                            <div
                              className={`h-[7px] flex-1 overflow-hidden rounded-full ${palette.track}`}
                            >
                              <div
                                className={`h-full rounded-full transition-all ${getQuotaBarColor(row.bucket7d.remainingFraction)}`}
                                style={{
                                  width: `${Math.max(4, Math.round(row.bucket7d.remainingFraction * 100))}%`,
                                }}
                              />
                            </div>
                            <span
                              className={`w-[42px] text-right font-mono text-xs font-semibold ${getQuotaTextColor(row.bucket7d.remainingFraction, dark)}`}
                            >
                              {formatQuotaPct(row.bucket7d.remainingFraction)}
                            </span>
                          </div>
                        ) : (
                          <span
                            className={`text-right font-mono text-xs ${palette.faint}`}
                          >
                            —
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div
                    className={`rounded-lg border border-dashed py-2.5 text-center text-[11px] ${palette.muted} ${palette.divider}`}
                  >
                    {quota?.error ??
                      (dashboardQuery.isLoading
                        ? "正在同步官方订阅额度..."
                        : "暂未获取到官方额度")}
                  </div>
                )}
              </div>

              {/* 区块 B：本机用量 + 30 天柱状图 + 近 1 天 */}
              <div className={`border-t pt-3.5 ${palette.divider}`}>
                <div className="grid grid-cols-[auto_1fr_auto] items-end gap-3">
                  <div>
                    <div className="text-xs font-semibold">本机用量</div>
                    <div className="mt-1 font-mono text-[22px] leading-none font-bold tracking-tight">
                      {formatTokens(last30dTokens)}
                    </div>
                    <div className={`mt-1 text-[11px] ${palette.muted}`}>
                      近 30 天
                    </div>
                  </div>

                  <LocalUsageBars series={dailySeries} dark={dark} />

                  <div className="text-right">
                    <div className={`text-[11px] ${palette.muted}`}>近 1 天</div>
                    <div className="mt-1 font-mono text-[22px] leading-none font-bold tracking-tight">
                      {formatTokens(last24hTokens)}
                    </div>
                    <div className={`mt-1 text-[11px] ${palette.muted}`}>
                      Tokens
                    </div>
                  </div>
                </div>
              </div>

              {/* 区块 C：Token 活动热力图 */}
              <div className={`border-t pt-3.5 ${palette.divider}`}>
                <TokenActivityHeatmap
                  data={data?.activityHeatmap ?? []}
                  dark={dark}
                />
              </div>
            </div>
          )}

          {/* Tab 2: Antigravity 详细配速与倒计时 */}
          {activeTab === "antigravity" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ProviderBadge dark={dark} />
                  <span className="text-xs font-semibold">Antigravity</span>
                  <span
                    className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${palette.pill}`}
                  >
                    {quota?.tierName ?? "Google AI Pro"}
                  </span>
                </div>
                {isStreaming && (
                  <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                    运行中
                  </span>
                )}
              </div>

              <div className={`space-y-3 rounded-xl border p-3 ${palette.card}`}>
                {quota?.groups && quota.groups.length > 0 ? (
                  quota.groups.map((group) => (
                    <div key={group.name} className="space-y-2">
                      <div className="text-[11px] font-semibold">
                        {group.label === "Gemini" ? "Google 模型" : "其他模型"}
                      </div>
                      {group.buckets.map((bucket) => {
                        const pct = Math.round(bucket.remainingFraction * 100);
                        const pacingMark = computeRemainingPacingMark(bucket);
                        const win =
                          bucket.window === "5h" ? "5 小时" : "每周";
                        const cd = formatCountdown(bucket.resetTime, true);
                        return (
                          <div key={bucket.id} className="space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className={palette.muted}>
                                {win}
                                {cd ? ` · ${cd}后重置` : " · 未激活"}
                              </span>
                              <span
                                className={`font-mono font-semibold ${getQuotaTextColor(bucket.remainingFraction, dark)}`}
                              >
                                {formatQuotaPct(bucket.remainingFraction)}
                              </span>
                            </div>
                            <div
                              className={`relative h-[7px] w-full overflow-hidden rounded-full ${palette.track}`}
                            >
                              <div
                                className={`h-full rounded-full transition-all ${getQuotaBarColor(bucket.remainingFraction)}`}
                                style={{ width: `${Math.max(2, pct)}%` }}
                              />
                              {pacingMark !== null && (
                                <div
                                  className={`absolute top-0 bottom-0 w-[1.5px] ${
                                    dark ? "bg-zinc-100/85" : "bg-zinc-900/75"
                                  }`}
                                  style={{ left: `${pacingMark * 100}%` }}
                                  title={`匀速配速基准剩余 ${Math.round(pacingMark * 100)}%`}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))
                ) : (
                  <div
                    className={`py-3 text-center text-xs ${palette.muted}`}
                  >
                    {quota?.error ?? "暂未获取到官方额度"}
                  </div>
                )}
              </div>

              <div className={`text-[10px] leading-relaxed ${palette.faint}`}>
                白色/深色竖线为当前时间周期内的匀速配速基准线；额度由官方 `agy usage` 实时同步。
              </div>
            </div>
          )}

          {/* Tab 3: 缓存命中率、上下文 & 速度速览 */}
          {activeTab === "cache" && (
            <div className="space-y-3">
              {session && session.stats.turns > 0 ? (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    <div className={`rounded-xl border p-2.5 ${palette.card}`}>
                      <div className={`text-[10px] ${palette.muted}`}>
                        缓存命中率
                      </div>
                      <div className="mt-1 font-mono text-base font-bold text-blue-400">
                        {formatPct(session.stats.cacheHitRate, 1)}
                      </div>
                      <div className={`mt-0.5 text-[10px] ${palette.faint}`}>
                        省 {formatUsd(session.stats.estimatedSavedUsd)}
                      </div>
                    </div>
                    <div className={`rounded-xl border p-2.5 ${palette.card}`}>
                      <div className={`text-[10px] ${palette.muted}`}>
                        输出速度
                      </div>
                      <div className="mt-1 font-mono text-base font-bold">
                        {data?.speed.currentTokPerSec ?? "--"}
                        <span className={`ml-0.5 text-[10px] font-normal ${palette.muted}`}>
                          tok/s
                        </span>
                      </div>
                      <div className={`mt-0.5 text-[10px] ${palette.faint}`}>
                        TTFT{" "}
                        {data?.speed.avgTtftMs
                          ? `${(data.speed.avgTtftMs / 1000).toFixed(1)}s`
                          : "--"}
                      </div>
                    </div>
                    <div className={`rounded-xl border p-2.5 ${palette.card}`}>
                      <div className={`text-[10px] ${palette.muted}`}>
                        等效估算
                      </div>
                      <div className="mt-1 font-mono text-base font-bold">
                        {formatUsd(session.stats.estimatedCostUsd)}
                      </div>
                      <div className={`mt-0.5 text-[10px] ${palette.faint}`}>
                        {session.stats.turns} 轮
                      </div>
                    </div>
                  </div>

                  <div className={`space-y-1.5 rounded-xl border p-3 ${palette.card}`}>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium">上下文窗口占用</span>
                      <span className="font-mono">
                        <strong
                          className={
                            contextRatio >= 0.7 ? "text-amber-400" : undefined
                          }
                        >
                          {formatTokens(effectiveContextUsed)}
                        </strong>{" "}
                        <span className={palette.faint}>
                          / {formatWindowSize(effectiveContextSize)}
                        </span>
                      </span>
                    </div>
                    <div
                      className={`h-[7px] w-full overflow-hidden rounded-full ${palette.track}`}
                    >
                      <div
                        className={`h-full rounded-full transition-all ${
                          contextRatio >= 0.7 ? "bg-amber-400" : "bg-blue-500"
                        }`}
                        style={{
                          width: `${Math.max(2, Math.min(100, contextRatio * 100))}%`,
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px]">
                      <span className={palette.faint}>
                        缓存 {formatTokens(session.stats.cachedReadTokens)} · 新增{" "}
                        {formatTokens(session.stats.inputTokens)} · 输出{" "}
                        {formatTokens(session.stats.outputTokens)}
                      </span>
                      {contextRatio >= 0.7 && (
                        <span className="text-amber-400">建议新开会话</span>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div
                  className={`rounded-xl border border-dashed p-5 text-center text-xs ${palette.muted} ${palette.divider}`}
                >
                  在工作台发送第一条 ACP 对话后，这里会自动统计缓存命中率、上下文占用和输出速度。
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setPopoverOpen(false);
                  onDetailsOpenChange(true);
                }}
                className={`w-full rounded-xl border py-2 text-xs font-medium transition ${palette.card} ${palette.hover}`}
              >
                展开完整用量详情（模型拆解 / 单次明细）→
              </button>
            </div>
          )}

          {/* 底部栏：对齐 qianyu（左：更新于 HH:mm + 详情入口；右：刷新 + 设置/完整详情图标） */}
          <div
            className={`mt-4 flex items-center justify-between border-t pt-3 ${palette.divider}`}
          >
            <div className="flex items-center gap-2.5 text-[11px]">
              <span className={palette.muted}>
                更新于 {formatClockTime(quota?.fetchedAt)}
              </span>
              <button
                type="button"
                onClick={() => {
                  setPopoverOpen(false);
                  onDetailsOpenChange(true);
                }}
                className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium transition ${
                  dark
                    ? "text-zinc-300 hover:bg-white/10 hover:text-white"
                    : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                }`}
              >
                用量详情
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleForceRefresh()}
                disabled={refreshing}
                className={`rounded-lg p-1.5 transition ${palette.hover}`}
                title="立即刷新官方限额"
              >
                <RefreshCw
                  className={`h-4 w-4 ${palette.muted} ${refreshing ? "animate-spin" : ""}`}
                />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPopoverOpen(false);
                  onDetailsOpenChange(true);
                }}
                className={`rounded-lg p-1.5 transition ${palette.hover}`}
                title="打开用量详情与模型拆解面板"
              >
                <Settings className={`h-4 w-4 ${palette.muted}`} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 第二层：右侧滑出「用量详情」遥测抽屉（完整保留缓存命中率 / 上下文构成 / 速度折线 / 模型拆解 / 单次明细） */}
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

            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3.5">
              {/* 区块 1：当前会话 */}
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
                        <span
                          className={`shrink-0 text-[11px] font-medium ${palette.muted}`}
                        >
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

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <div
                            className={`flex items-center gap-1 text-[11px] ${palette.muted}`}
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                            <span>新增输入</span>
                          </div>
                          <div className="mt-0.5 font-mono text-sm font-semibold">
                            {formatTokens(session.stats.inputTokens)}
                          </div>
                        </div>
                        <div>
                          <div
                            className={`flex items-center gap-1 text-[11px] ${palette.muted}`}
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            <span>输出</span>
                          </div>
                          <div className="mt-0.5 font-mono text-sm font-semibold">
                            {formatTokens(session.stats.outputTokens)}
                          </div>
                        </div>
                        <div>
                          <div
                            className={`flex items-center gap-1 text-[11px] ${palette.muted}`}
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
                            <span>缓存命中</span>
                          </div>
                          <div className="mt-0.5 font-mono text-sm font-semibold text-blue-500">
                            {formatTokens(session.stats.cachedReadTokens)}
                          </div>
                        </div>
                      </div>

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
                            <strong>
                              {formatTokens(effectiveContextUsed)}
                            </strong>{" "}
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
                            <span
                              className={`inline-flex items-center gap-1.5 ${palette.muted}`}
                            >
                              <span className="h-2 w-2 rounded-sm bg-blue-500" />
                              历史缓存
                            </span>
                            <span className="font-mono">
                              {formatTokens(ctxCached)}{" "}
                              <span className={palette.faint}>
                                {Math.round(
                                  (ctxCached / ctxBreakdownTotal) * 100,
                                )}
                                %
                              </span>
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span
                              className={`inline-flex items-center gap-1.5 ${palette.muted}`}
                            >
                              <span className="h-2 w-2 rounded-sm bg-zinc-500" />
                              新增输入
                            </span>
                            <span className="font-mono">
                              {formatTokens(ctxNewInput)}{" "}
                              <span className={palette.faint}>
                                {Math.round(
                                  (ctxNewInput / ctxBreakdownTotal) * 100,
                                )}
                                %
                              </span>
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span
                              className={`inline-flex items-center gap-1.5 ${palette.muted}`}
                            >
                              <span className="h-2 w-2 rounded-sm bg-amber-500" />
                              思考过程
                            </span>
                            <span className="font-mono">
                              {formatTokens(ctxThought)}{" "}
                              <span className={palette.faint}>
                                {Math.round(
                                  (ctxThought / ctxBreakdownTotal) * 100,
                                )}
                                %
                              </span>
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span
                              className={`inline-flex items-center gap-1.5 ${palette.muted}`}
                            >
                              <span className="h-2 w-2 rounded-sm bg-emerald-500" />
                              模型回复
                            </span>
                            <span className="font-mono">
                              {formatTokens(ctxOutput)}{" "}
                              <span className={palette.faint}>
                                {Math.round(
                                  (ctxOutput / ctxBreakdownTotal) * 100,
                                )}
                                %
                              </span>
                            </span>
                          </div>
                        </div>
                      </div>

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

              {/* 区块 2：输出速度 & TTFT */}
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
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] ${palette.muted}`}
                  >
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

              {/* 区块 3：官方用量限额 */}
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
                            {group.label === "Gemini"
                              ? "Google 模型"
                              : "其他模型"}
                          </div>
                          {group.buckets.map((bucket) => {
                            const remainingPct = Math.round(
                              bucket.remainingFraction * 100,
                            );
                            const pacingMark =
                              computeRemainingPacingMark(bucket);
                            const title =
                              bucket.window === "5h"
                                ? "5 小时"
                                : bucket.window === "weekly"
                                  ? "每周"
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
                                    className={`font-mono font-semibold ${getQuotaTextColor(bucket.remainingFraction, dark)}`}
                                  >
                                    剩余{" "}
                                    {formatQuotaPct(bucket.remainingFraction)}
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
                                        dark
                                          ? "bg-zinc-200/80"
                                          : "bg-zinc-900/75"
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

              {/* 区块 4：本期消耗 + 30 天柱状图 + 按模型拆解 */}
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

                      <div className="flex h-11 items-end gap-[2px]">
                        {dailySeries.slice(-14).map((item, idx, arr) => {
                          const raw =
                            item.estimatedCostUsd > 0
                              ? item.estimatedCostUsd
                              : item.totalTokens;
                          const heightPct =
                            raw > 0
                              ? Math.max(
                                  14,
                                  Math.round((raw / maxDailyValue) * 100),
                                )
                              : 8;
                          const isToday = idx === arr.length - 1;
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

                    <div className={`border-t pt-3 ${palette.divider}`}>
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="font-semibold">按模型拆解</span>
                        <span
                          className={`font-mono text-[11px] ${palette.faint}`}
                        >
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
