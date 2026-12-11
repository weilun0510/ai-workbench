import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { GitWorkspaceStatus } from "@workbench/contracts";
import { WORKSPACE_ROOT } from "./workspace.js";

const execFileAsync = promisify(execFile);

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
        path: line.slice(3).trim(),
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
