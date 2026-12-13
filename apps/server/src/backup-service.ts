import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { BackupStatus, BackupSyncResult } from "@workbench/contracts";
import { WORKSPACE_ROOT } from "./workspace.js";

const execFileAsync = promisify(execFile);

const BACKUP_DATA_PATHS = [
  "memory",
  "notes",
  "canvas",
  "docs",
  "AGENTS.md",
  ".agents",
];

async function runGit(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd: WORKSPACE_ROOT,
    timeout: 45_000,
  });
  return stdout.trim();
}

function validateRemoteUrl(raw: string): string {
  const trimmed = raw.trim();
  const validHttps = /^https:\/\/[^\s]+$/.test(trimmed);
  const validSsh = /^git@[^\s:]+:[^\s]+$/.test(trimmed);
  if (!validHttps && !validSsh) {
    throw new Error(
      "仓库地址格式不正确，请输入 https://github.com/用户名/仓库.git 或 git@github.com:用户名/仓库.git",
    );
  }
  return trimmed;
}

export async function getBackupStatus(): Promise<BackupStatus> {
  let branch = "main";
  try {
    branch = (await runGit(["rev-parse", "--abbrev-ref", "HEAD"])) || "main";
  } catch {
    // fallback
  }

  let remoteUrl: string | null = null;
  try {
    remoteUrl = (await runGit(["remote", "get-url", "origin"])) || null;
  } catch {
    remoteUrl = null;
  }

  let dirtyDataCount = 0;
  try {
    const porcelain = await runGit([
      "status",
      "--porcelain",
      "--",
      ...BACKUP_DATA_PATHS,
    ]);
    dirtyDataCount = porcelain
      .split("\n")
      .filter((line) => line.trim().length > 0).length;
  } catch {
    dirtyDataCount = 0;
  }

  let aheadCount = 0;
  if (remoteUrl) {
    try {
      const countStr = await runGit([
        "rev-list",
        "--count",
        `@{u}..HEAD`,
      ]);
      aheadCount = Number.parseInt(countStr, 10) || 0;
    } catch {
      // upstream not yet pushed
      try {
        const total = await runGit(["rev-list", "--count", "HEAD"]);
        aheadCount = Number.parseInt(total, 10) || 0;
      } catch {
        aheadCount = 0;
      }
    }
  }

  let lastCommitTime: string | null = null;
  let lastCommitMessage: string | null = null;
  try {
    const raw = await runGit(["log", "-1", "--format=%cI%n%s"]);
    const [time, msg] = raw.split("\n");
    lastCommitTime = time || null;
    lastCommitMessage = msg || null;
  } catch {
    // no commits yet
  }

  return {
    branch,
    remoteUrl,
    dirtyDataCount,
    aheadCount,
    lastCommitTime,
    lastCommitMessage,
  };
}

export async function setBackupRemote(remoteUrl: string): Promise<BackupStatus> {
  const valid = validateRemoteUrl(remoteUrl);
  try {
    await runGit(["remote", "get-url", "origin"]);
    await runGit(["remote", "set-url", "origin", valid]);
  } catch {
    await runGit(["remote", "add", "origin", valid]);
  }
  return getBackupStatus();
}

export async function syncBackupToCloud(): Promise<BackupSyncResult> {
  const status = await getBackupStatus();
  let committed = false;

  // 只自动暂存个人资产目录（记忆、聊天记录、项目列表、笔记、画布、文档与 Skills），避免误提交写了一半的代码
  await runGit(["add", "--", ...BACKUP_DATA_PATHS]);

  const staged = await runGit(["diff", "--cached", "--name-only"]);
  if (staged.trim().length > 0) {
    const stamp = new Date().toLocaleString("zh-CN", {
      hour12: false,
      timeZone: "Asia/Shanghai",
    });
    await runGit([
      "commit",
      "-m",
      `backup: sync workbench memories, threads, notes and canvases (${stamp})`,
    ]);
    committed = true;
  }

  if (!status.remoteUrl) {
    return {
      ok: true,
      committed,
      pushed: false,
      message: committed
        ? "已创建本地安全快照。尚未绑定 GitHub 私有仓库地址，请在下方填写仓库地址后再推送上云。"
        : "本地数据已是最新。请先在下方绑定你的 GitHub 私有仓库地址即可一键推送上云。",
    };
  }

  try {
    await runGit(["push", "-u", "origin", status.branch]);
    return {
      ok: true,
      committed,
      pushed: true,
      message: committed
        ? `已提交最新记忆/对话/笔记/画布快照，并成功推送至远端仓库 (${status.branch})。`
        : `所有本地提交已成功同步至远端仓库 (${status.branch})。`,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      committed,
      pushed: false,
      message: `本地快照已保存，但推送到 GitHub 失败（请检查本机 Git SSH 密钥或 HTTPS 登录态）：${detail}`,
    };
  }
}
