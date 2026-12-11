import { type ChildProcess, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  TerminalEvent,
  TerminalScriptsDiscovery,
  TerminalSession,
} from "@workbench/contracts";
import { WORKSPACE_ROOT } from "./workspace.js";

const MAX_HISTORY_BYTES = 256 * 1024;
const ALLOWED_ENV_KEYS = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "USER"];

interface ManagedSession {
  session: TerminalSession;
  child: ChildProcess;
  history: TerminalEvent[];
  historyBytes: number;
  listeners: Set<(event: TerminalEvent) => void>;
}

const sessions = new Map<string, ManagedSession>();

function cleanEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    FORCE_COLOR: "0",
  };
  for (const key of ALLOWED_ENV_KEYS) {
    if (process.env[key]) {
      env[key] = process.env[key];
    }
  }
  const extraPaths = ["/opt/homebrew/bin", "/usr/local/bin"];
  const currentPath = env.PATH ?? "";
  const merged = [...extraPaths, ...currentPath.split(":")]
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .join(":");
  env.PATH = merged;
  return env;
}

async function detectPackageManager(projectDir: string): Promise<string> {
  const checks: Array<[string, string]> = [
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["package-lock.json", "npm"],
  ];
  for (const [lockfile, bin] of checks) {
    try {
      await fs.access(path.join(projectDir, lockfile));
      return bin;
    } catch {
      // continue
    }
  }
  return "pnpm";
}

export async function discoverWorkspaceScripts(
  projectDir = WORKSPACE_ROOT,
): Promise<TerminalScriptsDiscovery> {
  const pkgPath = path.join(projectDir, "package.json");
  try {
    const raw = await fs.readFile(pkgPath, "utf-8");
    const contentHash = createHash("sha256").update(raw).digest("hex");
    const parsed = JSON.parse(raw) as { scripts?: Record<string, string> };
    const scriptsObj = parsed.scripts ?? {};
    const scripts = Object.entries(scriptsObj)
      .slice(0, 100)
      .map(([name, command]) => ({ name, command }));
    return { contentHash, scripts };
  } catch {
    return { contentHash: "none", scripts: [] };
  }
}

function pushEvent(managed: ManagedSession, event: TerminalEvent) {
  const serializedLen = Buffer.byteLength(JSON.stringify(event), "utf-8");
  managed.history.push(event);
  managed.historyBytes += serializedLen;
  while (
    managed.historyBytes > MAX_HISTORY_BYTES &&
    managed.history.length > 1
  ) {
    const removed = managed.history.shift();
    if (removed) {
      managed.historyBytes -= Buffer.byteLength(
        JSON.stringify(removed),
        "utf-8",
      );
    }
  }
  for (const listener of managed.listeners) {
    listener(event);
  }
}

export async function startTerminalSession(
  script: string,
  expectedHash: string,
  projectDir = WORKSPACE_ROOT,
): Promise<TerminalSession> {
  const discovery = await discoverWorkspaceScripts(projectDir);
  if (discovery.contentHash !== expectedHash) {
    throw new Error("package.json 已发生变化，请刷新脚本列表后重试");
  }
  if (!discovery.scripts.some((s) => s.name === script)) {
    throw new Error(`未找到受控脚本: ${script}`);
  }

  const pkgManager = await detectPackageManager(projectDir);
  const id = `term_${randomUUID().slice(0, 8)}`;
  const session: TerminalSession = {
    id,
    script,
    status: "starting",
    exitCode: null,
    startedAt: new Date().toISOString(),
  };

  const child = spawn(pkgManager, ["run", script], {
    cwd: projectDir,
    shell: false,
    detached: process.platform !== "win32",
    windowsHide: true,
    env: cleanEnvironment(),
    stdio: ["pipe", "pipe", "pipe"],
  });

  const managed: ManagedSession = {
    session,
    child,
    history: [],
    historyBytes: 0,
    listeners: new Set(),
  };
  sessions.set(id, managed);

  session.status = "running";
  pushEvent(managed, { type: "session", session: { ...session } });

  child.stdout?.on("data", (chunk: Buffer) => {
    pushEvent(managed, {
      type: "output",
      stream: "stdout",
      text: chunk.toString("utf-8"),
    });
  });

  child.stderr?.on("data", (chunk: Buffer) => {
    pushEvent(managed, {
      type: "output",
      stream: "stderr",
      text: chunk.toString("utf-8"),
    });
  });

  child.on("error", (err) => {
    session.status = "failed";
    pushEvent(managed, { type: "error", message: err.message });
    pushEvent(managed, { type: "session", session: { ...session } });
  });

  child.on("close", (code) => {
    if (session.status !== "cancelled") {
      session.status = code === 0 ? "exited" : "failed";
    }
    session.exitCode = code;
    pushEvent(managed, { type: "session", session: { ...session } });
  });

  return { ...session };
}

export function subscribeTerminalSession(
  id: string,
  onEvent: (event: TerminalEvent) => void,
): (() => void) | null {
  const managed = sessions.get(id);
  if (!managed) return null;

  for (const event of managed.history) {
    onEvent(event);
  }
  managed.listeners.add(onEvent);

  return () => {
    managed.listeners.delete(onEvent);
  };
}

export function stopTerminalSession(id: string): boolean {
  const managed = sessions.get(id);
  if (!managed) return false;
  managed.session.status = "cancelled";
  pushEvent(managed, { type: "session", session: { ...managed.session } });

  const pid = managed.child.pid;
  if (pid && process.platform !== "win32") {
    try {
      process.kill(-pid, "SIGTERM");
      setTimeout(() => {
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          // already exited
        }
      }, 2000);
    } catch {
      managed.child.kill("SIGTERM");
    }
  } else {
    managed.child.kill();
  }
  return true;
}
