import { randomInt, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  CanvasDocument,
  CanvasSummary,
  SaveCanvasInput,
} from "@workbench/contracts";
import { WORKSPACE_ROOT, resolveSafeWorkspacePath } from "./workspace.js";

const CANVAS_DIR = "canvas";
const DEFAULT_CANVAS_ID = "workbench-architecture";

interface SemanticNodeInput {
  id: string;
  label: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  backgroundColor?: string;
  strokeColor?: string;
}

interface SemanticEdgeInput {
  from: string;
  to: string;
  label?: string;
}

interface StoredCanvasFile {
  id: string;
  title: string;
  elements: Array<Record<string, unknown>>;
  appState?: Record<string, unknown>;
  updatedAt: string;
}

function sanitizeCanvasId(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/\.excalidraw\.json$/i, "")
    .replace(/\.json$/i, "")
    .replace(/[^\w\u4e00-\u9fa5-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || `canvas-${randomUUID().slice(0, 6)}`;
}

function makeBaseElement(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: { type: 3 },
    seed: randomInt(1, 2_000_000_000),
    version: 1,
    versionNonce: randomInt(1, 2_000_000_000),
    isDeleted: false,
    boundElements: [],
    updated: Date.now(),
    link: null,
    locked: false,
    ...overrides,
  };
}

export function compileSemanticDiagramToExcalidraw(
  nodes: SemanticNodeInput[],
  edges: SemanticEdgeInput[],
  offsetY = 0,
): Array<Record<string, unknown>> {
  const elements: Array<Record<string, unknown>> = [];
  const boxMap = new Map<
    string,
    {
      boxId: string;
      x: number;
      y: number;
      width: number;
      height: number;
      boundElements: Array<{ id: string; type: string }>;
    }
  >();

  // 1. 生成节点矩形 + 绑定居中文本
  nodes.forEach((node, index) => {
    const col = index % 3;
    const row = Math.floor(index / 3);
    const width = node.width ?? 220;
    const height = node.height ?? 76;
    const x = node.x ?? 80 + col * 290;
    const y = (node.y ?? 80 + row * 160) + offsetY;

    const boxId = `node_${sanitizeCanvasId(node.id)}_${randomUUID().slice(0, 6)}`;
    const textId = `text_${randomUUID().slice(0, 8)}`;
    const boundElements: Array<{ id: string; type: string }> = [
      { id: textId, type: "text" },
    ];

    boxMap.set(node.id, { boxId, x, y, width, height, boundElements });

    const rectEl = makeBaseElement({
      id: boxId,
      type: "rectangle",
      x,
      y,
      width,
      height,
      strokeColor: node.strokeColor ?? "#0f766e",
      backgroundColor: node.backgroundColor ?? "#ecfdf5",
      boundElements,
    });

    const lines = node.label.split("\n");
    const lineHeight = 1.25;
    const fontSize = 15;
    const textHeight = Math.max(20, lines.length * fontSize * lineHeight);

    const textEl = makeBaseElement({
      id: textId,
      type: "text",
      x: x + 10,
      y: y + (height - textHeight) / 2,
      width: width - 20,
      height: textHeight,
      strokeColor: "#18181b",
      backgroundColor: "transparent",
      roundness: null,
      text: node.label,
      originalText: node.label,
      fontSize,
      fontFamily: 5,
      textAlign: "center",
      verticalAlign: "middle",
      lineHeight,
      containerId: boxId,
      autoResize: true,
      boundElements: null,
    });

    elements.push(rectEl, textEl);
  });

  // 2. 生成箭头连线 + 可选连线标签
  for (const edge of edges) {
    const fromBox = boxMap.get(edge.from);
    const toBox = boxMap.get(edge.to);
    if (!fromBox || !toBox) continue;

    const fromCx = fromBox.x + fromBox.width / 2;
    const fromCy = fromBox.y + fromBox.height / 2;
    const toCx = toBox.x + toBox.width / 2;
    const toCy = toBox.y + toBox.height / 2;

    const horizontal = Math.abs(toCx - fromCx) >= Math.abs(toCy - fromCy);
    let startX = fromCx;
    let startY = fromCy;
    let endX = toCx;
    let endY = toCy;

    if (horizontal) {
      if (toCx >= fromCx) {
        startX = fromBox.x + fromBox.width + 4;
        endX = toBox.x - 4;
      } else {
        startX = fromBox.x - 4;
        endX = toBox.x + toBox.width + 4;
      }
    } else if (toCy >= fromCy) {
      startY = fromBox.y + fromBox.height + 4;
      endY = toBox.y - 4;
    } else {
      startY = fromBox.y - 4;
      endY = toBox.y + toBox.height + 4;
    }

    const dx = endX - startX;
    const dy = endY - startY;
    const arrowId = `arrow_${randomUUID().slice(0, 8)}`;
    const arrowBounds: Array<{ id: string; type: string }> = [];

    fromBox.boundElements.push({ id: arrowId, type: "arrow" });
    toBox.boundElements.push({ id: arrowId, type: "arrow" });

    let labelEl: Record<string, unknown> | null = null;
    if (edge.label?.trim()) {
      const labelId = `edge_label_${randomUUID().slice(0, 8)}`;
      arrowBounds.push({ id: labelId, type: "text" });
      labelEl = makeBaseElement({
        id: labelId,
        type: "text",
        x: startX + dx / 2 - 48,
        y: startY + dy / 2 - 12,
        width: 96,
        height: 20,
        strokeColor: "#3f3f46",
        backgroundColor: "transparent",
        roundness: null,
        text: edge.label.trim(),
        originalText: edge.label.trim(),
        fontSize: 13,
        fontFamily: 5,
        textAlign: "center",
        verticalAlign: "middle",
        lineHeight: 1.25,
        containerId: arrowId,
        autoResize: true,
        boundElements: null,
      });
    }

    const arrowEl = makeBaseElement({
      id: arrowId,
      type: "arrow",
      x: startX,
      y: startY,
      width: Math.max(1, Math.abs(dx)),
      height: Math.max(1, Math.abs(dy)),
      strokeColor: "#52525b",
      roundness: { type: 2 },
      points: [
        [0, 0],
        [dx, dy],
      ],
      startBinding: { elementId: fromBox.boxId, focus: 0, gap: 4 },
      endBinding: { elementId: toBox.boxId, focus: 0, gap: 4 },
      startArrowhead: null,
      endArrowhead: "arrow",
      boundElements: arrowBounds.length > 0 ? arrowBounds : null,
    });

    elements.push(arrowEl);
    if (labelEl) elements.push(labelEl);
  }

  return elements;
}

async function ensureStarterCanvas(): Promise<void> {
  const dirPath = resolveSafeWorkspacePath(CANVAS_DIR);
  await fs.mkdir(dirPath, { recursive: true });
  const entries = await fs.readdir(dirPath);
  if (entries.some((name) => name.endsWith(".excalidraw.json"))) {
    return;
  }

  const starterElements = compileSemanticDiagramToExcalidraw(
    [
      {
        id: "desktop",
        label: "apps/desktop\nTauri v2 + React 19",
        x: 60,
        y: 60,
        backgroundColor: "#eff6ff",
        strokeColor: "#2563eb",
      },
      {
        id: "contracts",
        label: "packages/contracts\nZod 单一事实源",
        x: 360,
        y: 60,
        backgroundColor: "#fefce8",
        strokeColor: "#ca8a04",
      },
      {
        id: "server",
        label: "apps/server\nHono 本地服务 (:4310)",
        x: 660,
        y: 60,
        backgroundColor: "#ecfdf5",
        strokeColor: "#059669",
      },
      {
        id: "acp",
        label: "ACP Agent Runtime\nagy acp / Claude / Codex",
        x: 200,
        y: 230,
        backgroundColor: "#f5f3ff",
        strokeColor: "#7c3aed",
      },
      {
        id: "mcp",
        label: "内置本地 MCP 三件套\nmemory · notes · canvas",
        x: 540,
        y: 230,
        backgroundColor: "#fff1f2",
        strokeColor: "#e11d48",
      },
    ],
    [
      { from: "desktop", to: "contracts", label: "共享类型" },
      { from: "server", to: "contracts", label: "严格校验" },
      { from: "server", to: "acp", label: "ACP stdio" },
      { from: "acp", to: "mcp", label: "MCP Tools" },
    ],
  );

  const starter: StoredCanvasFile = {
    id: DEFAULT_CANVAS_ID,
    title: "工作台三端架构图",
    elements: starterElements,
    updatedAt: new Date().toISOString(),
  };

  const filePath = resolveSafeWorkspacePath(
    path.join(CANVAS_DIR, `${DEFAULT_CANVAS_ID}.excalidraw.json`),
  );
  await fs.writeFile(filePath, JSON.stringify(starter, null, 2), "utf-8");
}

export async function listCanvases(): Promise<CanvasSummary[]> {
  await ensureStarterCanvas();
  const dirPath = resolveSafeWorkspacePath(CANVAS_DIR);
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const results: CanvasSummary[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".excalidraw.json")) continue;
    const relativePath = path.join(CANVAS_DIR, entry.name);
    const fullPath = resolveSafeWorkspacePath(relativePath);
    try {
      const raw = await fs.readFile(fullPath, "utf-8");
      const parsed = JSON.parse(raw) as StoredCanvasFile;
      const activeCount = (parsed.elements ?? []).filter(
        (el) => el.isDeleted !== true,
      ).length;
      results.push({
        id: parsed.id || entry.name.replace(/\.excalidraw\.json$/, ""),
        title: parsed.title || entry.name,
        elementCount: activeCount,
        relativePath,
        updatedAt: parsed.updatedAt || new Date().toISOString(),
      });
    } catch {
      // skip corrupted file
    }
  }

  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function readCanvas(id: string): Promise<CanvasDocument | null> {
  await ensureStarterCanvas();
  const safeId = sanitizeCanvasId(id);
  const relativePath = path.join(CANVAS_DIR, `${safeId}.excalidraw.json`);
  const fullPath = resolveSafeWorkspacePath(relativePath);
  try {
    const raw = await fs.readFile(fullPath, "utf-8");
    const parsed = JSON.parse(raw) as StoredCanvasFile;
    return {
      id: parsed.id || safeId,
      title: parsed.title || safeId,
      elements: parsed.elements ?? [],
      appState: parsed.appState,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function createCanvas(title: string): Promise<CanvasDocument> {
  await ensureStarterCanvas();
  const id = `${sanitizeCanvasId(title)}-${randomUUID().slice(0, 4)}`;
  const doc: StoredCanvasFile = {
    id,
    title: title.trim(),
    elements: [],
    updatedAt: new Date().toISOString(),
  };
  const filePath = resolveSafeWorkspacePath(
    path.join(CANVAS_DIR, `${id}.excalidraw.json`),
  );
  await fs.writeFile(filePath, JSON.stringify(doc, null, 2), "utf-8");
  return doc;
}

export async function saveCanvas(
  id: string,
  input: SaveCanvasInput,
): Promise<CanvasDocument> {
  await ensureStarterCanvas();
  const safeId = sanitizeCanvasId(id);
  const existing = await readCanvas(safeId);
  const doc: StoredCanvasFile = {
    id: safeId,
    title: input.title?.trim() || existing?.title || safeId,
    elements: input.elements,
    appState: input.appState,
    updatedAt: new Date().toISOString(),
  };
  const filePath = resolveSafeWorkspacePath(
    path.join(CANVAS_DIR, `${safeId}.excalidraw.json`),
  );
  const tmpPath = `${filePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(doc, null, 2), "utf-8");
  await fs.rename(tmpPath, filePath);
  return doc;
}

/**
 * 将 Excalidraw 像素级 JSON 提取为对大模型高信噪比的语义结构（节点 + 文本 + 箭头连线）
 */
export async function summarizeCanvasForAgent(id: string): Promise<{
  id: string;
  title: string;
  nodes: Array<{ id: string; type: string; label: string; x: number; y: number }>;
  edges: Array<{ from: string; to: string; label: string }>;
} | null> {
  const doc = await readCanvas(id);
  if (!doc) return null;

  const active = doc.elements.filter((el) => el.isDeleted !== true);
  const textByContainer = new Map<string, string>();
  for (const el of active) {
    if (el.type === "text" && typeof el.containerId === "string") {
      textByContainer.set(el.containerId, String(el.text ?? ""));
    }
  }

  const labelById = new Map<string, string>();
  const nodes: Array<{
    id: string;
    type: string;
    label: string;
    x: number;
    y: number;
  }> = [];

  for (const el of active) {
    const elId = String(el.id ?? "");
    const elType = String(el.type ?? "");
    if (
      elType === "rectangle" ||
      elType === "ellipse" ||
      elType === "diamond" ||
      elType === "frame"
    ) {
      const label = textByContainer.get(elId) || "(无文字图形)";
      labelById.set(elId, label);
      nodes.push({
        id: elId,
        type: elType,
        label,
        x: Math.round(Number(el.x ?? 0)),
        y: Math.round(Number(el.y ?? 0)),
      });
    } else if (elType === "text" && !el.containerId) {
      const label = String(el.text ?? "").trim();
      if (label) {
        labelById.set(elId, label);
        nodes.push({
          id: elId,
          type: "text",
          label,
          x: Math.round(Number(el.x ?? 0)),
          y: Math.round(Number(el.y ?? 0)),
        });
      }
    }
  }

  const edges: Array<{ from: string; to: string; label: string }> = [];
  for (const el of active) {
    if (el.type !== "arrow" && el.type !== "line") continue;
    const elId = String(el.id ?? "");
    const startBinding = el.startBinding as { elementId?: string } | null;
    const endBinding = el.endBinding as { elementId?: string } | null;
    const fromId = startBinding?.elementId ?? "";
    const toId = endBinding?.elementId ?? "";
    edges.push({
      from: labelById.get(fromId) ?? (fromId || "(未绑定起点)"),
      to: labelById.get(toId) ?? (toId || "(未绑定终点)"),
      label: textByContainer.get(elId) ?? "",
    });
  }

  return {
    id: doc.id,
    title: doc.title,
    nodes,
    edges,
  };
}

export async function drawSemanticDiagramToCanvas(input: {
  id: string;
  title?: string;
  nodes: SemanticNodeInput[];
  edges: SemanticEdgeInput[];
  append?: boolean;
}): Promise<CanvasDocument> {
  const safeId = sanitizeCanvasId(input.id);
  const existing = await readCanvas(safeId);
  const existingElements =
    input.append && existing
      ? existing.elements.filter((el) => el.isDeleted !== true)
      : [];

  let offsetY = 0;
  if (input.append && existingElements.length > 0) {
    const maxY = existingElements.reduce((acc, el) => {
      const y = Number(el.y ?? 0) + Number(el.height ?? 0);
      return Math.max(acc, y);
    }, 0);
    offsetY = maxY + 80;
  }

  const compiled = compileSemanticDiagramToExcalidraw(
    input.nodes,
    input.edges,
    offsetY,
  );

  return saveCanvas(safeId, {
    title: input.title || existing?.title || safeId,
    elements: [...existingElements, ...compiled],
  });
}

export function getCanvasWorkspaceDir(): string {
  return path.join(WORKSPACE_ROOT, CANVAS_DIR);
}
