import { serve } from "@hono/node-server";
import { CreateMemoryInputSchema } from "@workbench/contracts";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { detectLocalAcpAgents } from "./acp-detector.js";
import { inspectGitWorkspace } from "./git-inspector.js";
import {
  createMemory,
  listMemories,
  toggleMemoryPin,
} from "./memory-store.js";
import { listWorkspaceNotes, readNoteBySlug } from "./notes-reader.js";
import { WORKSPACE_ID, WORKSPACE_NAME } from "./workspace.js";

const app = new Hono();

app.use(
  "/api/*",
  cors({
    origin: [
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "tauri://localhost",
    ],
  }),
);

app.get("/api/health", async (c) => {
  const [memories, agents] = await Promise.all([
    listMemories(),
    Promise.resolve(detectLocalAcpAgents()),
  ]);

  return c.json({
    ok: true as const,
    workspaceId: WORKSPACE_ID,
    workspaceName: WORKSPACE_NAME,
    pinnedMemoryCount: memories.filter((m) => m.pinned).length,
    installedAcpCount: agents.filter((a) => a.installed).length,
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/agents", (c) => {
  return c.json(detectLocalAcpAgents());
});

app.get("/api/memories", async (c) => {
  const items = await listMemories();
  return c.json(items);
});

app.post("/api/memories", async (c) => {
  const body = await c.req.json();
  const parsed = CreateMemoryInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  const created = await createMemory(parsed.data);
  return c.json(created, 201);
});

app.patch("/api/memories/:id/pin", async (c) => {
  const updated = await toggleMemoryPin(c.req.param("id"));
  if (!updated) {
    return c.json({ error: "Memory not found" }, 404);
  }
  return c.json(updated);
});

app.get("/api/notes", async (c) => {
  const notes = await listWorkspaceNotes();
  return c.json(notes);
});

app.get("/api/notes/:slug", async (c) => {
  const note = await readNoteBySlug(c.req.param("slug"));
  if (!note) {
    return c.json({ error: "Note not found" }, 404);
  }
  return c.json(note);
});

app.get("/api/git/status", async (c) => {
  const status = await inspectGitWorkspace();
  return c.json(status);
});

const port = Number(process.env.PORT ?? 4310);

serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, (info) => {
  console.log(
    `[workbench-server] Running on http://127.0.0.1:${info.port} (workspace: ${WORKSPACE_NAME})`,
  );
});
