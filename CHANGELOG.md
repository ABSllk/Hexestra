# Changelog / 更新日志

## Unreleased / 未发布

## [0.9.0] - 2026-11-29

### Added / 新增

- 升级 Agent Harness 工具与上下文调度：新增 MCP 工具按需延迟加载（默认仅加载核心工具，其余通过搜索按需发现与调用）、单行规范化动态上下文及 revision 去重、大体积工具输出自动落盘至 `.hexestra/artifacts/` 并支持 `artifact_read` 分片读取，以及按目标维度生效的工具超时与连续失败熔断机制。
  Upgraded the Agent harness with deferred MCP tool loading (loading core tools upfront and discovering others on demand), compact single-line dynamic context with revision deduplication, spill-to-artifact storage under `.hexestra/artifacts/` with `artifact_read`, and per-target tool timeouts and circuit breaking.
- 新增增量报告撰写工具 `report_scaffold` 与 `report_patch`（支持章节更新、追加与文本替换），支持在长报告场景下分节补全与终稿校验，校验失败时保留草稿改动而不丢弃内容；同步新增 `record_get` 单条正文按需读取和原子化步骤完成工具 `task_step_complete`。
  Added `report_scaffold` and `report_patch` for incremental multi-section report authoring with draft preservation on finalization checks, alongside `record_get` for on-demand full record reads and atomic `task_step_complete`.
- 新增会话无关的隐式项目级简报（`<hexestra_project_brief>`）：在新会话首轮、上下文压缩/长会话轮换以及上下文超长（413）自动恢复重试时，直接从项目 SQLite（资产、发现、漏洞、PTT）注入紧凑状态摘要，免去手动 checkpoint。
  Added an implicit, session-agnostic project brief (`<hexestra_project_brief>`) synthesized directly from project SQLite records (assets, findings, vulnerabilities, PTT) on new sessions, post-compaction rotations, and context-overflow recovery retries.
- 资产详情现可在中间工作区以独立标签页打开（`AssetDetailTab`），支持与代码编辑器、报告和记录详情页并排切换。
  Asset details now open in dedicated center workspace tabs (`AssetDetailTab`) alongside editors, reports, and record detail views.

### Changed / 变更

- 从红队视角重构 NetMap：Network 视图默认将端口与服务折叠到主机节点下并在主机标签下预览开放端口（双击或点击 `+N` / `PORTS` 展开），新增 `ALL / RISK / ATTACK / UNTESTED` 战术筛选与内联搜索框，移除遮挡画布的悬浮卡片，并将整排顶栏统一为同高度、同圆角的紧凑 HUD 分段风格。
  Redesigned NetMap for red-team workflows: collapsed ports and services under host nodes by default with inline open-port previews (expandable via double-click, `+N`, or `PORTS`), added `ALL / RISK / ATTACK / UNTESTED` tactical filters and inline search, removed obstructing canvas overlays, and unified the top toolbar into a consistent HUD strip.
- 精简 Agent 运行时与工具面：压缩系统提示词并去除动态上下文中的重复声明，修复每次用户输入时重复解析上下文的 hook 开销，删除已废弃的项目快照拼装模块，并将重复的 `browser_fill` 合并至 `browser_type`、`target_update_summary` 合并至自动路由的 `asset_update_summary`。
  Streamlined the Agent runtime and tool surface by trimming repeated prompt boilerplate, eliminating redundant per-turn dynamic-context hook recomputation, removing unused project-snapshot code, and consolidating `browser_fill` into `browser_type` and `target_update_summary` into auto-routing `asset_update_summary`.
- 列表查询工具默认返回分页紧凑摘要，写入类托管工具直接返回权威 ID，减少不必要的全量回读消耗。
  Made managed list tools return paginated compact summaries by default and let upsert tools return authoritative IDs directly to reduce redundant read-backs.

### Fixed / 修复

- 修复内置浏览器 `browser_evaluate` 与 CDP 调用可能无限挂起、取消信号未向下透传以及残留僵尸标签页的问题。
  Fixed unbounded `browser_evaluate` and CDP timeouts, propagated tool abort signals through browser operations, and prevented zombie browser tabs.
- 修复子代理输出与活动记录在切换/重载后丢失的问题，并阻止将本地 `local_bash` 误识别并劫持为子代理任务。
  Fixed lost subagent outputs and activities across reloads and stopped `local_bash` executions from being hijacked as subagent runs.
- 修复 NetMap 顶栏按钮折行错位问题，并优化工作区标签栏（增加浅色模式激活下划线与多标签横向滚动条）与子代理详情视图展示。
  Fixed wrapped NetMap toolbar controls, improved the workspace tab bar (clearer active-tab underline in light mode and visible horizontal scrollbar for overflowing tabs), and refined subagent detail views.

### Documentation / 文档

- 精简并更新架构、Agent 运行机制、领域模型、上下文维护及用户手册的中英文文档。
  Tightened and updated bilingual documentation across architecture, Agent runtime, domain model, context maintenance, and user guides.

## [0.8.2] - 2026-11-18

### Changed / 变更

- Windows 安装包改为分步安装向导，支持选择安装目录。
  Windows installers now use a setup wizard that lets you choose the installation directory.

### Fixed / 修复

- 修复 Codex 原生提问无法正常显示和回传答案的问题，支持选项、自定义答案和敏感输入遮挡；异步提问在当前回合结束后仍可回答。
  Codex questions now appear in the app and return your answers correctly, with support for multiple-choice, free-text, and masked inputs. Pending asynchronous questions remain available after a turn ends.
- 修复 WSL 镜像网络模式或配置 HTTP 代理时，Codex 无法连接 Hexestra MCP 服务的问题。
  Fixed Codex failing to connect to Hexestra's MCP bridge under WSL mirrored networking or when HTTP proxies are configured.

### Documentation / 文档

- 更新 README 中的 Discord 社区入口。
  Updated the Discord community link in the READMEs.

## [0.8.1] - 2026-10-01

### Added / 新增

- 设置页新增 Claude Code / Codex 标签，可查看和管理对应的 Skills 与 MCP 配置；Codex 托管 Skill 可复制到可编辑目录。
  Added Claude Code / Codex tabs for managing each backend's Skills and MCP configuration, including copying managed Codex Skills into editable folders.
- 欢迎页现在可以关闭，标签栏末尾的加号可重新打开；关闭最后一个标签时会自动显示欢迎页。
  Made the Welcome tab closable, added a trailing button to reopen it, and restored it automatically when the last tab closes.

### Changed / 变更

- 统一侧栏、标签页和设置界面的卡片样式；左栏支持带动画的展开与收起，AI 历史对话改为悬浮菜单，NetMap 使用连续背景。
  Unified card styling across sidebars, tabs, and Settings; added animated sidebar collapse, a floating conversation-history menu, and a continuous NetMap background.
- 输入框和下拉框统一为 8px 圆角，原生下拉菜单改为与主题一致的自定义菜单，并补齐相关中文文案。
  Standardized input and dropdown corners at 8px, replaced native dropdown popups with themed menus, and completed related Chinese copy.

### Fixed / 修复

- 修复 Codex 调用 Hexestra MCP 工具时被前置审批策略拒绝的问题；Hexestra 内部的逐项授权检查仍然生效，并显示具体错误信息。
  Fixed Codex MCP calls being rejected before Hexestra's own authorization checks and surfaced concrete tool errors.
- 修复 AI 输入框异常变高及圆角裁切、侧栏滚动轨道外溢和部分标签描边缺失的问题。
  Fixed oversized or clipped AI input, sidebar scroll tracks escaping their panels, and missing tab outlines.

## [0.8.0] - 2026-09-27

### Added / 新增

- 新增 Codex App Server 后端，可在新建会话时选择 Claude Code 或 Codex；历史会话保留原后端，分支继承源会话后端。Codex 支持本机和 WSL 运行，并复用已安装 CLI 的登录状态。
  Added a Codex App Server backend selectable for new conversations. Existing conversations retain their backend, forks inherit it, and Codex uses the installed CLI and its sign-in state in Native or WSL mode.
- Codex 通过 Hexestra 管理的 MCP 桥接使用项目工具和权限检查；项目 Skills 同步到 `.agents/skills`，设置页提供运行时与桥接诊断。
  Routed Codex project tools through Hexestra's permission-checked MCP bridge, synced project Skills to `.agents/skills`, and added runtime and bridge diagnostics in Settings.
- 新增 Claude Code 与 Codex 的可用模型列表及模型支持的推理强度选择；演示模式现可通过可配置快捷键模糊项目敏感信息。
  Added runtime model catalogs and supported reasoning-effort choices for Claude Code and Codex, plus a configurable presentation-mode shortcut that obscures sensitive project details.
- Codex 输入框的斜杠菜单合并已接入命令与可用 Skills，并在技能变化后刷新候选。
  Merged supported Codex commands and live Skills into the slash menu, refreshing suggestions when Skills change.

### Changed / 变更

- 将自主程度作为模型的行动提示，与工具权限模式分开；压缩聊天侧栏布局，并统一模型、权限等弹层的样式和中文文案。
  Made autonomy a guidance setting separate from tool permissions, compacted the chat sidebar, and aligned model and permission menus with localized copy.
- 升级到 Tailwind CSS 4，并加强 Windows 桌面启动检查。
  Upgraded to Tailwind CSS 4 and strengthened the Windows desktop startup smoke check.

### Fixed / 修复

- 修复 Codex 任务中多段文字被后续输出覆盖的问题，并让项目内 Markdown 文件链接在 Hexestra 编辑器标签页打开。
  Preserved multiple Codex text messages across a turn and opened project Markdown links in Hexestra editor tabs.
- 找不到 Codex CLI 时显示可排查的错误说明，而不再直接显示 `spawn codex ENOENT`。
  Replaced raw `spawn codex ENOENT` failures with actionable Codex CLI diagnostics.

## [0.7.0] - 2026-08-28

### Added / 新增

- 新增 `asset_import`，可导入 Nmap XML 与 httpx JSONL 扫描结果，并生成类型化资产及其关系。
  Added `asset_import` for Nmap XML and httpx JSONL scan results, producing typed assets and relationships.
- 补齐 README、用户手册、架构、领域模型、Agent 运行机制与上下文维护文档的中英文版本。
  Completed bilingual coverage for the READMEs, user guide, architecture, domain model, Agent runtime, and context-maintenance documentation.

### Changed / 变更

- 重构 Agent 工具管理与应用版本解析，并统一设置页列表行等界面组件。
  Refactored Agent tool management and application-version resolution, and unified shared Settings list-row components.
- Agent 现在只能启用项目代理，关闭代理仍需由操作者手动执行。
  Agents can now enable the project proxy but disabling it remains an explicit operator action.

### Fixed / 修复

- 修复 Agent 任务门禁反复要求创建或聚焦任务的问题：只读工具无需任务，执行工具按当前对话分支的聚焦任务校验，任务切换会立即生效。
  Fixed Agent task gates repeatedly requesting task creation or focus: read-only tools remain available, execution tools validate the focused task on the current conversation branch, and task changes take effect immediately.
- 稳定大型 NetMap 布局等高负载测试在并行完整测试套件中的超时行为。
  Stabilized timeout behavior for heavy cases such as large NetMap layouts under the parallel full test suite.

## [0.6.0] - 2026-08-19

### Added / 新增

- 新增持续 Streaming Input Agent runtime，支持会话复用、输入队列、定时唤醒、后台通知、分支运行时状态和子 Agent 轨迹。
  Added a persistent Streaming Input Agent runtime with conversation reuse, queued inputs, scheduled wakeups, background notifications, branch runtime state, and subagent traces.
- 新增从本地路径导入外部 Claude Skill 的能力，可在设置中管理导入项并查看能力信息。
  Added local-path import for external Claude Skills, with Settings management and capability visibility.
- 将 Tool Catalog 重构为 AI 提示目录，支持设置页结构化增删改、旧格式迁移和任务匹配；目录不再负责探测、安装或执行工具。
  Refactored Tool Catalog into an AI-facing prompt inventory with structured Settings CRUD, legacy migration, and task matching; it no longer probes, installs, or executes tools.
- 新增 Agent 任务运行轨迹展示，并补充完整的用户手册、架构说明、领域模型和 Agent 运行机制文档。
  Added Agent task run-trace views and comprehensive user, architecture, domain-model, and Agent-runtime documentation.

### Changed / 变更

- 对话选择器改为支持键盘操作的可访问菜单，并优化收件箱入口、输入状态和中英文文案。
  Replaced the conversation selector with an accessible keyboard-navigable menu and refined the inbox entry point, input state, and bilingual copy.
- Shell `auto` 模式现在会识别本地和 SSH Shell 类型；已识别 Shell 等待验证退出码，无法确认的 raw Shell 返回 `completed_unverified`。
  Shell `auto` mode now detects local and SSH shell flavors; known shells wait for a verified exit code, while unresolved raw shells return `completed_unverified`.
- 改进 Claude Code 运行时适配，包括 Windows npm shim、连续输入分段和取消后的运行状态同步。
  Improved Claude Code runtime adaptation, including Windows npm shims, consecutive-input segmentation, and post-cancellation runtime-state synchronization.

### Fixed / 修复

- 修复排队输入在当前 Agent turn 被取消或中断后丢失、串入错误回复或错误显示为排队状态的问题。
  Fixed queued inputs being lost, attached to the wrong reply, or displayed as a stale queued state after an Agent turn was cancelled or interrupted.
- 修复 SSH 文件传输无法取消，以及自动 Shell 探测失败后仍允许 Agent 执行的问题。
  Fixed non-cancellable SSH file transfers and Agent execution continuing after automatic shell detection failed.
- 修复 Mihomo 运行时选择错误无法清晰反馈到设置界面的问题。
  Fixed Mihomo runtime selection errors not being surfaced clearly in Settings.

## [0.5.0] - 2026-08-17

### Added / 新增

- 新增基于 MITRE ATT&CK 的任务树、离线目录、Technique/Tactic 上下文、限制服务、工具目录和任务步骤管理。
  Added an offline MITRE ATT&CK task tree with Technique/Tactic context, restrictions, a tool catalog, and task-step management.
- 新增工作流与知识提炼中心，可在任务树中运行工作流，或从文档和对话生成 Restrictions、Skills 与 Workflows 候选。
  Added task-tree workflows and a knowledge refinery for turning documents and conversations into reviewed Restriction, Skill, and Workflow candidates.
- 新增分支级历史分页与 JSONL 历史仓储，支持长对话分层加载、子 Agent 懒加载和历史迁移。
  Added branch-scoped paginated history and JSONL storage with layered loading, lazy subagent details, and migration support.
- 新增 Agent Instructions、Tool Catalog、Workflow 和 Refinery 工作区，并补齐中英文界面。
  Added Agent Instructions, Tool Catalog, Workflow, and Refinery workspaces with English and Simplified Chinese UI coverage.

### Changed / 变更

- Scope 改为软提示：白名单和黑名单用于上下文与优先级提示，不再单独阻断任务聚焦或执行；授权声明由应用统一注入。
  Scope is now advisory: whitelist and blacklist modes provide context and prioritization without independently blocking task focus or execution; authorization is declared by the application.
- 用户自定义 Restrictions、Skills、Tools 和 Workflows 存放在 Hexestra 用户目录，不再混入内置资源；内置 ATT&CK 目录固定为 Enterprise v19.1。
  User Restrictions, Skills, Tools, and Workflows live in the Hexestra user directory instead of bundled resources; the built-in ATT&CK catalog is pinned to Enterprise v19.1.
- Claude Agent SDK 适配为持续 Streaming Input，会话内复用 Query；Shell `auto` 模式在输出空闲后可正常结束命令。
  Adapted the Claude Agent SDK to persistent Streaming Input with per-conversation Query reuse; Shell `auto` mode now completes commands after output becomes idle.

### Fixed / 修复

- 修复长对话首屏渲染卡顿、任务重复聚焦、已启动 Step 更新失败、Finding 详情不刷新和提炼调试信息不可见等问题。
  Fixed long-conversation first-render stalls, repeated task focusing, updates to started Steps, stale Finding details, and missing refinery diagnostics.

## [0.4.0] - 2026-08-12

### Added / 新增

- 新增项目级 Mihomo 多跳出口代理、safeStorage 加密节点库、可视化链编辑器、状态栏与 Agent 编排工具；v1.19.29 为已测试推荐版本而非版本限制，代理故障时保持 fail-closed。
  Added project-scoped Mihomo multi-hop egress, a safeStorage-encrypted node vault, visual chain editor, status bar, and Agent orchestration tools. v1.19.29 is tested and recommended rather than enforced, while proxy failures remain fail-closed.
- Browser、Traffic/Replay、SSH、WebShell 与 Local/WSL Terminal 现可共享项目 mixed 入口；不修改系统代理或启用 TUN。
  Browser, Traffic/Replay, SSH, WebShell, and Local/WSL Terminal can now share the project mixed ingress without changing the system proxy or enabling TUN.
- 新增 Claude 命令目录、MCP 服务健康状态，以及 Agent 命令与附件能力协商。
  Added the Claude command catalog, MCP server health status, and capability negotiation for Agent commands and attachments.
- 新增细粒度资产图，将目标、服务、端点与发现关系同步到 NetMap，并支持 Agent 查询项目资产关系。
  Added a fine-grained asset graph that synchronizes targets, services, endpoints, and discovery relationships into NetMap and exposes project asset relationships to the Agent.

### Changed / 变更

- 将节点库与多跳链整合为可调比例工作台；节点库可折叠为状态窄栏，并支持鼠标拖动和键盘调整宽度。
  Consolidated the node library and multi-hop chain editor into a resizable workspace with a collapsible status rail and pointer or keyboard resizing.

### Fixed / 修复

- 修复窄聊天面板中用户消息不换行，以及生成回复时视图不持续跟随最新内容的问题。
  Fixed user messages overflowing narrow chat panels and live responses failing to remain in view while being generated.

## [0.3.0] - 2026-08-09

### Added / 新增

- 新增基于适配器的 WebShell Profile 管理，首批支持 Generic 与 AntSword 兼容的 PHP 适配器。  
  Added adapter-based WebShell profile management with Generic and AntSword-compatible PHP adapters.
- 新增操作系统与 PHP Eval 能力自动探测，以及持久化连接健康状态、验证历史、延迟、失败详情和远程系统信息。  
  Added automatic OS and PHP-eval capability detection, persisted connection health, verification history, latency, failure details, and remote system information.
- 新增 Agent 创建、检查和显式验证 WebShell Profile 的工具，并保留适配器专属配置。  
  Added Agent tools for creating, inspecting, and explicitly verifying WebShell profiles while preserving adapter-specific configuration.

### Changed / 变更

- 重构 Shell Manager Profile 卡片，将 Verify、Edit 和 Delete 操作紧凑地右侧对齐，并改进健康诊断展示。  
  Reworked Shell Manager profile cards with compact, right-aligned Verify, Edit, and Delete actions plus clearer health diagnostics.
- 使用每次请求新生成的不透明 128 位令牌和数字协议字段替代可识别产品的连接器标记。  
  Replaced product-identifying connector markers with fresh opaque 128-bit request tokens and numeric protocol fields.
- 柔化浅色主题配色，并更新公开 README 的截图和文案。  
  Softened the light theme palette and refreshed public README screenshots and copy.

### Fixed / 修复

- 通过仅针对 xterm 显示层规范化换行符，修复中央托管 WebShell 终端的多行输出阶梯错位。  
  Fixed stair-step multiline output in the central managed WebShell terminal by normalizing display-only line endings for xterm.
- 修复受限布局中的 Tab 与聊天区域滚动行为。  
  Fixed tab and chat scrolling behavior in constrained layouts.
- 修复 Profile 编辑和验证失败时持久化健康状态及临时会话未一致清理的问题。  
  Fixed profile edits and failed verifications so durable health and temporary sessions are cleaned up consistently.

## [0.2.1] - 2026-08-08

### Changed / 变更

- 重构整体 UI 配色，采用深石墨色表面、蓝色操作色、青色拓扑强调色，并统一各面板的语义严重等级颜色。  
  Rebuilt the UI color scheme with dark graphite surfaces, blue actions, teal topology accents, and consistent semantic severity colors across all panels.

### Fixed / 修复

- 修复内置 mitmproxy 运行时在 macOS 代码签名和 Windows 安装包签名后受损的问题，使 Traffic Capture 在各平台开箱即用。  
  Bundled mitmproxy runtime now survives macOS code-signing and Windows installer signing so Traffic Capture works out of the box on all platforms.

## [0.2.0] - 2026-08-07

### Added / 新增

- 新增原生 Claude Subagent 跟踪，支持持久化来源、状态、权限来源、实时活动和专属右侧详情视图。  
  Added native Claude Subagent tracking with persisted lineage, status, permission provenance, realtime activity, and a dedicated right-panel detail view.
- Agent 可通过显式工具策略和冒烟测试覆盖访问集成浏览器自动化运行时。  
  Added Agent access to the integrated browser automation runtime with explicit tool policy and smoke coverage.
- 新增系统、深色和浅色外观偏好，并即时同步 Electron、终端、Monaco、NetMap、对话框和应用外壳。  
  Added system, dark, and light appearance preferences with immediate Electron, terminal, Monaco, NetMap, dialog, and application-shell synchronization.
- 新增主题专属 Hexestra 字标、独立应用标记和基于虚构评估数据的公开演示截图。  
  Added theme-specific Hexestra wordmarks, a standalone application mark, and public demo screenshots based on fictional assessment data.
- 新增资产清单操作，可在 NetMap 查看资产、打开浏览器目标、复制地址或 JSON，以及请求 Agent 执行限定范围的重新扫描。  
  Added asset inventory actions for viewing assets in NetMap, opening browser targets, copying addresses or JSON, and requesting scoped Agent rescans.
- CI 新增 Windows x64、Linux x64、macOS Intel 和 macOS Apple Silicon 四平台桌面打包。  
  Added four-platform desktop packaging in CI for Windows x64, Linux x64, macOS Intel, and macOS Apple Silicon.
- 新增打包后免安装使用的 mitmdump 12.2.3 运行时，并固定版本及校验 SHA-256。  
  Added a pinned, SHA-256-verified mitmdump 12.2.3 runtime in packaged builds for zero-install Traffic Capture.

### Changed / 变更

- 优化 NetMap、资产面板、状态栏和 Agent 交互界面。  
  Refined the NetMap, asset panels, status bar, and Agent interaction surfaces.
- 将 Electron 更新至 43.2.0、`@xterm/addon-fit` 更新至 0.11.0、`tailwind-merge` 更新至 3.6.0。  
  Updated Electron to 43.2.0, `@xterm/addon-fit` to 0.11.0, and `tailwind-merge` to 3.6.0.
- 加强平台专属 `node-pty` 预编译验证和启动检查。  
  Strengthened platform-specific `node-pty` prebuild verification and startup checks.
- 将 CI 桌面产物精简为最终可分发的 `.exe`、`.AppImage` 和 `.dmg` 文件。  
  Reduced CI desktop artifacts to final `.exe`, `.AppImage`, and `.dmg` distributables.

### Security / 安全

- 收紧公开源码边界，拒绝生成的 Python 缓存、复制的运行时、凭据、抓包数据、本地工作流状态和未知根目录条目。  
  Tightened the public-source boundary to reject generated Python caches, copied runtimes, credentials, captures, local workflow state, and unknown root entries.

## [0.1.0] - 2026-08-05

### Added / 新增

- 新增面向授权渗透测试的人机共享操作界面。  
  Added a shared human/AI operational surface for authorized penetration testing.
- 集成项目浏览器、终端、Traffic 工作台、Shell Manager、NetMap、任务树、证据、发现、漏洞和报告。  
  Integrated the project browser, terminals, Traffic workbench, Shell Manager, NetMap, task tree, evidence, findings, vulnerabilities, and reports.
- 新增具备权限模式和 Scope 感知操作的 Claude Code 受控执行能力。  
  Added controlled Claude Code execution with permission modes and Scope-aware operations.
- 新增 Windows 原生和 WSL 托管的 Claude Code 运行时支持。  
  Added native Windows and WSL-hosted Claude Code runtime support.
- 新增用于将完成的交互导入 Burp Suite 的认证回环桥接。  
  Added an authenticated loopback bridge for importing completed exchanges into Burp Suite.
- 新增项目本地参与状态和非破坏性对话分支。  
  Added project-local engagement state and non-destructive conversation branching.
