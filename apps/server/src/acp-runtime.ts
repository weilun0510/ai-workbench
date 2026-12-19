import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import * as acp from "@agentclientprotocol/sdk";
import type {
  AcpModelOption,
  BuiltInMcpServerInfo,
  ChatRunEvent,
  ChatRunRequest,
  UsageTurnRecord,
} from "@workbench/contracts";
import { detectLocalAcpAgents } from "./acp-detector.js";
import { listMemories } from "./memory-store.js";
import { resolveEnabledPluginMcpServers } from "./plugin-store.js";
import { getProjectOrDefault } from "./project-store.js";
import { buildResumeHistoryBlock } from "./thread-store.js";
import {
  estimateTurnCostUsd,
  recordAccountTier,
  recordUsageTurn,
} from "./usage-store.js";
import { WORKSPACE_ROOT } from "./workspace.js";

const serverSrcDir = path.dirname(fileURLToPath(import.meta.url));
const serverRootDir = path.resolve(serverSrcDir, "..");
const tsxCliPath = path.resolve(serverRootDir, "node_modules/tsx/dist/cli.mjs");
const mcpEntryPath = path.resolve(serverSrcDir, "mcp-stdio.ts");

export function listBuiltInMcpServers(): BuiltInMcpServerInfo[] {
  return [
    {
      name: "workbench_memory",
      description: "跨项目/跨会话/跨 Agent 记忆读写与检索服务",
      transport: "stdio",
      tools: ["remember", "recall", "forget"],
      enabled: true,
    },
    {
      name: "workbench_notes",
      description: "受控工作区本地 Markdown 知识库读写服务",
      transport: "stdio",
      tools: ["list_notes", "read_note", "write_note"],
      enabled: true,
    },
    {
      name: "workbench_canvas",
      description: "Excalidraw 无限画布语义读取与架构图生成服务",
      transport: "stdio",
      tools: ["list_canvases", "read_canvas", "draw_diagram"],
      enabled: true,
    },
  ];
}

function getBuiltInAcpMcpServers(): acp.McpServer[] {
  return [
    {
      name: "workbench_memory",
      command: process.execPath,
      args: [tsxCliPath, mcpEntryPath, "--server", "memory"],
      env: [{ name: "WORKBENCH_ROOT", value: WORKSPACE_ROOT }],
    },
    {
      name: "workbench_notes",
      command: process.execPath,
      args: [tsxCliPath, mcpEntryPath, "--server", "notes"],
      env: [{ name: "WORKBENCH_ROOT", value: WORKSPACE_ROOT }],
    },
    {
      name: "workbench_canvas",
      command: process.execPath,
      args: [tsxCliPath, mcpEntryPath, "--server", "canvas"],
      env: [{ name: "WORKBENCH_ROOT", value: WORKSPACE_ROOT }],
    },
  ];
}

interface ManagedAcpConversation {
  agentId: string;
  agentName: string;
  projectId: string;
  projectPath: string;
  child: ChildProcess;
  connection: acp.ClientConnection;
  session: acp.ActiveSession;
  injectedPinnedMemories: boolean;
  permissionMode: "auto" | "full";
  currentModel: string;
  availableModels: AcpModelOption[];
  tierName?: string;
  contextUsed: number;
  contextSize: number;
}

function extractTierFromSessionMeta(
  meta: Record<string, unknown> | null | undefined,
): { name: string; id: string | null } | null {
  if (!meta || typeof meta !== "object") return null;
  const ag = meta.antigravity;
  if (!ag || typeof ag !== "object") return null;
  const tier = (ag as Record<string, unknown>).tier;
  if (!tier || typeof tier !== "object") return null;
  const name = (tier as Record<string, unknown>).name;
  const id = (tier as Record<string, unknown>).id;
  if (typeof name === "string" && name.trim()) {
    return {
      name: name.trim(),
      id: typeof id === "string" && id.trim() ? id.trim() : null,
    };
  }
  return null;
}

interface ExtractedAcpUsage {
  inputTokens: number;
  outputTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
  thoughtTokens: number;
  totalTokens: number;
}

function toFiniteNonNegative(val: unknown): number {
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : 0;
}

function extractUsageFromPromptResponse(
  response: unknown,
): ExtractedAcpUsage | null {
  if (!response || typeof response !== "object") return null;
  const maybeUsage = (response as Record<string, unknown>).usage;
  if (!maybeUsage || typeof maybeUsage !== "object") return null;
  const u = maybeUsage as Record<string, unknown>;
  const inputTokens = toFiniteNonNegative(u.inputTokens ?? u.input_tokens);
  const outputTokens = toFiniteNonNegative(u.outputTokens ?? u.output_tokens);
  const cachedReadTokens = toFiniteNonNegative(
    u.cachedReadTokens ?? u.cache_read_tokens,
  );
  const cachedWriteTokens = toFiniteNonNegative(
    u.cachedWriteTokens ?? u.cache_write_tokens,
  );
  const thoughtTokens = toFiniteNonNegative(
    u.thoughtTokens ?? u.thinking_tokens,
  );
  const totalTokens = toFiniteNonNegative(u.totalTokens ?? u.total_tokens);
  if (
    inputTokens === 0 &&
    outputTokens === 0 &&
    cachedReadTokens === 0 &&
    totalTokens === 0
  ) {
    return null;
  }
  return {
    inputTokens,
    outputTokens,
    cachedReadTokens,
    cachedWriteTokens,
    thoughtTokens,
    totalTokens,
  };
}

const activeConversations = new Map<string, ManagedAcpConversation>();
let cachedModels: AcpModelOption[] = [];

function extractModelConfigFromSession(
  newSessionResponse: acp.NewSessionResponse,
): { currentModel: string; availableModels: AcpModelOption[] } {
  const configOptions = newSessionResponse.configOptions ?? [];
  const modelOpt = configOptions.find(
    (opt) => opt.id === "model" || opt.category === "model",
  );
  if (!modelOpt || modelOpt.type !== "select") {
    return { currentModel: "", availableModels: [] };
  }

  const availableModels: AcpModelOption[] = [];
  for (const item of modelOpt.options) {
    if ("value" in item && typeof item.value === "string") {
      availableModels.push({ value: item.value, name: item.name });
    } else if ("options" in item && Array.isArray(item.options)) {
      for (const sub of item.options) {
        availableModels.push({ value: sub.value, name: sub.name });
      }
    }
  }

  if (availableModels.length > 0) {
    cachedModels = availableModels;
  }

  return {
    currentModel: modelOpt.currentValue ?? "",
    availableModels,
  };
}

export function getCachedAcpModels(): AcpModelOption[] {
  return cachedModels;
}

function buildChildEnv(): NodeJS.ProcessEnv {
  const home = process.env.HOME ?? "";
  const extraDirs = [
    path.join(home, ".local/bin"),
    path.join(home, ".cargo/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  const mergedPath = [...extraDirs, ...(process.env.PATH ?? "").split(":")]
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .join(":");

  return {
    ...process.env,
    PATH: mergedPath,
  };
}

function getAgentCommand(agentId: string): {
  name: string;
  binaryPath: string;
  args: string[];
  loginCommand: string;
} {
  const agents = detectLocalAcpAgents();
  const target = agents.find((a) => a.id === agentId) ?? agents[0];
  if (!target || !target.installed || !target.resolvedPath) {
    throw new Error(
      `本机尚未检测到 ${target?.name ?? agentId}（安装方式：${target?.installHint ?? "请先安装 ACP CLI"}）`,
    );
  }
  const parts = target.acpCommand.trim().split(/\s+/);
  return {
    name: target.name,
    binaryPath: target.resolvedPath,
    args: parts.slice(1),
    loginCommand: target.loginCommand,
  };
}

async function ensureModelSelected(
  managed: ManagedAcpConversation,
  requestedModelId?: string,
  forceApply = false,
): Promise<void> {
  if (managed.availableModels.length === 0) return;

  const targetModel =
    requestedModelId &&
    managed.availableModels.some((m) => m.value === requestedModelId)
      ? requestedModelId
      : managed.currentModel || managed.availableModels[0]?.value || "";

  if (!targetModel) return;
  if (!forceApply && targetModel === managed.currentModel) return;

  await managed.connection.agent.request("session/set_config_option", {
    sessionId: managed.session.sessionId,
    configId: "model",
    value: targetModel,
  });
  managed.currentModel = targetModel;
}

async function getOrCreateConversation(
  conversationId: string,
  agentId: string,
  projectId: string,
  projectPath: string,
  permissionMode: "auto" | "full",
  requestedModelId?: string,
): Promise<ManagedAcpConversation> {
  const existing = activeConversations.get(conversationId);
  if (
    existing &&
    existing.agentId === agentId &&
    existing.projectId === projectId &&
    !existing.child.killed
  ) {
    existing.permissionMode = permissionMode;
    await ensureModelSelected(existing, requestedModelId);
    return existing;
  }

  if (existing) {
    disposeConversation(conversationId);
  }

  const spec = getAgentCommand(agentId);
  const child = spawn(spec.binaryPath, spec.args, {
    cwd: projectPath,
    env: buildChildEnv(),
    stdio: ["pipe", "pipe", "pipe"],
  });

  if (!child.stdin || !child.stdout) {
    child.kill();
    throw new Error("无法建立 ACP 子进程 stdio 管道");
  }

  const stderrChunks: string[] = [];
  child.stderr?.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf-8").trim();
    if (text) {
      stderrChunks.push(text);
      if (stderrChunks.length > 20) stderrChunks.shift();
    }
  });

  const writable = Writable.toWeb(child.stdin) as WritableStream<Uint8Array>;
  const readable = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>;
  const stream = acp.ndJsonStream(writable, readable);

  const clientApp = acp
    .client({ name: "weilun-workbench" })
    .onRequest("session/request_permission", async ({ params }) => {
      const current = activeConversations.get(conversationId);
      const mode = current?.permissionMode ?? permissionMode;

      // 在 Full 模式下自动允许；Auto 模式下优先选择 allow_once / allow_always
      const preferred =
        mode === "full"
          ? params.options.find((o) => o.kind === "allow_always") ??
            params.options.find((o) => o.kind === "allow_once")
          : params.options.find((o) => o.kind === "allow_once") ??
            params.options.find((o) => o.kind === "allow_always");

      const chosen = preferred ?? params.options[0];
      if (!chosen) {
        return { outcome: { outcome: "cancelled" } };
      }
      return {
        outcome: {
          outcome: "selected",
          optionId: chosen.optionId,
        },
      };
    });

  const connection = clientApp.connect(stream);

  child.on("exit", () => {
    const current = activeConversations.get(conversationId);
    if (current?.child === child) {
      activeConversations.delete(conversationId);
    }
  });

  try {
    await connection.agent.request("initialize", {
      protocolVersion: acp.PROTOCOL_VERSION,
      clientInfo: {
        name: "weilun-workbench",
        version: "0.1.0",
      },
    });

    let sessionBuilder = connection.agent.buildSession(projectPath);
    const allMcpServers = [
      ...getBuiltInAcpMcpServers(),
      ...(await resolveEnabledPluginMcpServers()),
    ];
    for (const mcpServer of allMcpServers) {
      sessionBuilder = sessionBuilder.withMcpServer(mcpServer);
    }
    const session = await sessionBuilder.start();
    const { currentModel, availableModels } = extractModelConfigFromSession(
      session.newSessionResponse,
    );
    const tierInfo = extractTierFromSessionMeta(
      session.newSessionResponse._meta,
    );
    if (tierInfo) {
      void recordAccountTier(tierInfo.name, tierInfo.id).catch(() => {});
    }

    const managed: ManagedAcpConversation = {
      agentId,
      agentName: spec.name,
      projectId,
      projectPath,
      child,
      connection,
      session,
      injectedPinnedMemories: false,
      permissionMode,
      currentModel,
      availableModels,
      tierName: tierInfo?.name,
      contextUsed: 0,
      contextSize: 1_048_576,
    };

    // 每次新建 ACP 会话时强制显式下发一次 model 配置，彻底规避 agy acp 偶发 "plan model not specified"
    await ensureModelSelected(managed, requestedModelId, true);

    activeConversations.set(conversationId, managed);
    return managed;
  } catch (err) {
    connection.close();
    child.kill();
    const detail = stderrChunks.join(" | ");
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(detail ? `${msg} (${detail})` : msg);
  }
}

export function disposeConversation(conversationId: string): void {
  const existing = activeConversations.get(conversationId);
  if (!existing) return;
  activeConversations.delete(conversationId);
  try {
    existing.session.dispose();
  } catch {
    // ignore
  }
  try {
    existing.connection.close();
  } catch {
    // ignore
  }
  try {
    existing.child.kill("SIGTERM");
  } catch {
    // ignore
  }
}

export function disposeAllConversations(): void {
  for (const id of [...activeConversations.keys()]) {
    disposeConversation(id);
  }
}

function isAuthError(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return (
    text.includes("-32000") ||
    /auth|login|unauthenticated|credential|sign in/i.test(text)
  );
}

export async function runAcpPromptStream(
  req: ChatRunRequest,
  emit: (event: ChatRunEvent) => void,
  abortSignal: AbortSignal,
): Promise<void> {
  const pinnedMemories = (await listMemories()).filter((m) => m.pinned);
  const project = await getProjectOrDefault(req.projectId);

  let managed: ManagedAcpConversation;
  try {
    managed = await getOrCreateConversation(
      req.conversationId,
      req.agentId,
      project.id,
      project.path,
      req.permissionMode,
      req.modelId,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit({
      type: "error",
      message,
      needsLogin: isAuthError(err),
      loginCommand: "agy acp --login",
    });
    return;
  }

  emit({
    type: "session",
    conversationId: req.conversationId,
    acpSessionId: managed.session.sessionId,
    agentName: managed.agentName,
    pinnedCount: pinnedMemories.length,
    currentModel: managed.currentModel,
    availableModels: managed.availableModels,
    tierName: managed.tierName,
  });

  // 首次对话自动前置注入 Pinned 永久记忆 + 重启后历史会话摘要（跨会话、跨重启无缝衔接）
  let finalPrompt = req.prompt;
  if (!managed.injectedPinnedMemories) {
    const prefixBlocks: string[] = [];
    if (pinnedMemories.length > 0) {
      const memoryLines = pinnedMemories
        .map(
          (m, idx) => `${idx + 1}. [${m.category}] ${m.title}: ${m.content}`,
        )
        .join("\n");
      prefixBlocks.push(
        [
          "<pinned_workbench_memories>",
          "以下是用户在个人工作台中常驻置顶（Pinned）的偏好与工程规范，本次会话请始终遵守：",
          memoryLines,
          "</pinned_workbench_memories>",
        ].join("\n"),
      );
    }

    const resumedHistory = await buildResumeHistoryBlock(req.conversationId);
    if (resumedHistory) {
      prefixBlocks.push(resumedHistory);
    }

    if (prefixBlocks.length > 0) {
      finalPrompt = `${prefixBlocks.join("\n\n")}\n\n${req.prompt}`;
    }
    managed.injectedPinnedMemories = true;
  }

  const onAbort = () => {
    void managed.connection.agent
      .notify("session/cancel", { sessionId: managed.session.sessionId })
      .catch(() => {});
  };
  abortSignal.addEventListener("abort", onAbort, { once: true });

  const promptBlocks: acp.ContentBlock[] = [];
  for (const img of req.images ?? []) {
    promptBlocks.push({
      type: "image",
      data: img.data,
      mimeType: img.mimeType,
    });
  }
  const textPayload =
    finalPrompt.trim() ||
    (promptBlocks.length > 0 ? "请查看我附带的截图并分析处理。" : "");
  if (textPayload) {
    promptBlocks.push({ type: "text", text: textPayload });
  }

  const promptStartedAt = Date.now();
  let firstTokenAt: number | null = null;
  let stopResponsePayload: unknown = null;

  const promptPromise = managed.session.prompt(promptBlocks).catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    emit({
      type: "error",
      message,
      needsLogin: isAuthError(err),
      loginCommand: "agy acp --login",
    });
    return null;
  });

  try {
    while (!abortSignal.aborted) {
      const next = await Promise.race([
        managed.session.nextUpdate(),
        promptPromise.then((res) =>
          res === null ? ({ kind: "aborted" } as const) : null,
        ),
      ]);

      if (!next || next.kind === "aborted") {
        break;
      }

      if (next.kind === "stop") {
        stopResponsePayload = next.response;
        const rawUsage = extractUsageFromPromptResponse(stopResponsePayload);
        if (rawUsage) {
          const finishedAt = Date.now();
          const durationMs = Math.max(1, finishedAt - promptStartedAt);
          const ttftMs = firstTokenAt
            ? Math.max(1, firstTokenAt - promptStartedAt)
            : null;
          const genMs = firstTokenAt
            ? Math.max(200, finishedAt - firstTokenAt)
            : durationMs;

          // 兼容两种协议语义：inputTokens 包含缓存 vs inputTokens 仅为新增未命中输入
          const diffInclusive = Math.abs(
            rawUsage.inputTokens + rawUsage.outputTokens - rawUsage.totalTokens,
          );
          const diffExclusive = Math.abs(
            rawUsage.inputTokens +
              rawUsage.cachedReadTokens +
              rawUsage.outputTokens -
              rawUsage.totalTokens,
          );
          const inputIncludesCached =
            rawUsage.cachedReadTokens > 0 &&
            rawUsage.cachedReadTokens <= rawUsage.inputTokens &&
            diffInclusive <= diffExclusive;
          const netInputTokens = inputIncludesCached
            ? Math.max(0, rawUsage.inputTokens - rawUsage.cachedReadTokens)
            : rawUsage.inputTokens;
          const totalTokens =
            rawUsage.totalTokens > 0
              ? rawUsage.totalTokens
              : netInputTokens +
                rawUsage.cachedReadTokens +
                rawUsage.outputTokens;
          const tokensPerSec =
            rawUsage.outputTokens > 0
              ? Number((rawUsage.outputTokens / (genMs / 1000)).toFixed(1))
              : null;

          const matchedModel = managed.availableModels.find(
            (m) => m.value === managed.currentModel,
          );
          const modelId = managed.currentModel || req.modelId || "unknown";
          const modelName = matchedModel?.name || modelId;
          const { estimatedCostUsd, estimatedSavedUsd } = estimateTurnCostUsd(
            modelId,
            modelName,
            netInputTokens,
            rawUsage.outputTokens,
            rawUsage.cachedReadTokens,
          );

          const contextUsed =
            managed.contextUsed > 0 ? managed.contextUsed : totalTokens;
          const contextSize =
            managed.contextSize > 0 ? managed.contextSize : 1_048_576;

          const turnRecord: UsageTurnRecord = {
            id: `turn_${finishedAt}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: new Date(finishedAt).toISOString(),
            conversationId: req.conversationId,
            threadTitle: req.prompt.trim().slice(0, 28) || "截图分析对话",
            projectId: project.id,
            projectName: project.name,
            agentId: managed.agentId,
            modelId,
            modelName,
            inputTokens: netInputTokens,
            outputTokens: rawUsage.outputTokens,
            cachedReadTokens: rawUsage.cachedReadTokens,
            cachedWriteTokens: rawUsage.cachedWriteTokens,
            thoughtTokens: rawUsage.thoughtTokens,
            totalTokens,
            contextUsed,
            contextSize,
            ttftMs,
            durationMs,
            tokensPerSec,
            estimatedCostUsd,
            estimatedSavedUsd,
          };

          await recordUsageTurn(turnRecord).catch(() => {});
          emit({
            type: "usage",
            contextUsed,
            contextSize,
            turn: turnRecord,
          });
        }
        emit({ type: "done", stopReason: next.stopReason });
        break;
      }

      const update = next.update;
      if (update.sessionUpdate === "usage_update") {
        managed.contextUsed = update.used;
        managed.contextSize = update.size > 0 ? update.size : managed.contextSize;
        emit({
          type: "usage",
          contextUsed: managed.contextUsed,
          contextSize: managed.contextSize,
        });
      } else if (update.sessionUpdate === "agent_message_chunk") {
        if (update.content.type === "text" && update.content.text) {
          if (firstTokenAt === null) firstTokenAt = Date.now();
          emit({ type: "text", text: update.content.text });
        }
      } else if (update.sessionUpdate === "agent_thought_chunk") {
        if (update.content.type === "text" && update.content.text) {
          if (firstTokenAt === null) firstTokenAt = Date.now();
          emit({ type: "thought", text: update.content.text });
        }
      } else if (
        update.sessionUpdate === "tool_call" ||
        update.sessionUpdate === "tool_call_update"
      ) {
        emit({
          type: "tool",
          toolCallId: update.toolCallId,
          title: update.title ?? "工具执行",
          status: update.status ?? "running",
        });
      }
    }
  } finally {
    abortSignal.removeEventListener("abort", onAbort);
    await promptPromise;
  }
}

export function triggerAgyLogin(): { started: boolean; command: string } {
  const spec = getAgentCommand("antigravity-acp");
  const child = spawn(spec.binaryPath, ["acp", "--login"], {
    cwd: WORKSPACE_ROOT,
    env: buildChildEnv(),
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  return { started: true, command: spec.loginCommand };
}
