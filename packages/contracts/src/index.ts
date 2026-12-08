import { z } from "zod";

/**
 * 1. 跨项目/跨 Agent 记忆契约 (Memory MCP 底层数据模型)
 */
export const MemoryCategorySchema = z.enum([
  "preference",
  "architecture",
  "project",
  "growth",
]);
export type MemoryCategory = z.infer<typeof MemoryCategorySchema>;

export const MemoryItemSchema = z.object({
  id: z.string(),
  title: z.string().min(1),
  content: z.string().min(1),
  category: MemoryCategorySchema,
  pinned: z.boolean(),
  updatedAt: z.string(),
});
export type MemoryItem = z.infer<typeof MemoryItemSchema>;

export const CreateMemoryInputSchema = z.object({
  title: z.string().min(1, "标题不能为空"),
  content: z.string().min(1, "内容不能为空"),
  category: MemoryCategorySchema.default("preference"),
  pinned: z.boolean().default(false),
});
export type CreateMemoryInput = z.infer<typeof CreateMemoryInputSchema>;

/**
 * 2. ACP (Agent Client Protocol) 本机 CLI 探测与配置契约
 */
export const AcpAgentStatusSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.string(),
  binary: z.string(),
  acpCommand: z.string(),
  loginCommand: z.string(),
  installHint: z.string(),
  installed: z.boolean(),
  resolvedPath: z.string().nullable(),
  isDefault: z.boolean(),
});
export type AcpAgentStatus = z.infer<typeof AcpAgentStatusSchema>;

/**
 * 3. 本地 Markdown 知识库契约 (`notes/` & `memory/` & `docs/`)
 */
export const NoteSummarySchema = z.object({
  slug: z.string(),
  title: z.string(),
  folder: z.enum(["notes", "memory", "docs"]),
  relativePath: z.string(),
  updatedAt: z.string(),
});
export type NoteSummary = z.infer<typeof NoteSummarySchema>;

export const NoteDetailSchema = NoteSummarySchema.extend({
  markdown: z.string(),
});
export type NoteDetail = z.infer<typeof NoteDetailSchema>;

/**
 * 4. 内置 Git 验收面板状态契约
 */
export const GitFileChangeSchema = z.object({
  status: z.string(),
  path: z.string(),
});
export type GitFileChange = z.infer<typeof GitFileChangeSchema>;

export const GitWorkspaceStatusSchema = z.object({
  branch: z.string(),
  clean: z.boolean(),
  changes: z.array(GitFileChangeSchema),
});
export type GitWorkspaceStatus = z.infer<typeof GitWorkspaceStatusSchema>;

/**
 * 5. Server 健康与受控工作区状态契约
 */
export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  workspaceId: z.string(),
  workspaceName: z.string(),
  pinnedMemoryCount: z.number(),
  installedAcpCount: z.number(),
  timestamp: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
