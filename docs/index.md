# Hexestra documentation

*[English](index.md) · [简体中文](index.zh-CN.md)*

Start with the [quick start](user-guide.md#1-quick-start). Hexestra connects your local Claude Code or Codex CLI to a shared testing workspace.

## Find a task

| I want to… | Read |
| --- | --- |
| Install and connect an agent | [Setup](user-guide.md#3-installation-launch-and-first-time-setup) |
| Define scope and register assets | [Assets and NetMap](user-guide.md#5-scope-assets-and-the-network-map) |
| Plan and track work | [Task tree](user-guide.md#6-how-the-task-tree-organizes-and-drives-work) |
| Use chat, approvals, branches, or wakeups | [Agent](user-guide.md#7-the-agent) |
| Browse, intercept, and replay HTTP | [Browser](user-guide.md#8-browser), [Traffic](user-guide.md#9-traffic-interception-and-replay), [Burp](user-guide.md#10-burp-suite-integration) |
| Run commands or edit remote files | [Terminals and SSH](user-guide.md#11-terminals-command-sessions-and-remote-files) |
| Route project traffic through Mihomo | [Proxy](user-guide.md#12-project-level-mihomo-proxy) |
| Save evidence and produce a report | [Records](user-guide.md#13-records-and-reports) |
| Reuse methods and imported material | [Workflows](user-guide.md#68-workflows), [Knowledge and context](user-guide.md#14-knowledge-refinery-and-agent-context) |
| Follow an end-to-end example | [Common workflows](user-guide.md#16-common-workflows) |

## Maintain or contribute

| Document | Covers |
| --- | --- |
| [Architecture](architecture.md) | Processes, storage, data flow, control boundaries |
| [Domain model](domain-model.md) | Projects, scope, assets, tasks, records |
| [Agent runtime](agent-runtime.md) | Context, tool gates, queues, history, branching |
| [Context maintenance](agent-context-maintenance.md) | Restriction, Skill, and Tool Catalog sources |
| [Contributing](../CONTRIBUTING.md) | Setup, checks, pull requests |
| [Burp Bridge](../resources/burp-bridge/README.md) · [mitmproxy runtime](../resources/mitmproxy/README.md) | Integration builds and packaging |

Keep each behavior documented in its owning guide. When it changes, update that guide and the relevant tests together.
