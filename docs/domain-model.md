# Hexestra Domain Model

*[English](domain-model.md) · [简体中文](domain-model.zh-CN.md)*

A folder project owns scope, assets, tasks, and security records. Browser, terminals, conversations, and tabs use that shared state. Type names below match the implementation; storage locations are in [Architecture](architecture.md).

## Relationship overview

```mermaid
flowchart TD
    P["Project"] --> S["Scope<br/>project-level hint policy"]
    P --> G["Asset Graph"]
    P --> T["PTT Task Tree"]
    P --> R["Managed Records"]
    P --> C["Conversation Branches"]

    G --> A["Asset"]
    G --> E["Typed Relation"]
    E --> A

    T --> O["Objective<br/>bound to one ATT&CK Technique"]
    O --> ST["Execution Step"]
    O -->|"target reference"| A

    R --> EV["Evidence<br/>must link an Asset"]
    R --> F["Finding<br/>optional Asset link"]
    R --> V["Vulnerability<br/>must link an Asset"]
    R --> RP["Report"]

    F <-->|"many-to-many"| EV
    V <-->|"many-to-many"| F
    V <-->|"many-to-many"| EV
    RP -.->|"reference list"| F
    RP -.->|"reference list"| V

    C -.->|"focus or select context"| O
    C -.->|"reference, not own"| R
```

Dashed lines show references or context. Forking a conversation leaves project assets, tasks, records, and files at their current versions.

## Project

`.hexestra/project.json` stores the stable project ID. IPC names it `sessionId` or `projectId`; both identify the folder project.

A project owns its name, status, OPSEC/autonomy preferences, Scope, Asset Graph, NetMap layout, managed records, `ptt.md`, conversations/history, workspace recovery, Traffic/Proxy/Shell configuration, and readable files. Recent entries are path references; removing one leaves the folder intact.

## Scope

| Mode | Matching rule | Annotation |
| --- | --- | --- |
| `whitelist` | `allowRules` | Matches: `authorized` / `included`; others: `unlisted` |
| `blacklist` | `excludeRules` | Matches: `excluded`; others: `neutral` |

Rules match domains, URL hosts, IPv4/IPv6, and CIDRs. `belongs_to` can propagate a parent's annotation to children; other relations do not.

Annotations are computed on read, independently of operational status. Changing Scope neither deletes an Asset nor turns `scanned` into `excluded`. Objects marked OUT can generally still be reached. Blocking belongs to permissions, Restrictions, Rules of Engagement, tool/Shell validation, and fail-closed routing.

## Asset graph

### Assets

Assets have stable identities:

| Kind | Purpose and identity example |
| --- | --- |
| `local` | The local operator's context/path anchor, e.g. `local-operator` |
| `host` | A normalized IPv4/IPv6 Host |
| `domain`, `subnet` | DNS names and network ranges |
| `port`, `service` | Network ports and services under a Host; a Port identity includes Host, protocol, and port number |
| `webapp`, `api` | Web Application and API root |
| `endpoint`, `parameter` | API method/path template and input location/name |
| `certificate`, `identity` | Certificate fingerprint and identity principal |

Hosts use normalized addresses; most other kinds use deterministic semantic keys to merge discoveries. Re-registering an identity updates its attributes. Operational status is independently `untested`, `in_progress`, `scanned`, `vulnerable`, or `compromised`.

### Relations

Persisted base relations are `belongs_to`, `resolves_to`, `connected_to`, and `attack_path`. Their `semantic` field gives strict subtypes such as `subdomain_of`, `port_of`, `service_of`, `endpoint_of`, `dns_resolves`, `served_by`, and `attack_step`. Tool names, commands, and discovery processes belong in Evidence or scan history.

### Target and NetMap

`targets:list` builds the host-oriented Target view from Host and port/service records. NetMap builds three views of the same graph:

- `network`: Subnet → Host → Port → Service.
- `domain`: Domain → WebApp/API → shared Host.
- `application`: WebApp/API → Endpoint → Parameter.

Each view saves its own pan, zoom, and manual positions. Virtual aggregate nodes are display objects; never persist them as Assets or position keys. Selecting a node sets navigation/current-target context and starts no scan or record write.

### Registering discoveries

Terminal, Browser, Traffic, external-tool, and Agent output remain untrusted. Save useful raw results as Evidence, interpret them, register a confirmed Asset with `asset_register`, then use `asset_get` to verify identity and relationships before continuing.

Registration can write Assets, Endpoints, Relations, Scan Runs, and material changes. It does not create Evidence automatically.

## Penetration test task tree (PTT)

`ptt.md` stores the tree. Input is validated against the bundled MITRE ATT&CK Enterprise catalog, without live network synchronization.

```text
ATT&CK Tactic
└── ATT&CK Technique
    └── Objective (Agent Task)
        └── Execution Step
```

An **Objective** defines a verifiable goal, binds exactly one valid Technique and a `primaryTacticId`, and owns success criteria and execution context. It may reference targets, capabilities, preferred tools/Skills, and dependency Tasks. Split work spanning Techniques into separate Objectives with dependencies.

An **Execution Step** stores order, status, result summary, blocked reason, and acceptance items. ATT&CK, targets, Restrictions, Skills, and Tools are resolved from its parent Objective rather than copied into it.

Each Branch can save a `focusedTaskId` for the next turn's context and activity attribution. Tasks remain project-wide.

## Records

| Record | Content and links | Lifecycle |
| --- | --- | --- |
| Evidence | Raw, traceable material from a named command/tool; requires an Asset; optional `sourceAssetId`; links multiple Findings/Vulnerabilities | Preserves observations; interpretations belong in Findings |
| Finding | Project knowledge; optional Asset; multiple Evidence; type `observation`, `lead`, `hypothesis`, `behavior`, `access`, or `note` | Confidence; `active` / `used` / `archived`; no severity |
| Vulnerability | Reproduced or equivalently verified weakness; requires an Asset; links Findings/Evidence; severity, description, impact, remediation, optional CVE/CWE/CVSS | `confirmed` / `remediation` / `resolved` / `accepted` |
| Report | Aggregated conclusions; ID lists reference Findings/Vulnerabilities | `draft` / `final` |

Keep unverified weaknesses as Findings. A Vulnerability contributes to its Asset's `vulnCount` until `resolved`; a Finding does not.

Deleting a record removes stale references, including Report links, without recursively deleting supporting records. A `final` Report with linked Vulnerabilities needs numbered, executable reproduction steps and observable results for each. Save formal content through the managed write path and main-process integrity checks; renderer preview alone is not a saved Report.

## Maintaining the model

Review persistence schema/repository, main-process contracts/IPC, renderer types/stores/components, and Agent tool schemas/handlers together. Preserve stable IDs and links in migrations, keep one authoritative write path, refresh affected projections through `session:data-changed`, and keep tool read-back and risk classification consistent. Scope and operational status remain separate; Branches reference project records.

Entry points: [`asset-graph.repository.ts`](../electron/services/asset-graph.repository.ts), [`tasks.ts`](../electron/contracts/tasks.ts), [`asset.ts`](../src/types/asset.ts), [`asm.ts`](../src/types/asm.ts), [`netmap.ts`](../src/types/netmap.ts).
