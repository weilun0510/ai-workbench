import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AcpModelOption,
  MemoryCategory,
  TerminalSession,
} from "@workbench/contracts";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudUpload,
  Folder,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Globe,
  ImagePlus,
  LogIn,
  Moon,
  NotebookPen,
  PanelLeft,
  PenTool,
  Pin,
  Play,
  Plug,
  Puzzle,
  Send,
  Settings,
  Shapes,
  Square,
  SquarePen,
  Sun,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { workbenchApi } from "./api";
import { BrowserWorkspace } from "./components/BrowserWorkspace";
import { CanvasWorkspace } from "./components/CanvasWorkspace";
import { GitPanel } from "./components/GitPanel";
import { PluginsManager } from "./components/PluginsManager";
import { UsageMonitor } from "./components/UsageMonitor";
import { isTauriRuntime } from "./lib/browser-client";

type MainMode = "chat" | "customize";
type RightTab = "browser" | "terminal" | "notes" | "canvas" | "git";

interface ToolTraceItem {
  toolCallId: string;
  title: string;
  status: string;
}

interface ChatImageDraft {
  id: string;
  name: string;
  mimeType: string;
  data: string; // base64 without data: prefix
  previewUrl: string;
}

interface ChatMessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  images?: Array<{
    id: string;
    name: string;
    mimeType: string;
    previewUrl: string;
  }>;
  thought?: string;
  tools?: ToolTraceItem[];
  streaming?: boolean;
  needsLogin?: boolean;
  timestamp: string;
}

interface ChatThread {
  id: string;
  projectId: string;
  title: string;
  messages: ChatMessageItem[];
}

function makeWelcomeMessage(projectName: string): ChatMessageItem {
  return {
    id: `welcome_${Date.now()}`,
    role: "assistant",
    content: `当前工作项目：**${projectName}**。\n\n• 已接入本机 Antigravity CLI (\`agy acp\`)，首轮对话自动前置注入 Pinned 记忆；\n• 自动挂载跨项目内置 MCP 三件套（\`workbench_memory\` / \`workbench_notes\` / \`workbench_canvas\`）。`,
    timestamp: "就绪",
  };
}

function nowTimeLabel() {
  return new Date().toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function AntigravityMiniGlyph({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} aria-hidden="true">
      <defs>
        <linearGradient id="ag-nav-grad" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#3b82f6" />
          <stop offset="50%" stopColor="#6366f1" />
          <stop offset="100%" stopColor="#ec4899" />
        </linearGradient>
      </defs>
      <path
        d="M5.2 19.2c1.8-4.7 3.8-11.2 6.8-14.2 3 3 5 9.5 6.8 14.2-2.2-1.4-4.2-4.6-6.8-4.6s-4.6 3.2-6.8 4.6Z"
        fill="url(#ag-nav-grad)"
      />
    </svg>
  );
}

export function App() {
  const [dark, setDark] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wb-theme") !== "light";
    } catch {
      return true;
    }
  });
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mainMode, setMainMode] = useState<MainMode>("chat");
  const [rightTab, setRightTab] = useState<RightTab>("notes");
  const [rightWidthPct, setRightWidthPct] = useState(50);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [usageDetailsOpen, setUsageDetailsOpen] = useState(false);
  const [liveContextByThread, setLiveContextByThread] = useState<
    Record<string, { used: number; size: number }>
  >({});

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      window.localStorage.setItem("wb-theme", dark ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  }, [dark]);

  // 多项目与每项目独立会话线程状态
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null,
  );
  const [expandedProjectIds, setExpandedProjectIds] = useState<
    Record<string, boolean>
  >({});
  const [showAddProject, setShowAddProject] = useState(false);
  const [manualProjectPath, setManualProjectPath] = useState("");
  const [addProjectError, setAddProjectError] = useState<string | null>(null);
  const [threadsByProject, setThreadsByProject] = useState<
    Record<string, ChatThread[]>
  >({});
  const [activeThreadIdByProject, setActiveThreadIdByProject] = useState<
    Record<string, string>
  >({});
  const hydratedThreadsRef = useRef(false);

  // 云端备份状态
  const [remoteUrlInput, setRemoteUrlInput] = useState("");
  const [backupNotice, setBackupNotice] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // ACP 对话状态
  const [chatInput, setChatInput] = useState("");
  const [pendingImages, setPendingImages] = useState<ChatImageDraft[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string>("");
  const [availableModels, setAvailableModels] = useState<AcpModelOption[]>([]);
  const [permissionMode, setPermissionMode] = useState<"auto" | "full">("auto");
  const [isStreamingChat, setIsStreamingChat] = useState(false);
  const [expandedTraceIds, setExpandedTraceIds] = useState<
    Record<string, boolean>
  >({});
  const chatAbortRef = useRef<AbortController | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  // 记忆新增表单
  const [memTitle, setMemTitle] = useState("");
  const [memContent, setMemContent] = useState("");
  const [memCategory, setMemCategory] = useState<MemoryCategory>("preference");
  const [memPinned, setMemPinned] = useState(true);

  // 知识库选中状态
  const [selectedNoteSlug, setSelectedNoteSlug] = useState<string | null>(null);

  // 内置终端状态（对应波波 Ch 96）
  const [terminalSession, setTerminalSession] =
    useState<TerminalSession | null>(null);
  const [terminalLogs, setTerminalLogs] = useState("");
  const terminalAbortRef = useRef<AbortController | null>(null);

  const queryClient = useQueryClient();
  const isTauri = isTauriRuntime();

  const healthQuery = useQuery({
    queryKey: ["health"],
    queryFn: workbenchApi.getHealth,
    refetchInterval: 10_000,
  });
  const agentsQuery = useQuery({
    queryKey: ["agents"],
    queryFn: workbenchApi.getAgents,
    refetchInterval: 10_000,
  });
  const modelsQuery = useQuery({
    queryKey: ["acp-models"],
    queryFn: workbenchApi.getAcpModels,
  });

  const modelOptions =
    availableModels.length > 0 ? availableModels : (modelsQuery.data ?? []);
  const activeModelId =
    selectedModelId || modelOptions[0]?.value || "gemini-4-neon";
  const mcpServersQuery = useQuery({
    queryKey: ["mcp-servers"],
    queryFn: workbenchApi.getMcpServers,
  });
  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: workbenchApi.getProjects,
  });
  const persistedThreadsQuery = useQuery({
    queryKey: ["threads"],
    queryFn: () => workbenchApi.getThreads(),
  });
  const backupStatusQuery = useQuery({
    queryKey: ["backup-status"],
    queryFn: workbenchApi.getBackupStatus,
    refetchInterval: 15_000,
  });

  // 启动时从本地 memory/threads.json 恢复所有项目的历史对话记录
  useEffect(() => {
    const list = persistedThreadsQuery.data;
    if (!list || hydratedThreadsRef.current) return;
    hydratedThreadsRef.current = true;
    if (list.length === 0) return;

    const grouped: Record<string, ChatThread[]> = {};
    for (const t of list) {
      const arr = grouped[t.projectId] ?? [];
      arr.push({
        id: t.id,
        projectId: t.projectId,
        title: t.title,
        messages: t.messages.map((m) => ({ ...m, streaming: false })),
      });
      grouped[t.projectId] = arr;
    }
    setThreadsByProject((prev) => ({ ...grouped, ...prev }));
  }, [persistedThreadsQuery.data]);

  useEffect(() => {
    if (backupStatusQuery.data?.remoteUrl && !remoteUrlInput) {
      setRemoteUrlInput(backupStatusQuery.data.remoteUrl);
    }
  }, [backupStatusQuery.data?.remoteUrl, remoteUrlInput]);

  const activeProject =
    projectsQuery.data?.find((p) => p.id === selectedProjectId) ??
    projectsQuery.data?.[0] ??
    null;
  const activeProjectId = activeProject?.id ?? "ws_weilun_primary";
  const activeProjectName = activeProject?.name ?? "ai-workbench";

  // 确保每个项目至少有一个默认会话线程
  const projectThreads = threadsByProject[activeProjectId] ?? [
    {
      id: `conv_${activeProjectId}_default`,
      projectId: activeProjectId,
      title: "默认对话",
      messages: [makeWelcomeMessage(activeProjectName)],
    },
  ];
  const activeThreadId =
    activeThreadIdByProject[activeProjectId] ?? projectThreads[0]?.id ?? `conv_${activeProjectId}_default`;
  const activeThread =
    projectThreads.find((t) => t.id === activeThreadId) ?? projectThreads[0];
  const messages = activeThread?.messages ?? [];

  const updateThreadMessages = useCallback(
    (
      projId: string,
      threadId: string,
      updater: (prev: ChatMessageItem[]) => ChatMessageItem[],
      nextTitle?: string,
    ) => {
      setThreadsByProject((prev) => {
        const currentList = prev[projId] ?? [
          {
            id: threadId,
            projectId: projId,
            title: "默认对话",
            messages: [makeWelcomeMessage(activeProjectName)],
          },
        ];
        const exists = currentList.some((t) => t.id === threadId);
        const updatedList = exists
          ? currentList.map((t) =>
              t.id === threadId
                ? {
                    ...t,
                    title:
                      nextTitle && t.title === "默认对话" ? nextTitle : t.title,
                    messages: updater(t.messages),
                  }
                : t,
            )
          : [
              ...currentList,
              {
                id: threadId,
                projectId: projId,
                title: nextTitle ?? "新对话",
                messages: updater([]),
              },
            ];
        return { ...prev, [projId]: updatedList };
      });
    },
    [activeProjectName],
  );

  const memoriesQuery = useQuery({
    queryKey: ["memories"],
    queryFn: workbenchApi.getMemories,
  });
  const notesQuery = useQuery({
    queryKey: ["notes"],
    queryFn: workbenchApi.getNotes,
  });
  const gitQuery = useQuery({
    queryKey: ["git-status", activeProjectId],
    queryFn: () => workbenchApi.getGitStatus(activeProjectId),
    refetchInterval: 5_000,
  });
  const scriptsQuery = useQuery({
    queryKey: ["terminal-scripts", activeProjectId],
    queryFn: () => workbenchApi.getTerminalScripts(activeProjectId),
  });

  const currentSlug = selectedNoteSlug ?? notesQuery.data?.[0]?.slug ?? null;
  const noteDetailQuery = useQuery({
    queryKey: ["note", currentSlug],
    queryFn: () => workbenchApi.getNote(currentSlug ?? ""),
    enabled: Boolean(currentSlug) && rightTab === "notes",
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

  const agyLoginMutation = useMutation({
    mutationFn: workbenchApi.triggerAgyLogin,
  });

  const addProjectMutation = useMutation({
    mutationFn: workbenchApi.addProject,
    onSuccess: (created) => {
      setManualProjectPath("");
      setAddProjectError(null);
      setShowAddProject(false);
      setSelectedProjectId(created.id);
      setMainMode("chat");
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (err) => {
      setAddProjectError(err instanceof Error ? err.message : String(err));
    },
  });

  const removeProjectMutation = useMutation({
    mutationFn: workbenchApi.removeProject,
    onSuccess: (_, deletedId) => {
      if (selectedProjectId === deletedId) {
        setSelectedProjectId(null);
      }
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const setBackupRemoteMutation = useMutation({
    mutationFn: workbenchApi.setBackupRemote,
    onSuccess: () => {
      setBackupNotice({ ok: true, text: "已保存远端 GitHub 私有仓库地址。" });
      queryClient.invalidateQueries({ queryKey: ["backup-status"] });
    },
    onError: (err) => {
      setBackupNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const syncBackupMutation = useMutation({
    mutationFn: workbenchApi.syncBackupToCloud,
    onSuccess: (res) => {
      setBackupNotice({ ok: res.ok, text: res.message });
      queryClient.invalidateQueries({ queryKey: ["backup-status"] });
      queryClient.invalidateQueries({ queryKey: ["git-status"] });
    },
    onError: (err) => {
      setBackupNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const handleDeleteThread = async (projId: string, threadId: string) => {
    await workbenchApi.deleteThread(threadId).catch(() => {});
    setThreadsByProject((prev) => {
      const list = (prev[projId] ?? []).filter((t) => t.id !== threadId);
      return { ...prev, [projId]: list };
    });
    if (activeThreadIdByProject[projId] === threadId) {
      setActiveThreadIdByProject((prev) => {
        const next = { ...prev };
        delete next[projId];
        return next;
      });
    }
    queryClient.invalidateQueries({ queryKey: ["backup-status"] });
  };

  const handlePickNativeFolder = async () => {
    setAddProjectError(null);
    try {
      const { path: picked } = await workbenchApi.pickNativeFolder();
      if (picked) {
        addProjectMutation.mutate({ path: picked });
      }
    } catch (err) {
      setAddProjectError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const readImageFiles = useCallback((files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
    for (const file of list.slice(0, 6)) {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const commaIdx = result.indexOf(",");
        if (commaIdx < 0) return;
        const base64Data = result.slice(commaIdx + 1);
        setPendingImages((prev) =>
          prev.length >= 6
            ? prev
            : [
                ...prev,
                {
                  id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  name: file.name || "screenshot.png",
                  mimeType: file.type || "image/png",
                  data: base64Data,
                  previewUrl: result,
                },
              ],
        );
      };
      reader.readAsDataURL(file);
    }
  }, []);

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      readImageFiles(imageFiles);
    }
  };

  const handleRunScript = async (scriptName: string) => {
    const discovery = scriptsQuery.data;
    if (!discovery) return;
    terminalAbortRef.current?.abort();
    setTerminalLogs(`$ pnpm run ${scriptName}\n`);
    try {
      const session = await workbenchApi.startTerminalSession({
        projectId: activeProjectId,
        script: scriptName,
        contentHash: discovery.contentHash,
      });
      setTerminalSession(session);
      const controller = new AbortController();
      terminalAbortRef.current = controller;
      void workbenchApi
        .streamTerminalSession(
          session.id,
          (ev) => {
            if (ev.type === "session") {
              setTerminalSession(ev.session);
            } else if (ev.type === "output") {
              setTerminalLogs((prev) => `${prev}${ev.text}`.slice(-256 * 1024));
            } else if (ev.type === "error") {
              setTerminalLogs((prev) => `${prev}\n[error] ${ev.message}\n`);
            }
          },
          controller.signal,
        )
        .catch(() => {});
    } catch (err) {
      setTerminalLogs(
        (prev) =>
          `${prev}\n启动失败: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
  };

  const handleStopTerminal = async () => {
    if (!terminalSession) return;
    terminalAbortRef.current?.abort();
    await workbenchApi.stopTerminalSession(terminalSession.id);
  };

  const handleStartSplitDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingSplit(true);
    const onMove = (ev: MouseEvent) => {
      const sidebarWidth = 224;
      const available = Math.max(window.innerWidth - sidebarWidth, 400);
      const rightPx = window.innerWidth - ev.clientX;
      const pct = Math.min(72, Math.max(28, (rightPx / available) * 100));
      setRightWidthPct(pct);
    };
    const onUp = () => {
      setIsDraggingSplit(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleNewChat = async (targetProjectId?: string) => {
    chatAbortRef.current?.abort();
    setIsStreamingChat(false);
    const projId = targetProjectId ?? activeProjectId;
    const projName =
      projectsQuery.data?.find((p) => p.id === projId)?.name ??
      activeProjectName;
    if (targetProjectId && targetProjectId !== activeProjectId) {
      setSelectedProjectId(targetProjectId);
    }
    const nextId = `conv_${projId}_${Date.now()}`;
    const newThread: ChatThread = {
      id: nextId,
      projectId: projId,
      title: "新对话",
      messages: [
        {
          id: `welcome_${nextId}`,
          role: "assistant",
          content: `已在项目「${projName}」下开启全新干净的 ACP 上下文会话，首条指令将自动前置挂载你的 Pinned 常驻记忆。`,
          timestamp: nowTimeLabel(),
        },
      ],
    };
    setThreadsByProject((prev) => ({
      ...prev,
      [projId]: [newThread, ...(prev[projId] ?? [])],
    }));
    setActiveThreadIdByProject((prev) => ({
      ...prev,
      [projId]: nextId,
    }));
    setExpandedProjectIds((prev) => ({ ...prev, [projId]: true }));
    setMainMode("chat");
  };

  const handleStopChat = () => {
    chatAbortRef.current?.abort();
    setIsStreamingChat(false);
  };

  const handleSendChat = async () => {
    const prompt = chatInput.trim();
    const attachedImages = [...pendingImages];
    if ((!prompt && attachedImages.length === 0) || isStreamingChat) return;

    const targetProjectId = activeProjectId;
    const targetThreadId = activeThreadId;
    const userMsgId = `u_${Date.now()}`;
    const assistantMsgId = `a_${Date.now() + 1}`;
    const time = nowTimeLabel();
    const inferredTitle = prompt ? prompt.slice(0, 18) : "截图分析对话";
    const messageImages =
      attachedImages.length > 0
        ? attachedImages.map(({ id, name, mimeType, previewUrl }) => ({
            id,
            name,
            mimeType,
            previewUrl,
          }))
        : undefined;

    setChatInput("");
    setPendingImages([]);
    setIsStreamingChat(true);
    updateThreadMessages(
      targetProjectId,
      targetThreadId,
      (prev) => [
        ...prev,
        {
          id: userMsgId,
          role: "user",
          content: prompt || "（已附带截图）",
          images: messageImages,
          timestamp: time,
        },
        {
          id: assistantMsgId,
          role: "assistant",
          content: "",
          thought: "",
          tools: [],
          streaming: true,
          timestamp: time,
        },
      ],
      inferredTitle,
    );

    const controller = new AbortController();
    chatAbortRef.current = controller;

    // 在闭包里维护本次会话的权威消息快照，结束后落盘至 memory/threads.json
    const currentThreadTitle =
      activeThread?.title && activeThread.title !== "默认对话" && activeThread.title !== "新对话"
        ? activeThread.title
        : inferredTitle;
    let latestMessages: ChatMessageItem[] = [
      ...messages,
      {
        id: userMsgId,
        role: "user",
        content: prompt || "（已附带截图）",
        images: messageImages,
        timestamp: time,
      },
      {
        id: assistantMsgId,
        role: "assistant",
        content: "",
        thought: "",
        tools: [],
        streaming: true,
        timestamp: time,
      },
    ];

    const applyAssistantPatch = (
      patcher: (msg: ChatMessageItem) => ChatMessageItem,
    ) => {
      latestMessages = latestMessages.map((m) =>
        m.id === assistantMsgId ? patcher(m) : m,
      );
      updateThreadMessages(
        targetProjectId,
        targetThreadId,
        (prev) => prev.map((m) => (m.id === assistantMsgId ? patcher(m) : m)),
        currentThreadTitle,
      );
    };

    try {
      await workbenchApi.streamChatRun(
        {
          conversationId: targetThreadId,
          projectId: targetProjectId,
          agentId: "antigravity-acp",
          modelId: activeModelId,
          prompt,
          images:
            attachedImages.length > 0
              ? attachedImages.map(({ id, name, mimeType, data }) => ({
                  id,
                  name,
                  mimeType,
                  data,
                }))
              : undefined,
          permissionMode,
        },
        (ev) => {
          if (ev.type === "session") {
            if (ev.availableModels && ev.availableModels.length > 0) {
              setAvailableModels(ev.availableModels);
            }
            if (ev.currentModel && !selectedModelId) {
              setSelectedModelId(ev.currentModel);
            }
            return;
          }
          if (ev.type === "text") {
            applyAssistantPatch((m) => ({ ...m, content: m.content + ev.text }));
          } else if (ev.type === "thought") {
            applyAssistantPatch((m) => ({
              ...m,
              thought: (m.thought ?? "") + ev.text,
            }));
          } else if (ev.type === "tool") {
            applyAssistantPatch((m) => {
              const existing = m.tools ?? [];
              const idx = existing.findIndex(
                (t) => t.toolCallId === ev.toolCallId,
              );
              const nextTools =
                idx >= 0
                  ? existing.map((t, i) =>
                      i === idx
                        ? { ...t, title: ev.title, status: ev.status }
                        : t,
                    )
                  : [
                      ...existing,
                      {
                        toolCallId: ev.toolCallId,
                        title: ev.title,
                        status: ev.status,
                      },
                    ];
              return { ...m, tools: nextTools };
            });
          } else if (ev.type === "usage") {
            setLiveContextByThread((prev) => ({
              ...prev,
              [targetThreadId]: {
                used: ev.contextUsed,
                size: ev.contextSize,
              },
            }));
            if (ev.turn) {
              queryClient.invalidateQueries({ queryKey: ["usage-dashboard"] });
            }
          } else if (ev.type === "error") {
            applyAssistantPatch((m) => ({
              ...m,
              content: m.content
                ? `${m.content}\n\n[错误] ${ev.message}`
                : ev.message,
              needsLogin: ev.needsLogin,
              streaming: false,
            }));
          } else if (ev.type === "done") {
            applyAssistantPatch((m) => ({ ...m, streaming: false }));
          }
        },
        controller.signal,
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        const message = err instanceof Error ? err.message : String(err);
        applyAssistantPatch((m) => ({
          ...m,
          content: message,
          streaming: false,
        }));
      }
    } finally {
      setIsStreamingChat(false);
      applyAssistantPatch((m) => ({ ...m, streaming: false }));
      // 落盘保存该历史会话到 memory/threads.json
      void workbenchApi
        .saveThread(targetThreadId, {
          projectId: targetProjectId,
          title: currentThreadTitle,
          messages: latestMessages.map(({ streaming: _s, ...rest }) => rest),
        })
        .catch(() => {});
      queryClient.invalidateQueries({ queryKey: ["git-status"] });
      queryClient.invalidateQueries({ queryKey: ["memories"] });
      queryClient.invalidateQueries({ queryKey: ["notes"] });
      queryClient.invalidateQueries({ queryKey: ["note"] });
      queryClient.invalidateQueries({ queryKey: ["canvases"] });
      queryClient.invalidateQueries({ queryKey: ["canvas"] });
      queryClient.invalidateQueries({ queryKey: ["backup-status"] });
      queryClient.invalidateQueries({ queryKey: ["health"] });
      queryClient.invalidateQueries({ queryKey: ["usage-dashboard"] });
    }
  };

  const agyAgent = agentsQuery.data?.find((a) => a.id === "antigravity-acp");

  const theme = dark
    ? {
        shell: "bg-[#141518] text-[#eef1f6]",
        sidebar: "wb-sidebar-glass border-white/[0.075]",
        panel: "bg-[#141518] border-white/[0.075]",
        surface: "bg-white/[0.035] border-white/[0.075]",
        muted: "text-[#b2bac6]",
        subtle: "text-[#747d8c]",
        activeItem: "wb-pill-active text-[#eef1f6] font-medium",
        hoverItem:
          "text-[#b2bac6] hover:bg-white/[0.05] hover:text-[#eef1f6]",
        input:
          "bg-[#1b1f26] border-white/[0.09] text-[#eef1f6] placeholder:text-[#747d8c]",
      }
    : {
        shell: "bg-white text-[#111827]",
        sidebar: "wb-sidebar-glass border-slate-900/[0.08]",
        panel: "bg-white border-slate-900/[0.08]",
        surface: "bg-[#f7f8fa] border-slate-900/[0.08]",
        muted: "text-[#4b5563]",
        subtle: "text-[#8c95a3]",
        activeItem: "wb-pill-active text-[#111827] font-medium",
        hoverItem:
          "text-[#4b5563] hover:bg-slate-900/[0.045] hover:text-[#111827]",
        input:
          "bg-white border-slate-900/[0.12] text-[#111827] placeholder:text-[#8c95a3]",
      };

  // 汇总跨项目的「最近」会话列表（按最新活跃优先，自动去重）
  const recentThreads = (() => {
    const projectOrder = projectsQuery.data?.map((p) => p.id) ?? [
      activeProjectId,
    ];
    const all: ChatThread[] = [];
    const seen = new Set<string>();
    const pushThread = (t: ChatThread) => {
      if (seen.has(t.id)) return;
      seen.add(t.id);
      all.push(t);
    };
    for (const t of projectThreads) pushThread(t);
    for (const pid of projectOrder) {
      for (const t of threadsByProject[pid] ?? []) {
        pushThread(t);
      }
    }
    return all;
  })();

  const pendingBackupCount =
    (backupStatusQuery.data?.dirtyDataCount ?? 0) +
    (backupStatusQuery.data?.aheadCount ?? 0);

  return (
    <div className={`flex h-screen w-screen overflow-hidden ${theme.shell}`}>
      {/* 第 1 栏：macOS 磨砂曜石风格左侧导航栏（功能划分对齐 qianyu 新版） */}
      {sidebarOpen && (
        <aside
          className={`flex w-[228px] shrink-0 flex-col justify-between border-r ${theme.sidebar}`}
        >
          <div className="flex min-h-0 flex-1 flex-col">
            {/* 顶部标题栏：为 macOS 三色红绿灯留出安全区 + 折叠图标 */}
            <div
              data-tauri-drag-region
              className="flex h-11 shrink-0 items-center justify-start pr-2.5 pl-[76px]"
            >
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className={`rounded-md p-1 transition ${theme.hoverItem}`}
                title="收起左侧栏"
              >
                <PanelLeft className="h-4 w-4" strokeWidth={1.65} />
              </button>
            </div>

            {/* 一级功能导航（4 项核心入口：新聊天 / 笔记 / 画布 / 拓展） */}
            <nav className="space-y-0.5 px-2.5">
              <button
                type="button"
                onClick={() => void handleNewChat()}
                className={`flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-[13px] transition ${
                  mainMode === "chat"
                    ? `${dark ? "text-[#eef1f6]" : "text-[#111827]"} font-medium ${dark ? "hover:bg-white/[0.05]" : "hover:bg-slate-900/[0.045]"}`
                    : theme.hoverItem
                }`}
              >
                <SquarePen className="h-4 w-4 shrink-0" strokeWidth={1.65} />
                <span>新聊天</span>
              </button>
              <button
                type="button"
                onClick={() => setRightTab("notes")}
                className={`flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-[13px] transition ${
                  rightTab === "notes" ? theme.activeItem : theme.hoverItem
                }`}
              >
                <NotebookPen className="h-4 w-4 shrink-0" strokeWidth={1.65} />
                <span>笔记</span>
              </button>
              <button
                type="button"
                onClick={() => setRightTab("canvas")}
                className={`flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-[13px] transition ${
                  rightTab === "canvas" ? theme.activeItem : theme.hoverItem
                }`}
              >
                <Shapes className="h-4 w-4 shrink-0" strokeWidth={1.65} />
                <span>画布</span>
              </button>
              <button
                type="button"
                onClick={() => setMainMode("customize")}
                className={`flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-[13px] transition ${
                  mainMode === "customize" ? theme.activeItem : theme.hoverItem
                }`}
              >
                <Puzzle className="h-4 w-4 shrink-0" strokeWidth={1.65} />
                <span>拓展</span>
              </button>
            </nav>

            {/* 可滚动工作区：项目文件夹树 + 跨项目最近会话（底部平滑渐隐） */}
            <div className="wb-scroll-fade mt-5 flex-1 overflow-y-auto px-2.5 pb-7">
              {/* 项目区（可展开文件夹 + 下挂该项目会话） */}
              <div className="mb-1.5 flex items-center justify-between px-2.5">
                <span className={`text-[11px] font-medium ${theme.subtle}`}>
                  项目
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAddProjectError(null);
                    setShowAddProject((v) => !v);
                  }}
                  className={`rounded p-1 transition ${theme.hoverItem}`}
                  title="添加本地项目文件夹"
                >
                  <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.65} />
                </button>
              </div>

              {showAddProject && (
                <div
                  className={`mb-3 space-y-2 rounded-xl border p-2.5 text-xs ${theme.surface}`}
                >
                  <button
                    type="button"
                    onClick={() => void handlePickNativeFolder()}
                    disabled={addProjectMutation.isPending}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-2 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>选择本机文件夹</span>
                  </button>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!manualProjectPath.trim()) return;
                      addProjectMutation.mutate({ path: manualProjectPath });
                    }}
                    className="space-y-1.5"
                  >
                    <input
                      value={manualProjectPath}
                      onChange={(e) => setManualProjectPath(e.target.value)}
                      placeholder="或粘贴路径如 ~/Projects/app"
                      className={`w-full rounded-lg border px-2 py-1 font-mono text-[11px] outline-none ${theme.input}`}
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowAddProject(false)}
                        className={`px-1.5 py-0.5 text-[11px] ${theme.muted}`}
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        disabled={
                          !manualProjectPath.trim() ||
                          addProjectMutation.isPending
                        }
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${theme.panel}`}
                      >
                        添加
                      </button>
                    </div>
                  </form>
                  {addProjectError && (
                    <p className="text-[11px] text-rose-400">
                      {addProjectError}
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-0.5">
                {projectsQuery.data?.map((proj) => {
                  const isSelected = proj.id === activeProjectId;
                  const isExpanded =
                    expandedProjectIds[proj.id] ?? isSelected;
                  const projThreads = threadsByProject[proj.id] ?? [];
                  return (
                    <div key={proj.id} className="space-y-0.5">
                      <div
                        className={`group flex items-center justify-between rounded-[10px] px-2.5 py-1.5 text-[13px] transition ${
                          isSelected
                            ? `${dark ? "text-[#eef1f6]" : "text-[#111827]"} font-medium`
                            : theme.hoverItem
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedProjectId(proj.id);
                            setExpandedProjectIds((prev) => ({
                              ...prev,
                              [proj.id]: !(prev[proj.id] ?? isSelected),
                            }));
                            setMainMode("chat");
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          title={proj.path}
                        >
                          {isSelected ? (
                            <FolderOpen
                              className="h-4 w-4 shrink-0"
                              strokeWidth={1.65}
                            />
                          ) : (
                            <Folder
                              className="h-4 w-4 shrink-0 opacity-75"
                              strokeWidth={1.65}
                            />
                          )}
                          <span className="truncate">{proj.name}</span>
                        </button>
                        <div className="hidden items-center gap-0.5 group-hover:flex">
                          <button
                            type="button"
                            onClick={() => void handleNewChat(proj.id)}
                            className={`rounded p-0.5 transition ${theme.hoverItem}`}
                            title={`在 ${proj.name} 中新开聊天`}
                          >
                            <SquarePen className="h-3 w-3" strokeWidth={1.65} />
                          </button>
                          {!proj.isDefault && (
                            <button
                              type="button"
                              onClick={() =>
                                removeProjectMutation.mutate(proj.id)
                              }
                              className="rounded p-0.5 text-zinc-400 hover:text-rose-400"
                              title="从工作台列表移除（不会删除硬盘文件）"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && projThreads.length > 0 && (
                        <div className="space-y-0.5 pl-4">
                          {projThreads.slice(0, 3).map((thread) => {
                            const isActive =
                              mainMode === "chat" &&
                              proj.id === activeProjectId &&
                              thread.id === activeThreadId;
                            return (
                              <button
                                key={`proj_${proj.id}_${thread.id}`}
                                type="button"
                                onClick={() => {
                                  setSelectedProjectId(proj.id);
                                  setActiveThreadIdByProject((prev) => ({
                                    ...prev,
                                    [proj.id]: thread.id,
                                  }));
                                  setMainMode("chat");
                                }}
                                className={`flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[12.5px] transition ${
                                  isActive ? theme.activeItem : theme.hoverItem
                                }`}
                              >
                                <AntigravityMiniGlyph className="h-3.5 w-3.5" />
                                <span className="truncate">{thread.title}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* 最近会话区（跨项目全量最近记录，对齐 qianyu 截图） */}
              <div className="mt-5 mb-1.5 px-2.5">
                <span className={`text-[11px] font-medium ${theme.subtle}`}>
                  最近
                </span>
              </div>
              <div className="space-y-0.5">
                {recentThreads.map((thread) => {
                  const isActive =
                    mainMode === "chat" &&
                    thread.projectId === activeProjectId &&
                    thread.id === activeThreadId;
                  const ownerThreads =
                    threadsByProject[thread.projectId] ?? projectThreads;
                  return (
                    <div
                      key={thread.id}
                      className={`group/thread flex items-center justify-between rounded-[10px] px-2.5 py-1.5 text-[13px] transition ${
                        isActive ? theme.activeItem : theme.hoverItem
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedProjectId(thread.projectId);
                          setActiveThreadIdByProject((prev) => ({
                            ...prev,
                            [thread.projectId]: thread.id,
                          }));
                          setMainMode("chat");
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <AntigravityMiniGlyph className="h-3.5 w-3.5" />
                        <span className="truncate">{thread.title}</span>
                      </button>
                      {ownerThreads.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleDeleteThread(
                              thread.projectId,
                              thread.id,
                            )
                          }
                          className="hidden shrink-0 rounded p-0.5 text-zinc-400 hover:text-rose-400 group-hover/thread:block"
                          title="删除该历史对话"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 极简单行固定底栏：左侧「设置」，右侧收纳「用量浮窗 / 云备份 / 主题切换」图标 */}
          <div className="flex items-center justify-between gap-1 px-2.5 py-2.5">
            <button
              type="button"
              onClick={() => setMainMode("customize")}
              className={`flex flex-1 items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-[13px] transition ${
                mainMode === "customize" ? theme.activeItem : theme.hoverItem
              }`}
              title="设置、记忆与 ACP 调度中心"
            >
              <Settings className="h-4 w-4" strokeWidth={1.65} />
              <span>设置</span>
            </button>

            <div className="flex items-center gap-0.5">
              <UsageMonitor
                dark={dark}
                conversationId={activeThreadId}
                isStreaming={isStreamingChat}
                liveContext={liveContextByThread[activeThreadId] ?? null}
                detailsOpen={usageDetailsOpen}
                onDetailsOpenChange={setUsageDetailsOpen}
                compactTrigger
              />
              <button
                type="button"
                onClick={() => {
                  if (backupStatusQuery.data?.remoteUrl) {
                    syncBackupMutation.mutate();
                  } else {
                    setMainMode("customize");
                  }
                }}
                disabled={syncBackupMutation.isPending}
                className={`relative rounded-[10px] p-1.5 transition ${theme.hoverItem}`}
                title={
                  syncBackupMutation.isPending
                    ? "云备份同步中..."
                    : backupStatusQuery.data?.remoteUrl
                      ? pendingBackupCount > 0
                        ? `一键云备份（${pendingBackupCount} 项待同步）`
                        : "一键云备份（已同步）"
                      : "前往配置 GitHub 私有库云备份"
                }
              >
                <Cloud
                  className={`h-4 w-4 ${syncBackupMutation.isPending ? "animate-pulse text-emerald-400" : ""}`}
                  strokeWidth={1.65}
                />
                {pendingBackupCount > 0 && (
                  <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-amber-400" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setDark((d) => !d)}
                className={`rounded-[10px] p-1.5 transition ${theme.hoverItem}`}
                title="切换浅色 / 深色主题"
              >
                {dark ? (
                  <Sun className="h-4 w-4" strokeWidth={1.65} />
                ) : (
                  <Moon className="h-4 w-4" strokeWidth={1.65} />
                )}
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* 第 2 栏：中间核心工作区 */}
      <section
        className={`flex min-w-[340px] flex-1 flex-col border-r ${theme.panel}`}
      >
        <header
          data-tauri-drag-region
          className={`flex h-11 shrink-0 items-center justify-between border-b pr-4 text-xs ${
            sidebarOpen ? "pl-4" : "pl-[76px]"
          } ${theme.panel}`}
        >
          <div className="flex items-center gap-2 font-medium">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className={`mr-1 rounded-md p-1 transition ${theme.hoverItem}`}
                title="展开左侧栏"
              >
                <PanelLeft className="h-4 w-4" strokeWidth={1.65} />
              </button>
            )}
            <span>{activeProjectName}</span>
            <span className={theme.subtle}>/</span>
            <span className="max-w-[200px] truncate">
              {mainMode === "chat"
                ? activeThread?.title ?? "默认对话"
                : "记忆与 ACP 调度中心"}
            </span>
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${theme.surface}`}
          >
            <Pin className="h-3 w-3 text-emerald-400" />
            前置记忆 {healthQuery.data?.pinnedMemoryCount ?? 0}
          </span>
        </header>

        {mainMode === "chat" ? (
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {messages.map((msg) => {
                const hasTrace =
                  Boolean(msg.thought?.trim()) || (msg.tools?.length ?? 0) > 0;
                const isExpanded = Boolean(expandedTraceIds[msg.id]);

                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      msg.role === "user" ? "items-end" : "items-start"
                    }`}
                  >
                    {msg.role === "assistant" && hasTrace && (
                      <div className="mb-1.5 w-full max-w-[92%]">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTraceIds((prev) => ({
                              ...prev,
                              [msg.id]: !prev[msg.id],
                            }))
                          }
                          className={`inline-flex items-center gap-1 text-xs ${theme.muted} hover:text-emerald-500`}
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                          <span>
                            执行过程 · {msg.tools?.length ?? 0} 个工具调用
                            {msg.streaming ? " · 运行中..." : ""}
                          </span>
                        </button>
                        {isExpanded && (
                          <div
                            className={`mt-1.5 space-y-2 rounded-xl border p-3 text-xs ${theme.surface}`}
                          >
                            {msg.tools?.map((t) => (
                              <div
                                key={t.toolCallId}
                                className="flex items-center justify-between gap-2 font-mono text-[11px]"
                              >
                                <span className="flex items-center gap-1.5 truncate">
                                  <Wrench className="h-3 w-3 shrink-0 text-emerald-500" />
                                  <span className="truncate">{t.title}</span>
                                </span>
                                <span className={theme.subtle}>{t.status}</span>
                              </div>
                            ))}
                            {msg.thought?.trim() && (
                              <pre
                                className={`max-h-48 overflow-y-auto whitespace-pre-wrap font-sans text-[11px] leading-relaxed ${theme.muted}`}
                              >
                                {msg.thought}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <div
                      className={`max-w-[92%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                        msg.role === "user"
                          ? dark
                            ? "bg-white/[0.085] text-[#eef1f6]"
                            : "bg-[#eef0f4] text-[#111827]"
                          : `border ${theme.surface}`
                      }`}
                    >
                      {msg.images && msg.images.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-2">
                          {msg.images.map((img) => (
                            <img
                              key={img.id}
                              src={img.previewUrl}
                              alt={img.name}
                              className="max-h-40 rounded-lg border border-zinc-300/60 object-contain dark:border-zinc-700"
                            />
                          ))}
                        </div>
                      )}
                      {msg.content ||
                        (msg.streaming ? "模型思考中..." : "")}
                      {msg.needsLogin && (
                        <div className="mt-3">
                          <button
                            type="button"
                            onClick={() => agyLoginMutation.mutate()}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                          >
                            <LogIn className="h-3.5 w-3.5" />
                            <span>一键打开浏览器登录 Antigravity CLI</span>
                          </button>
                        </div>
                      )}
                    </div>
                    <span className={`mt-1 px-1 text-[10px] ${theme.subtle}`}>
                      {msg.timestamp}
                    </span>
                  </div>
                );
              })}
              <div ref={chatBottomRef} />
            </div>

            <div className="p-4 pt-2">
              <div
                className={`rounded-2xl border p-3 shadow-sm ${theme.surface}`}
              >
                {pendingImages.length > 0 && (
                  <div className="mb-2.5 flex flex-wrap gap-2">
                    {pendingImages.map((img) => (
                      <div key={img.id} className="group relative">
                        <img
                          src={img.previewUrl}
                          alt={img.name}
                          className="h-16 w-16 rounded-lg border border-zinc-300 object-cover dark:border-zinc-700"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setPendingImages((prev) =>
                              prev.filter((item) => item.id !== img.id),
                            )
                          }
                          className="absolute -top-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-zinc-900 text-white shadow hover:bg-red-500"
                          title="移除截图"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <textarea
                  rows={2}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onPaste={handleComposerPaste}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      void handleSendChat();
                    }
                  }}
                  placeholder="给 Antigravity CLI 下达指令（Enter 发送，支持 Cmd+V 直接粘贴截图）..."
                  className="w-full resize-none bg-transparent text-sm outline-none"
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) {
                      readImageFiles(e.target.files);
                      e.target.value = "";
                    }
                  }}
                />
                <div className="mt-2 flex items-center justify-between">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${theme.panel} hover:border-emerald-500/60`}
                      title="添加本地截图/设计图（也支持直接 Cmd+V 粘贴）"
                    >
                      <ImagePlus className="h-3.5 w-3.5 text-emerald-500" />
                      <span>截图</span>
                    </button>
                    <span
                      className={`rounded-md border px-2 py-0.5 font-medium ${theme.panel}`}
                    >
                      Antigravity CLI (ACP)
                    </span>
                    <select
                      value={activeModelId}
                      onChange={(e) => setSelectedModelId(e.target.value)}
                      className={`rounded-md border px-2 py-0.5 text-xs outline-none ${theme.panel}`}
                      title="切换底层模型"
                    >
                      {modelOptions.length > 0 ? (
                        modelOptions.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.name}
                          </option>
                        ))
                      ) : (
                        <>
                          <option value="gemini-4-neon">Gemini 4 Neon</option>
                          <option value="gemini-4-carbon">
                            Gemini 4 Carbon
                          </option>
                          <option value="claude-sonnet-5-5">
                            Claude Sonnet 5.5
                          </option>
                          <option value="claude-opus-5-5">
                            Claude Opus 5.5
                          </option>
                        </>
                      )}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setPermissionMode((m) =>
                          m === "auto" ? "full" : "auto",
                        )
                      }
                      className={`rounded-md border px-2 py-0.5 uppercase ${theme.panel}`}
                      title="波波 Nook 会话权限模式：Auto / Full"
                    >
                      {permissionMode}
                    </button>
                  </div>
                  {isStreamingChat ? (
                    <button
                      type="button"
                      onClick={handleStopChat}
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-red-600 text-white hover:bg-red-500"
                      title="停止生成"
                    >
                      <Square className="h-3 w-3" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleSendChat()}
                      disabled={
                        !chatInput.trim() && pendingImages.length === 0
                      }
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-zinc-900 text-white transition hover:opacity-90 disabled:opacity-30 dark:bg-zinc-100 dark:text-zinc-900"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 space-y-6 overflow-y-auto p-5">
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">本机 ACP Agent 适配器</h2>
                {agyAgent?.installed && (
                  <button
                    type="button"
                    onClick={() => agyLoginMutation.mutate()}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500"
                  >
                    <LogIn className="h-3 w-3" />
                    <span>执行 agy acp --login</span>
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 gap-3">
                {agentsQuery.data?.map((agent) => (
                  <div
                    key={agent.id}
                    className={`rounded-xl border p-3.5 ${theme.surface}`}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-sm font-medium">{agent.name}</div>
                        <div className={`text-xs ${theme.muted}`}>
                          {agent.provider}
                        </div>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          agent.installed
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : "bg-zinc-200/80 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                        }`}
                      >
                        {agent.installed ? "已就绪" : "待安装"}
                      </span>
                    </div>
                    <div
                      className={`mt-2.5 rounded-lg border p-2 font-mono text-[11px] ${theme.panel}`}
                    >
                      <div>
                        {agent.acpCommand} · {agent.loginCommand}
                      </div>
                      <div className={`mt-0.5 ${theme.subtle}`}>
                        {agent.resolvedPath ?? agent.installHint}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">
                  云端备份与同步（GitHub 私有仓库）
                </h2>
                <button
                  type="button"
                  disabled={syncBackupMutation.isPending}
                  onClick={() => syncBackupMutation.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  <span>
                    {syncBackupMutation.isPending ? "同步中..." : "立即备份上云"}
                  </span>
                </button>
              </div>
              <div className={`space-y-3 rounded-xl border p-3.5 ${theme.surface}`}>
                <p className={`text-xs leading-relaxed ${theme.muted}`}>
                  一键将你的个人记忆、历史聊天记录（threads.json）、笔记、无限画布与
                  Skills 提交并推送到你的 GitHub 私有仓库（自动排除密钥文件）。
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!remoteUrlInput.trim()) return;
                    setBackupRemoteMutation.mutate({
                      remoteUrl: remoteUrlInput.trim(),
                    });
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    value={remoteUrlInput}
                    onChange={(e) => setRemoteUrlInput(e.target.value)}
                    placeholder="粘贴你的 GitHub 私有仓库地址（https://github.com/... 或 git@github.com:...）"
                    className={`flex-1 rounded-lg border px-3 py-1.5 font-mono text-xs outline-none ${theme.input}`}
                  />
                  <button
                    type="submit"
                    disabled={
                      !remoteUrlInput.trim() ||
                      setBackupRemoteMutation.isPending
                    }
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${theme.panel} hover:border-emerald-500/60 disabled:opacity-40`}
                  >
                    绑定仓库
                  </button>
                </form>
                <div className="flex flex-wrap items-center gap-4 text-[11px]">
                  <span className={theme.muted}>
                    分支：
                    <span className="font-mono text-zinc-900 dark:text-zinc-200">
                      {backupStatusQuery.data?.branch ?? "main"}
                    </span>
                  </span>
                  <span className={theme.muted}>
                    待快照数据改动：
                    <span className="font-mono text-amber-500">
                      {backupStatusQuery.data?.dirtyDataCount ?? 0}
                    </span>
                  </span>
                  <span className={theme.muted}>
                    待推送提交：
                    <span className="font-mono text-emerald-500">
                      {backupStatusQuery.data?.aheadCount ?? 0}
                    </span>
                  </span>
                </div>
                {backupNotice && (
                  <div
                    className={`rounded-lg px-3 py-2 text-xs ${
                      backupNotice.ok
                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "bg-red-500/10 text-red-500"
                    }`}
                  >
                    {backupNotice.text}
                  </div>
                )}
              </div>
            </section>

            <PluginsManager dark={dark} />

            <section className="space-y-3">
              <h2 className="text-sm font-semibold">
                内置 MCP Server（自动挂载至所有 ACP 会话）
              </h2>
              <div className="grid grid-cols-1 gap-3">
                {mcpServersQuery.data?.map((mcp) => (
                  <div
                    key={mcp.name}
                    className={`rounded-xl border p-3.5 ${theme.surface}`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Plug className="h-4 w-4 text-emerald-500" />
                        <div>
                          <div className="font-mono text-sm font-medium">
                            {mcp.name}
                          </div>
                          <div className={`text-xs ${theme.muted}`}>
                            {mcp.description}
                          </div>
                        </div>
                      </div>
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        {mcp.transport} · 自动注入
                      </span>
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {mcp.tools.map((tool) => (
                        <span
                          key={tool}
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] ${theme.panel}`}
                        >
                          {tool}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-semibold">跨项目永久记忆 (Memory)</h2>
              <div
                className={`space-y-2.5 rounded-xl border p-3.5 ${theme.surface}`}
              >
                <input
                  value={memTitle}
                  onChange={(e) => setMemTitle(e.target.value)}
                  placeholder="记忆标题（如：Git 独立提交规则）"
                  className={`w-full rounded-lg border px-3 py-1.5 text-xs outline-none ${theme.input}`}
                />
                <textarea
                  rows={2}
                  value={memContent}
                  onChange={(e) => setMemContent(e.target.value)}
                  placeholder="输入跨会话、跨 Agent 生效的记忆约束..."
                  className={`w-full rounded-lg border px-3 py-1.5 text-xs outline-none ${theme.input}`}
                />
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2.5">
                    <select
                      value={memCategory}
                      onChange={(e) =>
                        setMemCategory(e.target.value as MemoryCategory)
                      }
                      className={`rounded border px-2 py-1 text-xs ${theme.input}`}
                    >
                      <option value="preference">编码偏好</option>
                      <option value="architecture">架构红线</option>
                      <option value="project">项目经验</option>
                      <option value="growth">成长复盘</option>
                    </select>
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={memPinned}
                        onChange={(e) => setMemPinned(e.target.checked)}
                      />
                      Pinned 常驻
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
                    className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                  >
                    保存记忆
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {memoriesQuery.data?.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-3 ${theme.surface}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {item.pinned && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                            PINNED
                          </span>
                        )}
                        <span className="text-xs font-medium">
                          {item.title}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => togglePinMutation.mutate(item.id)}
                        className={`shrink-0 text-[11px] ${theme.muted} hover:text-emerald-500`}
                      >
                        {item.pinned ? "取消常驻" : "设为常驻"}
                      </button>
                    </div>
                    <p
                      className={`mt-1.5 whitespace-pre-wrap text-xs leading-relaxed ${theme.muted}`}
                    >
                      {item.content}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </section>

      <div
        role="separator"
        aria-orientation="vertical"
        onMouseDown={handleStartSplitDrag}
        className="w-1 cursor-col-resize bg-transparent transition hover:bg-emerald-500/40"
      />

      {/* 第 3 栏：右侧多标签工作区 */}
      <section
        style={{ width: `${rightWidthPct}%` }}
        className={`flex shrink-0 flex-col ${theme.panel}`}
      >
        <header
          data-tauri-drag-region
          className={`flex h-11 shrink-0 items-center gap-1 border-b px-2 text-xs ${theme.sidebar}`}
        >
          {(
            [
              { id: "notes", label: "知识库.md", icon: BookOpen },
              { id: "canvas", label: "画布", icon: PenTool },
              { id: "browser", label: "内置浏览器", icon: Globe },
              { id: "terminal", label: "终端 dev", icon: Terminal },
              { id: "git", label: "Git", icon: GitBranch },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = rightTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRightTab(tab.id)}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 transition ${
                  active ? theme.activeItem : theme.hoverItem
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {tab.id === "git" && (gitQuery.data?.changes.length ?? 0) > 0 && (
                  <span className="rounded-full bg-amber-400/15 px-1.5 py-0.2 font-mono text-[10px] text-amber-400">
                    {gitQuery.data?.changes.length}
                  </span>
                )}
              </button>
            );
          })}
        </header>

        <BrowserWorkspace
          dark={dark}
          visible={rightTab === "browser" && !usageDetailsOpen}
          isDraggingSplit={isDraggingSplit}
        />

        {rightTab === "terminal" && (
          <div className="flex flex-1 flex-col overflow-hidden">
            <div
              className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 ${theme.panel}`}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {scriptsQuery.data?.scripts.map((s) => (
                  <button
                    key={s.name}
                    type="button"
                    onClick={() => void handleRunScript(s.name)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[11px] transition ${theme.surface} hover:border-emerald-500/60`}
                  >
                    <Play className="h-3 w-3 text-emerald-500" />
                    <span>{s.name}</span>
                  </button>
                ))}
              </div>
              {terminalSession?.status === "running" && (
                <button
                  type="button"
                  onClick={() => void handleStopTerminal()}
                  className="inline-flex items-center gap-1 rounded-md bg-red-500/15 px-2.5 py-1 text-xs font-medium text-red-500 hover:bg-red-500/25"
                >
                  <Square className="h-3 w-3" />
                  停止
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-200">
              {terminalLogs ? (
                <pre className="whitespace-pre-wrap">{terminalLogs}</pre>
              ) : (
                <div className="text-zinc-500">
                  点击上方任意 package.json 受控脚本（例如 typecheck / build），服务端将通过安全
                  stdio 管道 + HTTP NDJSON 实时流式推送日志。
                </div>
              )}
            </div>
          </div>
        )}

        {rightTab === "canvas" && <CanvasWorkspace dark={dark} />}

        {rightTab === "notes" && (
          <div className="flex flex-1 overflow-hidden">
            <div
              className={`w-48 shrink-0 space-y-1.5 overflow-y-auto border-r p-2.5 ${theme.sidebar}`}
            >
              {notesQuery.data?.map((note) => (
                <button
                  key={note.slug}
                  type="button"
                  onClick={() => setSelectedNoteSlug(note.slug)}
                  className={`w-full rounded-lg p-2 text-left text-xs transition ${
                    currentSlug === note.slug
                      ? theme.activeItem
                      : theme.hoverItem
                  }`}
                >
                  <div className="line-clamp-2 font-medium">{note.title}</div>
                  <div
                    className={`mt-0.5 truncate font-mono text-[10px] ${theme.subtle}`}
                  >
                    {note.relativePath}
                  </div>
                </button>
              ))}
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              {noteDetailQuery.data ? (
                <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed">
                  {noteDetailQuery.data.markdown}
                </pre>
              ) : (
                <p className={`text-xs ${theme.subtle}`}>选择左侧笔记阅读...</p>
              )}
            </div>
          </div>
        )}

        {rightTab === "git" && (
          <GitPanel
            dark={dark}
            projectId={activeProjectId}
            projectName={activeProjectName}
            gitStatus={gitQuery.data}
          />
        )}
      </section>
    </div>
  );
}
