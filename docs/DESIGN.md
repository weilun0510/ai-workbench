# Weilun Workbench — Design System Guide (`Obsidian Frost`)

> 本指南定义了 **Weilun Workbench** 的统一视觉语言与设计 Token，融合 macOS 原生深色磨砂玻璃工艺（参考 qianyu 新版左侧栏与用量面板）与高密度 AI 工程工作台的信息可读性。所有后续新增页面、弹窗与组件必须严格遵循本规范。

---

## 1. 视觉氛围与核心原则（Atmosphere & Principles）

1. **Obsidian Frost（冷曜石磨砂感）**：
   - 深色模式为默认主色调，底色采用**略带冷蓝灰倾向的曜石色系**（`#141518` 主画布 + `#1d2229` 磨砂侧栏 + `#272b33` 浮层），避免生硬死黑（`#000000` / `#09090b`）带来的视觉割裂和疲劳。
   - 浅色模式保持同等克制的 Apple macOS Neutral 质感（`#ffffff` 主画布 + `#f2f4f7` 侧栏）。
2. **克制的无彩色骨架（Achromatic Chrome）**：
   - 所有结构线、侧栏选中态、输入框和次级按钮均采用无彩色透明度叠加（`white/[0.06..0.12]`），**绝不在常规导航和边框上滥用高饱和霓虹色**。
   - 色彩只留给「高信噪比语义信号」：Provider 品牌徽章、额度健康度、上下文防降智警告、缓存命中与 Git Diff。
3. **两层清晰景深 + 1px 发丝线**：
   - 侧栏（较浅冷灰蓝）与主工作区（较深曜石黑）之间只用 `1px` 低对比度发丝线（`rgba(255,255,255,0.07)`）区隔，不用粗重阴影切分主布局。
4. **空气感与原生细节**：
   - 左侧栏滚动列表底部使用**平滑渐隐遮罩（Bottom Fade Mask）**自然过渡到固定底栏，避免生硬截断；
   - 选中项使用胶囊圆角（`rounded-[10px]`）+ 微弱顶部高光内描边（`inset 0 1px 0 rgba(255,255,255,0.06)`）。

---

## 2. 色彩系统与语义 Token（Color Palette & CSS Variables）

全部系统色调统一收敛在 [styles.css](file:///Users/chenweilun/Documents/my-github/ai-workbench/apps/desktop/src/styles.css) 的 `:root` 与 `.dark` 变量中：

| 语义角色 | CSS Token | Dark（默认主色） | Light（浅色伴生） | 适用场景 |
| :--- | :--- | :--- | :--- | :--- |
| **主画布底色** | `--wb-canvas` | `#141518` | `#ffffff` | 中间对话流、右侧阅读/Diff/编辑器背景 |
| **左侧栏磨砂底** | `--wb-sidebar` | `#1d2229`（顶部微冷光渐变） | `#f2f4f7` | 左侧导航树、笔记二级目录、顶栏标签条 |
| **卡片/输入表面** | `--wb-surface` | `#20252d` / `rgba(255,255,255,0.035)` | `#f7f8fa` | 对话气泡、输入框、配置卡片、状态卡 |
| **浮层/弹窗背景** | `--wb-elevated` | `rgba(38, 42, 50, 0.94)` + `blur(24px)` | `rgba(255, 255, 255, 0.95)` | 用量浮窗、下拉菜单、右侧详情抽屉 |
| **选中态胶囊** | `--wb-pill-active` | `rgba(255, 255, 255, 0.095)` | `rgba(15, 23, 42, 0.075)` | 左侧当前选中会话/导航项、分段 Tab 激活态 |
| **悬停态背景** | `--wb-pill-hover` | `rgba(255, 255, 255, 0.05)` | `rgba(15, 23, 42, 0.045)` | 列表项 hover、图标按钮 hover |
| **发丝分割线** | `--wb-border` | `rgba(255, 255, 255, 0.075)` | `rgba(15, 23, 42, 0.08)` | 栏间分隔、头部底边、卡片外框 |
| **强调边框** | `--wb-border-strong` | `rgba(255, 255, 255, 0.13)` | `rgba(15, 23, 42, 0.14)` | 浮窗外框、聚焦输入框、激活胶囊描边 |
| **主文字** | `--wb-text` | `#eef1f6` | `#111827` | 标题、当前选中项、正文内容 |
| **次文字** | `--wb-text-secondary` | `#b2bac6` | `#4b5563` | 常规导航项、历史会话标题、辅助说明 |
| **弱文字** | `--wb-text-tertiary` | `#747d8c` | `#8c95a3` | 分组标题（`项目` / `最近`）、时间戳、占位符 |

### 功能语义色（Semantic Accents）

| 语义 | 色值 | 唯一允许用途 |
| :--- | :--- | :--- |
| **健康 / 就绪** | `#34d399` (`emerald-400`) | CLI 在线圆点、剩余额度 `> 35%`、Git 新增行、主操作确认按钮 |
| **预警 / 提示** | `#fbbf24` (`amber-400`) | 剩余额度 `15%–35%`、上下文占用 `≥ 70%` 防降智提醒、待同步数量 |
| **危险 / 异常** | `#fb7185` (`rose-400`) | 剩余额度 `≤ 15%`、报错提示、Git 删除行、删除操作 |
| **缓存 / 信息** | `#60a5fa` (`blue-400`) | 缓存命中 Tokens、速度折线终点、运行中脉冲指示 |

---

## 3. 字体排版与数字规范（Typography）

- **界面字体**：`-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif`，开启 `-webkit-font-smoothing: antialiased`。
- **代码与遥测数字**：`"SF Mono", "JetBrains Mono", ui-monospace, monospace`，所有百分比、Token 计数、倒计时与金额**强制开启 `font-variant-numeric: tabular-nums`** 防止实时刷新抖动。
- **字号阶梯**：
  - 侧栏主导航 / 会话项：`13px`（`text-[13px]`），行高 `1.35`；
  - 侧栏分组小标题（`项目`、`最近`）：`11px`（`text-[11px]`），`font-medium`，`--wb-text-tertiary`；
  - 面板标题：`14px`（`text-sm font-semibold`）；
  - 遥测主指标数字（30 天用量 / 等效成本）：`22px`（`text-[22px] font-bold font-mono tracking-tight`）；
  - 元数据 / 徽章 / 时间：`10px–11px`。

---

## 4. 图标与组件语法（Iconography & Components）

1. **优先使用语义相近的 Lucide 细线图标**（统一 `strokeWidth={1.65}`）：
   - `新聊天` → `SquarePen`
   - `笔记` → `NotebookPen`
   - `画布` → `Shapes`
   - `拓展`（记忆 / ACP / 插件中心）→ `Puzzle`
   - `内置浏览器` → `Globe`
   - `侧栏折叠` → `PanelLeft`
   - `设置` → `Settings`
2. **左侧栏结构（功能划分对齐 qianyu 新版）**：
   - **顶栏（`h-11`）**：右侧放置 `PanelLeft` 折叠按钮，左侧留空 `76px` 给 macOS 原生三色交通灯，整体支持 `data-tauri-drag-region` 拖动窗口；
   - **一级入口区（4 项克制主导航）**：仅保留 `新聊天`、`笔记`、`画布`、`拓展`（浏览器 / 终端 / Git 留在右侧多标签工作区，避免双入口冗余）；
   - **项目与最近会话区**：`项目` 可折叠文件夹树（展开后缩进显示该项目下的会话，悬停提供快速新建入口）+ `最近` 跨项目全量最近会话列表（每行左侧带 Agent 品牌微图标，点击自动切项目+切会话），滚动容器底部套用 `.wb-scroll-fade` 渐隐遮罩；
   - **极简单行底栏**：左侧为 `设置`，右侧以紧凑图标按钮收纳「用量浮窗（带实时额度状态点）」「一键云备份（带待同步红点）」「深浅色切换」，不堆叠厚重卡片。
3. **圆角规范**：
   - 浮窗/模态层：`rounded-[20px]`
   - 卡片/输入框：`rounded-xl` (`12px`)
   - 侧栏选中胶囊/按钮：`rounded-[10px]`
   - 进度条/30 天柱状图：`rounded-full`
   - 热力图方格：`rounded-[2px]`

---

## 5. 反模式清单（Don'ts — 严禁出现）

- ❌ 禁止在深色模式下混用生硬纯黑 `bg-zinc-950` 与高反差 `border-zinc-800` 边框，统一使用 `.wb-*` 语义类或本指南色值。
- ❌ 禁止给普通侧栏导航项、分组标题或卡片加彩色边框或彩色渐变背景。
- ❌ 禁止在未接入的 Provider 上伪造虚假额度数字或假数据占位。
- ❌ 禁止在侧栏滚动列表底部出现生硬文字截断，必须保持 `.wb-scroll-fade` 渐隐过渡。
