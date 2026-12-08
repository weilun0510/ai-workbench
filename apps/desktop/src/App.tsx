import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MemoryCategory } from "@workbench/contracts";
import { useState } from "react";
import { workbenchApi } from "./api";

type ActiveTab = "acp" | "memory" | "notes" | "git";

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("acp");
  const [selectedNoteSlug, setSelectedNoteSlug] = useState<string | null>(null);

  const [memTitle, setMemTitle] = useState("");
  const [memContent, setMemContent] = useState("");
  const [memCategory, setMemCategory] = useState<MemoryCategory>("preference");
  const [memPinned, setMemPinned] = useState(true);

  const queryClient = useQueryClient();

  const healthQuery = useQuery({
    queryKey: ["health"],
    queryFn: workbenchApi.getHealth,
  });

  const memoriesQuery = useQuery({
    queryKey: ["memories"],
    queryFn: workbenchApi.getMemories,
  });

  const agentsQuery = useQuery({
    queryKey: ["agents"],
    queryFn: workbenchApi.getAgents,
  });

  const notesQuery = useQuery({
    queryKey: ["notes"],
    queryFn: workbenchApi.getNotes,
  });

  const currentSlug = selectedNoteSlug ?? notesQuery.data?.[0]?.slug ?? null;

  const noteDetailQuery = useQuery({
    queryKey: ["note", currentSlug],
    queryFn: () => workbenchApi.getNote(currentSlug ?? ""),
    enabled: Boolean(currentSlug) && activeTab === "notes",
  });

  const gitQuery = useQuery({
    queryKey: ["git-status"],
    queryFn: workbenchApi.getGitStatus,
  });

  const createMemoryMutation = useMutation({
    mutationFn: workbenchApi.createMemory,
    onSuccess: () => {
      setMemTitle("");
      setMemContent("");
      queryClient.invalidateQueries({ queryKey: ["memories"] });
      queryClient.invalidateQueries({ queryKey: ["health"] });
    },
  });

  const togglePinMutation = useMutation({
    mutationFn: workbenchApi.togglePin,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["memories"] });
      queryClient.invalidateQueries({ queryKey: ["health"] });
    },
  });

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100">
      <aside className="flex w-64 flex-col justify-between border-r border-zinc-800/80 bg-zinc-900/50 p-4">
        <div className="space-y-6">
          <div>
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
              <h1 className="text-sm font-semibold tracking-wide text-zinc-100">
                AI Workbench
              </h1>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Nook 底座 × ACP / MCP 个人工作台
            </p>
          </div>

          <nav className="space-y-1">
            {(
              [
                { id: "acp", label: "ACP Agent 调度中心" },
                { id: "memory", label: "跨会话记忆系统 (Memory)" },
                { id: "notes", label: "本地知识库 (Notes)" },
                { id: "git", label: "Git 变更验收" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition ${
                  activeTab === tab.id
                    ? "bg-emerald-500/15 font-medium text-emerald-300 ring-1 ring-emerald-500/30"
                    : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200"
                }`}
              >
                <span>{tab.label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/90 p-3 text-xs text-zinc-400">
          {healthQuery.data ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-zinc-300">当前工作区</span>
                <span className="font-mono text-emerald-400">
                  {healthQuery.data.workspaceName}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>常驻 Pinned 记忆</span>
                <span className="text-zinc-200">
                  {healthQuery.data.pinnedMemoryCount} 条
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>已就绪 ACP CLI</span>
                <span className="text-zinc-200">
                  {healthQuery.data.installedAcpCount} 个
                </span>
              </div>
            </div>
          ) : (
            <span>正在连接本地 Hono Server (:4310)...</span>
          )}
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-6">
        {activeTab === "acp" && (
          <div className="mx-auto max-w-4xl space-y-4">
            <header>
              <h2 className="text-lg font-semibold">ACP Agent 本机调度中心</h2>
              <p className="text-sm text-zinc-400">
                通过标准 ACP stdio 协议驱动本机官方 CLI，不劫持任何登录凭证，不怕封号，数据与记忆留在工作台内。
              </p>
            </header>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {agentsQuery.data?.map((agent) => (
                <div
                  key={agent.id}
                  className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-100">
                        {agent.name}
                      </h3>
                      <p className="text-xs text-zinc-400">{agent.provider}</p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        agent.installed
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-zinc-800 text-zinc-400"
                      }`}
                    >
                      {agent.installed ? "本机已就绪" : "待安装适配器"}
                    </span>
                  </div>
                  <div className="mt-4 space-y-1.5 rounded-lg bg-zinc-950 p-3 font-mono text-xs text-zinc-300">
                    <div>启动协议: {agent.acpCommand}</div>
                    <div>登录命令: {agent.loginCommand}</div>
                    <div className="text-zinc-500">
                      {agent.resolvedPath ?? `安装指引: ${agent.installHint}`}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === "memory" && (
          <div className="mx-auto max-w-4xl space-y-6">
            <header>
              <h2 className="text-lg font-semibold">跨项目 / 跨会话记忆系统</h2>
              <p className="text-sm text-zinc-400">
                设为 Pinned 的记忆在每次新开 Agent 会话时自动前置注入，换任何 Agent 都能保持统一编码习惯。
              </p>
            </header>

            <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
              <h3 className="text-sm font-medium text-zinc-200">
                + 新增记忆条目
              </h3>
              <div className="mt-3 space-y-3">
                <input
                  value={memTitle}
                  onChange={(e) => setMemTitle(e.target.value)}
                  placeholder="记忆标题（如：Git 提交偏好 / Monorepo 契约规范）"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-emerald-500/60"
                />
                <textarea
                  rows={3}
                  value={memContent}
                  onChange={(e) => setMemContent(e.target.value)}
                  placeholder="输入希望 Agent 跨窗口记住的规则、上下文或个人想法..."
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-emerald-500/60"
                />
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3 text-xs text-zinc-300">
                    <select
                      value={memCategory}
                      onChange={(e) =>
                        setMemCategory(e.target.value as MemoryCategory)
                      }
                      className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1"
                    >
                      <option value="preference">编码偏好</option>
                      <option value="architecture">架构红线</option>
                      <option value="project">项目经验</option>
                      <option value="growth">成长想法</option>
                    </select>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={memPinned}
                        onChange={(e) => setMemPinned(e.target.checked)}
                      />
                      常驻前置 (Pinned)
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={
                      !memTitle.trim() ||
                      !memContent.trim() ||
                      createMemoryMutation.isPending
                    }
                    onClick={() =>
                      createMemoryMutation.mutate({
                        title: memTitle,
                        content: memContent,
                        category: memCategory,
                        pinned: memPinned,
                      })
                    }
                    className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                  >
                    保存记忆
                  </button>
                </div>
              </div>
            </section>

            <div className="space-y-3">
              {memoriesQuery.data?.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-zinc-800/90 bg-zinc-900/50 p-4"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      {item.pinned && (
                        <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                          PINNED
                        </span>
                      )}
                      <span className="rounded bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400">
                        {item.category}
                      </span>
                      <h4 className="text-sm font-medium text-zinc-100">
                        {item.title}
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => togglePinMutation.mutate(item.id)}
                      className="text-xs text-zinc-400 hover:text-emerald-300"
                    >
                      {item.pinned ? "取消常驻" : "设为常驻"}
                    </button>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-zinc-300">
                    {item.content}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === "notes" && (
          <div className="grid h-full grid-cols-12 gap-4">
            <div className="col-span-4 space-y-2 overflow-y-auto border-r border-zinc-800 pr-3">
              <h2 className="mb-3 text-sm font-semibold text-zinc-300">
                本地 Markdown 知识库 ({notesQuery.data?.length ?? 0})
              </h2>
              {notesQuery.data?.map((note) => (
                <button
                  key={note.slug}
                  type="button"
                  onClick={() => setSelectedNoteSlug(note.slug)}
                  className={`w-full rounded-lg border p-3 text-left transition ${
                    currentSlug === note.slug
                      ? "border-emerald-500/40 bg-emerald-500/10"
                      : "border-zinc-800/70 bg-zinc-900/40 hover:border-zinc-700"
                  }`}
                >
                  <div className="text-xs font-medium text-zinc-100">
                    {note.title}
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-zinc-500">
                    {note.relativePath}
                  </div>
                </button>
              ))}
            </div>
            <div className="col-span-8 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-900/30 p-5">
              {noteDetailQuery.data ? (
                <div>
                  <div className="mb-3 flex items-center justify-between border-b border-zinc-800 pb-2">
                    <span className="font-mono text-xs text-emerald-400">
                      {noteDetailQuery.data.relativePath}
                    </span>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-zinc-200">
                    {noteDetailQuery.data.markdown}
                  </pre>
                </div>
              ) : (
                <p className="text-sm text-zinc-500">选择左侧文档查看内容...</p>
              )}
            </div>
          </div>
        )}

        {activeTab === "git" && (
          <div className="mx-auto max-w-4xl space-y-4">
            <header className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold">Git 工作区变更快览</h2>
                <p className="text-sm text-zinc-400">
                  无需打开重型 IDE，直接在工作台内验收 AI 改动的每一个文件。
                </p>
              </div>
              <span className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1 font-mono text-xs text-emerald-400">
                branch: {gitQuery.data?.branch ?? "..."}
              </span>
            </header>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
              {gitQuery.data?.changes.length ? (
                <ul className="divide-y divide-zinc-800/80 font-mono text-xs">
                  {gitQuery.data.changes.map((change) => (
                    <li
                      key={change.path}
                      className="flex items-center gap-3 py-2"
                    >
                      <span className="w-8 rounded bg-amber-500/15 px-1.5 py-0.5 text-center text-amber-300">
                        {change.status}
                      </span>
                      <span className="text-zinc-200">{change.path}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-zinc-400">
                  当前工作区干净（或尚未执行首次 git commit）。
                </p>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
