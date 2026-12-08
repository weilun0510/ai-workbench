# Weilun FDE Workbench & Personal Assets Monorepo

对齐波波《AI 编程实践》`Nook` 三端架构 × 标准 `ACP + 内置 MCP` 的个人 AI 工作台与求职代表作母仓。

## 目录结构

- `packages/contracts`：**Zod 单一事实源契约层**（记忆、FDE 案例提炼、ACP 探测、本地笔记、Git 状态）
- `apps/server`：**Hono.js 本地守护后端**（`:4310`，受控工作区 `realpath` 白名单、记忆持久化、本地 Markdown 知识库读取、ACP CLI 探测、Git 状态检查）
- `apps/desktop`：**React 19 + TanStack Query + Tailwind v4 工作台前端**（`:5173`，预置 Tauri v2 桌面壳配置 `src-tauri/tauri.conf.json`）
- `memory/` & `notes/` & `.agents/skills/`：永久前置记忆、波波专栏蒸馏笔记、防屎山研发 SOP Skill

## 快速启动

```bash
pnpm dev
```

- 本地工作台界面：`http://localhost:5173`
- 本地 Hono API 服务：`http://127.0.0.1:4310/api/health`
- 如需打包原生 macOS Tauri 桌面窗口：安装 Rust (`curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`) 后在 `apps/desktop` 执行 `tauri dev`。
