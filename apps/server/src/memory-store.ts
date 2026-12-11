import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  CreateMemoryInput,
  MemoryCategory,
  MemoryItem,
} from "@workbench/contracts";
import { resolveSafeWorkspacePath } from "./workspace.js";

const MEMORY_JSON_REL_PATH = path.join("memory", "memories.json");

const INITIAL_MEMORIES: MemoryItem[] = [
  {
    id: "mem_git_commit_hygiene",
    title: "Git 独立功能提交卫生规范",
    content:
      "每次做完一个独立功能点之后都要及时提醒或执行 commit，但只提交当前任务改动的部分，不要动其他未提交的改动；如果与其他未提交改动碰到了同一个文件，先不要擅自合并提交，需暂停反馈给用户确认。",
    category: "preference",
    pinned: true,
    updatedAt: new Date().toISOString(),
  },
  {
    id: "mem_bobo_no_symptom_fix",
    title: "禁止症状掩盖式修 Bug (Bobo SOP)",
    content:
      "严禁使用无意义的 ?.、as any、@ts-ignore 吞掉空值或类型异常。定位 Bug 必须先分析数据流断裂根因（先诊断不改代码），确认后再做最小修复并检查上下游调用方。",
    category: "architecture",
    pinned: true,
    updatedAt: new Date().toISOString(),
  },
  {
    id: "mem_monorepo_boundary",
    title: "三端严格边界 (desktop -> contracts <- server)",
    content:
      "desktop 只负责 UI 渲染与交互，严禁持有密钥、任意磁盘绝对路径或冗余复制服务端 messages 状态；跨端数据结构统一在 packages/contracts 中以 Zod 定义。",
    category: "architecture",
    pinned: true,
    updatedAt: new Date().toISOString(),
  },
];

async function ensureStoreLoaded(): Promise<MemoryItem[]> {
  const storePath = resolveSafeWorkspacePath(MEMORY_JSON_REL_PATH);
  try {
    const raw = await fs.readFile(storePath, "utf-8");
    return JSON.parse(raw) as MemoryItem[];
  } catch {
    await fs.mkdir(path.dirname(storePath), { recursive: true });
    await fs.writeFile(
      storePath,
      JSON.stringify(INITIAL_MEMORIES, null, 2),
      "utf-8",
    );
    return INITIAL_MEMORIES;
  }
}

async function persistStore(items: MemoryItem[]): Promise<void> {
  const storePath = resolveSafeWorkspacePath(MEMORY_JSON_REL_PATH);
  const tmpPath = `${storePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(items, null, 2), "utf-8");
  await fs.rename(tmpPath, storePath);
}

export async function listMemories(): Promise<MemoryItem[]> {
  const items = await ensureStoreLoaded();
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export async function recallMemories(options?: {
  query?: string;
  category?: MemoryCategory;
  pinnedOnly?: boolean;
}): Promise<MemoryItem[]> {
  const items = await listMemories();
  const q = options?.query?.trim().toLowerCase();
  return items.filter((item) => {
    if (options?.pinnedOnly && !item.pinned) return false;
    if (options?.category && item.category !== options.category) return false;
    if (q) {
      const hay = `${item.title}\n${item.content}\n${item.category}`.toLowerCase();
      return hay.includes(q);
    }
    return true;
  });
}

export async function createMemory(
  input: CreateMemoryInput,
): Promise<MemoryItem> {
  const items = await ensureStoreLoaded();
  const next: MemoryItem = {
    id: `mem_${randomUUID().slice(0, 8)}`,
    title: input.title,
    content: input.content,
    category: input.category,
    pinned: input.pinned,
    updatedAt: new Date().toISOString(),
  };
  items.unshift(next);
  await persistStore(items);
  return next;
}

export async function upsertMemory(input: {
  id?: string;
  title: string;
  content: string;
  category?: MemoryCategory;
  pinned?: boolean;
}): Promise<{ item: MemoryItem; action: "created" | "updated" }> {
  const items = await ensureStoreLoaded();
  if (input.id) {
    const existing = items.find((m) => m.id === input.id);
    if (existing) {
      existing.title = input.title;
      existing.content = input.content;
      if (input.category !== undefined) existing.category = input.category;
      if (input.pinned !== undefined) existing.pinned = input.pinned;
      existing.updatedAt = new Date().toISOString();
      await persistStore(items);
      return { item: existing, action: "updated" };
    }
  }

  const next: MemoryItem = {
    id: input.id ?? `mem_${randomUUID().slice(0, 8)}`,
    title: input.title,
    content: input.content,
    category: input.category ?? "preference",
    pinned: input.pinned ?? false,
    updatedAt: new Date().toISOString(),
  };
  items.unshift(next);
  await persistStore(items);
  return { item: next, action: "created" };
}

export async function toggleMemoryPin(id: string): Promise<MemoryItem | null> {
  const items = await ensureStoreLoaded();
  const target = items.find((item) => item.id === id);
  if (!target) return null;
  target.pinned = !target.pinned;
  target.updatedAt = new Date().toISOString();
  await persistStore(items);
  return target;
}

export async function deleteMemory(id: string): Promise<boolean> {
  const items = await ensureStoreLoaded();
  const next = items.filter((item) => item.id !== id);
  if (next.length === items.length) return false;
  await persistStore(next);
  return true;
}
