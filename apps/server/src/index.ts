import { serve } from "@hono/node-server";
import {
  AddProjectInputSchema,
  ChatRunRequestSchema,
  CreateCanvasInputSchema,
  CreateMemoryInputSchema,
  CreatePluginInputSchema,
  GitCommitInputSchema,
  SaveCanvasInputSchema,
  SaveThreadInputSchema,
  SetBackupRemoteInputSchema,
  StartTerminalInputSchema,
  UpdatePluginInputSchema,
} from "@workbench/contracts";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { stream } from "hono/streaming";
import { detectLocalAcpAgents } from "./acp-detector.js";
import {
  disposeAllConversations,
  disposeConversation,
  getCachedAcpModels,
  listBuiltInMcpServers,
  runAcpPromptStream,
  triggerAgyLogin,
} from "./acp-runtime.js";
import {
  getBackupStatus,
  setBackupRemote,
  syncBackupToCloud,
} from "./backup-service.js";
import {
  createCanvas,
  listCanvases,
  readCanvas,
  saveCanvas,
} from "./canvas-store.js";
import {
  commitGitChanges,
  inspectGitFileDiff,
  inspectGitWorkspace,
} from "./git-inspector.js";
import {
  createMemory,
  deleteMemory,
  listMemories,
  toggleMemoryPin,
} from "./memory-store.js";
import { listWorkspaceNotes, readNoteBySlug } from "./notes-reader.js";
import {
  createPlugin,
  deletePlugin,
  listPlugins,
  updatePlugin,
} from "./plugin-store.js";
import {
  addProject,
  getProjectOrDefault,
  listProjects,
  pickNativeFolder,
  removeProject,
} from "./project-store.js";
import {
  discoverWorkspaceScripts,
  startTerminalSession,
  stopTerminalSession,
  subscribeTerminalSession,
} from "./terminal.js";
import {
  deletePersistedThread,
  listPersistedThreads,
  savePersistedThread,
} from "./thread-store.js";
import { fetchAccountQuota, getUsageDashboard } from "./usage-store.js";
import { WORKSPACE_ID, WORKSPACE_NAME } from "./workspace.js";

const app = new Hono();

app.use(
  "/api/*",
  cors({
    origin: [
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "tauri://localhost",
      "http://tauri.localhost",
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

app.get("/api/acp/models", (c) => {
  return c.json(getCachedAcpModels());
});

app.get("/api/usage/quota", async (c) => {
  const force = c.req.query("refresh") === "1";
  const quota = await fetchAccountQuota(force);
  return c.json(quota);
});

app.get("/api/usage/dashboard", async (c) => {
  const conversationId = c.req.query("conversationId") || undefined;
  const forceRefreshQuota = c.req.query("refresh") === "1";
  const dashboard = await getUsageDashboard({
    conversationId,
    forceRefreshQuota,
  });
  return c.json(dashboard);
});

app.get("/api/mcp/servers", (c) => {
  return c.json(listBuiltInMcpServers());
});

app.get("/api/plugins", async (c) => {
  const plugins = await listPlugins();
  return c.json(plugins);
});

app.post("/api/plugins", async (c) => {
  const body = await c.req.json();
  const parsed = CreatePluginInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  try {
    const created = await createPlugin(parsed.data);
    disposeAllConversations();
    return c.json(created, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

app.patch("/api/plugins/:id", async (c) => {
  const body = await c.req.json();
  const parsed = UpdatePluginInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  const updated = await updatePlugin(c.req.param("id"), parsed.data);
  if (!updated) {
    return c.json({ error: "Plugin not found" }, 404);
  }
  disposeAllConversations();
  return c.json(updated);
});

app.delete("/api/plugins/:id", async (c) => {
  const ok = await deletePlugin(c.req.param("id"));
  if (ok) {
    disposeAllConversations();
  }
  return c.json({ ok });
});

app.get("/api/projects", async (c) => {
  const projects = await listProjects();
  return c.json(projects);
});

app.post("/api/projects/pick-folder", async (c) => {
  const selectedPath = await pickNativeFolder();
  return c.json({ path: selectedPath });
});

app.post("/api/projects", async (c) => {
  const body = await c.req.json();
  const parsed = AddProjectInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  try {
    const project = await addProject(parsed.data);
    return c.json(project, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

app.delete("/api/projects/:id", async (c) => {
  const ok = await removeProject(c.req.param("id"));
  return c.json({ ok });
});

app.post("/api/acp/login", (c) => {
  try {
    const result = triggerAgyLogin();
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

app.post("/api/chat/run", async (c) => {
  const body = await c.req.json();
  const parsed = ChatRunRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  if (
    !parsed.data.prompt.trim() &&
    (!parsed.data.images || parsed.data.images.length === 0)
  ) {
    return c.json({ error: "请输入指令或附带截图" }, 400);
  }

  c.header("Content-Type", "application/x-ndjson; charset=utf-8");
  c.header("Cache-Control", "no-cache");

  return stream(c, async (writer) => {
    const abortController = new AbortController();
    writer.onAbort(() => {
      abortController.abort();
    });

    await runAcpPromptStream(
      parsed.data,
      (event) => {
        void writer.write(`${JSON.stringify(event)}\n`);
      },
      abortController.signal,
    );
  });
});

app.delete("/api/chat/sessions/:conversationId", (c) => {
  disposeConversation(c.req.param("conversationId"));
  return c.json({ ok: true });
});

app.get("/api/threads", async (c) => {
  const threads = await listPersistedThreads(c.req.query("projectId"));
  return c.json(threads);
});

app.put("/api/threads/:id", async (c) => {
  const body = await c.req.json();
  const parsed = SaveThreadInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  const saved = await savePersistedThread(c.req.param("id"), parsed.data);
  return c.json(saved);
});

app.delete("/api/threads/:id", async (c) => {
  const id = c.req.param("id");
  disposeConversation(id);
  const ok = await deletePersistedThread(id);
  return c.json({ ok });
});

app.get("/api/backup/status", async (c) => {
  const status = await getBackupStatus();
  return c.json(status);
});

app.post("/api/backup/remote", async (c) => {
  const body = await c.req.json();
  const parsed = SetBackupRemoteInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  try {
    const status = await setBackupRemote(parsed.data.remoteUrl);
    return c.json(status);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

app.post("/api/backup/sync", async (c) => {
  try {
    const result = await syncBackupToCloud();
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 500);
  }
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

app.delete("/api/memories/:id", async (c) => {
  const ok = await deleteMemory(c.req.param("id"));
  return c.json({ ok });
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

app.get("/api/canvases", async (c) => {
  const list = await listCanvases();
  return c.json(list);
});

app.post("/api/canvases", async (c) => {
  const body = await c.req.json();
  const parsed = CreateCanvasInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  const created = await createCanvas(parsed.data.title);
  return c.json(created, 201);
});

app.get("/api/canvases/:id", async (c) => {
  const doc = await readCanvas(c.req.param("id"));
  if (!doc) {
    return c.json({ error: "Canvas not found" }, 404);
  }
  return c.json(doc);
});

app.put("/api/canvases/:id", async (c) => {
  const body = await c.req.json();
  const parsed = SaveCanvasInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  const saved = await saveCanvas(c.req.param("id"), parsed.data);
  return c.json(saved);
});

app.get("/api/git/status", async (c) => {
  const project = await getProjectOrDefault(c.req.query("projectId"));
  const status = await inspectGitWorkspace(project.path);
  return c.json(status);
});

app.get("/api/git/diff", async (c) => {
  const file = c.req.query("file");
  if (!file) {
    return c.json({ error: "缺少 file 参数" }, 400);
  }
  try {
    const project = await getProjectOrDefault(c.req.query("projectId"));
    const diff = await inspectGitFileDiff(project.path, file);
    return c.json(diff);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

app.post("/api/git/commit", async (c) => {
  const body = await c.req.json();
  const parsed = GitCommitInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  try {
    const project = await getProjectOrDefault(parsed.data.projectId);
    const result = await commitGitChanges(
      project.path,
      parsed.data.message,
      parsed.data.files,
    );
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

app.get("/api/terminal/scripts", async (c) => {
  const project = await getProjectOrDefault(c.req.query("projectId"));
  const discovery = await discoverWorkspaceScripts(project.path);
  return c.json(discovery);
});

app.post("/api/terminal/sessions", async (c) => {
  const body = await c.req.json();
  const parsed = StartTerminalInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  try {
    const project = await getProjectOrDefault(parsed.data.projectId);
    const session = await startTerminalSession(
      parsed.data.script,
      parsed.data.contentHash,
      project.path,
    );
    return c.json(session, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

app.get("/api/terminal/sessions/:id/stream", (c) => {
  const id = c.req.param("id");
  c.header("Content-Type", "application/x-ndjson; charset=utf-8");
  c.header("Cache-Control", "no-cache");

  return stream(c, async (writer) => {
    await new Promise<void>((resolve) => {
      const unsubscribe = subscribeTerminalSession(id, (event) => {
        void writer.write(`${JSON.stringify(event)}\n`);
        if (
          event.type === "session" &&
          (event.session.status === "exited" ||
            event.session.status === "failed" ||
            event.session.status === "cancelled")
        ) {
          unsubscribe?.();
          resolve();
        }
      });

      if (!unsubscribe) {
        void writer.write(
          `${JSON.stringify({ type: "error", message: "Terminal session not found" })}\n`,
        );
        resolve();
        return;
      }

      writer.onAbort(() => {
        unsubscribe();
        resolve();
      });
    });
  });
});

app.delete("/api/terminal/sessions/:id", (c) => {
  const ok = stopTerminalSession(c.req.param("id"));
  return c.json({ ok });
});

const port = Number(process.env.PORT ?? 4310);

serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, (info) => {
  console.log(
    `[workbench-server] Running on http://127.0.0.1:${info.port} (workspace: ${WORKSPACE_NAME})`,
  );
});
