import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { GitWorkspaceStatus } from "@workbench/contracts";
import { Check, GitCommitHorizontal, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { workbenchApi } from "../api";

interface GitPanelProps {
  dark: boolean;
  projectId: string;
  projectName: string;
  gitStatus: GitWorkspaceStatus | undefined;
}

export function GitPanel({
  dark,
  projectId,
  projectName,
  gitStatus,
}: GitPanelProps) {
  const queryClient = useQueryClient();
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [checkedFiles, setCheckedFiles] = useState<Record<string, boolean>>({});
  const [commitMessage, setCommitMessage] = useState("");
  const [commitNotice, setCommitNotice] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const changes = gitStatus?.changes ?? [];
  const activeFile =
    selectedFile && changes.some((c) => c.path === selectedFile)
      ? selectedFile
      : (changes[0]?.path ?? null);

  // 新出现的变更文件默认勾选，切项目时重置
  useEffect(() => {
    setSelectedFile(null);
    setCheckedFiles({});
    setCommitNotice(null);
  }, [projectId]);

  useEffect(() => {
    if (changes.length === 0) return;
    setCheckedFiles((prev) => {
      const next: Record<string, boolean> = {};
      for (const c of changes) {
        next[c.path] = prev[c.path] ?? true;
      }
      return next;
    });
  }, [changes]);

  const diffQuery = useQuery({
    queryKey: ["git-diff", projectId, activeFile],
    queryFn: () => workbenchApi.getGitFileDiff(activeFile ?? "", projectId),
    enabled: Boolean(activeFile),
  });

  const commitMutation = useMutation({
    mutationFn: workbenchApi.commitGitChanges,
    onSuccess: (res) => {
      setCommitNotice({
        ok: res.ok,
        text: res.commitHash
          ? `提交成功 (${res.commitHash})：${res.summary}`
          : res.summary,
      });
      if (res.ok) {
        setCommitMessage("");
        setCheckedFiles({});
        queryClient.invalidateQueries({ queryKey: ["git-status"] });
        queryClient.invalidateQueries({ queryKey: ["git-diff"] });
        queryClient.invalidateQueries({ queryKey: ["backup-status"] });
      }
    },
    onError: (err) => {
      setCommitNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const checkedList = changes
    .filter((c) => checkedFiles[c.path] ?? true)
    .map((c) => c.path);

  const surface = dark
    ? "bg-white/[0.035] border-white/[0.075]"
    : "bg-[#f7f8fa] border-slate-900/[0.08]";
  const panel = dark
    ? "bg-[#141518] border-white/[0.075]"
    : "bg-white border-slate-900/[0.08]";
  const inputCls = dark
    ? "bg-[#1b1f26] border-white/[0.09] text-[#eef1f6]"
    : "bg-white border-slate-900/[0.12] text-[#111827]";
  const muted = dark ? "text-[#b2bac6]" : "text-[#4b5563]";

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* 顶部栏 */}
      <div
        className={`flex shrink-0 items-center justify-between border-b px-3 py-2 text-xs ${panel}`}
      >
        <div className="flex items-center gap-2">
          <span className="font-medium">{projectName}</span>
          <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
            branch: {gitStatus?.branch ?? "..."}
          </span>
          <span className={muted}>{changes.length} 个变更文件</span>
        </div>
        <button
          type="button"
          onClick={() => {
            void queryClient.invalidateQueries({ queryKey: ["git-status"] });
            void queryClient.invalidateQueries({ queryKey: ["git-diff"] });
          }}
          className={`rounded p-1 hover:bg-zinc-200/50 dark:hover:bg-zinc-800 ${muted}`}
          title="刷新 Git 状态"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 中间左右分栏：左侧变更文件列表 + 右侧逐行红绿 Diff */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className={`w-52 shrink-0 overflow-y-auto border-r p-2 ${surface}`}
        >
          {changes.length === 0 ? (
            <div className={`p-3 text-xs ${muted}`}>
              当前工作区干净，无未提交改动。
            </div>
          ) : (
            <div className="space-y-1">
              {changes.map((c) => {
                const isChecked = checkedFiles[c.path] ?? true;
                const isActive = activeFile === c.path;
                return (
                  <div
                    key={c.path}
                    className={`flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs transition ${
                      isActive
                        ? dark
                          ? "bg-zinc-800 text-zinc-100"
                          : "bg-zinc-200/80 text-zinc-900"
                        : dark
                          ? "text-zinc-300 hover:bg-zinc-800/50"
                          : "text-zinc-700 hover:bg-zinc-200/40"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() =>
                        setCheckedFiles((prev) => ({
                          ...prev,
                          [c.path]: !isChecked,
                        }))
                      }
                      className="shrink-0"
                      title="勾选后纳入本次 Commit"
                    />
                    <button
                      type="button"
                      onClick={() => setSelectedFile(c.path)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      title={c.path}
                    >
                      <span
                        className={`w-6 shrink-0 rounded px-1 py-0.5 text-center font-mono text-[10px] ${
                          c.status === "??" || c.status === "A"
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : c.status === "D"
                              ? "bg-red-500/15 text-red-500"
                              : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                        }`}
                      >
                        {c.status}
                      </span>
                      <span className="truncate font-mono text-[11px]">
                        {c.path}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 逐行红绿 Diff 预览区 */}
        <div className="flex-1 overflow-auto bg-zinc-950 text-zinc-200">
          {!activeFile ? (
            <div className="flex h-full items-center justify-center text-xs text-zinc-500">
              选择左侧变更文件查看逐行红绿 Diff
            </div>
          ) : diffQuery.isLoading ? (
            <div className="p-4 text-xs text-zinc-400">正在加载 Diff...</div>
          ) : (
            <div className="min-w-max font-mono text-[11px] leading-5">
              <div className="sticky top-0 border-b border-zinc-800 bg-zinc-900 px-3 py-1.5 text-zinc-300">
                {activeFile}
              </div>
              <div className="py-1">
                {(diffQuery.data?.diff ?? "").split("\n").map((line, idx) => {
                  const isAdd =
                    line.startsWith("+") && !line.startsWith("+++");
                  const isDel =
                    line.startsWith("-") && !line.startsWith("---");
                  const isHunk = line.startsWith("@@");
                  const lineCls = isAdd
                    ? "bg-emerald-500/15 text-emerald-300"
                    : isDel
                      ? "bg-red-500/15 text-red-300"
                      : isHunk
                        ? "bg-sky-500/10 text-sky-300"
                        : "text-zinc-400";
                  return (
                    <div
                      key={`${idx}-${line.slice(0, 16)}`}
                      className={`whitespace-pre px-3 ${lineCls}`}
                    >
                      {line || " "}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 底部一键勾选 Commit 栏 */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!commitMessage.trim() || checkedList.length === 0) return;
          commitMutation.mutate({
            projectId,
            message: commitMessage.trim(),
            files: checkedList,
          });
        }}
        className={`shrink-0 space-y-2 border-t p-3 ${panel}`}
      >
        <div className="flex items-center gap-2">
          <input
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            placeholder="填写本次提交说明（如 feat: 优化外贸年会小程序抽奖页样式）"
            className={`flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none ${inputCls}`}
          />
          <button
            type="submit"
            disabled={
              !commitMessage.trim() ||
              checkedList.length === 0 ||
              commitMutation.isPending
            }
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            <GitCommitHorizontal className="h-3.5 w-3.5" />
            <span>
              {commitMutation.isPending
                ? "提交中..."
                : `提交选中 (${checkedList.length})`}
            </span>
          </button>
        </div>
        {commitNotice && (
          <div
            className={`flex items-center gap-1.5 text-xs ${
              commitNotice.ok ? "text-emerald-500" : "text-red-500"
            }`}
          >
            {commitNotice.ok && <Check className="h-3.5 w-3.5" />}
            <span>{commitNotice.text}</span>
          </div>
        )}
      </form>
    </div>
  );
}
