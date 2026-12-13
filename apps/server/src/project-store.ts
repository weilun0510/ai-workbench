import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { AddProjectInput, ProjectWorkspace } from "@workbench/contracts";
import {
  WORKSPACE_ID,
  WORKSPACE_NAME,
  WORKSPACE_ROOT,
  resolveSafeWorkspacePath,
} from "./workspace.js";

const execFileAsync = promisify(execFile);
const PROJECTS_REL_PATH = path.join("memory", "projects.json");

function createDefaultProject(): ProjectWorkspace {
  return {
    id: WORKSPACE_ID,
    name: WORKSPACE_NAME,
    path: WORKSPACE_ROOT,
    isDefault: true,
    createdAt: new Date().toISOString(),
  };
}

async function ensureProjectsLoaded(): Promise<ProjectWorkspace[]> {
  const storePath = resolveSafeWorkspacePath(PROJECTS_REL_PATH);
  try {
    const raw = await fs.readFile(storePath, "utf-8");
    const parsed = JSON.parse(raw) as ProjectWorkspace[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      let mutated = false;
      for (const item of parsed) {
        if (item.isDefault && item.path !== WORKSPACE_ROOT) {
          item.path = WORKSPACE_ROOT;
          item.name = WORKSPACE_NAME;
          mutated = true;
        }
      }
      if (mutated) {
        await persistProjects(parsed);
      }
      return parsed;
    }
  } catch {
    // initialize below
  }
  const initial = [createDefaultProject()];
  await fs.mkdir(path.dirname(storePath), { recursive: true });
  await fs.writeFile(storePath, JSON.stringify(initial, null, 2), "utf-8");
  return initial;
}

async function persistProjects(items: ProjectWorkspace[]): Promise<void> {
  const storePath = resolveSafeWorkspacePath(PROJECTS_REL_PATH);
  const tmpPath = `${storePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(items, null, 2), "utf-8");
  await fs.rename(tmpPath, storePath);
}

function expandHomeDir(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

export async function listProjects(): Promise<ProjectWorkspace[]> {
  return ensureProjectsLoaded();
}

export async function getProjectOrDefault(
  projectId?: string,
): Promise<ProjectWorkspace> {
  const projects = await ensureProjectsLoaded();
  if (projectId) {
    const found = projects.find((p) => p.id === projectId);
    if (found) return found;
  }
  return projects[0] ?? createDefaultProject();
}

export async function addProject(
  input: AddProjectInput,
): Promise<ProjectWorkspace> {
  const expanded = expandHomeDir(input.path);
  const resolved = path.resolve(expanded);

  let realPath: string;
  try {
    const stat = await fs.stat(resolved);
    if (!stat.isDirectory()) {
      throw new Error(`路径不是文件夹: ${resolved}`);
    }
    realPath = await fs.realpath(resolved);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("路径不是文件夹")) {
      throw err;
    }
    throw new Error(`目录不存在或无法访问: ${resolved}`);
  }

  const projects = await ensureProjectsLoaded();
  const duplicate = projects.find((p) => p.path === realPath);
  if (duplicate) {
    return duplicate;
  }

  const project: ProjectWorkspace = {
    id: `proj_${randomUUID().slice(0, 8)}`,
    name: input.name?.trim() || path.basename(realPath),
    path: realPath,
    isDefault: false,
    createdAt: new Date().toISOString(),
  };

  projects.push(project);
  await persistProjects(projects);
  return project;
}

export async function removeProject(id: string): Promise<boolean> {
  const projects = await ensureProjectsLoaded();
  const target = projects.find((p) => p.id === id);
  if (!target || target.isDefault) return false;
  const next = projects.filter((p) => p.id !== id);
  await persistProjects(next);
  return true;
}

/**
 * 调用 macOS 原生 Finder 文件夹选择对话框，返回所选目录的 POSIX 路径
 */
export async function pickNativeFolder(): Promise<string | null> {
  if (process.platform !== "darwin") {
    return null;
  }
  try {
    const { stdout } = await execFileAsync("/usr/bin/osascript", [
      "-e",
      'POSIX path of (choose folder with prompt "选择要添加到工作台的本地项目目录")',
    ]);
    const selected = stdout.trim().replace(/\/+$/, "");
    return selected || null;
  } catch {
    // 用户点击取消
    return null;
  }
}
