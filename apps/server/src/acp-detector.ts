import fs from "node:fs";
import path from "node:path";
import type { AcpAgentStatus } from "@workbench/contracts";

const SEARCH_DIRS = [
  ...(process.env.PATH ? process.env.PATH.split(path.delimiter) : []),
  "/opt/homebrew/bin",
  "/usr/local/bin",
  path.join(process.env.HOME ?? "", ".local/bin"),
  path.join(process.env.HOME ?? "", ".npm-global/bin"),
  "/Applications/Antigravity.app/Contents/Resources/app/bin",
];

function resolveBinary(binary: string): string | null {
  for (const dir of SEARCH_DIRS) {
    if (!dir) continue;
    const full = path.join(dir, binary);
    try {
      fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch {
      // continue scanning
    }
  }
  return null;
}

const AGENT_SPECS: Array<
  Omit<AcpAgentStatus, "installed" | "resolvedPath">
> = [
  {
    id: "antigravity-acp",
    name: "Antigravity CLI",
    provider: "Google DeepMind · 官方本地 ACP",
    binary: "agy",
    acpCommand: "agy acp",
    loginCommand: "agy acp --login",
    installHint: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
    isDefault: true,
  },
  {
    id: "claude-code-acp",
    name: "Claude Code ACP",
    provider: "Anthropic · 官方 ACP 适配器",
    binary: "claude-agent-acp",
    acpCommand: "claude-agent-acp",
    loginCommand: "claude login",
    installHint: "pnpm add -g @agentclientprotocol/claude-agent-acp",
    isDefault: false,
  },
  {
    id: "codex-acp",
    name: "Codex ACP",
    provider: "OpenAI / Zed · Codex ACP 适配器",
    binary: "codex-acp",
    acpCommand: "codex-acp",
    loginCommand: "codex login",
    installHint: "pnpm add -g @zed-industries/codex-acp",
    isDefault: false,
  },
];

export function detectLocalAcpAgents(): AcpAgentStatus[] {
  return AGENT_SPECS.map((spec) => {
    const resolvedPath = resolveBinary(spec.binary);
    return {
      ...spec,
      installed: resolvedPath !== null,
      resolvedPath,
    };
  });
}
