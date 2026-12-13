import { z } from "zod";

/**
 * 0. 多项目工作区注册表契约 (对齐波波 Nook projectId 白名单边界)
 */
export const ProjectWorkspaceSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  path: z.string().min(1),
  isDefault: z.boolean().default(false),
  createdAt: z.string(),
});
export type ProjectWorkspace = z.infer<typeof ProjectWorkspaceSchema>;

export const AddProjectInputSchema = z.object({
  path: z.string().min(1, "项目目录路径不能为空"),
  name: z.string().optional(),
});
export type AddProjectInput = z.infer<typeof AddProjectInputSchema>;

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
 * 2.6 扩展插件中心契约 (外部 HTTP/Stdio MCP 插件 + 独立密钥隔离)
 */
export const PluginTransportSchema = z.enum(["http", "stdio"]);
export type PluginTransport = z.infer<typeof PluginTransportSchema>;

export const PluginCategorySchema = z.enum([
  "design",
  "docs",
  "automation",
  "database",
  "custom",
]);
export type PluginCategory = z.infer<typeof PluginCategorySchema>;

export const ExternalPluginSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  category: PluginCategorySchema,
  transport: PluginTransportSchema,
  enabled: z.boolean(),
  url: z.string().optional(),
  authHeaderName: z.string().optional(),
  authHeaderPrefix: z.string().optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  requiresSecret: z.boolean().default(false),
  secretHint: z.string().optional(),
  hasSecret: z.boolean().default(false),
  isPreset: z.boolean().default(false),
  docHint: z.string().optional(),
});
export type ExternalPlugin = z.infer<typeof ExternalPluginSchema>;

export const CreatePluginInputSchema = z.object({
  name: z.string().min(1, "插件名称不能为空"),
  description: z.string().default("自定义外部 MCP 插件"),
  category: PluginCategorySchema.default("custom"),
  transport: PluginTransportSchema,
  url: z.string().optional(),
  authHeaderName: z.string().optional(),
  authHeaderPrefix: z.string().optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  secretValue: z.string().optional(),
  enabled: z.boolean().default(true),
});
export type CreatePluginInput = z.infer<typeof CreatePluginInputSchema>;

export const UpdatePluginInputSchema = z.object({
  enabled: z.boolean().optional(),
  url: z.string().optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  secretValue: z.string().optional(),
});
export type UpdatePluginInput = z.infer<typeof UpdatePluginInputSchema>;

/**
 * 3. ACP 对话运行与流式事件契约 (Nook RunEvent × ACP SessionUpdate)
 */
export const AcpModelOptionSchema = z.object({
  value: z.string(),
  name: z.string(),
});
export type AcpModelOption = z.infer<typeof AcpModelOptionSchema>;

export const ChatImageAttachmentSchema = z.object({
  id: z.string(),
  name: z.string().default("screenshot.png"),
  mimeType: z.string().default("image/png"),
  data: z.string().min(1), // base64 without data: prefix
});
export type ChatImageAttachment = z.infer<typeof ChatImageAttachmentSchema>;

export const ChatRunRequestSchema = z.object({
  conversationId: z.string().min(1),
  projectId: z.string().optional(),
  agentId: z.string().default("antigravity-acp"),
  modelId: z.string().optional(),
  prompt: z.string().default(""),
  images: z.array(ChatImageAttachmentSchema).max(6).optional(),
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
      currentModel?: string;
      availableModels?: AcpModelOption[];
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
 * 4.5 无限画布契约 (Excalidraw 双向读写与 workbench_canvas MCP)
 */
export const CanvasSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  elementCount: z.number(),
  relativePath: z.string(),
  updatedAt: z.string(),
});
export type CanvasSummary = z.infer<typeof CanvasSummarySchema>;

export const CanvasDocumentSchema = z.object({
  id: z.string(),
  title: z.string(),
  elements: z.array(z.record(z.unknown())),
  appState: z.record(z.unknown()).optional(),
  updatedAt: z.string(),
});
export type CanvasDocument = z.infer<typeof CanvasDocumentSchema>;

export const SaveCanvasInputSchema = z.object({
  title: z.string().min(1).optional(),
  elements: z.array(z.record(z.unknown())),
  appState: z.record(z.unknown()).optional(),
});
export type SaveCanvasInput = z.infer<typeof SaveCanvasInputSchema>;

export const CreateCanvasInputSchema = z.object({
  title: z.string().min(1, "画布名称不能为空"),
});
export type CreateCanvasInput = z.infer<typeof CreateCanvasInputSchema>;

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

export const GitFileDiffResponseSchema = z.object({
  path: z.string(),
  status: z.string(),
  diff: z.string(),
});
export type GitFileDiffResponse = z.infer<typeof GitFileDiffResponseSchema>;

export const GitCommitInputSchema = z.object({
  projectId: z.string().optional(),
  message: z.string().min(1, "提交信息不能为空"),
  files: z.array(z.string()).optional(),
});
export type GitCommitInput = z.infer<typeof GitCommitInputSchema>;

export const GitCommitResultSchema = z.object({
  ok: z.boolean(),
  commitHash: z.string().nullable(),
  summary: z.string(),
});
export type GitCommitResult = z.infer<typeof GitCommitResultSchema>;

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
  projectId: z.string().optional(),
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
 * 6.5 持久化聊天线程契约 (对齐波波 workbench-08 会话恢复原则)
 */
export const ToolTraceItemSchema = z.object({
  toolCallId: z.string(),
  title: z.string(),
  status: z.string(),
});
export type ToolTraceItem = z.infer<typeof ToolTraceItemSchema>;

export const PersistedChatMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  images: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        mimeType: z.string(),
        previewUrl: z.string(),
      }),
    )
    .optional(),
  thought: z.string().optional(),
  tools: z.array(ToolTraceItemSchema).optional(),
  needsLogin: z.boolean().optional(),
  timestamp: z.string(),
});
export type PersistedChatMessage = z.infer<typeof PersistedChatMessageSchema>;

export const PersistedThreadSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  messages: z.array(PersistedChatMessageSchema),
  updatedAt: z.string(),
});
export type PersistedThread = z.infer<typeof PersistedThreadSchema>;

export const SaveThreadInputSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().min(1),
  messages: z.array(PersistedChatMessageSchema),
});
export type SaveThreadInput = z.infer<typeof SaveThreadInputSchema>;

/**
 * 6.6 GitHub 私有仓库云备份契约
 */
export const BackupStatusSchema = z.object({
  branch: z.string(),
  remoteUrl: z.string().nullable(),
  dirtyDataCount: z.number(),
  aheadCount: z.number(),
  lastCommitTime: z.string().nullable(),
  lastCommitMessage: z.string().nullable(),
});
export type BackupStatus = z.infer<typeof BackupStatusSchema>;

export const SetBackupRemoteInputSchema = z.object({
  remoteUrl: z.string().min(1, "远端仓库地址不能为空"),
});
export type SetBackupRemoteInput = z.infer<typeof SetBackupRemoteInputSchema>;

export const BackupSyncResultSchema = z.object({
  ok: z.boolean(),
  committed: z.boolean(),
  pushed: z.boolean(),
  message: z.string(),
});
export type BackupSyncResult = z.infer<typeof BackupSyncResultSchema>;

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
