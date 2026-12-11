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
 * 2.5 内置本地 MCP Server 契约 (供工作台自定义面板展示与自动注入 ACP)
 */
export const BuiltInMcpServerInfoSchema = z.object({
  name: z.string(),
  description: z.string(),
  transport: z.literal("stdio"),
  tools: z.array(z.string()),
  enabled: z.boolean(),
});
export type BuiltInMcpServerInfo = z.infer<typeof BuiltInMcpServerInfoSchema>;

/**
 * 3. ACP 对话运行与流式事件契约 (Nook RunEvent × ACP SessionUpdate)
 */
export const ChatRunRequestSchema = z.object({
  conversationId: z.string().min(1),
  agentId: z.string().default("antigravity-acp"),
  prompt: z.string().min(1, "指令不能为空"),
  permissionMode: z.enum(["auto", "full"]).default("auto"),
});
export type ChatRunRequest = z.infer<typeof ChatRunRequestSchema>;

export type ChatRunEvent =
  | {
      type: "session";
      conversationId: string;
      acpSessionId: string;
      agentName: string;
      pinnedCount: number;
    }
  | { type: "thought"; text: string }
  | { type: "text"; text: string }
  | { type: "tool"; toolCallId: string; title: string; status: string }
  | { type: "done"; stopReason: string }
  | {
      type: "error";
      message: string;
      needsLogin?: boolean;
      loginCommand?: string;
    };

/**
 * 4. 本地 Markdown 知识库契约 (`notes/` & `memory/` & `docs/`)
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
 * 5. 内置 Git 验收面板状态契约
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
 * 6. 内置终端工作区契约 (对齐波波《AI 编程实践》第 96 篇 workbench-24-terminal-workspace)
 */
export const TerminalScriptSchema = z.object({
  name: z.string(),
  command: z.string(),
});
export type TerminalScript = z.infer<typeof TerminalScriptSchema>;

export const TerminalScriptsDiscoverySchema = z.object({
  contentHash: z.string(),
  scripts: z.array(TerminalScriptSchema),
});
export type TerminalScriptsDiscovery = z.infer<
  typeof TerminalScriptsDiscoverySchema
>;

export const StartTerminalInputSchema = z.object({
  script: z.string().min(1),
  contentHash: z.string().min(1),
});
export type StartTerminalInput = z.infer<typeof StartTerminalInputSchema>;

export const TerminalSessionStatusSchema = z.enum([
  "starting",
  "running",
  "exited",
  "failed",
  "cancelled",
]);

export const TerminalSessionSchema = z.object({
  id: z.string(),
  script: z.string(),
  status: TerminalSessionStatusSchema,
  exitCode: z.number().nullable(),
  startedAt: z.string(),
});
export type TerminalSession = z.infer<typeof TerminalSessionSchema>;

export type TerminalEvent =
  | { type: "session"; session: TerminalSession }
  | { type: "output"; stream: "stdout" | "stderr"; text: string }
  | { type: "error"; message: string };

/**
 * 7. Server 健康与受控工作区状态契约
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
