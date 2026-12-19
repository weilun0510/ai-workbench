import { Globe, Plus, RotateCw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { isTauriRuntime, nativeBrowserClient } from "../lib/browser-client";

interface BrowserTabItem {
  id: string;
  title: string;
  inputUrl: string;
  loadedUrl: string | null;
}

interface BrowserWorkspaceProps {
  dark: boolean;
  visible: boolean;
  isDraggingSplit: boolean;
}

function labelFromUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.host + (u.pathname !== "/" ? u.pathname.slice(0, 14) : "");
  } catch {
    return url.slice(0, 18) || "新标签页";
  }
}

export function BrowserWorkspace({
  dark,
  visible,
  isDraggingSplit,
}: BrowserWorkspaceProps) {
  const [tabs, setTabs] = useState<BrowserTabItem[]>([
    {
      id: "tab_1",
      title: "usehook.cn",
      inputUrl: "https://usehook.cn",
      loadedUrl: null,
    },
  ]);
  const [activeTabId, setActiveTabId] = useState("tab_1");
  const [browserError, setBrowserError] = useState<string | null>(null);
  const slotRef = useRef<HTMLDivElement | null>(null);
  const isTauri = isTauriRuntime();

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  const syncNativeWebview = useCallback(async () => {
    if (!isTauri) return;
    await nativeBrowserClient.hideAll();
    const shouldShow =
      visible && !isDraggingSplit && Boolean(activeTab?.loadedUrl);
    const el = slotRef.current;
    if (!shouldShow || !el || !activeTab) return;

    const rect = el.getBoundingClientRect();
    await nativeBrowserClient.syncBounds(
      activeTab.id,
      {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      },
      true,
    );
  }, [activeTab, isDraggingSplit, isTauri, visible]);

  useEffect(() => {
    void syncNativeWebview();
    const el = slotRef.current;
    if (!el || !isTauri) return;
    const observer = new ResizeObserver(() => {
      void syncNativeWebview();
    });
    observer.observe(el);
    window.addEventListener("resize", syncNativeWebview);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", syncNativeWebview);
    };
  }, [isTauri, syncNativeWebview]);

  // 组件卸载或切走时确保隐藏原生 WebView
  useEffect(() => {
    if (!visible && isTauri) {
      void nativeBrowserClient.hideAll();
    }
  }, [isTauri, visible]);

  const handleNavigate = async (targetUrl?: string) => {
    if (!activeTab) return;
    const raw = (targetUrl ?? activeTab.inputUrl).trim();
    if (!raw) return;
    setBrowserError(null);

    if (!isTauri) {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id
            ? { ...t, inputUrl: raw, loadedUrl: raw, title: labelFromUrl(raw) }
            : t,
        ),
      );
      return;
    }

    const el = slotRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    try {
      const normalized = await nativeBrowserClient.openOrNavigate(
        activeTab.id,
        raw,
        {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        },
      );
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id
            ? {
                ...t,
                inputUrl: normalized,
                loadedUrl: normalized,
                title: labelFromUrl(normalized),
              }
            : t,
        ),
      );
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddTab = () => {
    const id = `tab_${Date.now()}`;
    setTabs((prev) => [
      ...prev,
      { id, title: "新标签页", inputUrl: "http://localhost:3000", loadedUrl: null },
    ]);
    setActiveTabId(id);
    setBrowserError(null);
  };

  const handleCloseTab = async (tabId: string) => {
    if (isTauri) {
      await nativeBrowserClient.closeTab(tabId).catch(() => {});
    }
    setTabs((prev) => {
      const remaining = prev.filter((t) => t.id !== tabId);
      if (remaining.length === 0) {
        const freshId = `tab_${Date.now()}`;
        setActiveTabId(freshId);
        return [
          {
            id: freshId,
            title: "新标签页",
            inputUrl: "https://usehook.cn",
            loadedUrl: null,
          },
        ];
      }
      if (activeTabId === tabId) {
        setActiveTabId(remaining[remaining.length - 1]?.id ?? remaining[0]!.id);
      }
      return remaining;
    });
  };

  const panel = dark
    ? "bg-[#141518] border-white/[0.075] text-[#eef1f6]"
    : "bg-white border-slate-900/[0.08] text-[#111827]";
  const bar = dark
    ? "bg-[#1b2027] border-white/[0.075]"
    : "bg-[#f2f4f7] border-slate-900/[0.08]";
  const inputCls = dark
    ? "bg-[#1b1f26] border-white/[0.09] text-[#eef1f6]"
    : "bg-white border-slate-900/[0.12] text-[#111827]";
  const muted = dark ? "text-[#b2bac6]" : "text-[#4b5563]";

  return (
    <div
      className={`flex flex-1 flex-col overflow-hidden ${visible ? "" : "hidden"}`}
    >
      {/* 多浏览器标签条（支持随时点 + 新建多个独立原生 WebView 网页） */}
      <div
        className={`flex shrink-0 items-center gap-1 overflow-x-auto border-b px-2 py-1.5 text-xs ${bar}`}
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTab?.id;
          return (
            <div
              key={tab.id}
              className={`group flex max-w-[170px] items-center gap-1.5 rounded-md border px-2 py-1 transition ${
                isActive
                  ? dark
                    ? "border-zinc-700 bg-zinc-800 text-zinc-100"
                    : "border-zinc-300 bg-white text-zinc-900 shadow-xs"
                  : dark
                    ? "border-transparent text-zinc-400 hover:bg-zinc-800/50"
                    : "border-transparent text-zinc-500 hover:bg-zinc-200/50"
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveTabId(tab.id)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                <Globe className="h-3 w-3 shrink-0 text-emerald-500" />
                <span className="truncate text-[11px]">{tab.title}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCloseTab(tab.id)}
                className="shrink-0 rounded p-0.5 opacity-60 hover:opacity-100"
                title="关闭此网页标签"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          onClick={handleAddTab}
          className={`flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] transition ${muted} hover:bg-zinc-200/50 dark:hover:bg-zinc-800`}
          title="新建内置浏览器标签页"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>新标签</span>
        </button>
      </div>

      {/* 地址栏 */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleNavigate();
        }}
        className={`flex shrink-0 items-center gap-2 border-b px-3 py-2 ${panel}`}
      >
        <button
          type="button"
          onClick={() => void handleNavigate()}
          className={`rounded p-1 hover:bg-zinc-200/50 dark:hover:bg-zinc-800 ${muted}`}
          title="重新加载"
        >
          <RotateCw className="h-3.5 w-3.5" />
        </button>
        <input
          value={activeTab?.inputUrl ?? ""}
          onChange={(e) => {
            const val = e.target.value;
            setTabs((prev) =>
              prev.map((t) =>
                t.id === activeTab?.id ? { ...t, inputUrl: val } : t,
              ),
            );
          }}
          placeholder="输入网址（如 https://usehook.cn 或 http://localhost:3000）按回车访问..."
          className={`flex-1 rounded-md border px-2.5 py-1 text-xs outline-none ${inputCls}`}
        />
        <button
          type="submit"
          className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500"
        >
          打开
        </button>
      </form>

      {browserError && (
        <div className="bg-red-500/10 px-3 py-2 text-xs text-red-500">
          {browserError}
        </div>
      )}

      {/* 原生 Tauri 子 WebView 挂载锚点槽位 */}
      <div
        ref={slotRef}
        className="relative flex flex-1 items-center justify-center p-6 text-center"
      >
        {!activeTab?.loadedUrl ? (
          <div className="max-w-md space-y-3">
            <Globe className={`mx-auto h-8 w-8 ${muted}`} />
            <p className="text-sm font-medium">
              多标签 Tauri 原生内置浏览器（支持同时开多个网页并保留状态）
            </p>
            <p className={`text-xs leading-relaxed ${muted}`}>
              点击上方 <strong>+ 新标签</strong> 可同时开多个网页标签页（切换标签不会销毁后台网页）。快捷入口：
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {[
                { label: "波波专栏 usehook.cn", url: "https://usehook.cn" },
                { label: "本地前端 :3000", url: "http://localhost:3000" },
                { label: "GitHub", url: "https://github.com" },
              ].map((preset) => (
                <button
                  key={preset.url}
                  type="button"
                  onClick={() => void handleNavigate(preset.url)}
                  className={`rounded-full border px-3 py-1 text-xs transition ${panel} hover:border-emerald-500/60`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        ) : !isTauri ? (
          <p className="text-xs text-amber-500">
            请在 Tauri 独立桌面端内查看原生子 WebView：{activeTab.loadedUrl}
          </p>
        ) : (
          <span className={`text-xs ${muted}`}>原生 WebView 渲染中...</span>
        )}
      </div>
    </div>
  );
}
