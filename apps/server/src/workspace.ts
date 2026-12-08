import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * 遵循《AI 编程实践》Nook 安全边界：
 * 客户端绝不传递任意裸磁盘绝对路径，服务端锁定白名单工作区根目录并校验 realpath。
 */
export const WORKSPACE_ROOT = fs.realpathSync(
  path.resolve(currentDir, "../../.."),
);
export const WORKSPACE_ID = "ws_weilun_primary";
export const WORKSPACE_NAME = path.basename(WORKSPACE_ROOT);

const FORBIDDEN_SEGMENTS = new Set([".git", ".env", "node_modules"]);

export function resolveSafeWorkspacePath(relativePath: string): string {
  const normalized = path.normalize(relativePath).replace(/^(\.\.(\/|\\|$))+/, "");
  const parts = normalized.split(path.sep);
  for (const part of parts) {
    if (FORBIDDEN_SEGMENTS.has(part) || part.startsWith(".env.")) {
      throw new Error(`禁止访问受保护路径: ${relativePath}`);
    }
  }
  const candidate = path.resolve(WORKSPACE_ROOT, normalized);
  const realParent = fs.existsSync(candidate)
    ? fs.realpathSync(candidate)
    : fs.realpathSync(path.dirname(candidate));

  if (!realParent.startsWith(WORKSPACE_ROOT)) {
    throw new Error(`路径越界拦截: ${relativePath}`);
  }
  return candidate;
}
