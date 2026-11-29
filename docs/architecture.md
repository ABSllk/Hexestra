# Hexestra Architecture

*[English](architecture.md) · [简体中文](architecture.zh-CN.md)*

Hexestra is an Electron app. React handles workbench interaction; the main process owns files, databases, processes, networking, credentials, and the agent runtime. Preload connects them through an IPC allowlist. Each project persists in a folder.

For operation, read the [user guide](user-guide.md); for record relationships, read the [domain model](domain-model.md).

## Overall structure

```mermaid
flowchart LR
    R["React Renderer<br/>UI and Zustand projections"]
    P["Preload Bridge<br/>explicit IPC allowlist"]
    M["Electron Main Process<br/>services, validation, lifecycle"]
    D["Folder project<br/>Markdown · JSON · SQLite · JSONL"]
    X["External runtimes<br/>Claude Code · Codex · mitmdump · Mihomo · Shell"]
    B["Managed Browser<br/>WebContentsView · project Session"]

    R -->|invoke / send| P
    P -->|restricted IPC| M
    M -->|events and normalized results| P
    P -->|subscription callbacks| R
    M <--> D
    M <--> X
    M <--> B
```

### Process boundaries

| Component | Owns | Boundary |
| --- | --- | --- |
| React renderer | Layout, drafts, interaction state, Zustand projections | No Node/high-privilege Electron imports, direct database writes, credentials, PTYs, SSH sockets, browser `webContents`, or SDK objects |
| Preload | `window.hexestra`: `invoke`, `on`, `once`, `send` | Checks `INVOKE_CHANNELS` / `EVENT_CHANNELS`; holds no business logic or arbitrary Electron API access |
| Main process | Project identity, validation, persistence, live resources, agent coordination, events | Validates calls and returns normalized results; keeps SDK-private objects and sensitive config out of the renderer |

Entry points: [`main.ts`](../electron/main.ts), [`preload.ts`](../electron/preload.ts), [`AppShell.tsx`](../src/components/layout/AppShell.tsx).

## Main subsystems

| Subsystem | Authoritative responsibility | Representative entry point |
| --- | --- | --- |
| Project & Session | Open folder, stable project ID, Recent references, project metadata, file and task projections | [`session.service.ts`](../electron/services/session.service.ts), [`project-registry.ts`](../electron/services/project-registry.ts) |
| Project workspace state | Conversation-branch metadata, preferences, restorable tabs, normalization/migration of Traffic/Proxy/Shell config | [`project-state.ts`](../electron/services/project-state.ts) |
| Asset graph & records | Assets, relationships, Evidence, Finding, Vulnerability, Report, and NetMap layout | [`asset-graph.repository.ts`](../electron/services/asset-graph.repository.ts) |
| Agent | Backend adaptation, context construction, tool permissions, queues, events, history, and conversation branching | [`agent.service.ts`](../electron/services/agent.service.ts), [`agent-runtime.ts`](../electron/contracts/agent-runtime.ts) |
| Browser | Project-isolated Electron Session, `WebContentsView`, Playwright/CDP automation | [`browser.service.ts`](../electron/services/browser.service.ts) |
| Traffic | mitmdump lifecycle, Flows, interception, Replay, project CA, and optional Burp mirroring | [`traffic.service.ts`](../electron/services/traffic.service.ts) |
| Terminal & Shell | Local PTY, WSL, SSH, WebShell, reverse connections, leases, and auditing | [`terminal.service.ts`](../electron/services/terminal.service.ts), [`shell.service.ts`](../electron/services/shell.service.ts) |
| Egress proxy | Mihomo node vault, chain config, runtime, and fail-closed routing projection | [`egress-proxy.service.ts`](../electron/services/egress-proxy.service.ts) |
| Workflow & user capabilities | Workflow, Restriction, Skill, Tool Catalog, and Knowledge Refinery | [`workflow.service.ts`](../electron/services/workflow.service.ts), [`knowledge-refinery.service.ts`](../electron/services/knowledge-refinery.service.ts) |

Zustand stores load and filter view projections. Writes complete in the main process over IPC; the renderer then reloads affected data.

## Folder projects and persistence

The selected folder is the project root. `.hexestra/project.json` holds its stable ID. Recent entries hold paths; removing one leaves project files intact.

```text
<project>/
├── ptt.md                         # Readable, editable PTT task tree
├── targets.md                     # Readable projection of Hosts/Targets
├── targets/                       # Readable directory preserved at project init
├── .claude/skills/                # Runtime copies of Agent Skills released for this project
└── .hexestra/
    ├── project.json               # Project identity, Scope, and summary counts
    ├── project-state.json         # Conversation-branch metadata, preferences, workspace recovery
    ├── engagement.db              # Asset graph and managed security records
    ├── agent-history/             # Per-branch message, activity, and Subagent JSONL history
    ├── traffic/                   # Authoritative readable Traffic flows and rebuildable index
    ├── replay/                    # Repeater sessions and attempts
    ├── shell/                     # Shell audit and related indexes
    └── user/                      # Project-level Restriction and Skill sources
```

Task writes use the shared `ptt.md` parser and validator. `project-state.json` stores lightweight recovery data, including branch metadata; full history lives in `agent-history/`. It does not store database records, terminal output, browser pages, or credentials. Traffic, Replay, and Shell own their record lifecycles.

App settings, Recent references, and encrypted credentials live outside individual projects, in Electron `userData` or the Hexestra user directory. Project JSON stores references/public config, not Mihomo secrets, SSH private keys, or sockets.

## Data flows

### Opening a project

1. The renderer calls `project:open-folder`, `project:create-folder`, or `project:open-recent`.
2. The main process reads/initializes project identity and verifies the ID/path mapping.
3. Session creates missing standard files, opens SQLite and Agent History, and reconciles counts.
4. The renderer loads Targets, NetMap, Tasks, Records, Files, and workspace state in parallel. Each result rechecks `sessionId` before updating the view.

### Saving a record

1. The renderer calls `findings:upsert`, or the agent calls its managed tool.
2. The main process validates the record and references, then writes `engagement.db`.
3. It emits `session:data-changed` with `sessionId` and affected flags.
4. The renderer reloads Findings and any affected counts or graph views.

Events identify stale projections. The renderer reloads them through the shared read path instead of assembling database deltas.

### Using live resources

The main process maintains Browser, Traffic, Terminal, Shell, Agent, and Mihomo ownership, states, revisions, leases, and cleanup. Closing a view need not destroy a resource. Background Agent leases keep required Browser/Shell resources alive across project switches.

## Control boundaries

| Mechanism | Check and limit |
| --- | --- |
| Preload allowlist | Exposed IPC channels; main-process argument, ownership, and state checks still apply |
| Scope | Asset/Target/Browser/Agent annotations such as `included`, `unlisted`, `excluded`; generally advisory |
| Task gate | A runnable focused Step for real agent execution; [runtime policy](agent-runtime.md#task-workflow-gate) defines exemptions |
| ASK/AUTO/BYPASS | Tool-approval behavior; does not replace authorization or domain validation |
| Restrictions / Rules of Engagement | Constraints used by task resolution and the execution path |
| Domain validation | Project ownership, revisions, states, required Scope, paths, URLs, references |
| Fail-closed routing | Blocks controlled egress when an enabled proxy chain fails; covers only managed paths |

Trace the handler and domain service to determine whether an operation can run.

## Locating a problem

Follow IPC in [`preload.ts`](../electron/preload.ts) → handler in `electron/services/` → contracts in `electron/contracts/` and `src/types/` → store in `src/stores/` → interaction in `src/components/`. Search `test/` for the channel, contract, or service.

- For stale UI, check the authoritative write and invalidation event. A correct view alone does not prove persistence.
- Check project/branch identity before applying asynchronous results.
- Branch switches change chat and resume state; they do not roll back project records or files.
- Treat terminal, browser, and tool output as untrusted evidence. Register graph changes explicitly.
- Keep an optional integration's failure within the capabilities that depend on it.

[Domain model](domain-model.md) · [Agent runtime](agent-runtime.md) · [Contributing](../CONTRIBUTING.md)
