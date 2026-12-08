# 个人 AI 工作台架构设计（Nook 底座 × ACP/MCP 融合版）

## 1. 架构起源：打通波波《AI 编程实践》与群友 SoloLab 的关键拼图
精读波波《AI 编程实践》全部 96 篇后可以发现，其第 32~96 篇（共 65 篇）本身就是在手把手构建一个名为 **Nook** 的桌面 AI 工作台（`Tauri + React` + `Local Node Server` + `Zod Contracts` + `多 Runtime 适配层`），而技术群内 `qianyu` 的 **SoloLab** 正是在这套严密架构之上做了两个极佳的产品级扩展：
1. **将 Runtime 适配层标准化为 ACP（Agent Client Protocol）**：通过 `stdio` 直接调起本机已登录的 `agy acp`、`claude-agent-acp`、`codex-acp` 等，零封号风险复用订阅额度，同时保留接入自研 Agent（Pi / LangGraph）的能力。
2. **将个人数据沉淀为 3 个内置本地 MCP Server**：`memory`（跨会话前置记忆 + 检索）、`notes`（类 Notion 本地 Markdown 知识库）、`canvas`（无限画布草图），再配上 **Git Diff / Worktree 审查面板**，实现“换 Agent 不换脑、不开重型 IDE”。

---

## 2. 三端分层与数据流拓扑

```text
apps/desktop (Tauri v2 + React 19 + TanStack Query + Tailwind/shadcn)
  ├── Chat & Voice Dispatch  (assistant-ui + 快捷键语音转写)
  ├── Notes Wiki             (BlockNote <-> 本地 .md 双向同步)
  ├── Infinite Canvas        (Excalidraw JSON 画布)
  └── Git Review Panel       (Commit Graph + Monaco Diff + Worktree 切换)
          │
          │ 严格经由 packages/contracts (Zod RPC / SSE Event Stream)
          ▼
apps/server (Node.js + Hono 本地守护进程)
  ├── Runtime Host (多运行时统一契约: Run / Runtime / Capabilities)
  │     ├── ACP Stdio Adapter  ──► Antigravity CLI / Claude Code / Codex
  │     └── Native SDK Adapter ──► 自研 Agent (Node / Python FastAPI LangGraph)
  ├── Built-in MCP Hub (本地 SSE/Stdio 注入给当前激活的 Agent)
  │     ├── mcp_memory : SQLite + FTS5 + sqlite-vec (Pinned 前置注入 + 动态存取)
  │     ├── mcp_notes  : 本地 Markdown 树检索、读取与块级写入
  │     └── mcp_canvas : 画布节点/连线 JSON 读取与架构图生成写入
  └── Workspace & Security Guard
        ├── workspaceId 白名单 + realpath 软链校验 + 敏感文件过滤 (.env/.git/keys)
        ├── Session 级权限模式 (auto 只读自动放行 vs full 写入需预览审批)
        └── Git Worktree 管理器 (多 Agent 并发任务物理隔离，防改同一文件冲突)
```

---

## 3. 从波波专栏吸收的 4 个企业级防坑设计

1. **Tauri v2 + Node Server 混合架构（兼顾轻量与生态）**
   - 波波在《AI 编程实践》第 34 篇选用了 **Tauri + React** 作为桌面端（比 Electron 内存占用低得多，同时顺带接触 Rust 生态），而把复杂的 Agent 调度、MCP 协议、SQLite 放在 `apps/server`（Node.js / Hono）中，既享受 TS 全栈生态，又天然实现前后端解耦。
2. **UI 历史与模型上下文分离 + 70% 阈值安全压缩**
   - 本地 SQLite 完整保留 UI 聊天卡片与工具调用记录；重启时未完成的写操作标记为 `"结果未确认"`（绝不自动重放写工具）。
   - 当上下文达窗口 **70%** 时触发独立 15 秒超时的摘要器，并配有确定性 `fallbackSummary` 兜底，绝不因摘要超时卡死主任务。
3. **Skill 按需发现与上下文预算治理**
   - 遵循第 87~92 篇的 `Skill 发现 → 按需激活 → 资源懒加载` 管线：不在初始 Prompt 中塞入所有 `SKILL.md` 全文，只注入精简名称与 `description`（动作 + 目的 + 触发场景），命中后再按需挂载正文与脚本，彻底解决群里提到的“Skill 装太多检索失灵”问题。
4. **独立验收机制（不轻信 Agent 自报完成）**
   - 宿主层不把 Agent 返回的 `stopReason: end_turn` 当作业务完成，而是在任务结束时独立触发 `typecheck` / `lint` / `git diff` 快照供人类在 Git 面板一键验收。
