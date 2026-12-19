# AGENTS.md — 个人 AI 工作台与全栈知识总仓宪章

> 本文件遵循《AI 编程实践》「< 150 行高信噪比宪章」原则，供所有接入本仓的 Coding Agent（Antigravity / Claude Code / Codex）作为全局最高约束。

## 1. 项目定位
本项目是 **Weilun 的个人 AI 原生工作台（Workbench）与全栈资产母仓**，包含两大职能：
1. **个人大脑与资产底座**（`memory/`、`notes/`、`.agents/skills/`）：跨会话、跨 Agent 沉淀前置记忆、波波专栏蒸馏精华、成长复盘与编码 Skills。
2. **桌面 AI 工作台源码**（规划于 `apps/` 与 `packages/`）：结合波波《AI 编程实践》`Nook` 三端边界架构与 `ACP + 内置 MCP` 双向解耦协议打造的 All-in-One 工作台。

## 2. Monorepo 三端严格边界（`desktop -> contracts <- server`）
- `apps/desktop`（Tauri v2 + React 19 + Tailwind + shadcn/ui）：
  - **只负责 UI 渲染与用户交互**（对话流、BlockNote 笔记、Excalidraw 画布、Monaco Git Diff）。
  - **严禁**直接持有任何模型 API Key、任意磁盘绝对路径（`cwd`），严禁在 Zustand 中冗余拷贝服务端 `messages`（保持单一事实源）。
- `apps/server`（Node.js / Hono 本地守护服务）：
  - 负责 **ACP Client 进程调度**（`stdio` JSON-RPC 驱动 `agy acp` / `claude-agent-acp` / `codex-acp` / 自研 Agent）。
  - 负责 **内置本地 MCP Server**（`workbench_memory`、`workbench_notes`、`workbench_canvas`，底层基于 SQLite + 本地 Markdown）。
  - 负责工作区白名单校验（`workspaceId` 映射受控目录、`realpath` 防软链逃逸）、Git 状态/Worktree 隔离与受控命令执行。
- `packages/contracts`（Zod Strict Schemas）：
  - 唯一共享契约层（请求、响应、流式事件、MCP 数据模型），前后端单向依赖它。

## 3. 硬性工程红线（Hard Constraints）
1. **任务粒度控制**：单次编码子任务聚焦单一意图，单步改动控制在 `<= 100` 行级别；先对齐边界（明确“不做什么”），再动手改代码。
2. **禁止掩盖式修 Bug**：严禁使用无意义的 `?.`、`as any`、`@ts-ignore` 吞掉类型或空值异常；必须定位数据流根因，先分析不改代码，确认后再做最小修复。
3. **单一工具链**：统一使用 **Biome** 处理格式化与 Lint，禁止混装 ESLint + Prettier。
4. **重构与功能隔离**：重构（重命名/抽函数/移目录）严禁夹带业务逻辑修改或新功能，每小批重构后必须保持可编译运行。
5. **Git 提交卫生（Pinned Preference）**：每完成一个独立功能点及时提醒或执行 commit，但**只提交当前任务改动的部分**，严禁擅自动其他未提交改动；若与其他未提交改动触碰同一文件，必须先暂停并交由用户确认。
6. **Skill 预算上限**：单项目激活的 Skills 严格控制在 **8 个以内（硬上限 12 个）**，防止语义碰撞与 Agent 检索漏命中。

## 4. 目录导航
- `memory/pinned-profile.md`：用户画像、全栈转型目标与前置偏好记忆（每次必读）
- `memory/growth-log.md`：1:1 知行合一成长复盘日志
- `notes/bobo-columns-distilled.md`：`usehook.cn` 核心专栏体系精炼总纲
- `notes/action-pack-week1.md`：波波 1v1 约课高杠杆问题单 & 自媒体 IP 首发方案
- `docs/architecture.md`：个人工作台（Nook + ACP/MCP 融合版）技术架构说明书
- `docs/DESIGN.md`：个人工作台视觉设计系统与色调规范（Obsidian Frost · macOS 原生深色磨砂风格，UI 改动必读）
- `.agents/skills/bobo-ai-engineering/SKILL.md`：5 大研发场景标准 SOP Skill
