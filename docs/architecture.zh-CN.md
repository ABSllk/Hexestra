# Hexestra 架构

*[English](architecture.md) · [简体中文](architecture.zh-CN.md)*

Hexestra 是 Electron 应用。React 处理工作台交互，主进程管理文件、数据库、进程、网络、凭据和智能体运行时，预加载层通过 IPC 白名单连接两者。每个项目保存在一个文件夹中。

操作方法见[用户手册](user-guide.zh-CN.md)，记录关系见[领域模型](domain-model.zh-CN.md)。

## 总体结构

```mermaid
flowchart LR
    R["React Renderer<br/>界面与 Zustand 投影"]
    P["Preload Bridge<br/>显式 IPC 白名单"]
    M["Electron Main Process<br/>服务、校验与生命周期"]
    D["文件夹项目<br/>Markdown · JSON · SQLite · JSONL"]
    X["外部运行时<br/>Claude Code · Codex · mitmdump · Mihomo · Shell"]
    B["受管 Browser<br/>WebContentsView · 项目 Session"]

    R -->|invoke / send| P
    P -->|受限 IPC| M
    M -->|事件与规范化结果| P
    P -->|订阅回调| R
    M <--> D
    M <--> X
    M <--> B
```

### 进程边界

| 组件 | 职责 | 边界 |
| --- | --- | --- |
| React 渲染进程 | 布局、草稿、交互状态、Zustand 投影 | 不导入 Node/高权限 Electron API，不直接写数据库，不持有凭据、PTY、SSH socket、浏览器 `webContents` 或 SDK 对象 |
| 预加载层 | `window.hexestra`：`invoke`、`on`、`once`、`send` | 检查 `INVOKE_CHANNELS` / `EVENT_CHANNELS`，不处理业务逻辑，不开放任意 Electron API |
| 主进程 | 项目标识、校验、持久化、实时资源、智能体协调、事件 | 校验调用、返回规范化结果，不向渲染进程传递 SDK 私有对象或敏感配置 |

入口：[`main.ts`](../electron/main.ts)、[`preload.ts`](../electron/preload.ts)、[`AppShell.tsx`](../src/components/layout/AppShell.tsx)。

## 主要子系统

| 子系统 | 权威职责 | 代表性入口 |
| --- | --- | --- |
| 项目与 Session | 打开文件夹、稳定项目 ID、Recent 引用、项目元数据、文件与任务投影 | [`session.service.ts`](../electron/services/session.service.ts)、[`project-registry.ts`](../electron/services/project-registry.ts) |
| 项目工作区状态 | 对话分支元数据、偏好、可恢复 tab、Traffic/Proxy/Shell 配置的规范化与迁移 | [`project-state.ts`](../electron/services/project-state.ts) |
| 资产图与记录 | Asset、关系、Evidence、Finding、Vulnerability、Report 及 NetMap 布局 | [`asset-graph.repository.ts`](../electron/services/asset-graph.repository.ts) |
| Agent | 后端适配、上下文构造、工具权限、队列、事件、历史与对话分支 | [`agent.service.ts`](../electron/services/agent.service.ts)、[`agent-runtime.ts`](../electron/contracts/agent-runtime.ts) |
| Browser | 项目隔离的 Electron Session、`WebContentsView`、Playwright/CDP 自动化 | [`browser.service.ts`](../electron/services/browser.service.ts) |
| Traffic | mitmdump 生命周期、Flow、拦截、Replay、项目 CA 与可选 Burp 镜像 | [`traffic.service.ts`](../electron/services/traffic.service.ts) |
| Terminal 与 Shell | 本地 PTY、WSL、SSH、WebShell、反向连接、租约和审计 | [`terminal.service.ts`](../electron/services/terminal.service.ts)、[`shell.service.ts`](../electron/services/shell.service.ts) |
| 出口代理 | Mihomo 节点保险库、链配置、运行时和 fail-closed 路由投影 | [`egress-proxy.service.ts`](../electron/services/egress-proxy.service.ts) |
| Workflow 与用户能力 | Workflow、Restriction、Skill、Tool Catalog 和 Knowledge Refinery | [`workflow.service.ts`](../electron/services/workflow.service.ts)、[`knowledge-refinery.service.ts`](../electron/services/knowledge-refinery.service.ts) |

Zustand store 加载和筛选视图投影。写入先通过 IPC 在主进程完成，再由渲染进程重载受影响数据。

## 文件夹项目与持久化

选中的文件夹是项目根目录，`.hexestra/project.json` 保存稳定 ID。最近项目列表保存路径，移除条目会保留项目文件。

```text
<project>/
├── ptt.md                         # 可读、可编辑的 PTT 任务树
├── targets.md                     # Host/Target 的可读投影
├── targets/                       # 项目初始化时保留的可读目录
├── .claude/skills/                # 为当前项目释放的 Agent Skill 运行时副本
└── .hexestra/
    ├── project.json               # 项目身份、Scope 与摘要计数
    ├── project-state.json         # 对话分支元数据、偏好与工作区恢复信息
    ├── engagement.db              # Asset Graph 与受管安全记录
    ├── agent-history/             # 分支消息、活动与 Subagent JSONL 历史
    ├── traffic/                   # Traffic Flow 的可读权威记录与可重建索引
    ├── replay/                    # Repeater Session 与尝试
    ├── shell/                     # Shell 审计及相关索引
    └── user/                      # 项目级 Restriction 与 Skill 来源
```

任务写入使用共享的 `ptt.md` 解析与校验器。`project-state.json` 保存分支元数据等轻量恢复信息，完整历史位于 `agent-history/`。它不保存数据库记录、终端输出、浏览器页面或凭据。Traffic、Replay、Shell 分别管理自己的记录生命周期。

应用设置、最近项目引用和加密凭据位于项目外的 Electron `userData` 或 Hexestra 用户目录。项目 JSON 保存引用或公开配置，不保存 Mihomo 密钥、SSH 私钥或 socket。

## 数据流

### 打开项目

1. 渲染进程调用 `project:open-folder`、`project:create-folder` 或 `project:open-recent`。
2. 主进程读取或初始化项目标识，校验 ID 与路径的对应关系。
3. Session 创建缺失标准文件，打开 SQLite 和智能体历史，协调计数。
4. 渲染进程并行加载目标、网络图、任务、记录、文件和工作区状态。每个结果更新视图前重新检查 `sessionId`。

### 保存记录

1. 渲染进程调用 `findings:upsert`，或智能体调用对应受管工具。
2. 主进程校验记录及引用，写入 `engagement.db`。
3. 发布带 `sessionId` 和受影响标记的 `session:data-changed`。
4. 渲染进程重载发现记录，以及受影响的计数或图视图。

事件指出哪些投影已失效，渲染进程通过共享读取路径重载，不自行拼接数据库变更。

### 使用实时资源

主进程管理 Browser、Traffic、Terminal、Shell、Agent、Mihomo 的归属、状态、版本、租约和清理。关闭视图不一定销毁资源。后台智能体租约会在切换项目后保留所需的 Browser/Shell 资源。

## 控制边界

| 机制 | 检查内容与局限 |
| --- | --- |
| 预加载白名单 | 开放的 IPC 通道；主进程仍须校验参数、归属和状态 |
| 范围（Scope） | 为资产、目标、浏览器和智能体标注 `included`、`unlisted`、`excluded` 等状态，通常是建议 |
| 任务门禁 | 智能体真实执行前需聚焦可运行步骤；豁免项见[运行时策略](agent-runtime.zh-CN.md#task-工作流门禁) |
| ASK/AUTO/BYPASS | 工具审批方式，不能替代授权或领域校验 |
| 限制规则/交战规则 | 参与任务解析和执行路径的约束 |
| 领域校验 | 项目归属、版本、状态、必要范围、路径、URL、引用 |
| 失败关闭路由 | 已启用代理链失效时阻断受控出口，仅覆盖受管路径 |

判断操作能否执行，须追踪对应处理器和领域服务。

## 定位问题

沿 [`preload.ts`](../electron/preload.ts) 中的 IPC → `electron/services/` 处理器 → `electron/contracts/` 与 `src/types/` 契约 → `src/stores/` 状态 → `src/components/` 交互查找，再在 `test/` 搜索通道、契约或服务名。

- 界面不刷新时，先查权威写入和失效事件；界面正确也不代表已持久化。
- 应用异步结果前，核对项目和分支标识。
- 切换分支改变对话和恢复状态，不回滚项目记录或文件。
- 终端、浏览器和工具输出是不可信证据，资产图变更需显式登记。
- 可选集成失败只应影响依赖它的能力。

[领域模型](domain-model.zh-CN.md) · [智能体运行机制](agent-runtime.zh-CN.md) · [贡献指南](../CONTRIBUTING.md)
