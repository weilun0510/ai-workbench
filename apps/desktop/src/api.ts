import type {
  AcpAgentStatus,
  CreateMemoryInput,
  GitWorkspaceStatus,
  HealthResponse,
  MemoryItem,
  NoteDetail,
  NoteSummary,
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
  getGitStatus: () => fetchJson<GitWorkspaceStatus>("/git/status"),
};
