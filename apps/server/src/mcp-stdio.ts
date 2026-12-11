import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  drawSemanticDiagramToCanvas,
  listCanvases,
  summarizeCanvasForAgent,
} from "./canvas-store.js";
import {
  deleteMemory,
  recallMemories,
  upsertMemory,
} from "./memory-store.js";
import {
  listWorkspaceNotes,
  readNoteBySlug,
  writeWorkspaceNote,
} from "./notes-reader.js";

function parseServerArg(): "memory" | "notes" | "canvas" {
  const idx = process.argv.indexOf("--server");
  const val = idx >= 0 ? process.argv[idx + 1] : "memory";
  if (val === "notes") return "notes";
  if (val === "canvas") return "canvas";
  return "memory";
}

function createMemoryMcpServer(): McpServer {
  const server = new McpServer({
    name: "workbench_memory",
    version: "0.1.0",
  });

  server.tool(
    "remember",
    "保存或更新一条跨项目、跨会话、跨 Agent 的个人工作台记忆（例如编码偏好、架构约束、个人习惯、成长复盘）。如果传入已有 id 则原地更新，否则新建一条记忆。",
    {
      id: z.string().optional().describe("可选：已有记忆 ID，传入则原地更新"),
      title: z.string().min(1).describe("简短清晰的记忆标题"),
      content: z.string().min(1).describe("具体的规则、偏好或经验内容"),
      category: z
        .enum(["preference", "architecture", "project", "growth"])
        .default("preference")
        .describe("记忆分类"),
      pinned: z
        .boolean()
        .default(false)
        .describe("是否设为常驻置顶（Pinned 记忆会在未来所有新会话首轮自动前置注入）"),
    },
    async ({ id, title, content, category, pinned }) => {
      const { item, action } = await upsertMemory({
        id,
        title,
        content,
        category,
        pinned,
      });
      return {
        content: [
          {
            type: "text",
            text: `已${action === "updated" ? "更新" : "保存"}记忆 (id: ${item.id}, ${item.pinned ? "常驻" : "普通"})\n标题: ${item.title}\n内容: ${item.content}`,
          },
        ],
      };
    },
  );

  server.tool(
    "recall",
    "按关键词、分类或常驻状态检索个人工作台记忆库，获取用户的长期偏好、架构约束和历史经验。",
    {
      query: z.string().optional().describe("可选关键词，留空返回全部匹配项"),
      category: z
        .enum(["preference", "architecture", "project", "growth"])
        .optional()
        .describe("可选分类过滤"),
      pinnedOnly: z
        .boolean()
        .optional()
        .describe("是否仅返回常驻置顶（Pinned）记忆"),
    },
    async ({ query, category, pinnedOnly }) => {
      const items = await recallMemories({ query, category, pinnedOnly });
      return {
        content: [
          {
            type: "text",
            text:
              items.length > 0
                ? JSON.stringify(items, null, 2)
                : "未检索到匹配的记忆条目。",
          },
        ],
      };
    },
  );

  server.tool(
    "forget",
    "按 id 删除一条已过时或不再需要的个人工作台记忆。",
    {
      id: z.string().min(1).describe("要删除的记忆 ID"),
    },
    async ({ id }) => {
      const ok = await deleteMemory(id);
      return {
        content: [
          {
            type: "text",
            text: ok ? `已删除记忆 (id: ${id})` : `未找到指定记忆 (id: ${id})`,
          },
        ],
      };
    },
  );

  return server;
}

function createNotesMcpServer(): McpServer {
  const server = new McpServer({
    name: "workbench_notes",
    version: "0.1.0",
  });

  server.tool(
    "list_notes",
    "列出个人工作台本地知识库（notes/、memory/、docs/）中的所有 Markdown 文档标题、slug 和相对路径。",
    {},
    async () => {
      const notes = await listWorkspaceNotes();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(notes, null, 2),
          },
        ],
      };
    },
  );

  server.tool(
    "read_note",
    "按 slug（例如 notes__bobo-columns-distilled）或相对路径（例如 notes/action-pack-week1.md）读取工作台本地 Markdown 笔记全文。",
    {
      slugOrPath: z.string().min(1).describe("文档 slug 或相对路径"),
    },
    async ({ slugOrPath }) => {
      const note = await readNoteBySlug(slugOrPath);
      if (!note) {
        return {
          isError: true,
          content: [{ type: "text", text: `未找到笔记: ${slugOrPath}` }],
        };
      }
      return {
        content: [
          {
            type: "text",
            text: `# ${note.title}\n路径: ${note.relativePath}\n\n${note.markdown}`,
          },
        ],
      };
    },
  );

  server.tool(
    "write_note",
    "在个人工作台的 notes/ 目录下创建或更新一篇 Markdown 笔记（会自动落盘到受控工作区并在工作台界面实时可见）。",
    {
      filename: z
        .string()
        .min(1)
        .describe("笔记文件名（不含目录，自动补齐 .md 后缀，如 architecture-ideas）"),
      markdown: z.string().min(1).describe("完整的 Markdown 正文（建议以 # 标题 开头）"),
    },
    async ({ filename, markdown }) => {
      const saved = await writeWorkspaceNote({ filename, markdown });
      return {
        content: [
          {
            type: "text",
            text: `已保存笔记: ${saved.relativePath} (slug: ${saved.slug}, 标题: ${saved.title})`,
          },
        ],
      };
    },
  );

  return server;
}

function createCanvasMcpServer(): McpServer {
  const server = new McpServer({
    name: "workbench_canvas",
    version: "0.1.0",
  });

  server.tool(
    "list_canvases",
    "列出个人工作台 canvas/ 目录下的所有 Excalidraw 无限画布（返回 id、标题、元素数量）。",
    {},
    async () => {
      const list = await listCanvases();
      return {
        content: [{ type: "text", text: JSON.stringify(list, null, 2) }],
      };
    },
  );

  server.tool(
    "read_canvas",
    "读取指定 Excalidraw 画布的高信噪比语义摘要（所有图形节点、文本内容与箭头连接关系），用于理解用户手画的草图或架构图。",
    {
      id: z
        .string()
        .min(1)
        .describe("画布 ID（例如 workbench-architecture）"),
    },
    async ({ id }) => {
      const summary = await summarizeCanvasForAgent(id);
      if (!summary) {
        return {
          isError: true,
          content: [{ type: "text", text: `未找到画布: ${id}` }],
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(summary, null, 2) }],
      };
    },
  );

  server.tool(
    "draw_diagram",
    "在工作台 Excalidraw 画布上绘制或追加架构图/流程图。只需传入语义化的 nodes 与 edges，服务端会自动编译排版为标准可编辑 Excalidraw 图形与连线。",
    {
      id: z.string().min(1).describe("目标画布 ID（不存在则自动新建）"),
      title: z.string().optional().describe("画布标题"),
      append: z
        .boolean()
        .default(false)
        .describe("true 表示在现有画布下方追加，false 表示重绘整个画布"),
      nodes: z
        .array(
          z.object({
            id: z.string().min(1).describe("节点唯一短 ID，供 edges 引用"),
            label: z.string().min(1).describe("节点展示文字，支持 \\n 换行"),
            x: z.number().optional().describe("可选横坐标"),
            y: z.number().optional().describe("可选纵坐标"),
            width: z.number().optional().describe("可选宽度，默认 220"),
            height: z.number().optional().describe("可选高度，默认 76"),
            backgroundColor: z.string().optional().describe("可选填充色 Hex"),
            strokeColor: z.string().optional().describe("可选边框色 Hex"),
          }),
        )
        .min(1),
      edges: z
        .array(
          z.object({
            from: z.string().min(1).describe("起点节点 ID"),
            to: z.string().min(1).describe("终点节点 ID"),
            label: z.string().optional().describe("可选连线说明文字"),
          }),
        )
        .default([]),
    },
    async ({ id, title, append, nodes, edges }) => {
      const saved = await drawSemanticDiagramToCanvas({
        id,
        title,
        append,
        nodes,
        edges,
      });
      return {
        content: [
          {
            type: "text",
            text: `已在画布「${saved.title}」(id: ${saved.id}) 完成绘制，共写入 ${saved.elements.length} 个 Excalidraw 元素。用户可在工作台右侧「画布」标签实时查看和拖拽编辑。`,
          },
        ],
      };
    },
  );

  return server;
}

async function main() {
  const mode = parseServerArg();
  const server =
    mode === "notes"
      ? createNotesMcpServer()
      : mode === "canvas"
        ? createCanvasMcpServer()
        : createMemoryMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("[workbench-mcp] Fatal error:", err);
  process.exit(1);
});
