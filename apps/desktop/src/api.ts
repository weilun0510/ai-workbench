import type {
  AccountQuotaSnapshot,
  AcpAgentStatus,
  AcpModelOption,
  AddProjectInput,
  BackupStatus,
  BackupSyncResult,
  BuiltInMcpServerInfo,
  CanvasDocument,
  CanvasSummary,
  ChatRunEvent,
  ChatRunRequest,
  CreateCanvasInput,
  CreateMemoryInput,
  CreatePluginInput,
  ExternalPlugin,
  GitCommitInput,
  GitCommitResult,
  GitFileDiffResponse,
  GitWorkspaceStatus,
  HealthResponse,
  MemoryItem,
  NoteDetail,
  NoteSummary,
  PersistedThread,
  ProjectWorkspace,
  SaveCanvasInput,
  SaveThreadInput,
  SetBackupRemoteInput,
  StartTerminalInput,
  TerminalEvent,
  TerminalScriptsDiscovery,
  TerminalSession,
  UpdatePluginInput,
  UsageDashboardResponse,
} from "@workbench/contracts";

const API_BASE = "http://127.0.0.1:4310/api";

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`请求失败 (${res.status}): ${text}`);
  }
  return res.json() as Promise<T>;
}

export const workbenchApi = {
  getHealth: () => fetchJson<HealthResponse>("/health"),
  getAgents: () => fetchJson<AcpAgentStatus[]>("/agents"),
  getAcpModels: () => fetchJson<AcpModelOption[]>("/acp/models"),
  getUsageQuota: (refresh = false) =>
    fetchJson<AccountQuotaSnapshot>(
      refresh ? "/usage/quota?refresh=1" : "/usage/quota",
    ),
  getUsageDashboard: (conversationId?: string, refresh = false) => {
    const params = new URLSearchParams();
    if (conversationId) params.set("conversationId", conversationId);
    if (refresh) params.set("refresh", "1");
    const qs = params.toString();
    return fetchJson<UsageDashboardResponse>(
      qs ? `/usage/dashboard?${qs}` : "/usage/dashboard",
    );
  },
  getMcpServers: () => fetchJson<BuiltInMcpServerInfo[]>("/mcp/servers"),
  getPlugins: () => fetchJson<ExternalPlugin[]>("/plugins"),
  createPlugin: (input: CreatePluginInput) =>
    fetchJson<ExternalPlugin>("/plugins", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updatePlugin: (id: string, input: UpdatePluginInput) =>
    fetchJson<ExternalPlugin>(`/plugins/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  deletePlugin: (id: string) =>
    fetchJson<{ ok: boolean }>(`/plugins/${id}`, { method: "DELETE" }),
  getProjects: () => fetchJson<ProjectWorkspace[]>("/projects"),
  pickNativeFolder: () =>
    fetchJson<{ path: string | null }>("/projects/pick-folder", {
      method: "POST",
    }),
  addProject: (input: AddProjectInput) =>
    fetchJson<ProjectWorkspace>("/projects", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  removeProject: (id: string) =>
    fetchJson<{ ok: boolean }>(`/projects/${id}`, { method: "DELETE" }),
  triggerAgyLogin: () =>
    fetchJson<{ started: boolean; command: string }>("/acp/login", {
      method: "POST",
    }),
  resetChatSession: (conversationId: string) =>
    fetchJson<{ ok: boolean }>(`/chat/sessions/${conversationId}`, {
      method: "DELETE",
    }),
  getThreads: (projectId?: string) =>
    fetchJson<PersistedThread[]>(
      projectId
        ? `/threads?projectId=${encodeURIComponent(projectId)}`
        : "/threads",
    ),
  saveThread: (id: string, input: SaveThreadInput) =>
    fetchJson<PersistedThread>(`/threads/${id}`, {
      method: "PUT",
      body: JSON.stringify(input),
    }),
  deleteThread: (id: string) =>
    fetchJson<{ ok: boolean }>(`/threads/${id}`, { method: "DELETE" }),
  getBackupStatus: () => fetchJson<BackupStatus>("/backup/status"),
  setBackupRemote: (input: SetBackupRemoteInput) =>
    fetchJson<BackupStatus>("/backup/remote", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  syncBackupToCloud: () =>
    fetchJson<BackupSyncResult>("/backup/sync", { method: "POST" }),
  async streamChatRun(
    input: ChatRunRequest,
    onEvent: (event: ChatRunEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const res = await fetch(`${API_BASE}/chat/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal,
    });
    if (!res.ok || !res.body) {
      const text = await res.text();
      throw new Error(`ACP 请求失败 (${res.status}): ${text}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        onEvent(JSON.parse(line) as ChatRunEvent);
      }
    }
  },
  getMemories: () => fetchJson<MemoryItem[]>("/memories"),
  createMemory: (input: CreateMemoryInput) =>
    fetchJson<MemoryItem>("/memories", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  togglePin: (id: string) =>
    fetchJson<MemoryItem>(`/memories/${id}/pin`, { method: "PATCH" }),
  getNotes: () => fetchJson<NoteSummary[]>("/notes"),
  getNote: (slug: string) => fetchJson<NoteDetail>(`/notes/${slug}`),
  getCanvases: () => fetchJson<CanvasSummary[]>("/canvases"),
  getCanvas: (id: string) => fetchJson<CanvasDocument>(`/canvases/${id}`),
  createCanvas: (input: CreateCanvasInput) =>
    fetchJson<CanvasDocument>("/canvases", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  saveCanvas: (id: string, input: SaveCanvasInput) =>
    fetchJson<CanvasDocument>(`/canvases/${id}`, {
      method: "PUT",
      body: JSON.stringify(input),
    }),
  getGitStatus: (projectId?: string) =>
    fetchJson<GitWorkspaceStatus>(
      projectId
        ? `/git/status?projectId=${encodeURIComponent(projectId)}`
        : "/git/status",
    ),
  getGitFileDiff: (file: string, projectId?: string) =>
    fetchJson<GitFileDiffResponse>(
      `/git/diff?file=${encodeURIComponent(file)}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ""}`,
    ),
  commitGitChanges: (input: GitCommitInput) =>
    fetchJson<GitCommitResult>("/git/commit", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  getTerminalScripts: (projectId?: string) =>
    fetchJson<TerminalScriptsDiscovery>(
      projectId
        ? `/terminal/scripts?projectId=${encodeURIComponent(projectId)}`
        : "/terminal/scripts",
    ),
  startTerminalSession: (input: StartTerminalInput) =>
    fetchJson<TerminalSession>("/terminal/sessions", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  stopTerminalSession: (id: string) =>
    fetchJson<{ ok: boolean }>(`/terminal/sessions/${id}`, {
      method: "DELETE",
    }),
  async streamTerminalSession(
    id: string,
    onEvent: (event: TerminalEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const res = await fetch(`${API_BASE}/terminal/sessions/${id}/stream`, {
      signal,
    });
    if (!res.ok || !res.body) {
      throw new Error(`无法连接终端日志流 (${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        onEvent(JSON.parse(line) as TerminalEvent);
      }
    }
  },
};
