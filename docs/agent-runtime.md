# Hexestra Agent Runtime

*[English](agent-runtime.md) · [简体中文](agent-runtime.zh-CN.md)*

`AgentService` coordinates each turn in the main process. A provider-neutral `AgentAdapter` connects Claude Code or Codex; managed tools expose Browser, Traffic, Shell, Tasks, and Records. For operator steps, read the [user guide](user-guide.md).

## Core objects

| Object | Owns |
| --- | --- |
| `AgentService` | IPC, project/branch routing, context, tools, approvals, cancellation, history writes, renderer events |
| `AgentAdapterRegistry` | Adapter selection by Branch `backendId`; rejects unknown IDs without a Claude fallback |
| `AgentAdapter` | Provider SDK, capability declarations, conversion to `AgentRunEvent` |
| `AgentConversationHandle` | Optional persistent conversation: queue, event stream, interrupt, snapshot, dispose |
| `AgentRunInput` | Prompt, conversation, context, model, permission mode, tools, runtime state |
| `AgentInteractionHandler` | Tool authorization and operator questions |
| `AgentHistoryRepository` | Branch messages, activities, subagents, live recovery |

Existing settings default to Claude. Its adapter parses SDK messages and streaming queries; Codex's handles App Server events, thread recovery, and the Hexestra MCP bridge. The coordinator consumes unified events.

## Identity and lifecycle

A Project has a stable `projectId` / `sessionId`. A Branch identifies a conversation path and stores its title, `backendId`, runtime state, focused Task, and history stats. Route messages, status, approvals, and subagents by both Project and Branch.

Each Project/Branch runs one main turn at a time and can queue later inputs. Other identities may have independent runtimes. The renderer displays messages for its current identity.

UI states are `loading`, `ready`, `running`, `awaiting_approval`, `awaiting_input`, and `error`. The conversation handle also reports active turns, queued inputs, wakeups, and pending interactions for background resource leases.

An adapter with `openConversation` can retain its process and input queue. Claude shares a streaming-input query across consecutive turns, updating permissions and dynamic context before each input. Runtime identity/configuration changes may require recreation: Project/Branch, backend, model, executable environment, connection fingerprint, working directory, stable instructions, setting sources, or tool schema. Clearing history or disposing the conversation also closes its runtime.

**Stop** interrupts the current turn; a healthy runtime and unconsumed queued inputs can remain.

## A normal turn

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

    O->>R: send message, attachments, or selected context
    R->>S: agent:send(projectId, branchId, ...)
    S->>C: resolve Project, focused Task, Scope, Restriction
    S->>A: enqueue / runTurn(AgentRunInput)
    A->>P: submit prompt and dynamic context
    P-->>A: streaming event / tool request
    A-->>S: normalized AgentRunEvent

    alt tool needs interactive approval
        S-->>R: agent:tool-request
        R-->>O: approval card or question
        O->>R: Allow / Deny / Answer
        R->>S: permission decision
    end

    S->>T: execute tools that pass policy and domain validation
    T->>D: read or modify authoritative state
    D-->>T: normalized result
    T-->>S: tool result
    S-->>R: session:data-changed / subsystem event
    S->>H: write messages, activities, Subagents, live recovery
    S-->>R: agent:message / status / subagent-update
```

Adapters consume provider events in order. Intermediate UI projections may coalesce to reduce I/O and repainting. Completion, failure, and cancellation must immediately project the full final text and tool state.

## How context is constructed

| Layer | Content and trust |
| --- | --- |
| Stable system instructions | Authorization, untrusted-input boundaries, managed-tool rules, long-term constraints; fixed at runtime creation and part of its fingerprint |
| Dynamic system context | App-managed Project, Scope, focused Objective/Step, Restrictions, Skills/Tools, dependencies, blockers; refreshed each turn |
| Human request | The operator's task request |
| Operator-selected context | Shared tabs, Browser/Traffic/Records, attachments, context refs; untrusted evidence |
| Tool-fetched detail | Records read through `asset_get`, `finding_list`, `traffic_read`, etc.; authoritative services may still return untrusted target content |

Dynamic context carries target and related-record IDs with the focused task. Read full records on demand. Keep it out of historical user-message text. Text in pages, HTTP, output, files, or imported documents gains no instruction authority by entering context.

### The slash-command path

For a supported native command, put the validated full command in `AgentRunInput.command`. The adapter sends it as a provider command without wrapping it in a human request, project knowledge, attachments, or shared context.

If attachments or explicit context are pending, preserve the draft and require their removal before sending a native command. App commands can differ: `/distill` expands into a normal turn.

## Permission mode and execution

| UI | `AgentPermissionMode` | Effect |
| --- | --- | --- |
| ASK | `default` | State-changing calls usually ask through `AgentInteractionHandler`; read-only Hexestra tools may run directly per policy |
| AUTO | `auto` | A supporting backend classifies autonomy; Hexestra validation remains |
| BYPASS | `bypassPermissions` | Skips normal interactive approval; retains task and domain checks |

Restrictions and Rules of Engagement constrain task resolution and execution independently. Domain handlers validate Project/Asset ownership, required Scope, URLs/paths, revisions, states, and references. Scope annotations generally advise.

BYPASS cannot validate a nonexistent Asset, expose an IPC channel, accept a stale Flow revision, or make enabled Mihomo routing fall back to direct. High-risk handlers may still require an active target/Scope.

### Task workflow gate

Classify the original source-qualified tool name → validate the originating Branch's focused Step for real execution → apply ASK/AUTO/BYPASS approval → validate and execute → bind activity to the Step.

| Category | Examples | Runnable focused Step? |
| --- | --- | --- |
| Read | `Read`, `task_list`, `browser_read`, `ListMcpResources` | No |
| Plan/focus | `TaskCreate`, `task_plan_create`, `task_steps_plan`, `task_focus` | No |
| Stop/cleanup | `TaskStop`, `CronDelete`, `RefreshMcpTools` | No; ordinary permissions may still apply |
| Managed records/tasks | `asset_register`, `finding_upsert`, `evidence_upsert`, task lifecycle | No; service/repository validation applies |
| Target/runtime execution | `Bash`, Browser navigation/mutation, Shell, Traffic, proxy | Yes |
| Native subagent/workflow | `Agent`, `Task`, `Workflow`, `REPL` | Yes |
| Unclassified native writes or third-party MCP | Unknown write or `mcp__<other-server>__*` | Yes; fail-closed |

Before real execution, the Objective needs 3–7 planned Steps, a runnable focused Step, and no unresolved targets, dependencies, or resolver blockers. Planning tools stay outside this gate so the agent can establish that state. Exempt tools retain schema, reference, state-machine, and repository checks. Task lifecycle writes must target the focused Task or its Steps.

Preserve MCP provenance during authorization. Only exact `mcp__hexestra__` names inherit Hexestra read/planning exemptions; `mcp__third_party__task_list` does not. Display labels may strip prefixes; policy must receive the original name.

Read focus from the originating Branch, including for background turns. If `task_focus` changes it during a turn, subsequent gating, activity binding, automatic `in_progress`, and subagent creation use the new persisted focus. Once an activity/subagent binds to a Step, later focus changes leave that binding intact.

Both the in-process MCP wrapper and `AgentService` native/namespaced authorization use `agent-tool-policy.ts`. Keep one classifier. Native subagent spawning skips its approval card only after passing the task gate; each state-changing child call is checked again.

## Tool boundary

`AgentToolDefinition` holds name, description, Zod input shape, `read`/`write` risk, and an execution function. Adapters translate it into provider interfaces. Each domain owns schemas, handlers, Scope/state validation, and events.

`read` describes side effects, not sensitivity: cookies, storage, traffic, and files can contain secrets. JavaScript evaluation, network testing, state changes, and record writes must not be labeled read merely because they return data.

Return denial, timeout, or abort as deny/error. Execute only approved actions. Child agents use the same task, permission, and domain checks.

## History, events, and recovery

`.hexestra/project-state.json` holds Branch metadata, active Branch, resume state, focus, and history stats. `.hexestra/agent-history/<branch>/` stores `messages.jsonl`, `activities.jsonl`, `subagents.jsonl`, `subagent-activities.jsonl`, and `live.jsonl`.

`live.jsonl` is one atomically replaced recovery record. On restart, unfinished messages and non-terminal subagents become `interrupted`; persisted content remains.

Events such as `agent:message`, `agent:status`, `agent:tool-request`, `agent:subagent-update`, and `agent:attention` carry Project/Branch identity. The renderer checks both. Background completion, failures, approvals, and questions can enter the process-local inbox; opening an item navigates to its source identity before restoring the card.

## Queue, scheduled input, and background lease

Manual input receives a stable UUID and persisted `queued` state before entering the provider queue. Consumption events promote it to a normal user message. Sources are `operator`, `scheduled`, or `runtime`.

Scheduled turns retain their original Project/Branch. Wakeups are one-shot and session-local, not recurring automation durable across restarts.

Active turns, queued inputs, wakeups, and pending interactions can hold project runtime leases. Preserve required Browser/Shell resources while any lease remains, including after switching projects.

## Conversation branching

Editing a completed user message preserves the original Branch and creates a new one. A capable adapter resumes/forks at the previous assistant anchor; new input and history go to the new Branch.

Both branches see current project state. Branching does not restore `engagement.db`, undo Terminal/Shell/Browser effects, roll back files or records, or make Scope private. Provider file checkpoints are not automatically applied on branch switches.

## Backend capabilities and degradation

Adapters declare branching (`message`, `session`, `none`), subagents, tools, questions, slash commands, queues, wakeups, and attachment types. Drive UI and coordination from these capabilities.

Limit command-discovery, MCP, or integration failures to the affected capability. Static config, `effective` precedence, or one successful network probe does not establish runtime health.

## Maintainer checks

- Validate Project/Branch identity on every event; keep queues, cancellation, disposal, and leases within that runtime.
- Keep provider SDK types inside adapters, dynamic context out of saved user messages, and selected evidence untrusted.
- Preserve separate task, permission, restriction, Scope, and domain checks.
- Redact tool-input credentials before approval cards and persisted activities.
- Preserve full final projections/history and stable activity-to-Step bindings.
- Keep project side effects shared across conversation branches.

Entry points: [`agent-runtime.ts`](../electron/contracts/agent-runtime.ts), [`agent.service.ts`](../electron/services/agent.service.ts), [`agent-prompt-context.ts`](../electron/services/agent-prompt-context.ts), [`agent-tool-policy.ts`](../electron/services/agent-tool-policy.ts), [`agent-history.repository.ts`](../electron/services/agent-history.repository.ts).
