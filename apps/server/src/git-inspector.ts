import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  GitCommitResult,
  GitFileDiffResponse,
  GitWorkspaceStatus,
} from "@workbench/contracts";
import { WORKSPACE_ROOT } from "./workspace.js";

const execFileAsync = promisify(execFile);

function ensureSafeRelativePath(targetDir: string, relPath: string): string {
  const cleaned = relPath.trim();
  if (!cleaned || path.isAbsolute(cleaned) || cleaned.includes("..")) {
    throw new Error(`非法文件路径: ${relPath}`);
  }
  const resolved = path.resolve(targetDir, cleaned);
  if (!resolved.startsWith(path.resolve(targetDir))) {
    throw new Error(`路径越界拦截: ${relPath}`);
  }
  return cleaned;
}

export async function inspectGitWorkspace(
  targetDir = WORKSPACE_ROOT,
): Promise<GitWorkspaceStatus> {
  try {
    const { stdout: branchOut } = await execFileAsync(
      "git",
      ["rev-parse", "--abbrev-ref", "HEAD"],
      { cwd: targetDir },
    );
    const branch = branchOut.trim() || "main";

    const { stdout: statusOut } = await execFileAsync(
      "git",
      ["status", "--porcelain"],
      { cwd: targetDir },
    );

    const changes = statusOut
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => ({
        status: line.slice(0, 2).trim() || "??",
        path: line.slice(3).trim().replace(/^"(.*)"$/, "$1"),
      }));

    return {
      branch,
      clean: changes.length === 0,
      changes,
    };
  } catch {
    return {
      branch: "uninitialized",
      clean: true,
      changes: [],
    };
  }
}

export async function inspectGitFileDiff(
  targetDir: string,
  relFile: string,
): Promise<GitFileDiffResponse> {
  const safeRel = ensureSafeRelativePath(targetDir, relFile);
  const statusRes = await inspectGitWorkspace(targetDir);
  const found = statusRes.changes.find((c) => c.path === safeRel);
  const fileStatus = found?.status ?? "M";

  // 未跟踪的新文件：读取内容并格式化为绿色新增 Diff
  if (fileStatus === "??") {
    try {
      const fullPath = path.resolve(targetDir, safeRel);
      const raw = await fs.readFile(fullPath, "utf-8");
      const lines = raw.slice(0, 120_000).split("\n");
      const formatted = [
        `--- /dev/null`,
        `+++ b/${safeRel}`,
        `@@ -0,0 +1,${lines.length} @@`,
        ...lines.map((l) => `+${l}`),
      ].join("\n");
      return { path: safeRel, status: fileStatus, diff: formatted };
    } catch {
      return {
        path: safeRel,
        status: fileStatus,
        diff: "(二进制文件或无法读取预览)",
      };
    }
  }

  try {
    const { stdout } = await execFileAsync(
      "git",
      ["diff", "HEAD", "--", safeRel],
      { cwd: targetDir, maxBuffer: 2 * 1024 * 1024 },
    );
    if (stdout.trim()) {
      return { path: safeRel, status: fileStatus, diff: stdout };
    }
    // 兜底检查未暂存 diff
    const { stdout: unstaged } = await execFileAsync(
      "git",
      ["diff", "--", safeRel],
      { cwd: targetDir, maxBuffer: 2 * 1024 * 1024 },
    );
    return {
      path: safeRel,
      status: fileStatus,
      diff: unstaged.trim() || "(无文本行级变更或为二进制文件)",
    };
  } catch (err) {
    return {
      path: safeRel,
      status: fileStatus,
      diff: `读取 Diff 失败: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function commitGitChanges(
  targetDir: string,
  message: string,
  files?: string[],
): Promise<GitCommitResult> {
  const cleanMessage = message.trim();
  if (!cleanMessage) {
    throw new Error("请填写 Commit 提交说明");
  }

  if (files && files.length > 0) {
    const safeFiles = files.map((f) => ensureSafeRelativePath(targetDir, f));
    await execFileAsync("git", ["add", "--", ...safeFiles], { cwd: targetDir });
  } else {
    await execFileAsync("git", ["add", "-A"], { cwd: targetDir });
  }

  const { stdout: staged } = await execFileAsync(
    "git",
    ["diff", "--cached", "--name-only"],
    { cwd: targetDir },
  );
  if (!staged.trim()) {
    return {
      ok: false,
      commitHash: null,
      summary: "当前没有可提交的已勾选变更文件。",
    };
  }

  const { stdout: commitOut } = await execFileAsync(
    "git",
    ["commit", "-m", cleanMessage],
    { cwd: targetDir },
  );

  let commitHash: string | null = null;
  try {
    const { stdout: rev } = await execFileAsync(
      "git",
      ["rev-parse", "--short", "HEAD"],
      { cwd: targetDir },
    );
    commitHash = rev.trim() || null;
  } catch {
    // ignore
  }

  return {
    ok: true,
    commitHash,
    summary: commitOut.split("\n")[0] ?? "提交成功",
  };
}
