import fs from "node:fs/promises";
import path from "node:path";
import type { NoteDetail, NoteSummary } from "@workbench/contracts";
import { WORKSPACE_ROOT, resolveSafeWorkspacePath } from "./workspace.js";

const FOLDERS: Array<NoteSummary["folder"]> = ["notes", "memory", "docs"];

function extractMarkdownTitle(markdown: string, fallback: string): string {
  const firstHeading = markdown
    .split("\n")
    .find((line) => line.startsWith("# "));
  return firstHeading ? firstHeading.replace(/^#\s+/, "").trim() : fallback;
}

export async function listWorkspaceNotes(): Promise<NoteSummary[]> {
  const results: NoteSummary[] = [];

  for (const folder of FOLDERS) {
    const dirPath = path.join(WORKSPACE_ROOT, folder);
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
        const relativePath = path.join(folder, entry.name);
        const fullPath = resolveSafeWorkspacePath(relativePath);
        const [stat, content] = await Promise.all([
          fs.stat(fullPath),
          fs.readFile(fullPath, "utf-8"),
        ]);
        const slug = `${folder}__${entry.name.replace(/\.md$/, "")}`;
        results.push({
          slug,
          title: extractMarkdownTitle(content, entry.name),
          folder,
          relativePath,
          updatedAt: stat.mtime.toISOString(),
        });
      }
    } catch {
      // folder may not exist yet
    }
  }

  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function readNoteBySlug(slug: string): Promise<NoteDetail | null> {
  const notes = await listWorkspaceNotes();
  const found = notes.find((item) => item.slug === slug);
  if (!found) return null;
  const fullPath = resolveSafeWorkspacePath(found.relativePath);
  const markdown = await fs.readFile(fullPath, "utf-8");
  return {
    ...found,
    markdown,
  };
}
