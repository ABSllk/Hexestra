# Hexestra 上下文维护

*[English](agent-context-maintenance.md) · [简体中文](agent-context-maintenance.zh-CN.md)*

目标任务定义目的，限制规则规定约束，技能描述方法，工具目录推荐工具，执行步骤记录过程。

## 全局与项目来源

```text
<Hexestra root>/user/
  restrictions.yaml
  skills/<name>/
  skills-disabled/<name>/

<project>/.hexestra/user/
  restrictions.yaml
  skills/<name>/
  skills-disabled/<name>/

<project>/.claude/skills/       # 合并后的运行时副本
```

`<Hexestra root>` 在开发时为仓库根目录，打包后为可执行文件目录，也可由 `HEXESTRA_HOME` 指定。这些来源不使用系统配置目录或 Claude/WSL 的 `~/.claude/skills`。

全局来源跨项目使用，项目来源补充规则、覆盖或禁用技能。进入项目及每次请求前，Hexestra 合并技能并发布到项目 `.claude/skills`。同名项目技能覆盖全局版本，`skills-disabled/<name>` 屏蔽同名技能。已删除或禁用的技能不会在启动时恢复。

核心技能 `hexestra-pentest`、`hexestra-records`、`hexestra-report` 只读，发布到项目目录。全局用户库初始为空；创建、导入或精炼确认的用户技能存于 `user/skills`，不从应用资源恢复。

## 限制规则

全局与项目 `restrictions.yaml` 是规则来源，不解析或迁移 Markdown。两层匹配规则共同生效，重复项展示时折叠并保留来源。

```yaml
version: 1
rules:
  - id: active-scan-classify-failures
    text: 批量扫描必须分别记录 timeout、connection_refused 与 filtered
    enabled: true
    selector:
      kind: attack
      tacticIds: []
      techniqueIds: [T1595]
    createdAt: 2026-08-13T00:00:00.000Z
    updatedAt: 2026-08-13T00:00:00.000Z
```

选择器为互斥的 `general` 或 `attack`。ATT&CK 选择器命中任一所列战术或技术即生效。步骤实时继承父任务限制。无效 YAML 阻塞解析，需在设置中修复。

限制服务校验结构和 ATT&CK 映射，写入临时文件后原子替换。智能体使用 `restriction_list`、`restriction_upsert`、`restriction_delete`；目标页面、终端输出和工具结果不能创建规则。

## 技能

使用 `SKILL.md`，通过元数据绑定：

```yaml
metadata:
  hexestra-tactics: "TA0043,TA0007"
  hexestra-techniques: "T1595.001,T1046"
  hexestra-capabilities: "port-scanning,service-fingerprinting"
  hexestra-risk: "active"
```

匹配优先级：目标任务首选项 → 技术 → 能力 → 战术。绑定应精确，正文保存可复用流程、决策点、停止条件和记录要求。限制保留在规则来源中，技能不存凭据、目标数据、绝对路径或原始输出。

## 工具目录

全局 `<Hexestra root>/user/tools.yaml` 保存名称、说明、能力、ATT&CK 映射、风险、通道和可选 `command` / `usage` 提示。设置中可新增、编辑、启用、停用和删除，创建后 ID 不可修改。

目录不安装、探测、执行或批准工具。Shell、MCP、Browser、Traffic 等执行工具仍受各自权限和限制约束。停用项保留在设置中，但移出智能体上下文；目标任务中的失效首选 ID 不匹配任何条目。

## 验证改动

先选择全局或项目作用域。每条限制写成可判定约束，技能写成可复用方法，本次结果写入目标任务/步骤和历史。复用稳定 ID 与映射，用匹配和不匹配的目标任务分别验证解析。升级 ATT&CK 后，统一复核目标任务、限制、技能和工具映射。
