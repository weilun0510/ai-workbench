import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type * as acp from "@agentclientprotocol/sdk";
import type {
  CreatePluginInput,
  ExternalPlugin,
  UpdatePluginInput,
} from "@workbench/contracts";
import { WORKSPACE_ROOT, resolveSafeWorkspacePath } from "./workspace.js";

const PLUGINS_REL_PATH = path.join("memory", "plugins.json");
/**
 * 严格遵循波波 Nook 密钥隔离红线：
 * 敏感 Token 存放在 apps/server/.plugin-secrets.json（已加入 .gitignore 且位于 memory/ 目录外），
 * 绝不随 GitHub 私有仓库云备份或前端状态泄漏。
 */
const SECRETS_ABS_PATH = path.join(
  WORKSPACE_ROOT,
  "apps",
  "server",
  ".plugin-secrets.json",
);

type StoredPluginRecord = Omit<ExternalPlugin, "hasSecret">;

const PRESET_PLUGINS: StoredPluginRecord[] = [
  {
    id: "figma-desktop",
    name: "Figma 桌面端 (Dev Mode MCP)",
    description:
      "直连本机打开的 Figma 桌面客户端，读取当前选中画板/图层结构与设计 Token，无需额外 Token。",
    category: "design",
    transport: "http",
    enabled: false,
    url: "http://127.0.0.1:3845/mcp",
    requiresSecret: false,
    isPreset: true,
    docHint: "在 Figma 桌面端 Preferences 开启 Enable Dev Mode MCP Server 后打开此开关即可。",
  },
  {
    id: "figma-remote",
    name: "Figma 官方远程 MCP",
    description:
      "通过 Figma 官方远程 MCP 服务读取任意 Figma 文件链接的设计上下文与组件规范。",
    category: "design",
    transport: "http",
    enabled: false,
    url: "https://mcp.figma.com/mcp",
    authHeaderName: "Authorization",
    authHeaderPrefix: "Bearer ",
    requiresSecret: true,
    secretHint: "输入 Figma Personal Access Token (figd_...)",
    isPreset: true,
    docHint: "在 Figma Account Settings -> Personal Access Tokens 生成只读 Token。",
  },
  {
    id: "context7",
    name: "Context7 最新官方文档",
    description:
      "实时检索 React 19 / Next.js / Hono / Tauri 等开源库最新官方 API 文档，避免 AI 写出过时接口。",
    category: "docs",
    transport: "stdio",
    enabled: false,
    command: "npx",
    args: ["-y", "@upstash/context7-mcp"],
    requiresSecret: false,
    isPreset: true,
    docHint: "免密钥，开启后直接让 Agent 查最新库文档即可。",
  },
  {
    id: "playwright",
    name: "Playwright 浏览器自动化",
    description:
      "为 Agent 提供无头/有头浏览器点击、表单验证与页面回归测试能力。",
    category: "automation",
    transport: "stdio",
    enabled: false,
    command: "npx",
    args: ["-y", "@playwright/mcp@latest"],
    requiresSecret: false,
    isPreset: true,
    docHint: "免密钥，适合前端页面联调与端到端回归测试。",
  },
];

async function readSecretsMap(): Promise<Record<string, string>> {
  try {
    const raw = await fs.readFile(SECRETS_ABS_PATH, "utf-8");
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}

async function writeSecretsMap(secrets: Record<string, string>): Promise<void> {
  const tmpPath = `${SECRETS_ABS_PATH}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(secrets, null, 2), {
    encoding: "utf-8",
    mode: 0o600,
  });
  await fs.rename(tmpPath, SECRETS_ABS_PATH);
}

async function loadStoredPlugins(): Promise<StoredPluginRecord[]> {
  const storePath = resolveSafeWorkspacePath(PLUGINS_REL_PATH);
  try {
    const raw = await fs.readFile(storePath, "utf-8");
    const parsed = JSON.parse(raw) as StoredPluginRecord[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      // 确保新增的预置模板也会自动合并进列表
      const existingIds = new Set(parsed.map((p) => p.id));
      const merged = [
        ...parsed,
        ...PRESET_PLUGINS.filter((p) => !existingIds.has(p.id)),
      ];
      return merged;
    }
  } catch {
    // initialize below
  }
  await fs.mkdir(path.dirname(storePath), { recursive: true });
  await fs.writeFile(
    storePath,
    JSON.stringify(PRESET_PLUGINS, null, 2),
    "utf-8",
  );
  return [...PRESET_PLUGINS];
}

async function persistPlugins(items: StoredPluginRecord[]): Promise<void> {
  const storePath = resolveSafeWorkspacePath(PLUGINS_REL_PATH);
  const tmpPath = `${storePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(items, null, 2), "utf-8");
  await fs.rename(tmpPath, storePath);
}

export async function listPlugins(): Promise<ExternalPlugin[]> {
  const [records, secrets] = await Promise.all([
    loadStoredPlugins(),
    readSecretsMap(),
  ]);
  return records.map((rec) => ({
    ...rec,
    hasSecret: Boolean(secrets[rec.id]?.trim()),
  }));
}

export async function createPlugin(
  input: CreatePluginInput,
): Promise<ExternalPlugin> {
  if (input.transport === "http" && !input.url?.trim()) {
    throw new Error("HTTP 类型插件必须填写 MCP URL");
  }
  if (input.transport === "stdio" && !input.command?.trim()) {
    throw new Error("Stdio 类型插件必须填写启动命令（如 npx）");
  }

  const records = await loadStoredPlugins();
  const slug = input.name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-|-$/g, "");
  const id = slug
    ? `plugin-${slug}-${randomUUID().slice(0, 4)}`
    : `plugin-${randomUUID().slice(0, 6)}`;

  const record: StoredPluginRecord = {
    id,
    name: input.name.trim(),
    description: input.description.trim() || "自定义外部 MCP 插件",
    category: input.category,
    transport: input.transport,
    enabled: input.enabled,
    url: input.url?.trim() || undefined,
    authHeaderName: input.authHeaderName?.trim() || undefined,
    authHeaderPrefix: input.authHeaderPrefix ?? undefined,
    command: input.command?.trim() || undefined,
    args: input.args?.filter((a) => a.length > 0),
    requiresSecret: Boolean(input.authHeaderName?.trim() || input.secretValue?.trim()),
    isPreset: false,
  };

  records.push(record);
  await persistPlugins(records);

  let hasSecret = false;
  if (input.secretValue?.trim()) {
    const secrets = await readSecretsMap();
    secrets[id] = input.secretValue.trim();
    await writeSecretsMap(secrets);
    hasSecret = true;
  }

  return { ...record, hasSecret };
}

export async function updatePlugin(
  id: string,
  input: UpdatePluginInput,
): Promise<ExternalPlugin | null> {
  const records = await loadStoredPlugins();
  const target = records.find((r) => r.id === id);
  if (!target) return null;

  if (input.enabled !== undefined) target.enabled = input.enabled;
  if (input.url !== undefined) target.url = input.url.trim() || undefined;
  if (input.command !== undefined)
    target.command = input.command.trim() || undefined;
  if (input.args !== undefined) target.args = input.args;

  await persistPlugins(records);

  const secrets = await readSecretsMap();
  if (input.secretValue !== undefined) {
    if (input.secretValue.trim()) {
      secrets[id] = input.secretValue.trim();
    } else {
      delete secrets[id];
    }
    await writeSecretsMap(secrets);
  }

  return {
    ...target,
    hasSecret: Boolean(secrets[id]?.trim()),
  };
}

export async function deletePlugin(id: string): Promise<boolean> {
  const records = await loadStoredPlugins();
  const target = records.find((r) => r.id === id);
  if (!target || target.isPreset) return false;

  const next = records.filter((r) => r.id !== id);
  await persistPlugins(next);

  const secrets = await readSecretsMap();
  if (secrets[id]) {
    delete secrets[id];
    await writeSecretsMap(secrets);
  }
  return true;
}

/**
 * 将所有已启用的外部插件转换为标准 ACP McpServer 列表（支持 http 与 stdio），
 * 供 acp-runtime 在创建任意 Agent 会话时统一注入。
 */
export async function resolveEnabledPluginMcpServers(): Promise<
  acp.McpServer[]
> {
  const [records, secrets] = await Promise.all([
    loadStoredPlugins(),
    readSecretsMap(),
  ]);

  const servers: acp.McpServer[] = [];

  for (const plugin of records) {
    if (!plugin.enabled) continue;

    if (plugin.transport === "http" && plugin.url) {
      const headers: Array<{ name: string; value: string }> = [];
      const secretVal = secrets[plugin.id]?.trim();
      if (plugin.requiresSecret && !secretVal) {
        // 缺少必要密钥的插件自动跳过，避免阻塞整个 ACP 会话初始化
        continue;
      }
      if (plugin.authHeaderName && secretVal) {
        const prefix = plugin.authHeaderPrefix ?? "";
        headers.push({
          name: plugin.authHeaderName,
          value: `${prefix}${secretVal}`,
        });
      }
      servers.push({
        type: "http",
        name: plugin.id.replace(/[^a-zA-Z0-9_-]/g, "_"),
        url: plugin.url,
        headers,
      });
    } else if (plugin.transport === "stdio" && plugin.command) {
      servers.push({
        name: plugin.id.replace(/[^a-zA-Z0-9_-]/g, "_"),
        command: plugin.command,
        args: plugin.args ?? [],
        env: [],
      });
    }
  }

  return servers;
}
