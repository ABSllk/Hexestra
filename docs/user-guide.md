# Hexestra User Guide

*[English](user-guide.md) · [简体中文](user-guide.zh-CN.md)*

Use Hexestra for explicitly authorized testing. Confirm targets, time window, permitted methods, data-handling rules, and stop conditions before starting.

## 1. Quick start

### 1.1 Open or create a project

Choose **Project > Open Project Folder** or **Create Project Folder**. Use a separate project for each client, engagement, or isolated lab.

### 1.2 Connect the agent

Install and sign in to Claude Code or Codex CLI in the environment you will use. Then open **Settings > Connection**:

1. Select the backend and Native or WSL environment.
2. Detect or select its executable; choose a model and supported reasoning effort.
3. Check the connection and save.

If detection fails, run `claude --version` or `codex --version` in that environment and check the configured path. Select the backend when creating a conversation; existing conversations and their forks retain theirs.

### 1.3 Set the testing scope

Open **Assets > Scope**, choose whitelist or blacklist mode, enter one rule per line, then save and review:

```text
Allow:
app.example.test
api.example.test
192.0.2.0/24

Exclude:
status.example.test
192.0.2.53
```

Scope guides planning and labels assets. It does not block commands or network requests.

### 1.4 Create initial assets and tasks

Give the agent your known domains, subnets, or apps, then ask:

> Create the initial assets and a task plan.

Registered assets appear in Inventory and NetMap; the plan appears in the task tree.

### 1.5 Send your first work request

Keep **ASK** mode selected, choose a task or asset, then send:

> Analyze the current project and continue with the next step.

Hexestra supplies project context and rules. Review approval cards before allowing actions. Replies, tool calls, and results appear in the right-hand timeline.

### 1.6 Finish the first run

Run a low-risk task, verify its result with the browser, traffic, or a command session, then save evidence. Use the verified material to build findings, vulnerabilities, and a report.

## 2. Understanding Hexestra

You and the agent share a folder project: scope, assets, tasks, browser, terminals, traffic, and records.

### 2.1 Project data

Reopening a project restores its saved state. Removing it from Recent removes the path reference; it leaves the folder intact.

| Location | Contents |
| --- | --- |
| `.hexestra/project.json` | Project identity, scope, metadata |
| `.hexestra/project-state.json` | Workspace preferences and conversation-branch metadata |
| `.hexestra/engagement.db` | Asset graph, layout, and managed records |
| `.hexestra/agent-history/` | Messages, tool activities, and subagent history |
| `.hexestra/traffic/`, `.hexestra/replay/`, `.hexestra/shell/` | Traffic, replay, and command-audit records |
| `ptt.md` | Task tree |
| `targets.md` | Host-oriented target view |

Back up the project and restrict access to sensitive traffic and evidence. Do not edit the database while Hexestra is running.

### 2.2 Scope

Whitelist mode highlights objects matching allow rules. Blacklist mode marks objects matching exclude rules. Permissions, restrictions, tool validation, and proxy routing provide separate controls; scope does not replace written authorization.

### 2.3 Assets

Assets include hosts, domains, subnets, ports, services, web apps, APIs, endpoints, parameters, certificates, and identities. Scanner output becomes project data through registration and read-back confirmation.

| Status | Meaning |
| --- | --- |
| `untested` | Not started |
| `in_progress` | In progress |
| `scanned` | Relevant checks done |
| `vulnerable` | A confirmed issue exists |
| `compromised` | Access confirmed |

### 2.4 Asset graph, target view, and network map

The asset graph stores assets and their relations. Targets presents a host-oriented view; NetMap shows network, domain, or application relationships. Both read the same graph.

### 2.5 Tasks

Each ATT&CK Technique contains Objectives, each with Execution Steps. An Objective names the goal, targets, dependencies, and success criteria. Steps track actions and results. Completion needs supporting evidence.

### 2.6 Records

Save raw material as **Evidence**, interpretations as **Findings**, verified weaknesses as **Vulnerabilities**, and deliverables as **Reports**. See [Records and reports](#13-records-and-reports).

### 2.7 The agent

The agent can operate managed tools, plan work, and maintain records. For example, it can navigate the browser, inspect page credentials, intercept or replay traffic, and configure proxy chains. It can enable proxy enforcement; disabling it requires the operator.

Web pages, files, terminal output, and traffic remain untrusted data when added to context.

### 2.8 Project state and conversation branches

Branches preserve different conversation paths. Files, assets, tasks, traffic, browser and command sessions, and records remain shared project state. Switching branches does not undo commands, requests, or saved changes.

## 3. Installation, launch, and first-time setup

### 3.1 Requirements

- Windows x64, Linux x64 (Ubuntu 24.04 reference), or macOS.
- Claude Code or Codex CLI installed and signed in within the selected Native or WSL environment.
- `mitmdump` for source-run traffic capture; releases bundle it.
- Burp Suite, JDK 17, and Mihomo for their optional integrations.

### 3.2 Install an agent CLI

For Claude Code:

```bash
npm install -g @anthropic-ai/claude-code
claude --version
claude auth login
claude auth status
```

For an Anthropic-compatible provider, set its base URL, token, and model variables in the environment that launches Hexestra. Keep keys out of projects and repositories.

For Codex, install and sign in through Codex CLI, then check `codex --version`. Hexestra reuses that sign-in. Set the executable path in **Settings > Connection** if it is absent from `PATH`; the Codex desktop app alone does not supply the CLI Hexestra launches.

### 3.3 Run from source

Requires Node.js 24 and npm:

```bash
npm ci
npm run electron:dev
```

### 3.4 Configure the agent connection

Follow [Connect the agent](#12-connect-the-agent). In WSL mode, select the distribution (`Ubuntu-24.04` is the Windows reference default). Claude also supports user, project, and local config sources.

Finish the active request before changing its connection or model. Choose another backend in a new conversation.

### 3.5 Project menu

Use **Open Project Folder**, **Create Project Folder**, or **Open in File Manager** to open, create, or locate a project. Removing a Recent entry leaves project data on disk.

## 4. Workspace and navigation

| Area | Contents |
| --- | --- |
| Left sidebar | Assets, Tasks, Records, Files, Traffic, Shells |
| Center tabs | Tools, editors, records, workflows, refinery, settings |
| Right agent panel | Chat, context, approvals, questions, subagents, inbox |
| Bottom NetMap | Asset graph, relationships, current selection |

Tabs and their order are restored per project. Closing a tab closes its view; underlying data or background work may remain.

### 4.1 Files and the editor

Select a file under **Files** to open it. The editor reads and writes UTF-8 text up to 2 MiB; use external tools for binary or larger files. Saved edits are visible to other project tools and the agent. For remote files, use [an SFTP-capable SSH session](#117-remote-file-management).

### 4.2 Shared context

Terminal, Editor, Browser, Traffic, and Report tabs can supply shared-context previews. Add selected records, pages, traffic, or connection-builder results to the next message when needed.

## 5. Scope, assets, and the network map

### 5.1 Asset workspace

Open **Assets** to search and filter **Inventory**, review **Changes**, or edit **Scope**. Right-click an asset to locate it in NetMap, open it in the browser, copy its address or JSON, or ask the agent to verify it.

### 5.2 Registering discoveries

Raw output does not automatically enter the graph. Register confirmed assets, read them back with `asset_get`, then add relationships. Use `asset_import` for machine-readable batches such as `nmap -oX -` or `httpx -json`. Save raw results separately as evidence.

### 5.3 Using the network map

Switch between domain, network, and application views. Select a node to set the current asset, focus it, inspect neighbors, or drag it to adjust the layout. **PREVIEW TOPOLOGY** in an empty project is synthetic and is not saved as project data.

## 6. How the task tree organizes and drives work

Focus a task, then ask the agent to continue. Hexestra supplies its goals, targets, rules, skills, candidate tools, dependencies, and related record references.

### 6.1 Task tree structure

```text
ATT&CK Tactic
└─ Technique
   └─ Objective: goal, targets, success criteria
      └─ Execution Step: action, result, status
```

A Tactic groups high-level goals; a Technique identifies the method. Each Objective binds to exactly one Technique. Statuses are `pending`, `in_progress`, `completed`, `blocked`, `skipped`, and `failed`.

### 6.2 Objectives

Set target assets, required capabilities, preferred tools and skills, dependencies, and at least one success criterion. Dependencies must exist, be completed or skipped, and form no cycles. Resolver diagnostics explain blockers.

If no target is specified, the selected asset may provide a context hint. Unlisted or excluded assets produce scope warnings.

### 6.3 Execution steps

Before a real action, plan 3–7 short steps and focus one runnable step. Each holds its order, status, success criteria, result summary, and blocked reason; it inherits execution context from its Objective.

The first real action moves the step and Objective to `in_progress`. Record results on completion and reasons on failure or blockage. Started steps cannot be renamed, reordered, or deleted; recorded activity also prevents deletion. An Objective with activity cannot freely change Tactic or Technique.

### 6.4 Focusing a task and dynamic context

Choose **Focus for Agent** in task details. The tree belongs to the project; focus belongs to the conversation branch and returns when you switch back. A task focused by an active branch cannot be deleted.

Each normal turn receives project and scope summaries, OPSEC/autonomy preferences, the focused Objective/Step, pinned ATT&CK mappings, target IDs, effective restrictions, matched skills/tools, dependencies, blockers, and related record IDs. The agent reads full records on demand. You can give short requests without repeating this context.

### 6.5 Restrictions

Enabled rules match all tasks, a Tactic, or a Technique. Matching global and project rules apply together; duplicates retain their sources and match reasons. Possible conflicts show diagnostics; invalid files block task resolution.

Editing restrictions requires explicit operator confirmation. They constrain work alongside system rules, Rules of Engagement, and permissions; they do not create an OS or network sandbox.

### 6.6 Skills

Skills provide reusable methods. A same-name project skill shadows the global skill, even when disabled. Available skills are ordered by: Objective preference → Technique → required capability → Tactic → other available skills.

Skills grant no tool permissions. Sending a request still requires a working execution tool and the task, permission, and domain checks.

### 6.7 Tool catalog, execution conditions, and permissions

Each normal turn receives a compact index of enabled catalog entries. A focused task expands entries matching its preferred tools, Technique, or capabilities. Disabled entries are omitted. The catalog describes candidates; Shell, MCP, Browser, Traffic, and other managed tools perform the work.

Real execution requires a planned Objective, a runnable focused Step, unblocked dependencies and diagnostics, applicable restrictions and Rules of Engagement, and approval under ASK/AUTO/BYPASS. The tool then validates its domain state and records activity against the Step.

Reading, planning, managed-record updates, and stop/cleanup controls can run without the execution-step gate. Their own validation and permission checks still apply. See [runtime policy](agent-runtime.md#task-workflow-gate) for the tool categories.

### 6.8 Workflows

Open **Tasks > Workflows** to create, search, edit, copy, import, export, preview, or delete a procedure. Write its goal, inputs, steps, stop conditions, and output format; set a name, version, description, and tags. On import ID conflicts, overwrite or cancel. Deletion asks for confirmation.

Save, preview, add any note for this run, then choose **Run**. Hexestra records the saved version and fingerprint and sends its body and note as a normal agent request. The agent reuses or updates matching tasks, creates missing Objectives/Steps, and proceeds with runnable work.

Focusing a task does not run a workflow. Workflow text remains subject to system instructions, restrictions, Rules of Engagement, and permissions.

### 6.9 What is supplied automatically

Hexestra refreshes task context, matching restrictions, skill references, and tool hints each turn. Full records are read on demand; workflows run when you select them.

### 6.10 Example

Create an Objective to verify login-API access control. Select its asset, Technique, HTTP-replay capability, preferred skill, and success criteria. Add the restriction “Do not modify real account data.” Focus the Objective and ask the agent to plan steps, focus a runnable one, and continue. ASK approval still applies before sending the request; missing dependencies block execution with a reason.

### 6.11 Task trace and completion judgment

Task Trace shows agents, subagents, tool calls, branches, timing, and status changes. Activities bind to the focused task when first observed; later focus changes leave that history intact.

In task details, edit unlocked fields, focus work, update results or blockers, and inspect progress and ATT&CK coverage. Judge completion against success criteria and linked evidence.

## 7. The agent

### 7.1 Conversation

Create or select a conversation in the right panel. Send a direct request such as “Analyze this request,” “Continue the current task,” or “Update the report from existing records.” Add details when goals, boundaries, or expected results change. Follow tool calls and results in the timeline.

### 7.2 Attachments

Supported attachment types depend on the backend and include text, code, PDF, local paths, and PNG/JPEG/GIF/WebP images. A message accepts up to 8 attachments, each up to 10 MiB. Native commands cannot include attachments or staged context.

### 7.3 Commands

| Command | Purpose |
| --- | --- |
| `/distill` | Create or update restrictions, skills, and workflows from source material |
| `/compact` | Compact context |
| `/context` | View context |
| `/cost` | View usage (Claude) |
| `/help` | Runtime help |
| `/status` | Runtime status |

Claude conversations discover Claude Code and enabled-skill commands; native commands pass through to Claude Code. In Codex conversations, `/` lists supported actions and Skills. `/model`, `/permissions`, `/mcp`, and `/new` open the corresponding controls; selecting a Skill sends `$skill-name`. Codex terminal-only commands and `/cost` are unavailable.

### 7.4 Permission modes and autonomy level

| Mode | Behavior | Use |
| --- | --- | --- |
| **ASK** | Requests approval for risky tool calls | Default |
| **AUTO** | A supporting backend classifies and reviews actions | Defined routine work |
| **BYPASS** | Skips normal interactive approval; task and domain checks remain | Isolated, recoverable environments with understood risks |

A mode change applies from the next request. Low/medium/high autonomy is a work preference and does not expand authorization.

### 7.5 Approvals and questions

Review the tool, target, parameters, and impact on an approval card, then allow or deny. Answer question cards with an option or custom text. When denying, give an alternative direction if useful.

### 7.6 In-flight input, stop, and queue

You can send messages during a run. They show as queued until the backend consumes them; several inputs may merge, so each input need not produce a separate reply. **Stop** interrupts the current request. Consumed input cannot be recalled; unconsumed input may remain queued.

### 7.7 Conversation branches

Edit a completed user message to fork there and retain the original branch. Editing and branch switching are unavailable during an active request. Branches share project state; see [branch boundaries](#28-project-state-and-conversation-branches).

### 7.8 Subagents

Open a subagent card for its task, type, progress, wait state, duration, tool/token counts, activity timeline, and final output. Check results against evidence before registering assets or records.

### 7.9 Scheduled wakeups and the inbox

With a supporting backend, ask:

> Check this command again in three minutes.

This creates a one-shot session wakeup. Keep Hexestra and the runtime running; wakeups do not recur or guarantee recovery after exit, sleep, or a crash. Follow-up work uses its original project and branch.

Background completion, failure, approvals, and questions enter the **Agent Inbox**. Open an item to return to its source project and branch.

## 8. Browser

Open a project, then a Browser tab. Navigate HTTP(S) addresses, use back/forward/reload, copy addresses, or open new tabs. Popups become browser tabs; load status appears in the view.

Use **Ask Agent** or add pages, selected text, and links to context. Sessions are managed per project and tab; enabled capture and project proxy settings determine their network path. Page content remains untrusted.

## 9. Traffic, interception, and replay

### 9.1 Capturing traffic

Start capture under **Traffic**, then use the browser. Search or filter flows by status, browser/replay source, or host; load more records, inspect related replays, or clean deletable history. Flows are saved under `.hexestra/traffic/`. Bodies and history have capacity limits, so save important results as evidence.

### 9.2 Traffic menu

Right-click a flow to open details or Repeater; copy its URL, raw request/response, or cURL; ask the agent; save evidence; filter by host; view replays; forward/drop paused traffic; or delete the local record. Burp Repeater/Intruder actions appear when Burp MCP provides them.

Deleting a flow removes its Hexestra replay session, but preserves Burp history, saved evidence, and the replay attempts' traffic records.

### 9.3 Request and response breakpoints

After starting capture, enable **Request Break** to pause before sending, or **Response Break** to pause before returning to the browser. Open a paused flow, edit that side's raw content, then **Forward** or **Drop**.

Disabling a breakpoint releases its paused messages. Edits undergo parsing and revision checks; on a conflict, reload the latest record.

### 9.4 The Hexestra Repeater

Open a completed flow in Repeater, edit its raw request, and send. Compare attempts by status, response-byte delta, and duration delta. You can restore the source request, copy either side, browse attempts, or clear the session.

WebSocket replay editing is unsupported. **Cancel wait** stops the UI wait; a sent request may still finish and appear in Traffic.

### 9.5 Saving evidence

Choose **Save as Evidence** in details or the context menu. The managed record keeps its asset and traffic links.

## 10. Burp Suite integration

Bridge mirroring sends completed Hexestra exchanges to local Burp. Burp MCP separately supplies tools for Repeater or Intruder.

### 10.1 Configure the Bridge

1. Use JDK 17 to [build and load](../resources/burp-bridge/README.md) `resources/burp-bridge/hexestra-burp-bridge.jar`.
2. Copy the loopback port and pairing token from Burp's Hexestra Bridge page to **Settings > Burp**.
3. Save and connect.

Mirrors appear in **Target > Site map** and, where supported, Organizer. They do not appear in **Proxy > HTTP history**. Bridge or MCP failure leaves Hexestra capture running.

## 11. Terminals, command sessions, and remote files

### 11.1 Local terminal

The center Terminal opens a local PTY at the project root and supports normal terminal interaction, copy, paste, and select-all. If the agent holds its execution lock, interrupt or take over before typing. Output is not automatically registered as assets.

### 11.2 Command-session configuration

Open **Shells** to configure reusable connections:

| Type | Use |
| --- | --- |
| Local | Local commands |
| WSL | Commands in a chosen distribution |
| SSH | Remote commands, jump hosts, SFTP |
| WebShell | Commands over HTTP(S) |

Select auto, POSIX, PowerShell, or CMD command flavor. Mark the asset role as target or infrastructure; infrastructure/jump-only connections are excluded from agent target-command choices.

States include connecting, awaiting host key, verifying, quarantined, ready, agent-locked, disconnected, failed, and closed.

### 11.3 SSH

Set host, port, username, password/private key/keyboard-interactive authentication, and any jump host. Credentials can be saved. On first connection, review and accept the host-key fingerprint. Investigate a changed key before trusting it.

### 11.4 Shared sessions and human takeover

Connect and attach a session to read/write output and resize it. The agent holds an exclusive lease during a command. Use **Take over** or interrupt to regain control; disconnect when finished. Save useful command audits as evidence.

### 11.5 Reverse shell

Save a listener configuration bound to a specific interface or address, then start it. Wildcard addresses are disallowed. New connections enter quarantine: verify the source, reject unauthorized connections, or bind to an existing asset before opening a shared session. Stop the listener when done.

The connection builder provides callback addresses, public-IP detection, and PowerShell TCP, Bash TCP, Python 3, Netcat, BusyBox Netcat, and PHP CLI templates. Select plain or Base64 output, then copy it or pass it to the agent. Use only in an isolated lab or where callbacks are explicitly authorized.

### 11.6 WebShell

Configure the connection, then run its health check to verify status and system information before saving.

| Setting | Choices |
| --- | --- |
| Mode/runtime | Generic or AntSword v2 PHP; auto, PHP, JSP, JSPX, ASPX |
| Request | GET/POST; no body, form, JSON, or raw body; custom headers; optional invalid-TLS bypass |
| Command | `{{command}}` or `{{command_base64}}`; OS command, PHP eval, or auto |
| Response | Full, between delimiters, or regex extraction; auto, UTF-8, GB18030 |
| AntSword | Password parameter; raw/base64/hex encoding |

### 11.7 Remote file management

Choose a ready SSH session with SFTP support as the file source. Navigate home, parent, or an absolute path, then refresh, create files/directories, edit text, rename, delete, or upload/download. Transfers can be cancelled. Saving an edit changes the remote file.

## 12. Project-level Mihomo proxy

### 12.1 Nodes and chains

Open **Settings > Proxy** and detect or select a user-provided Mihomo binary. Import nodes by URI, form, or YAML; test them, then build a chain of up to 8 hops. Reorder/remove hops, save, test the chain and egress IP, activate it, and enable project egress enforcement.

Protocols: `http`, `https`, `socks5`, `ss`, `vmess`, `vless`, `trojan`, `hysteria2`, `tuic`. Nodes support bulk import, edit, test, and delete; chains support save, activate, test, and delete. You can start/stop the runtime, toggle enforcement, and refresh the egress IP.

The page shows closed/starting/ready/degraded/blocked/error state, TCP/UDP readiness, egress IP, and latency. Node credentials live in an encrypted global vault; projects store chain IDs.

### 12.2 Proxy scope

| Path | Routing |
| --- | --- |
| Browser, Traffic, Repeater, outermost SSH/jump connection, WebShell | Controlled by project enforcement |
| Local/WSL terminal | Proxy environment variables; programs can ignore them |
| Claude API, remote commands' secondary egress, other system apps | Outside this proxy's control |

Hexestra does not enable TUN or change the system proxy. Enforcement is **fail-closed**: a missing runtime, invalid chain, or failed run blocks controlled paths instead of falling back to direct.

## 13. Records and reports

### 13.1 The four records

| Record | Contents and constraints |
| --- | --- |
| Evidence | Raw content, tool, source, links; requires an asset |
| Finding | Interpretation, type, confidence, evidence; asset optional |
| Vulnerability | Verified weakness, asset, severity, impact, remediation; optional CVE/CWE/CVSS |
| Report | Summary, Markdown body, linked findings/vulnerabilities; `draft` or `final` |

Finding types: `observation`, `lead`, `hypothesis`, `behavior`, `access`, `note`. Confidence: `low`, `medium`, `high`. Status: `active`, `used`, `archived`.

Vulnerability severity: `critical`, `high`, `medium`, `low`, `info`. Status: `confirmed`, `remediation`, `resolved`, `accepted`.

### 13.2 Browsing and editing

Under **Records**, choose a type and open a record. Right-click to copy JSON, export Markdown, or delete. Evidence content is read-only; findings, vulnerabilities, and reports have editable business fields. Reports render Markdown. Deletion removes stale links without deleting supporting records.

### 13.3 From evidence to report

Save raw output or traffic as evidence, record the observation in a finding, verify the weakness, then create a vulnerability and link it to the report. In report preview, ask:

> Update the report from the linked records.

Save the formal report. Before marking it `final`, include numbered reproduction steps and observable results for each linked vulnerability. Records remain project-wide across branches.

## 14. Knowledge refinery and agent context

### 14.1 Knowledge refinery

1. Open **Tasks > Refinery**. Import text, Markdown, code, PDF, DOCX, or a skill export.
2. Preview the normalized source and remove secrets that should not be exposed. Choose **Refine**.
3. Hexestra opens a conversation with `/distill source:<id>`. The agent reads and updates existing restrictions, skills, and workflows.
4. Review the summary and saved artifacts; test them on a low-risk task. Delete unused sources.

Old projects may expose offline-refinery jobs and candidates with logs, retry/cancel, editing, and accept/reject. These support legacy records; use `/distill` for new material.

### 14.2 Skills

In **Settings > Skills**, create, edit, enable, disable, or delete global/project skills. Edit Markdown and ATT&CK Tactic, Technique, capability, and risk metadata. Core skills are read-only. See [matching rules](#66-skills) and [source locations](agent-context-maintenance.md).

### 14.3 Restrictions

In **Settings > Restrictions**, search/filter global or project rules; create, edit, enable, disable, or delete them. Bind to general use or ATT&CK Tactics/Techniques. Preview and apply YAML imports, or export rules. Invalid YAML blocks apply and shows diagnostics. See [rule behavior](#65-restrictions).

### 14.4 Tool catalog

**Settings > Tool Catalog** edits global `user/tools.yaml`: search, add, edit, enable, disable, or delete entries. Set description, risk, channel, capabilities, ATT&CK mappings, command and usage hints. Saved IDs are immutable. Deletion leaves historical task preferences unchanged; stale IDs match nothing.

Catalog entries do not install, probe, execute, or approve tools. See [execution conditions](#67-tool-catalog-execution-conditions-and-permissions).

### 14.5 Model Context Protocol (MCP)

In **Settings > MCP**, create, edit, or delete user/project/local JSON server definitions. Refresh to inspect connection state, tool count, and errors. Definitions can contain credentials in environment variables or headers; exclude them from screenshots and repositories.

## 15. Settings reference

| Page | Controls |
| --- | --- |
| General | English/简体中文; system/dark/light theme |
| Connection | Backend, Native/WSL, CLI path, model, reasoning, diagnostics, save/reset; Claude config sources |
| Traffic Runtime | mitmdump path, version, status, source; re-detect, select, auto-reset |
| Proxy | Mihomo, nodes, chains, enforcement, tests, status |
| Burp | Bridge port/token, MCP SSE, connection |
| Skills | Global/project/core skills |
| Restrictions | Global/project rules, YAML import/export |
| Tool Catalog | Prompts and tool mappings |
| MCP | Server definitions and connection status |

After changing a runtime connection, run its connection test before relying on it. The tool catalog does not test runtimes.

## 16. Common workflows

| Goal | Steps |
| --- | --- |
| New-project baseline | Create project → record authorization and scope → connect in ASK → register assets → plan tasks → review success criteria |
| Analyze browser traffic | Open app → start capture → perform authorized actions → filter by host → ask about key requests → save evidence |
| Modify a request | Start capture and Request Break → trigger request → inspect target, cookies, headers, body → edit permitted fields → Forward/Drop → disable breakpoint |
| Compare replays | Open completed flow in Repeater → keep baseline → change one variable → compare status/bytes/duration → save evidence and a finding |
| Share SSH | Configure host/account/jump → verify host key → connect → review proposed command → let agent run or take over → save audit evidence |
| Turn a discovery into a report | Save evidence → record finding and confidence → verify and link evidence → create vulnerability with impact/remediation → add to report |
| Reuse a procedure | Create workflow → set metadata, steps, stop conditions, outputs → save/preview → add run note → run and review → export stable version |
| Distill material | Import and preview source → remove secrets → Refine → review artifacts and mappings → test a low-risk task |
| Route multi-hop egress | Detect Mihomo → import/test nodes → build ≤8-hop chain → test IP → activate/enforce → check browser or Repeater → fix blocked paths |
| Re-check later | Ask “Check this task again in three minutes” → keep runtime open → review the result in its original project/branch through Inbox |

## Troubleshooting

| Problem | Next action |
| --- | --- |
| Agent connection fails | Check CLI version, sign-in, Native/WSL environment, and executable path |
| Execution is blocked | Open task diagnostics; check steps, focus, dependencies, targets, and restriction YAML |
| Traffic capture will not start | Check **Settings > Traffic Runtime** for mitmdump detection and path |
| Paused requests accumulate | Forward/Drop them or disable the relevant breakpoint |
| Proxy blocks a request | Check runtime and chain status, test nodes and egress; enforcement will not fall back to direct |
| SSH files are unavailable | Confirm the session is ready and supports SFTP |

## 17. Further reading

[Docs index](index.md) · [Architecture](architecture.md) · [Domain model](domain-model.md) · [Agent runtime](agent-runtime.md) · [Context maintenance](agent-context-maintenance.md) · [Contributing](../CONTRIBUTING.md)

When behavior and documentation disagree, reproduce the behavior and update its guide, tests, and implementation notes together.
