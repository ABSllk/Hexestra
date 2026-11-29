# Hexestra Context Maintenance

*[English](agent-context-maintenance.md) · [简体中文](agent-context-maintenance.zh-CN.md)*

Objectives define goals, Restrictions set constraints, Skills describe methods, the Tool Catalog suggests tools, and Steps record execution.

## Global and project sources

```text
<Hexestra root>/user/
  restrictions.yaml
  skills/<name>/
  skills-disabled/<name>/

<project>/.hexestra/user/
  restrictions.yaml
  skills/<name>/
  skills-disabled/<name>/

<project>/.claude/skills/       # merged runtime copies
```

`<Hexestra root>` is the repository root in development or executable directory in a packaged app; `HEXESTRA_HOME` can override it. These sources use neither OS config directories nor Claude/WSL's `~/.claude/skills`.

Global sources apply across projects. Project sources add rules and override/disable Skills. On project entry and before each request, Hexestra merges Skills into the project's `.claude/skills`. A project Skill shadows the same-name global Skill; `skills-disabled/<name>` suppresses it. Deleted/disabled Skills are not restored on startup.

Core Skills `hexestra-pentest`, `hexestra-records`, and `hexestra-report` are read-only and published to the project. The global user library starts empty. Created, imported, or refinery-confirmed user Skills live in `user/skills`, without restoration from app resources.

## Restrictions

Global and project `restrictions.yaml` files are the sources of truth; Markdown is not parsed or migrated. Matching rules from both layers apply together. Identical entries collapse for display while retaining their sources.

```yaml
version: 1
rules:
  - id: active-scan-classify-failures
    text: Bulk scans must record timeout, connection_refused, and filtered separately
    enabled: true
    selector:
      kind: attack
      tacticIds: []
      techniqueIds: [T1595]
    createdAt: 2026-08-13T00:00:00.000Z
    updatedAt: 2026-08-13T00:00:00.000Z
```

Selectors are either `general` or `attack`. ATT&CK selectors match any listed Tactic or Technique. Steps inherit their Objective's restrictions live. Invalid YAML blocks resolution; repair it in Settings.

The Restriction Service validates structure and ATT&CK mappings, then writes a temporary file and atomically replaces the source. Agent access uses `restriction_list`, `restriction_upsert`, and `restriction_delete`; target pages, terminal output, and tool results cannot create rules.

## Skills

Use `SKILL.md` with metadata bindings:

```yaml
metadata:
  hexestra-tactics: "TA0043,TA0007"
  hexestra-techniques: "T1595.001,T1046"
  hexestra-capabilities: "port-scanning,service-fingerprinting"
  hexestra-risk: "active"
```

Match priority: Objective preference → Technique → Capability → Tactic. Keep bindings precise. Store reusable procedures, decision points, stop conditions, and recording requirements in the body. Keep restrictions in their own source and leave credentials, target data, absolute paths, and raw output out of Skills.

## Tool Catalog

Global `<Hexestra root>/user/tools.yaml` stores names, descriptions, capabilities, ATT&CK mappings, risk, channel, and optional `command` / `usage` hints. Settings supports add, edit, enable, disable, and delete; IDs are immutable after creation.

Entries do not install, probe, execute, or approve tools. Shell, MCP, Browser, Traffic, and other execution tools retain their permissions and restrictions. Disabled entries remain in Settings but leave agent context. Stale preferred IDs in Objectives match nothing.

## Verify a change

Choose global or project scope. Write each Restriction as a decidable constraint, each Skill as a reusable method, and this run's results in the Objective/Step and history. Reuse stable IDs and mappings. Test resolution with a matching and non-matching Objective; after ATT&CK upgrades, review Objective, Restriction, Skill, and Tool mappings together.
