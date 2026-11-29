# Hexestra 领域模型

*[English](domain-model.md) · [简体中文](domain-model.zh-CN.md)*

文件夹项目拥有范围、资产、任务和安全记录，浏览器、终端、对话和标签使用这份共享状态。下文类型名与实现一致，存储位置见[架构](architecture.zh-CN.md)。

## 关系总览

```mermaid
flowchart TD
    P["Project"] --> S["Scope<br/>项目级提示策略"]
    P --> G["Asset Graph"]
    P --> T["PTT Task Tree"]
    P --> R["Managed Records"]
    P --> C["Conversation Branches"]

    G --> A["Asset"]
    G --> E["Typed Relation"]
    E --> A

    T --> O["Objective<br/>绑定一个 ATT&CK Technique"]
    O --> ST["Execution Step"]
    O -->|"目标引用"| A

    R --> EV["Evidence<br/>必须关联 Asset"]
    R --> F["Finding<br/>可选关联 Asset"]
    R --> V["Vulnerability<br/>必须关联 Asset"]
    R --> RP["Report"]

    F <-->|"多对多"| EV
    V <-->|"多对多"| F
    V <-->|"多对多"| EV
    RP -.->|"引用列表"| F
    RP -.->|"引用列表"| V

    C -.->|"聚焦或选取上下文"| O
    C -.->|"引用，不拥有"| R
```

虚线表示引用或上下文。分叉对话后，项目资产、任务、记录和文件仍保持当前版本。

## 项目（Project）

`.hexestra/project.json` 保存稳定项目 ID。IPC 中的 `sessionId` 和 `projectId` 都标识该文件夹项目。

项目拥有名称、状态、行动安全/自主偏好、Scope、资产图、NetMap 布局、受管记录、`ptt.md`、对话与历史、工作区恢复信息、Traffic/Proxy/Shell 配置及可读文件。最近项目条目是路径引用，移除后文件夹保留。

## 范围（Scope）

| 模式 | 匹配规则 | 标注 |
| --- | --- | --- |
| `whitelist` | `allowRules` | 命中为 `authorized` / `included`，其余为 `unlisted` |
| `blacklist` | `excludeRules` | 命中为 `excluded`，其余为 `neutral` |

规则匹配域名、URL 主机、IPv4/IPv6 和 CIDR。`belongs_to` 可将父级标注传给子级，其他关系不传播。

标注在读取时计算，与操作状态独立。修改 Scope 不删除资产，也不把 `scanned` 改为 `excluded`。标为 OUT 的对象通常仍可访问。阻断由权限、限制规则、交战规则、工具/Shell 校验和失败关闭路由负责。

## 资产图

### 资产

资产具有稳定身份：

| 类别 | 用途与身份示例 |
| --- | --- |
| `local` | 本机操作员的上下文/路径锚点，例如 `local-operator` |
| `host` | 规范化 IPv4/IPv6 Host |
| `domain`、`subnet` | DNS 名称与网络范围 |
| `port`、`service` | Host 下的网络端口与服务；Port 身份包含 Host、协议与端口号 |
| `webapp`、`api` | Web Application 与 API 根 |
| `endpoint`、`parameter` | API method/path template 与输入位置/名称 |
| `certificate`、`identity` | 证书指纹和身份主体 |

主机使用规范化地址，多数其他类型通过确定性语义键合并发现。重复登记更新同一身份的属性。操作状态独立取值为 `untested`、`in_progress`、`scanned`、`vulnerable` 或 `compromised`。

### 关系

基础关系为 `belongs_to`、`resolves_to`、`connected_to`、`attack_path`。`semantic` 指定严格子类型，如 `subdomain_of`、`port_of`、`service_of`、`endpoint_of`、`dns_resolves`、`served_by`、`attack_step`。工具名、命令和发现过程应放入证据或扫描历史。

### 目标（Target）与 NetMap

`targets:list` 从主机及端口/服务记录生成面向主机的目标视图。NetMap 从同一资产图生成三种视图：

- `network`：网段 → 主机 → 端口 → 服务。
- `domain`：域名 → Web 应用/API → 共享主机。
- `application`：Web 应用/API → 端点 → 参数。

每种视图独立保存平移、缩放和手动位置。虚拟聚合节点只用于展示，不能存为资产或位置键。选中节点只设置导航和当前目标上下文，不启动扫描或修改记录。

### 登记发现

终端、浏览器、流量、外部工具和智能体输出仍是不可信数据。将有价值的原始结果存为证据，解释后用 `asset_register` 登记确认的资产，再用 `asset_get` 核对身份和关系，之后继续。

登记可写入资产、端点、关系、扫描运行和重要变更，但不自动创建证据。

## 渗透测试任务树（PTT）

`ptt.md` 保存任务树。输入按内置 MITRE ATT&CK Enterprise 目录校验，不实时从网络同步。

```text
ATT&CK Tactic
└── ATT&CK Technique
    └── Objective（Agent Task）
        └── Execution Step
```

**目标任务（Objective）** 定义可验证目标，绑定一个有效技术及 `primaryTacticId`，拥有成功条件和执行上下文，可引用资产、能力、首选工具/技能及依赖任务。跨技术工作拆成多个目标任务，再声明依赖。

**执行步骤（Execution Step）** 保存顺序、状态、结果摘要、受阻原因和验收项。ATT&CK、目标、限制、技能和工具由父任务解析，不重复保存。

每个分支可保存 `focusedTaskId`，影响下一轮上下文和活动归属；任务仍由项目共享。

## 记录

| 记录 | 内容与关联 | 生命周期 |
| --- | --- | --- |
| 证据（Evidence） | 来自命名命令/工具的可追溯原始材料；必须关联资产，可含 `sourceAssetId`，可关联多个发现/漏洞 | 保存观察，解释放入发现记录 |
| 发现（Finding） | 项目知识；可选资产，可关联多个证据；类型为 `observation`、`lead`、`hypothesis`、`behavior`、`access`、`note` | 有可信度，状态为 `active` / `used` / `archived`，无严重度 |
| 漏洞（Vulnerability） | 已复现或等价验证的弱点；必须关联资产，可关联发现/证据；含严重度、说明、影响、修复及可选 CVE/CWE/CVSS | `confirmed` / `remediation` / `resolved` / `accepted` |
| 报告（Report） | 汇总结论，以 ID 列表引用发现/漏洞 | `draft` / `final` |

未验证弱点保留为发现。漏洞在 `resolved` 前计入资产 `vulnCount`，发现不增加该计数。

删除记录会清理报告等记录中的失效引用，不递归删除支持材料。关联漏洞的 `final` 报告须为每个漏洞提供可执行的编号复现步骤和可观察结果。正式报告通过受管写入路径保存并接受主进程完整性校验，界面预览不等于已保存。

## 维护模型

同步核对持久化 schema/repository、主进程契约/IPC、渲染进程类型/store/组件，以及智能体工具 schema/handler。迁移保留稳定 ID 和关联，维持单一权威写入路径，通过 `session:data-changed` 刷新受影响投影，并保持工具回读和风险分类一致。范围与操作状态保持独立，分支只引用项目记录。

入口：[`asset-graph.repository.ts`](../electron/services/asset-graph.repository.ts)、[`tasks.ts`](../electron/contracts/tasks.ts)、[`asset.ts`](../src/types/asset.ts)、[`asm.ts`](../src/types/asm.ts)、[`netmap.ts`](../src/types/netmap.ts)。
