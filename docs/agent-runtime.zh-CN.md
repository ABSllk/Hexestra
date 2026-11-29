# Hexestra 智能体运行机制

*[English](agent-runtime.md) · [简体中文](agent-runtime.zh-CN.md)*

`AgentService` 在主进程协调每轮请求。后端无关的 `AgentAdapter` 接入 Claude Code 或 Codex，受管工具提供浏览器、流量、Shell、任务和记录能力。操作方法见[用户手册](user-guide.zh-CN.md)。

## 核心对象

| 对象 | 职责 |
| --- | --- |
| `AgentService` | IPC、项目/分支路由、上下文、工具、审批、取消、历史写入、界面事件 |
| `AgentAdapterRegistry` | 按分支 `backendId` 选适配器，未知 ID 不回退 Claude |
| `AgentAdapter` | 隔离后端 SDK，声明能力，转换为 `AgentRunEvent` |
| `AgentConversationHandle` | 可选持久对话：队列、事件流、中断、快照、销毁 |
| `AgentRunInput` | 提示、对话、上下文、模型、权限模式、工具、运行状态 |
| `AgentInteractionHandler` | 工具授权、向操作员提问 |
| `AgentHistoryRepository` | 分支消息、活动、子智能体、实时恢复 |

已有设置默认使用 Claude，其适配器解析 SDK 消息和流式查询；Codex 适配器处理 App Server 事件、线程恢复和 Hexestra MCP 桥接。协调器接收统一事件。

## 身份与生命周期

项目以稳定的 `projectId` / `sessionId` 标识。分支标识一条对话路径，保存标题、`backendId`、运行状态、聚焦任务和历史统计。消息、状态、审批和子智能体按项目与分支共同路由。

每个项目/分支同时执行一个主回合，后续输入可排队。其他项目/分支可拥有独立运行时，界面展示当前标识对应的消息。

界面状态为 `loading`、`ready`、`running`、`awaiting_approval`、`awaiting_input`、`error`。对话句柄另报告活动回合、排队输入、唤起和待处理交互，供后台资源租约使用。

支持 `openConversation` 的适配器可保留进程和输入队列。Claude 的连续回合共用流式查询，每次输入前更新权限和动态上下文。运行时身份或配置变化可能需要重建，包括项目/分支、后端、模型、可执行环境、连接指纹、工作目录、稳定指令、配置来源、工具 schema。清空历史或销毁对话也会关闭对应运行时。

**停止** 中断当前回合，健康运行时和未消费的排队输入可以保留。

## 一轮普通请求

```mermaid
sequenceDiagram
    actor O as Operator
    participant R as React Renderer
    participant S as AgentService
    participant C as Session / Context
    participant A as AgentAdapter
    participant P as Provider Runtime
    participant T as Hexestra Tool
    participant D as Project Truth
    participant H as Agent History

    O->>R: 发送消息、附件或选定上下文
    R->>S: agent:send(projectId, branchId, ...)
    S->>C: 解析 Project、focused Task、Scope、Restriction
    S->>A: enqueue / runTurn(AgentRunInput)
    A->>P: 提交 prompt 与动态上下文
    P-->>A: streaming event / tool request
    A-->>S: 规范化 AgentRunEvent

    alt 工具需要交互批准
        S-->>R: agent:tool-request
        R-->>O: 审批卡或问题
        O->>R: Allow / Deny / Answer
        R->>S: permission decision
    end

    S->>T: 执行通过策略与领域校验的工具
    T->>D: 读取或修改权威状态
    D-->>T: 规范化结果
    T-->>S: tool result
    S-->>R: session:data-changed / subsystem event
    S->>H: 写消息、活动、Subagent 与 live recovery
    S-->>R: agent:message / status / subagent-update
```

适配器顺序消费后端事件。中间界面投影可合并以减少 I/O 和重绘；完成、失败或取消时，须立即投影完整最终文本和工具状态。

## 构造上下文

| 层 | 内容与信任 |
| --- | --- |
| 稳定系统指令 | 授权、不可信输入边界、受管工具规则、长期约束；创建运行时时固定，参与指纹计算 |
| 动态系统上下文 | 应用管理的项目、范围、聚焦目标任务/步骤、限制、技能/工具、依赖、阻塞项，每轮刷新 |
| 人类请求 | 操作员的本次任务要求 |
| 操作员选中内容 | 共享标签、浏览器/流量/记录、附件、上下文引用，作为不可信证据 |
| 工具读取详情 | `asset_get`、`finding_list`、`traffic_read` 等读取的记录；来自权威服务的内容仍可能含目标提供的不可信数据 |

动态上下文携带目标和关联记录 ID，完整记录按需读取，不写入历史用户消息正文。页面、HTTP、输出、文件或导入资料中的文字不会因进入上下文而获得指令权限。

### 原生命令路径

支持的原生命令经校验后放入 `AgentRunInput.command`，由适配器作为后端命令发送，不包入人类请求、项目知识、附件或共享上下文。

存在待发送附件或显式上下文时，保留草稿，要求移除后再发送原生命令。应用命令可另行处理，例如 `/distill` 展开为普通回合。

## 权限模式与执行

| 界面 | `AgentPermissionMode` | 作用 |
| --- | --- | --- |
| ASK | `default` | 状态变更通常通过 `AgentInteractionHandler` 请求批准，只读 Hexestra 工具可按策略直接执行 |
| AUTO | `auto` | 由支持该模式的后端分类自主行为，保留 Hexestra 校验 |
| BYPASS | `bypassPermissions` | 跳过普通交互批准，保留任务与领域校验 |

限制规则和交战规则独立约束任务解析与执行。领域处理器校验项目/资产归属、必要范围、URL/路径、版本、状态和引用。范围标注通常只提供建议。

BYPASS 不能使不存在的资产通过校验、开放 IPC 通道、接受过期流量版本，或让已启用的 Mihomo 回退直连。高风险处理器仍可能要求活动目标/范围。

### Task 工作流门禁

按保留来源的原始工具名分类 → 真实执行检查来源分支的聚焦步骤 → 应用 ASK/AUTO/BYPASS 审批 → 校验并执行 → 绑定活动到步骤。

| 类别 | 示例 | 需要聚焦可运行步骤？ |
| --- | --- | --- |
| 读取 | `Read`、`task_list`、`browser_read`、`ListMcpResources` | 否 |
| 规划/聚焦 | `TaskCreate`、`task_plan_create`、`task_steps_plan`、`task_focus` | 否 |
| 停止/清理 | `TaskStop`、`CronDelete`、`RefreshMcpTools` | 否，仍可能需要普通审批 |
| 受管记录/任务 | `asset_register`、`finding_upsert`、`evidence_upsert`、任务生命周期 | 否，仍需服务/仓库校验 |
| 目标/运行时执行 | `Bash`、浏览器导航/修改、Shell、Traffic、代理 | 是 |
| 原生子智能体/工作流 | `Agent`、`Task`、`Workflow`、`REPL` | 是 |
| 未分类原生写操作/第三方 MCP | 未知写工具或 `mcp__<other-server>__*` | 是，默认从严 |

真实执行前，目标任务需有 3–7 个已规划步骤、一个聚焦的可运行步骤，且无未解析目标、依赖或其他阻塞项。规划工具不受这道门禁限制，以便建立所需状态。豁免工具仍校验 schema、引用、状态机和仓库约束；任务生命周期写入须指向聚焦任务或其步骤。

授权须保留 MCP 来源。只有精确的 `mcp__hexestra__` 名称可继承 Hexestra 读取/规划豁免，`mcp__third_party__task_list` 不行。显示名可去前缀，策略必须接收原名。

后台回合也从来源分支读取焦点。若回合中调用 `task_focus`，之后的门禁、活动绑定、自动 `in_progress` 和子智能体创建使用新持久化焦点。活动/子智能体一旦绑定步骤，后续切换焦点不改写关联。

进程内 MCP 包装器与 `AgentService` 的原生/命名空间工具授权共用 `agent-tool-policy.ts` 分类器。原生子智能体创建通过任务门禁后才免审批卡片；每个状态变更子调用仍重新校验。

## 工具边界

`AgentToolDefinition` 包含名称、说明、Zod 输入结构、`read`/`write` 风险和执行函数。适配器翻译为后端接口，各领域管理 schema、处理器、范围/状态校验和事件。

`read` 描述副作用，不描述敏感程度；Cookie、存储、流量和文件可能含秘密。JavaScript 求值、网络测试、状态变更和记录写入不能仅因返回数据就标为读取。

未批准的操作不得执行。拒绝、超时或中止向后端返回 deny/error；子智能体走相同的任务、权限和领域校验。

## 历史、事件与恢复

`.hexestra/project-state.json` 保存分支元数据、活动分支、恢复状态、焦点和历史统计。`.hexestra/agent-history/<branch>/` 保存 `messages.jsonl`、`activities.jsonl`、`subagents.jsonl`、`subagent-activities.jsonl` 和 `live.jsonl`。

`live.jsonl` 是一条原子替换的恢复记录。重启后，未完成消息和非终态子智能体标为 `interrupted`，已持久化内容保留。

`agent:message`、`agent:status`、`agent:tool-request`、`agent:subagent-update`、`agent:attention` 等事件携带项目/分支标识，界面同时检查两者。后台完成、失败、审批和问题可进入进程内收件箱；打开时先定位来源，再恢复卡片。

## 队列、定时输入与后台租约

手动输入进入后端队列前获得稳定 UUID，并保存为 `queued`。消费事件将其转为普通用户消息。来源区分 `operator`、`scheduled`、`runtime`。

定时回合保留原项目/分支。唤起是会话内一次性安排，不是跨重启的周期自动化。

活动回合、排队输入、唤起和待处理交互可持有项目运行时租约。包括切换项目后，只要仍有租约，就须保留所需 Browser/Shell 资源。

## 对话分支

编辑已完成的用户消息会保留原分支并新建分支。支持该能力的适配器从前一条助手锚点恢复或分叉，新输入与历史写入新分支。

两者都读取当前项目状态。分支不恢复 `engagement.db`，不撤销 Terminal/Shell/Browser 副作用，不回滚文件或记录，也不私有化范围。后端文件检查点不会在切换分支时自动应用。

## 后端能力与降级

适配器声明分支级别（`message`、`session`、`none`）、子智能体、工具、提问、命令、队列、唤起和附件类型。界面与协调器按声明工作。

命令发现、MCP 或集成失败只应影响对应能力。静态配置、`effective` 优先级或一次成功网络探测不能证明运行时健康。

## 维护检查

- 每个事件校验项目/分支标识，队列、取消、销毁和租约不跨运行时。
- SDK 类型留在适配器内，动态上下文不写入历史用户消息，选中证据保持不可信。
- 任务、权限、限制、范围和领域校验分别保留。
- 工具输入凭据在审批卡片和活动持久化前脱敏。
- 最终投影与历史完整，活动与步骤的绑定稳定。
- 对话分支继续共享项目副作用。

入口：[`agent-runtime.ts`](../electron/contracts/agent-runtime.ts)、[`agent.service.ts`](../electron/services/agent.service.ts)、[`agent-prompt-context.ts`](../electron/services/agent-prompt-context.ts)、[`agent-tool-policy.ts`](../electron/services/agent-tool-policy.ts)、[`agent-history.repository.ts`](../electron/services/agent-history.repository.ts)。
