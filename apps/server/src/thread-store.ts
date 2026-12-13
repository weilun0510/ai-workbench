import fs from "node:fs/promises";
import path from "node:path";
import type { PersistedThread, SaveThreadInput } from "@workbench/contracts";
import { resolveSafeWorkspacePath } from "./workspace.js";

const THREADS_REL_PATH = path.join("memory", "threads.json");
const MAX_STORED_THREADS = 120;

/**
 * 对齐波波《AI 编程实践》第 85 篇 workbench-08-session-context：
 * 重启恢复本地历史会话时，将未完成的工具调用状态归一化为“结果未确认”，绝不自动重放写工具。
 */
function normalizeThreadOnLoad(thread: PersistedThread): PersistedThread {
  return {
    ...thread,
    messages: thread.messages.map((msg) => ({
      ...msg,
      tools: msg.tools?.map((t) =>
        t.status === "in_progress" ||
        t.status === "pending" ||
        t.status === "running"
          ? { ...t, status: "结果未确认" }
          : t,
      ),
    })),
  };
}

async function readAllThreadsRaw(): Promise<PersistedThread[]> {
  const storePath = resolveSafeWorkspacePath(THREADS_REL_PATH);
  try {
    const raw = await fs.readFile(storePath, "utf-8");
    const parsed = JSON.parse(raw) as PersistedThread[];
    if (Array.isArray(parsed)) {
      return parsed.map(normalizeThreadOnLoad);
    }
  } catch {
    // file doesn't exist yet
  }
  return [];
}

async function persistThreads(threads: PersistedThread[]): Promise<void> {
  const storePath = resolveSafeWorkspacePath(THREADS_REL_PATH);
  await fs.mkdir(path.dirname(storePath), { recursive: true });
  const trimmed = threads
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_STORED_THREADS);
  const tmpPath = `${storePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(trimmed, null, 2), "utf-8");
  await fs.rename(tmpPath, storePath);
}

export async function listPersistedThreads(
  projectId?: string,
): Promise<PersistedThread[]> {
  const all = await readAllThreadsRaw();
  const filtered = projectId
    ? all.filter((t) => t.projectId === projectId)
    : all;
  return filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getPersistedThread(
  id: string,
): Promise<PersistedThread | null> {
  const all = await readAllThreadsRaw();
  return all.find((t) => t.id === id) ?? null;
}

export async function savePersistedThread(
  id: string,
  input: SaveThreadInput,
): Promise<PersistedThread> {
  const all = await readAllThreadsRaw();
  const next: PersistedThread = {
    id,
    projectId: input.projectId,
    title: input.title,
    messages: input.messages,
    updatedAt: new Date().toISOString(),
  };
  const rest = all.filter((t) => t.id !== id);
  await persistThreads([next, ...rest]);
  return next;
}

export async function deletePersistedThread(id: string): Promise<boolean> {
  const all = await readAllThreadsRaw();
  const next = all.filter((t) => t.id !== id);
  if (next.length === all.length) return false;
  await persistThreads(next);
  return true;
}

/**
 * 当应用重启后用户在旧历史会话里继续追问时，提取最近 6 条真实问答作为恢复上下文摘要，
 * 避免新拉起的 ACP 子进程完全失忆。
 */
export async function buildResumeHistoryBlock(
  threadId: string,
): Promise<string | null> {
  const thread = await getPersistedThread(threadId);
  if (!thread) return null;

  const realMsgs = thread.messages
    .filter((m) => !m.id.startsWith("welcome") && m.content.trim().length > 0)
    .slice(-6);

  if (realMsgs.length === 0) return null;

  const lines = realMsgs.map((m) => {
    const role = m.role === "user" ? "用户" : "助手";
    const clipped =
      m.content.length > 600 ? `${m.content.slice(0, 600)}...` : m.content;
    return `[${role}]: ${clipped}`;
  });

  return [
    "<resumed_conversation_history>",
    "以下为本次会话重启前的近期对话记录摘要，请在此上下文基础上自然衔接回复：",
    ...lines,
    "</resumed_conversation_history>",
  ].join("\n");
}
