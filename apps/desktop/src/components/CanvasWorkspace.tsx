import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { workbenchApi } from "../api";

interface CanvasWorkspaceProps {
  dark: boolean;
}

export function CanvasWorkspace({ dark }: CanvasWorkspaceProps) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [saveLabel, setSaveLabel] = useState("已同步");

  const excalidrawApiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const lastServerUpdatedAtRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const isApplyingExternalSceneRef = useRef(false);

  const canvasesQuery = useQuery({
    queryKey: ["canvases"],
    queryFn: workbenchApi.getCanvases,
  });

  const activeCanvasId = selectedId ?? canvasesQuery.data?.[0]?.id ?? null;

  const canvasDetailQuery = useQuery({
    queryKey: ["canvas", activeCanvasId],
    queryFn: () => workbenchApi.getCanvas(activeCanvasId ?? ""),
    enabled: Boolean(activeCanvasId),
  });

  const createCanvasMutation = useMutation({
    mutationFn: workbenchApi.createCanvas,
    onSuccess: (created) => {
      setNewTitle("");
      setShowCreate(false);
      setSelectedId(created.id);
      queryClient.invalidateQueries({ queryKey: ["canvases"] });
    },
  });

  const saveCanvasMutation = useMutation({
    mutationFn: (payload: {
      id: string;
      elements: Array<Record<string, unknown>>;
    }) => workbenchApi.saveCanvas(payload.id, { elements: payload.elements }),
    onSuccess: (saved) => {
      lastServerUpdatedAtRef.current = saved.updatedAt;
      setSaveLabel("已自动保存");
      queryClient.invalidateQueries({ queryKey: ["canvases"] });
    },
  });

  // 当切换画布或 AI 通过 workbench_canvas MCP 更新画布后，实时同步进 Excalidraw 场景
  useEffect(() => {
    const doc = canvasDetailQuery.data;
    const api = excalidrawApiRef.current;
    if (!doc || !api) return;
    if (lastServerUpdatedAtRef.current === doc.updatedAt) return;

    lastServerUpdatedAtRef.current = doc.updatedAt;
    isApplyingExternalSceneRef.current = true;
    api.updateScene({
      elements: doc.elements as unknown as Parameters<
        ExcalidrawImperativeAPI["updateScene"]
      >[0]["elements"],
    });
    if (doc.elements.length > 0) {
      api.scrollToContent(undefined, { fitToContent: true, animate: false });
    }
    window.setTimeout(() => {
      isApplyingExternalSceneRef.current = false;
    }, 150);
  }, [canvasDetailQuery.data]);

  // 切换画布 ID 时重置同步戳
  useEffect(() => {
    lastServerUpdatedAtRef.current = null;
  }, [activeCanvasId]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const handleCanvasChange = useCallback(
    (elements: readonly Record<string, unknown>[]) => {
      if (!activeCanvasId || isApplyingExternalSceneRef.current) return;
      setSaveLabel("待保存...");
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      const snapshot = elements.map((el) => ({ ...el }));
      saveTimerRef.current = window.setTimeout(() => {
        setSaveLabel("保存中...");
        saveCanvasMutation.mutate({
          id: activeCanvasId,
          elements: snapshot,
        });
      }, 800);
    },
    [activeCanvasId, saveCanvasMutation],
  );

  const barBg = dark
    ? "border-white/[0.075] bg-[#141518] text-[#eef1f6]"
    : "border-slate-900/[0.08] bg-white text-[#111827]";
  const inputBg = dark
    ? "border-white/[0.09] bg-[#1b1f26] text-[#eef1f6]"
    : "border-slate-900/[0.12] bg-[#f7f8fa] text-[#111827]";

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* 顶部画布切换与新建工具条 */}
      <div
        className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs ${barBg}`}
      >
        <div className="flex items-center gap-2">
          <select
            value={activeCanvasId ?? ""}
            onChange={(e) => setSelectedId(e.target.value)}
            className={`rounded-md border px-2.5 py-1 text-xs outline-none ${inputBg}`}
          >
            {canvasesQuery.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} ({c.elementCount})
              </option>
            ))}
          </select>

          {showCreate ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newTitle.trim()) return;
                createCanvasMutation.mutate({ title: newTitle.trim() });
              }}
              className="flex items-center gap-1.5"
            >
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="新画布名称..."
                className={`w-36 rounded-md border px-2 py-1 text-xs outline-none ${inputBg}`}
              />
              <button
                type="submit"
                className="rounded-md bg-emerald-600 px-2 py-1 text-xs font-medium text-white hover:bg-emerald-500"
              >
                创建
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-1.5 py-1 text-zinc-400 hover:text-zinc-200"
              >
                取消
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1 rounded-md border border-zinc-300/60 px-2 py-1 hover:border-emerald-500/60 dark:border-zinc-700"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新建画布</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5 text-[11px] text-zinc-400">
          <span className="font-mono">
            MCP: workbench_canvas
          </span>
          <span>·</span>
          <span>{saveLabel}</span>
          <button
            type="button"
            onClick={() => {
              lastServerUpdatedAtRef.current = null;
              void queryClient.invalidateQueries({ queryKey: ["canvases"] });
              void queryClient.invalidateQueries({
                queryKey: ["canvas", activeCanvasId],
              });
            }}
            className="rounded p-1 hover:bg-zinc-200/50 dark:hover:bg-zinc-800"
            title="从本地重新加载画布（同步 Agent 绘制结果）"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Excalidraw 无限画布主体 */}
      <div className="relative flex-1 overflow-hidden">
        {activeCanvasId && canvasDetailQuery.data ? (
          <Excalidraw
            key={activeCanvasId}
            theme={dark ? "dark" : "light"}
            langCode="zh-CN"
            excalidrawAPI={(api) => {
              excalidrawApiRef.current = api;
            }}
            initialData={{
              elements: canvasDetailQuery.data.elements as unknown as Parameters<
                ExcalidrawImperativeAPI["updateScene"]
              >[0]["elements"],
              scrollToContent: true,
            }}
            onChange={(elements) =>
              handleCanvasChange(
                elements as unknown as readonly Record<string, unknown>[],
              )
            }
          />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-zinc-400">
            正在加载画布...
          </div>
        )}
      </div>
    </div>
  );
}
