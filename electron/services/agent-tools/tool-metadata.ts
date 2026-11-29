import type { AgentToolDefinition, AgentToolGroup, AgentToolMetadata } from '../../contracts/agent-tools';

const CORE_ALWAYS_LOAD_TOOLS = new Set([
  // Core artifacts & records
  'artifact_read',
  'record_get',
  'target_list',
  'asset_register',
  'asset_get',
  'evidence_upsert',
  'finding_upsert',
  'vulnerability_upsert',
  // Core PTT workflow
  'task_list',
  'task_plan_create',
  'task_steps_plan',
  'task_step_complete',
  'task_step_upsert',
  'task_focus',
  'attack_catalog_search',
  // Core browser automation
  'browser_navigate',
  'browser_read',
  'browser_evaluate',
  'browser_click',
  'browser_type',
  // Core traffic & shell
  'traffic_list',
  'traffic_search',
  'shell_sessions',
  'shell_execute',
]);

const GROUP_HINTS: Record<AgentToolGroup, string> = {
  core: 'core artifact inspection and hexestra workspace helpers',
  tasks: 'penetration test task tree ptt planning steps criteria focus status',
  records: 'evidence finding vulnerability report records list read upsert scaffold patch append section finalize',
  assets: 'target asset netmap scope import relation summary',
  browser: 'embedded browser tabs cookies storage screenshot navigation click fill hover wait',
  traffic: 'http mitmproxy traffic capture intercept forward drop replay save evidence',
  burp: 'burp suite capabilities scanner issues repeater intruder',
  shell: 'ssh webshell reverse listener shell profiles connect execute interrupt',
  'shell-files': 'remote shell file manager list read write mkdir rename delete upload download',
  proxy: 'mihomo egress proxy nodes chains test activate enforcement runtime',
  catalog: 'mitre attack tactics techniques tool catalog restrictions rules of engagement',
};

export function inferToolGroup(toolName: string): AgentToolGroup {
  if (toolName === 'artifact_read' || toolName === 'hexestra_search_tools' || toolName === 'hexestra_call_tool') return 'core';
  if (toolName.startsWith('browser_')) return 'browser';
  if (toolName.startsWith('burp_')) return 'burp';
  if (toolName.startsWith('traffic_')) return 'traffic';
  if (toolName.startsWith('proxy_')) return 'proxy';
  if (toolName.startsWith('shell_file_')) return 'shell-files';
  if (toolName.startsWith('shell_')) return 'shell';
  if (toolName.startsWith('task_')) return 'tasks';
  if (toolName.startsWith('target_') || toolName.startsWith('asset_') || toolName.startsWith('scope_')) return 'assets';
  if (
    toolName === 'record_get'
    || toolName.startsWith('evidence_')
    || toolName.startsWith('finding_')
    || toolName.startsWith('vulnerability_')
    || toolName.startsWith('report_')
  ) {
    return 'records';
  }
  return 'catalog';
}

export function defaultToolTimeoutMs(toolName: string, group: AgentToolGroup): number {
  if (toolName === 'shell_execute' || toolName === 'shell_connect' || toolName === 'shell_profile_verify') return 120_000;
  if (toolName === 'browser_evaluate') return 65_000;
  if (group === 'browser') return 45_000;
  if (group === 'shell' || group === 'shell-files') return 60_000;
  if (group === 'traffic' || group === 'burp' || group === 'proxy') return 35_000;
  return 20_000;
}

export function resolveHexestraToolMetadata(definition: AgentToolDefinition): Required<Pick<AgentToolMetadata, 'group' | 'alwaysLoad' | 'searchHint' | 'timeoutMs'>> {
  const group = definition.group ?? inferToolGroup(definition.name);
  const alwaysLoad = definition.alwaysLoad ?? CORE_ALWAYS_LOAD_TOOLS.has(definition.name);
  const searchHint = definition.searchHint ?? `${definition.name.replace(/_/g, ' ')} ${GROUP_HINTS[group]}`;
  const timeoutMs = definition.timeoutMs ?? defaultToolTimeoutMs(definition.name, group);
  return { group, alwaysLoad, searchHint, timeoutMs };
}

export function applyHexestraToolMetadata(tools: AgentToolDefinition[]): AgentToolDefinition[] {
  return tools.map((tool) => ({
    ...tool,
    ...resolveHexestraToolMetadata(tool),
  }));
}
