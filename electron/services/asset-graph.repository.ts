import { DatabaseSync } from 'node:sqlite';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  createAssetRecord,
  hostAssetId,
  normalizeOperationalAssetStatus,
  type AssetRecord,
} from './asset-record';
import { normalizeIpAddress } from './ip-address';
import type { ManagedRecordKind } from '../contracts/records';
import { projectDataPath } from './project-registry';

export const LOCAL_ASSET_ID = 'local-operator';
const SCHEMA_VERSION = 5;
const DEFAULT_LAYOUT_KEY: GraphPerspective = 'domain';

export type RelationType = 'belongs_to' | 'resolves_to' | 'connected_to' | 'attack_path';
export type RelationSemantic =
  | 'subdomain_of'
  | 'member_of_subnet'
  | 'port_of'
  | 'service_of'
  | 'api_of'
  | 'endpoint_of'
  | 'parameter_of'
  | 'dns_resolves'
  | 'served_by'
  | 'secures'
  | 'authenticates_to'
  | 'attack_step';
export type GraphPerspective = 'network' | 'domain' | 'application';

export interface GraphRelation {
  id: string;
  source: string;
  target: string;
  type: RelationType;
  semantic?: RelationSemantic;
  label?: string;
  metadata?: Record<string, string>;
}

export interface GraphLayoutState {
  perspective: GraphPerspective;
  view: { x: number; y: number; scale: number };
  positions: Record<string, { x: number; y: number }>;
}

export type AssetChangeKind = 'asset_added' | 'endpoint_added' | 'endpoint_changed' | 'asset_updated';
export type FindingKind = 'observation' | 'lead' | 'hypothesis' | 'behavior' | 'access' | 'note';
export type FindingConfidence = 'low' | 'medium' | 'high';
export type FindingStatus = 'active' | 'used' | 'archived';
export type VulnerabilitySeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type VulnerabilityStatus = 'confirmed' | 'remediation' | 'resolved' | 'accepted';

export interface ScanRunRecord {
  id: string;
  tool: string;
  sourceAssetId?: string;
  startedAt: string;
  completedAt: string;
  changeCount: number;
}

export interface AssetChangeRecord {
  id: string;
  scanRunId: string;
  assetId?: string;
  kind: AssetChangeKind;
  field?: string;
  label: string;
  before?: string;
  after?: string;
  observedAt: string;
}

export interface FindingRecord {
  id: string;
  assetId?: string;
  title: string;
  kind: FindingKind;
  confidence: FindingConfidence;
  status: FindingStatus;
  description: string;
  evidenceIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface VulnerabilityRecord {
  id: string;
  assetId: string;
  title: string;
  severity: VulnerabilitySeverity;
  status: VulnerabilityStatus;
  description: string;
  impact: string;
  remediation: string;
  cve?: string;
  cwe?: string;
  cvss?: number;
  findingIds: string[];
  evidenceIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface EvidenceRecord {
  id: string;
  assetId: string;
  sourceAssetId?: string;
  title: string;
  tool: string;
  kind: string;
  content: string;
  findingIds: string[];
  vulnerabilityIds: string[];
  observedAt: string;
  updatedAt: string;
}

export type ReportStatus = 'draft' | 'final';

export interface ReportRecord {
  id: string;
  title: string;
  status: ReportStatus;
  summary: string;
  content: string;
  findingIds: string[];
  vulnerabilityIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type ReportPatchOperation =
  | { type: 'append'; content: string }
  | { type: 'prepend'; content: string }
  | { type: 'replace_text'; target: string; replacement: string; replaceAll?: boolean }
  | { type: 'upsert_section'; heading: string; content: string; level?: number };

export interface ReportPatchInput {
  id: string;
  title?: string;
  summary?: string;
  status?: ReportStatus;
  findingIds?: string[];
  vulnerabilityIds?: string[];
  addFindingIds?: string[];
  addVulnerabilityIds?: string[];
  operations?: ReportPatchOperation[];
}

export interface ReportPatchResult {
  report: ReportRecord;
  appliedOperations: number;
  finalizationErrors?: string[];
}

export interface ReportScaffoldInput {
  id?: string;
  title: string;
  reportType?: 'final' | 'phase' | 'single';
  language?: 'en' | 'zh';
  summary?: string;
  findingIds?: string[];
  vulnerabilityIds?: string[];
}

export interface ReportScaffoldResult {
  report: ReportRecord;
  sectionHeadings: string[];
  todoCount: number;
}

export function validateFinalReportContent(
  status: ReportStatus,
  content: string,
  vulnerabilities: readonly Pick<VulnerabilityRecord, 'id' | 'title'>[],
) {
  if (status !== 'final' || vulnerabilities.length === 0) return;

  const normalizedContent = content.toLocaleLowerCase();
  const missingTitles = vulnerabilities
    .filter(({ id, title }) => {
      const hasTitle = title.trim().length > 0 && normalizedContent.includes(title.trim().toLocaleLowerCase());
      const hasId = id.trim().length > 0 && normalizedContent.includes(id.trim().toLocaleLowerCase());
      return !hasTitle && !hasId;
    })
    .map(({ id, title }) => `${id} (${title})`);
  const reproductionSections = markdownSections(content, 'Reproduction Steps?|复现步骤');
  const numberedReproductionSections = reproductionSections.filter((section) => /(?:^|\n)\s*\d+[.)]\s+\S/m.test(section));
  const observableSections = markdownSections(content, 'Observable Results?|可观察结果');
  const errors: string[] = [];
  if (missingTitles.length) errors.push(`missing linked Vulnerability title(s): ${missingTitles.join(', ')}`);
  if (reproductionSections.length < vulnerabilities.length) {
    errors.push(`requires ${vulnerabilities.length} Reproduction Steps section(s), found ${reproductionSections.length}`);
  }
  if (numberedReproductionSections.length < vulnerabilities.length) {
    errors.push(`requires numbered steps in ${vulnerabilities.length} reproduction section(s), found ${numberedReproductionSections.length}`);
  }
  if (observableSections.length < vulnerabilities.length) {
    errors.push(`requires ${vulnerabilities.length} Observable Results section(s), found ${observableSections.length}`);
  }
  const unresolvedTodos = content.match(/<!--\s*TODO:[^>]*-->/gi)?.length ?? 0;
  if (unresolvedTodos > 0) {
    errors.push(`contains ${unresolvedTodos} unresolved TODO placeholder(s)`);
  }
  if (errors.length) {
    throw new Error(
      `Final report is incomplete: ${errors.join('; ')}. Keep work in status="draft" and use report_patch to fill only missing sections before finalizing.`,
    );
  }
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function applyReportPatchOperation(content: string, operation: ReportPatchOperation, index: number): string {
  if (operation.type === 'append') {
    const addition = operation.content.trimStart();
    if (!addition) return content;
    return content.trimEnd() ? `${content.trimEnd()}\n\n${addition}` : addition;
  }
  if (operation.type === 'prepend') {
    const prefix = operation.content.trimEnd();
    if (!prefix) return content;
    return content.trimStart() ? `${prefix}\n\n${content.trimStart()}` : prefix;
  }
  if (operation.type === 'replace_text') {
    if (!operation.target) {
      throw new Error(`Patch operation #${index + 1} (replace_text) requires non-empty target`);
    }
    const firstIndex = content.indexOf(operation.target);
    if (firstIndex === -1) {
      throw new Error(`Patch operation #${index + 1} (replace_text) failed: target text not found`);
    }
    if (operation.replaceAll) {
      return content.split(operation.target).join(operation.replacement);
    }
    const secondIndex = content.indexOf(operation.target, firstIndex + operation.target.length);
    if (secondIndex !== -1) {
      throw new Error(`Patch operation #${index + 1} (replace_text) failed: target text matched multiple times; include more context or set replaceAll=true`);
    }
    return `${content.slice(0, firstIndex)}${operation.replacement}${content.slice(firstIndex + operation.target.length)}`;
  }

  // upsert_section: replace matching Markdown heading block or append if absent
  const targetHeading = operation.heading.trim().replace(/^#{1,6}\s+/, '').trim();
  if (!targetHeading) {
    throw new Error(`Patch operation #${index + 1} (upsert_section) requires non-empty heading`);
  }
  const headingPattern = new RegExp(`^(#{1,6})\\s+${escapeRegExp(targetHeading)}\\s*$`, 'im');
  const match = headingPattern.exec(content);
  const body = operation.content.trim();
  const hasOwnHeading = (text: string, level: number) => {
    const leading = text.match(/^(#{1,6})\s+(.+)/);
    return Boolean(leading && leading[1].length <= level);
  };
  if (!match || match.index === undefined) {
    const level = Math.min(6, Math.max(1, operation.level ?? 3));
    const block = hasOwnHeading(body, level) ? body : `${'#'.repeat(level)} ${targetHeading}\n\n${body}`;
    return content.trimEnd() ? `${content.trimEnd()}\n\n${block}` : block;
  }

  const matchedLevel = match[1].length;
  const sectionStart = match.index;
  const afterHeadingLine = sectionStart + match[0].length;
  const rest = content.slice(afterHeadingLine);
  const nextHeadingMatch = new RegExp(`\\n(#{1,${matchedLevel}})\\s+\\S`, 'm').exec(rest);
  const sectionEnd = nextHeadingMatch ? afterHeadingLine + nextHeadingMatch.index : content.length;
  const replacementBlock = hasOwnHeading(body, matchedLevel)
    ? body
    : `${'#'.repeat(matchedLevel)} ${targetHeading}\n\n${body}`;
  const before = content.slice(0, sectionStart).trimEnd();
  const after = content.slice(sectionEnd).trimStart();
  return [before, replacementBlock, after].filter(Boolean).join('\n\n');
}

function markdownSections(content: string, labelPattern: string) {
  const heading = new RegExp(
    `(?:^|\\n)\\s*(?:#{1,6}\\s*)?(?:\\*\\*)?(?:${labelPattern})(?:\\*\\*)?\\s*:?\\s*(?=\\n|$)`,
    'gim',
  );
  const matches = [...content.matchAll(heading)];
  return matches.map((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const end = matches[index + 1]?.index ?? content.length;
    return content.slice(start, end);
  });
}

export interface StoredTarget {
  id: string;
  ip: string;
  hostname?: string;
  domains: string[];
  os?: string;
  status: string;
  tags: string[];
  ports: Array<{
    id: string;
    port: number;
    protocol: string;
    state: string;
    service?: string;
    version?: string;
    firstSeen: string;
    lastSeen: string;
  }>;
  services: Array<{
    port: number;
    protocol: string;
    name: string;
    version?: string;
    product?: string;
    extra?: string;
  }>;
  vulnCount: number;
  aiSummary?: string;
  firstSeen: string;
  lastUpdated: string;
}

interface AssetRow {
  id: string;
  semantic_key: string;
  type: string;
  label: string;
  status: string;
  properties_json: string;
  tags_json: string;
  vuln_count: number;
  ai_summary: string | null;
  first_seen: string;
  last_updated: string;
}

interface EndpointRow {
  port_asset_id: string;
  host_asset_id: string;
  port: number;
  protocol: string;
  state: string;
  service: string | null;
  version: string | null;
  product: string | null;
  extra: string | null;
  first_seen: string;
  last_seen: string;
}

interface RelationRow {
  id: string;
  source_asset_id: string;
  target_asset_id: string;
  type: RelationType;
  semantic: RelationSemantic | null;
  label: string | null;
  metadata_json: string;
  evidence_count: number;
  first_seen: string;
  last_seen: string;
}

export class AssetGraphRepository {
  readonly databasePath: string;
  private readonly db: DatabaseSync;

  constructor(sessionPath: string) {
    const statePath = projectDataPath(sessionPath);
    fs.mkdirSync(statePath, { recursive: true });
    this.databasePath = path.join(statePath, 'engagement.db');
    this.backupV3Database();
    this.db = new DatabaseSync(this.databasePath);
    try {
      this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
      const versionRow = this.db.prepare('PRAGMA user_version').get() as unknown as { user_version: number };
      if (![0, 1, 2, 3, 4, SCHEMA_VERSION].includes(versionRow.user_version)) {
        throw new Error(`Unsupported engagement database schema ${versionRow.user_version}; expected ${SCHEMA_VERSION}`);
      }
      if (versionRow.user_version === 0 || versionRow.user_version === SCHEMA_VERSION) {
        this.createSchema();
      } else {
        if (versionRow.user_version === 1) this.replaceLegacyFindingSchema();
        this.ensureColumn('evidence', 'title', "TEXT NOT NULL DEFAULT ''");
        this.ensureColumn('evidence', 'updated_at', "TEXT NOT NULL DEFAULT ''");
        this.ensureColumn('reports', 'vulnerability_ids_json', "TEXT NOT NULL DEFAULT '[]'");
        if (versionRow.user_version < 3) this.removeGeneratedRegistrationEvidence();
        if (versionRow.user_version < 4) this.migrateSchemaV4();
        if (versionRow.user_version < 5) this.migrateSchemaV5();
        this.createSchema();
      }
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      this.ensureLocalAsset();
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private backupV3Database() {
    if (!fs.existsSync(this.databasePath)) return;
    const backupPath = `${this.databasePath}.v3-backup`;
    if (fs.existsSync(backupPath)) return;
    const probe = new DatabaseSync(this.databasePath);
    try {
      const row = probe.prepare('PRAGMA user_version').get() as unknown as { user_version: number };
      if (row.user_version !== 3) return;
      probe.exec(`VACUUM INTO '${backupPath.replaceAll("'", "''")}'`);
    } finally {
      probe.close();
    }
  }

  private migrateSchemaV4() {
    const endpoints = this.db.prepare('SELECT * FROM endpoints').all() as unknown as EndpointRow[];
    this.db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
    try {
      this.db.exec(`
        CREATE TABLE assets_v4 (
          id TEXT PRIMARY KEY,
          semantic_key TEXT NOT NULL UNIQUE,
          type TEXT NOT NULL CHECK(type IN ('local','host','domain','subnet','port','service','webapp','api','endpoint','parameter','certificate','identity')),
          label TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('untested','in_progress','scanned','vulnerable','compromised','out_of_scope')),
          properties_json TEXT NOT NULL DEFAULT '{}',
          tags_json TEXT NOT NULL DEFAULT '[]',
          vuln_count INTEGER NOT NULL DEFAULT 0,
          ai_summary TEXT,
          first_seen TEXT NOT NULL,
          last_updated TEXT NOT NULL
        );
        INSERT INTO assets_v4 SELECT * FROM assets;

        CREATE TABLE endpoints_v4 (
          port_asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
          host_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
          port INTEGER NOT NULL CHECK(port BETWEEN 1 AND 65535),
          protocol TEXT NOT NULL,
          state TEXT NOT NULL,
          service TEXT,
          version TEXT,
          product TEXT,
          extra TEXT,
          first_seen TEXT NOT NULL,
          last_seen TEXT NOT NULL,
          UNIQUE(host_asset_id, port, protocol)
        );

        CREATE TABLE relations_v4 (
          id TEXT PRIMARY KEY,
          source_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
          target_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
          type TEXT NOT NULL CHECK(type IN ('belongs_to','resolves_to','connected_to','attack_path')),
          semantic TEXT CHECK(semantic IS NULL OR semantic IN ('subdomain_of','member_of_subnet','port_of','service_of','api_of','endpoint_of','parameter_of','dns_resolves','served_by','secures','authenticates_to','attack_step')),
          label TEXT,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          evidence_count INTEGER NOT NULL DEFAULT 1,
          first_seen TEXT NOT NULL,
          last_seen TEXT NOT NULL,
          UNIQUE(source_asset_id, target_asset_id, type),
          CHECK(source_asset_id <> target_asset_id)
        );
        INSERT INTO relations_v4 (
          id, source_asset_id, target_asset_id, type, semantic, label,
          metadata_json, evidence_count, first_seen, last_seen
        ) SELECT id, source_asset_id, target_asset_id, type, NULL, label,
          metadata_json, evidence_count, first_seen, last_seen FROM relations;

        CREATE TABLE graph_positions_v4 (
          perspective TEXT NOT NULL CHECK(perspective IN ('network','domain','application')),
          asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
          x REAL NOT NULL,
          y REAL NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY(perspective, asset_id)
        );
        INSERT INTO graph_positions_v4 SELECT 'domain', asset_id, x, y, updated_at FROM graph_positions;
        CREATE TABLE graph_views_v4 (
          perspective TEXT PRIMARY KEY CHECK(perspective IN ('network','domain','application')),
          x REAL NOT NULL,
          y REAL NOT NULL,
          scale REAL NOT NULL CHECK(scale > 0),
          updated_at TEXT NOT NULL
        );
        INSERT INTO graph_views_v4 SELECT 'domain', x, y, scale, updated_at FROM graph_views;
      `);

      const insertAsset = this.db.prepare(`
        INSERT OR IGNORE INTO assets_v4 (
          id, semantic_key, type, label, status, properties_json, tags_json,
          vuln_count, ai_summary, first_seen, last_updated
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertEndpoint = this.db.prepare(`
        INSERT INTO endpoints_v4 (
          port_asset_id, host_asset_id, port, protocol, state, service,
          version, product, extra, first_seen, last_seen
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertRelation = this.db.prepare(`
        INSERT OR IGNORE INTO relations_v4 (
          id, source_asset_id, target_asset_id, type, semantic, label,
          metadata_json, evidence_count, first_seen, last_seen
        ) VALUES (?, ?, ?, 'belongs_to', ?, NULL, '{}', 1, ?, ?)
      `);
      for (const endpoint of endpoints) {
        const portAsset = createAssetRecord(
          'port',
          `${endpoint.host_asset_id}:${endpoint.protocol.toLowerCase()}:${endpoint.port}`,
          {
            hostAssetId: endpoint.host_asset_id,
            port: endpoint.port,
            protocol: endpoint.protocol.toLowerCase(),
            state: endpoint.state,
          },
          ['schema-v4-migration'],
        );
        insertAsset.run(
          portAsset.id, portAsset.key, portAsset.type, `${endpoint.port}/${endpoint.protocol}`,
          endpoint.state === 'open' ? 'scanned' : 'untested', JSON.stringify(portAsset.properties),
          JSON.stringify(portAsset.tags), 0, null, endpoint.first_seen, endpoint.last_seen,
        );
        insertEndpoint.run(
          portAsset.id, endpoint.host_asset_id, endpoint.port,
          endpoint.protocol, endpoint.state, endpoint.service, endpoint.version,
          endpoint.product, endpoint.extra, endpoint.first_seen, endpoint.last_seen,
        );
        insertRelation.run(
          relationId(portAsset.id, 'belongs_to', endpoint.host_asset_id),
          portAsset.id, endpoint.host_asset_id, 'port_of', endpoint.first_seen, endpoint.last_seen,
        );
        if (endpoint.service) {
          const serviceAsset = createAssetRecord(
            'service',
            `${portAsset.id}:${endpoint.service.trim().toLowerCase()}`,
            {
              portAssetId: portAsset.id,
              name: endpoint.service,
              ...(endpoint.version ? { version: endpoint.version } : {}),
              ...(endpoint.product ? { product: endpoint.product } : {}),
              ...(endpoint.extra ? { extra: endpoint.extra } : {}),
            },
            ['schema-v4-migration'],
          );
          insertAsset.run(
            serviceAsset.id, serviceAsset.key, serviceAsset.type, endpoint.service,
            'scanned', JSON.stringify(serviceAsset.properties), JSON.stringify(serviceAsset.tags),
            0, null, endpoint.first_seen, endpoint.last_seen,
          );
          insertRelation.run(
            relationId(serviceAsset.id, 'belongs_to', portAsset.id),
            serviceAsset.id, portAsset.id, 'service_of', endpoint.first_seen, endpoint.last_seen,
          );
        }
      }

      this.db.exec(`
        DROP TABLE endpoints;
        DROP TABLE relations;
        DROP TABLE graph_positions;
        DROP TABLE graph_views;
        DROP TABLE assets;
        ALTER TABLE assets_v4 RENAME TO assets;
        ALTER TABLE endpoints_v4 RENAME TO endpoints;
        ALTER TABLE relations_v4 RENAME TO relations;
        ALTER TABLE graph_positions_v4 RENAME TO graph_positions;
        ALTER TABLE graph_views_v4 RENAME TO graph_views;
      `);
      const violations = this.db.prepare('PRAGMA foreign_key_check').all();
      if (violations.length) throw new Error('Schema v4 migration left invalid foreign keys');
      this.db.exec('COMMIT; PRAGMA foreign_keys = ON;');
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* transaction may already be closed */ }
      this.db.exec('PRAGMA foreign_keys = ON;');
      throw error;
    }
  }

  private migrateSchemaV5() {
    // Scope annotations are projections, never durable asset status. Rebuild
    // the asset table so the final CHECK constraint cannot accept the legacy
    // projection again, while preserving every canonical asset column and ID.
    this.db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
    try {
      this.db.exec(`
        CREATE TABLE assets_v5 (
          id TEXT PRIMARY KEY,
          semantic_key TEXT NOT NULL UNIQUE,
          type TEXT NOT NULL CHECK(type IN ('local','host','domain','subnet','port','service','webapp','api','endpoint','parameter','certificate','identity')),
          label TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('untested','in_progress','scanned','vulnerable','compromised')),
          properties_json TEXT NOT NULL DEFAULT '{}',
          tags_json TEXT NOT NULL DEFAULT '[]',
          vuln_count INTEGER NOT NULL DEFAULT 0,
          ai_summary TEXT,
          first_seen TEXT NOT NULL,
          last_updated TEXT NOT NULL
        );
        INSERT INTO assets_v5
          SELECT id, semantic_key, type, label,
            CASE WHEN status = 'out_of_scope' THEN 'untested' ELSE status END,
            properties_json, tags_json, vuln_count, ai_summary, first_seen, last_updated
          FROM assets;
        DROP TABLE assets;
        ALTER TABLE assets_v5 RENAME TO assets;
      `);
      const violations = this.db.prepare('PRAGMA foreign_key_check').all();
      if (violations.length) throw new Error('Schema v5 migration left invalid foreign keys');
      this.db.exec('COMMIT; PRAGMA foreign_keys = ON;');
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* transaction may already be closed */ }
      this.db.exec('PRAGMA foreign_keys = ON;');
      throw error;
    }
  }

  close() {
    this.db.close();
  }

  private replaceLegacyFindingSchema() {
    this.db.exec(`
      BEGIN IMMEDIATE;
      DROP TABLE IF EXISTS finding_evidence;
      DROP TABLE IF EXISTS findings;
      UPDATE reports SET finding_ids_json = '[]';
      COMMIT;
    `);
  }

  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  listTargets(): StoredTarget[] {
    const rows = this.db.prepare("SELECT * FROM assets WHERE type = 'host' ORDER BY last_updated DESC").all() as unknown as AssetRow[];
    const endpointStatement = this.db.prepare('SELECT * FROM endpoints WHERE host_asset_id = ? ORDER BY port, protocol');
    return rows.map((row) => this.targetFromRows(
      row,
      endpointStatement.all(row.id) as unknown as EndpointRow[],
    ));
  }

  getTarget(targetId: string): StoredTarget | null {
    const row = this.db.prepare("SELECT * FROM assets WHERE id = ? AND type = 'host'").get(targetId) as unknown as AssetRow | undefined;
    if (!row) return null;
    const endpoints = this.db.prepare('SELECT * FROM endpoints WHERE host_asset_id = ? ORDER BY port, protocol').all(row.id) as unknown as EndpointRow[];
    return this.targetFromRows(row, endpoints);
  }

  upsertTarget(candidate: StoredTarget): StoredTarget {
    candidate = { ...candidate, ip: normalizeIpAddress(candidate.ip) };
    const now = new Date().toISOString();
    const candidateStatus = normalizeOperationalAssetStatus(candidate.status);
    const existingRow = this.db.prepare("SELECT * FROM assets WHERE semantic_key = ? AND type = 'host'").get(`host:${candidate.ip}`) as unknown as AssetRow | undefined;
    const existing = existingRow ? this.getTarget(existingRow.id) : null;
    const merged: StoredTarget = existing ? {
      ...existing,
      hostname: candidate.hostname || existing.hostname,
      domains: unique([...existing.domains, ...(candidate.domains ?? [])]),
      os: candidate.os || existing.os,
      status: candidateStatus === 'untested' ? existing.status : candidateStatus,
      tags: unique([...existing.tags, ...(candidate.tags ?? [])]),
      ports: mergePorts(existing.ports, candidate.ports ?? [], now),
      services: mergeServices(existing.services, candidate.services ?? []),
      vulnCount: Math.max(existing.vulnCount, candidate.vulnCount ?? 0),
      aiSummary: candidate.aiSummary ?? existing.aiSummary,
      lastUpdated: now,
    } : {
      ...candidate,
      status: candidateStatus,
      domains: unique(candidate.domains ?? []),
      tags: unique(candidate.tags ?? []),
      ports: candidate.ports ?? [],
      services: candidate.services ?? [],
      firstSeen: candidate.firstSeen || now,
      lastUpdated: candidate.lastUpdated || now,
    };
    const id = existing?.id ?? hostAssetId(candidate.ip);
    const properties = {
      ip: merged.ip,
      ...(merged.hostname ? { hostname: merged.hostname } : {}),
      domains: merged.domains,
      ...(merged.os ? { os: merged.os } : {}),
    };
    this.writeAssetRow({
      id,
      semanticKey: `host:${merged.ip}`,
      type: 'host',
      label: merged.ip,
      status: merged.status,
      properties,
      tags: merged.tags,
      vulnCount: merged.vulnCount,
      aiSummary: merged.aiSummary,
      firstSeen: merged.firstSeen,
      lastUpdated: merged.lastUpdated,
    });
    for (const port of merged.ports) {
      const service = merged.services.find((item) => item.port === port.port && item.protocol === port.protocol);
      const portAsset = this.upsertAsset({
        ...createAssetRecord('port', `${id}:${port.protocol.toLowerCase()}:${port.port}`, {
          hostAssetId: id,
          port: port.port,
          protocol: port.protocol.toLowerCase(),
          state: port.state,
        }, merged.tags),
        label: `${port.port}/${port.protocol}`,
        status: port.state === 'open' ? 'scanned' : 'untested',
      });
      this.upsertRelation(portAsset.id, id, 'belongs_to', {}, 'port_of');
      this.db.prepare(`
        INSERT INTO endpoints (
          port_asset_id, host_asset_id, port, protocol, state, service, version, product, extra, first_seen, last_seen
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(host_asset_id, port, protocol) DO UPDATE SET
          state = excluded.state,
          service = COALESCE(excluded.service, endpoints.service),
          version = COALESCE(excluded.version, endpoints.version),
          product = COALESCE(excluded.product, endpoints.product),
          extra = COALESCE(excluded.extra, endpoints.extra),
          last_seen = excluded.last_seen
      `).run(
        portAsset.id,
        id,
        port.port,
        port.protocol,
        port.state,
        port.service ?? service?.name ?? null,
        port.version ?? service?.version ?? null,
        service?.product ?? null,
        service?.extra ?? null,
        port.firstSeen || now,
        port.lastSeen || now,
      );
      const serviceName = port.service ?? service?.name;
      if (serviceName) {
        const serviceAsset = this.upsertAsset({
          ...createAssetRecord('service', `${portAsset.id}:${serviceName.trim().toLowerCase()}`, {
            portAssetId: portAsset.id,
            name: serviceName,
            ...(port.version ?? service?.version ? { version: port.version ?? service?.version! } : {}),
            ...(service?.product ? { product: service.product } : {}),
            ...(service?.extra ? { extra: service.extra } : {}),
          }, merged.tags),
          label: serviceName,
          status: 'scanned',
        });
        this.upsertRelation(serviceAsset.id, portAsset.id, 'belongs_to', {}, 'service_of');
      }
    }
    return this.getTarget(id)!;
  }

  updateTarget(targetId: string, changes: Partial<StoredTarget>): StoredTarget {
    const current = this.getTarget(targetId);
    if (!current) throw new Error(`Target ${targetId} not found`);
    return this.upsertTarget({ ...current, ...changes, id: current.id, ip: changes.ip ?? current.ip });
  }

  listAssets(): AssetRecord[] {
    const rows = this.db.prepare("SELECT * FROM assets WHERE type NOT IN ('local', 'host') ORDER BY last_updated DESC").all() as unknown as AssetRow[];
    return rows.map((row) => this.assetFromRow(row));
  }

  getAsset(assetId: string): AssetRecord | null {
    const row = this.db.prepare("SELECT * FROM assets WHERE id = ? AND type NOT IN ('local', 'host')").get(assetId) as unknown as AssetRow | undefined;
    return row ? this.assetFromRow(row) : null;
  }

  upsertAsset(candidate: AssetRecord): AssetRecord {
    const candidateStatus = normalizeOperationalAssetStatus(candidate.status);
    const existingRow = this.db.prepare('SELECT * FROM assets WHERE semantic_key = ?').get(candidate.key) as unknown as AssetRow | undefined;
    const existing = existingRow ? this.assetFromRow(existingRow) : null;
    const now = new Date().toISOString();
    const merged: AssetRecord = existing ? {
      ...existing,
      label: candidate.label || existing.label,
      status: candidateStatus === 'untested' ? existing.status : candidateStatus,
      properties: { ...existing.properties, ...candidate.properties },
      tags: unique([...existing.tags, ...candidate.tags]),
      vulnCount: Math.max(existing.vulnCount, candidate.vulnCount),
      aiSummary: candidate.aiSummary ?? existing.aiSummary,
      lastUpdated: now,
    } : { ...candidate, status: candidateStatus };
    this.writeAssetRow({
      id: existing?.id ?? merged.id,
      semanticKey: merged.key,
      type: merged.type,
      label: merged.label,
      status: merged.status,
      properties: merged.properties,
      tags: merged.tags,
      vulnCount: merged.vulnCount,
      aiSummary: merged.aiSummary,
      firstSeen: merged.firstSeen,
      lastUpdated: merged.lastUpdated,
    });
    return this.assetFromRow(this.db.prepare('SELECT * FROM assets WHERE semantic_key = ?').get(merged.key) as unknown as AssetRow);
  }

  updateAsset(assetId: string, changes: Partial<AssetRecord>): AssetRecord {
    const row = this.db.prepare("SELECT * FROM assets WHERE id = ? AND type NOT IN ('local', 'host')").get(assetId) as unknown as AssetRow | undefined;
    if (!row) throw new Error(`Asset ${assetId} not found`);
    const current = this.assetFromRow(row);
    return this.upsertAsset({
      ...current,
      ...changes,
      id: current.id,
      key: current.key,
      type: current.type,
      lastUpdated: new Date().toISOString(),
    });
  }

  hasAsset(assetId: string) {
    return Boolean(this.db.prepare('SELECT id FROM assets WHERE id = ?').get(assetId));
  }

  listRelations(): GraphRelation[] {
    const rows = this.db.prepare('SELECT * FROM relations ORDER BY first_seen, id').all() as unknown as RelationRow[];
    return rows.map((row) => ({
      id: row.id,
      source: row.source_asset_id,
      target: row.target_asset_id,
      type: row.type,
      semantic: row.semantic ?? undefined,
      label: row.label ?? undefined,
      metadata: {
        ...parseObject(row.metadata_json),
        firstSeen: row.first_seen,
        lastSeen: row.last_seen,
        evidenceCount: String(row.evidence_count),
      },
    }));
  }

  upsertRelation(
    sourceId: string | undefined,
    targetId: string,
    type: RelationType,
    metadata: Record<string, string> = {},
    semantic?: RelationSemantic,
  ): { edge: GraphRelation | null; created: boolean } {
    const source = sourceId && this.hasAsset(sourceId) ? sourceId : LOCAL_ASSET_ID;
    if (!this.hasAsset(targetId) || source === targetId) return { edge: null, created: false };
    const id = relationId(source, type, targetId);
    const existing = this.db.prepare('SELECT id FROM relations WHERE id = ?').get(id);
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO relations (
        id, source_asset_id, target_asset_id, type, semantic, label, metadata_json, evidence_count, first_seen, last_seen
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(source_asset_id, target_asset_id, type) DO UPDATE SET
        semantic = COALESCE(excluded.semantic, relations.semantic),
        label = COALESCE(excluded.label, relations.label),
        metadata_json = excluded.metadata_json,
        evidence_count = relations.evidence_count + 1,
        last_seen = excluded.last_seen
    `).run(id, source, targetId, type, semantic ?? null, metadata.label ?? null, JSON.stringify(metadata), now, now);
    const edge = this.listRelations().find((candidate) => candidate.id === id) ?? null;
    return { edge, created: !existing };
  }

  listEvidence(): EvidenceRecord[] {
    const rows = this.db.prepare('SELECT * FROM evidence ORDER BY updated_at DESC, observed_at DESC').all() as unknown as EvidenceRow[];
    const findingLinks = this.db.prepare('SELECT finding_id FROM finding_evidence WHERE evidence_id = ? ORDER BY finding_id');
    const vulnerabilityLinks = this.db.prepare('SELECT vulnerability_id FROM vulnerability_evidence WHERE evidence_id = ? ORDER BY vulnerability_id');
    return rows.map((row) => evidenceFromRow(
      row,
      (findingLinks.all(row.id) as unknown as Array<{ finding_id: string }>).map((link) => link.finding_id),
      (vulnerabilityLinks.all(row.id) as unknown as Array<{ vulnerability_id: string }>).map((link) => link.vulnerability_id),
    ));
  }

  upsertEvidence(input: Partial<EvidenceRecord> & Pick<EvidenceRecord, 'assetId' | 'title' | 'content'>): EvidenceRecord {
    if (!this.hasAsset(input.assetId)) throw new Error(`Asset ${input.assetId} not found`);
    if (input.sourceAssetId && !this.hasAsset(input.sourceAssetId)) {
      throw new Error(`Source asset ${input.sourceAssetId} not found`);
    }
    const id = input.id ?? `evidence-${crypto.randomUUID()}`;
    const existing = this.db.prepare('SELECT * FROM evidence WHERE id = ?').get(id) as unknown as EvidenceRow | undefined;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO evidence (
        id, asset_id, source_asset_id, title, tool, kind, detail, observed_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        asset_id=excluded.asset_id, source_asset_id=excluded.source_asset_id,
        title=excluded.title, tool=excluded.tool, kind=excluded.kind,
        detail=excluded.detail, updated_at=excluded.updated_at
    `).run(
      id,
      input.assetId,
      input.sourceAssetId ?? existing?.source_asset_id ?? LOCAL_ASSET_ID,
      input.title.trim().slice(0, 300),
      (input.tool ?? existing?.tool ?? 'manual').trim().slice(0, 100),
      (input.kind ?? existing?.kind ?? 'note').trim().slice(0, 100),
      input.content.slice(0, 500_000),
      existing?.observed_at ?? input.observedAt ?? now,
      now,
    );
    return this.listEvidence().find((record) => record.id === id)!;
  }

  recordScanRun(tool: string, sourceId?: string) {
    const id = `scan-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const source = sourceId && this.hasAsset(sourceId) ? sourceId : LOCAL_ASSET_ID;
    this.db.prepare(`
      INSERT INTO scan_runs (id, tool, source_asset_id, started_at, completed_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, tool.slice(0, 100), source, now, now);
    return id;
  }

  listScanRuns(limit = 100): ScanRunRecord[] {
    const rows = this.db.prepare(`
      SELECT s.*, COUNT(c.id) AS change_count
      FROM scan_runs s
      LEFT JOIN asset_changes c ON c.scan_run_id = s.id
      GROUP BY s.id
      ORDER BY s.completed_at DESC
      LIMIT ?
    `).all(Math.max(1, Math.min(limit, 500))) as unknown as Array<{
      id: string; tool: string; source_asset_id: string | null; started_at: string; completed_at: string; change_count: number;
    }>;
    return rows.map((row) => ({
      id: row.id,
      tool: row.tool,
      sourceAssetId: row.source_asset_id ?? undefined,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      changeCount: Number(row.change_count),
    }));
  }

  recordAssetChange(scanRunId: string, change: Omit<AssetChangeRecord, 'id' | 'scanRunId' | 'observedAt'>) {
    const id = `change-${crypto.randomUUID()}`;
    const observedAt = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO asset_changes (id, scan_run_id, asset_id, kind, field, label, before_value, after_value, observed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, scanRunId, change.assetId ?? null, change.kind, change.field ?? null,
      change.label.slice(0, 500), change.before ?? null, change.after ?? null, observedAt,
    );
    return { id, scanRunId, observedAt, ...change };
  }

  listAssetChanges(limit = 200): AssetChangeRecord[] {
    const rows = this.db.prepare(`SELECT * FROM asset_changes ORDER BY observed_at DESC LIMIT ?`)
      .all(Math.max(1, Math.min(limit, 1_000))) as unknown as Array<{
        id: string; scan_run_id: string; asset_id: string | null; kind: AssetChangeKind;
        field: string | null; label: string; before_value: string | null; after_value: string | null; observed_at: string;
      }>;
    return rows.map((row) => ({
      id: row.id,
      scanRunId: row.scan_run_id,
      assetId: row.asset_id ?? undefined,
      kind: row.kind,
      field: row.field ?? undefined,
      label: row.label,
      before: row.before_value ?? undefined,
      after: row.after_value ?? undefined,
      observedAt: row.observed_at,
    }));
  }

  listFindings(): FindingRecord[] {
    const rows = this.db.prepare('SELECT * FROM findings ORDER BY updated_at DESC').all() as unknown as FindingRow[];
    const links = this.db.prepare('SELECT evidence_id FROM finding_evidence WHERE finding_id = ? ORDER BY evidence_id');
    return rows.map((row) => findingFromRow(
      row,
      (links.all(row.id) as unknown as Array<{ evidence_id: string }>).map((link) => link.evidence_id),
    ));
  }

  upsertFinding(input: Partial<FindingRecord> & Pick<FindingRecord, 'title'>): FindingRecord {
    const id = input.id ?? `finding-${crypto.randomUUID()}`;
    const existing = this.db.prepare('SELECT * FROM findings WHERE id = ?').get(id) as unknown as FindingRow | undefined;
    const assetId = Object.prototype.hasOwnProperty.call(input, 'assetId')
      ? input.assetId || null
      : existing?.asset_id ?? null;
    if (assetId && !this.hasAsset(assetId)) throw new Error(`Asset ${assetId} not found`);
    const evidenceIds = input.evidenceIds ? unique(input.evidenceIds) : null;
    for (const evidenceId of evidenceIds ?? []) {
      if (!this.db.prepare('SELECT id FROM evidence WHERE id = ?').get(evidenceId)) {
        throw new Error(`Evidence ${evidenceId} not found`);
      }
    }
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO findings (
        id, asset_id, title, kind, confidence, status, description, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        asset_id=excluded.asset_id, title=excluded.title, kind=excluded.kind,
        confidence=excluded.confidence, status=excluded.status,
        description=excluded.description, updated_at=excluded.updated_at
    `).run(
      id,
      assetId,
      input.title.trim().slice(0, 300),
      input.kind ?? existing?.kind ?? 'observation',
      input.confidence ?? existing?.confidence ?? 'medium',
      input.status ?? existing?.status ?? 'active',
      input.description ?? existing?.description ?? '',
      existing?.created_at ?? now,
      now,
    );
    if (evidenceIds) {
      this.db.prepare('DELETE FROM finding_evidence WHERE finding_id = ?').run(id);
      const link = this.db.prepare('INSERT INTO finding_evidence (finding_id, evidence_id) VALUES (?, ?)');
      for (const evidenceId of evidenceIds) link.run(id, evidenceId);
    }
    return this.listFindings().find((record) => record.id === id)!;
  }

  listVulnerabilities(): VulnerabilityRecord[] {
    const rows = this.db.prepare('SELECT * FROM vulnerabilities ORDER BY updated_at DESC').all() as unknown as VulnerabilityRow[];
    const findingLinks = this.db.prepare('SELECT finding_id FROM vulnerability_findings WHERE vulnerability_id = ? ORDER BY finding_id');
    const evidenceLinks = this.db.prepare('SELECT evidence_id FROM vulnerability_evidence WHERE vulnerability_id = ? ORDER BY evidence_id');
    return rows.map((row) => vulnerabilityFromRow(
      row,
      (findingLinks.all(row.id) as unknown as Array<{ finding_id: string }>).map((link) => link.finding_id),
      (evidenceLinks.all(row.id) as unknown as Array<{ evidence_id: string }>).map((link) => link.evidence_id),
    ));
  }

  upsertVulnerability(
    input: Partial<VulnerabilityRecord> & Pick<VulnerabilityRecord, 'assetId' | 'title'>,
  ): VulnerabilityRecord {
    if (!this.hasAsset(input.assetId)) throw new Error(`Asset ${input.assetId} not found`);
    const id = input.id ?? `vulnerability-${crypto.randomUUID()}`;
    const existing = this.db.prepare('SELECT * FROM vulnerabilities WHERE id = ?').get(id) as unknown as VulnerabilityRow | undefined;
    const findingIds = input.findingIds ? unique(input.findingIds) : null;
    const evidenceIds = input.evidenceIds ? unique(input.evidenceIds) : null;
    for (const findingId of findingIds ?? []) {
      if (!this.db.prepare('SELECT id FROM findings WHERE id = ?').get(findingId)) {
        throw new Error(`Finding ${findingId} not found`);
      }
    }
    for (const evidenceId of evidenceIds ?? []) {
      if (!this.db.prepare('SELECT id FROM evidence WHERE id = ?').get(evidenceId)) {
        throw new Error(`Evidence ${evidenceId} not found`);
      }
    }
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO vulnerabilities (
        id, asset_id, title, severity, status, description, impact, remediation,
        cve, cwe, cvss, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        asset_id=excluded.asset_id, title=excluded.title, severity=excluded.severity,
        status=excluded.status, description=excluded.description, impact=excluded.impact,
        remediation=excluded.remediation, cve=excluded.cve, cwe=excluded.cwe,
        cvss=excluded.cvss, updated_at=excluded.updated_at
    `).run(
      id,
      input.assetId,
      input.title.trim().slice(0, 300),
      input.severity ?? existing?.severity ?? 'medium',
      input.status ?? existing?.status ?? 'confirmed',
      input.description ?? existing?.description ?? '',
      input.impact ?? existing?.impact ?? '',
      input.remediation ?? existing?.remediation ?? '',
      input.cve ?? existing?.cve ?? null,
      input.cwe ?? existing?.cwe ?? null,
      input.cvss ?? existing?.cvss ?? null,
      existing?.created_at ?? now,
      now,
    );
    if (findingIds) replaceLinks(this.db, 'vulnerability_findings', 'vulnerability_id', 'finding_id', id, findingIds);
    if (evidenceIds) replaceLinks(this.db, 'vulnerability_evidence', 'vulnerability_id', 'evidence_id', id, evidenceIds);
    this.refreshAssetVulnerabilityCount(input.assetId);
    if (existing && existing.asset_id !== input.assetId) this.refreshAssetVulnerabilityCount(existing.asset_id);
    return this.listVulnerabilities().find((record) => record.id === id)!;
  }

  listReports(): ReportRecord[] {
    const rows = this.db.prepare('SELECT * FROM reports ORDER BY updated_at DESC').all() as unknown as ReportRow[];
    return rows.map(reportFromRow);
  }

  upsertReport(input: Partial<ReportRecord> & Pick<ReportRecord, 'title'>): ReportRecord {
    const id = input.id ?? `report-${crypto.randomUUID()}`;
    const existing = this.db.prepare('SELECT * FROM reports WHERE id = ?').get(id) as unknown as ReportRow | undefined;
    const findingIds = input.findingIds ?? (existing ? parseStrings(existing.finding_ids_json) : []);
    const vulnerabilityIds = input.vulnerabilityIds ?? (existing ? parseStrings(existing.vulnerability_ids_json) : []);
    for (const findingId of unique(findingIds)) {
      if (!this.db.prepare('SELECT id FROM findings WHERE id = ?').get(findingId)) {
        throw new Error(`Finding ${findingId} not found`);
      }
    }
    for (const vulnerabilityId of unique(vulnerabilityIds)) {
      if (!this.db.prepare('SELECT id FROM vulnerabilities WHERE id = ?').get(vulnerabilityId)) {
        throw new Error(`Vulnerability ${vulnerabilityId} not found`);
      }
    }
    const content = input.content ?? existing?.content ?? '';
    const status = input.status ?? existing?.status ?? 'draft';
    const linkedVulnerabilities = this.listVulnerabilities()
      .filter((vulnerability) => unique(vulnerabilityIds).includes(vulnerability.id));
    validateFinalReportContent(status, content, linkedVulnerabilities);
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO reports (
        id, title, status, summary, content, finding_ids_json, vulnerability_ids_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title=excluded.title, status=excluded.status, summary=excluded.summary,
        content=excluded.content, finding_ids_json=excluded.finding_ids_json,
        vulnerability_ids_json=excluded.vulnerability_ids_json,
        updated_at=excluded.updated_at
    `).run(
      id,
      input.title.trim().slice(0, 300),
      status,
      (input.summary ?? existing?.summary ?? '').slice(0, 10_000),
      content.slice(0, 500_000),
      JSON.stringify(unique(findingIds)),
      JSON.stringify(unique(vulnerabilityIds)),
      existing?.created_at ?? now,
      now,
    );
    return this.listReports().find((record) => record.id === id)!;
  }

  patchReport(input: ReportPatchInput): ReportPatchResult {
    const existing = this.listReports().find((record) => record.id === input.id);
    if (!existing) throw new Error(`Report ${input.id} not found`);
    let nextContent = existing.content;
    const operations = input.operations ?? [];
    for (let index = 0; index < operations.length; index += 1) {
      nextContent = applyReportPatchOperation(nextContent, operations[index], index);
    }
    const nextFindingIds = unique([
      ...(input.findingIds ?? existing.findingIds),
      ...(input.addFindingIds ?? []),
    ]);
    const nextVulnerabilityIds = unique([
      ...(input.vulnerabilityIds ?? existing.vulnerabilityIds),
      ...(input.addVulnerabilityIds ?? []),
    ]);
    const nextTitle = input.title ?? existing.title;
    const nextSummary = input.summary ?? existing.summary;
    const requestedStatus = input.status ?? existing.status;

    if (requestedStatus === 'final') {
      const linkedVulnerabilities = this.listVulnerabilities()
        .filter((vulnerability) => nextVulnerabilityIds.includes(vulnerability.id));
      try {
        validateFinalReportContent('final', nextContent, linkedVulnerabilities);
      } catch (error) {
        // Persist patched content as draft so completed sections are never lost on finalization error.
        const savedDraft = this.upsertReport({
          id: existing.id,
          title: nextTitle,
          status: 'draft',
          summary: nextSummary,
          content: nextContent,
          findingIds: nextFindingIds,
          vulnerabilityIds: nextVulnerabilityIds,
        });
        return {
          report: savedDraft,
          appliedOperations: operations.length,
          finalizationErrors: [error instanceof Error ? error.message : String(error)],
        };
      }
    }

    const report = this.upsertReport({
      id: existing.id,
      title: nextTitle,
      status: requestedStatus,
      summary: nextSummary,
      content: nextContent,
      findingIds: nextFindingIds,
      vulnerabilityIds: nextVulnerabilityIds,
    });
    return { report, appliedOperations: operations.length };
  }

  scaffoldReport(input: ReportScaffoldInput): ReportScaffoldResult {
    const reportType = input.reportType ?? 'final';
    const isZh = input.language ? input.language === 'zh' : /[\u4e00-\u9fff]/.test(input.title);
    const allVulns = this.listVulnerabilities();
    const allFindings = this.listFindings();
    const allEvidence = this.listEvidence();
    const evidenceById = new Map(allEvidence.map((item) => [item.id, item]));
    const targets = this.listTargets();
    const targetById = new Map(targets.map((item) => [item.id, item]));

    const selectedVulns = input.vulnerabilityIds
      ? input.vulnerabilityIds.map((vulnId) => {
          const found = allVulns.find((item) => item.id === vulnId);
          if (!found) throw new Error(`Vulnerability ${vulnId} not found`);
          return found;
        })
      : reportType === 'final'
        ? allVulns
        : [];

    const selectedFindings = input.findingIds
      ? input.findingIds.map((findingId) => {
          const found = allFindings.find((item) => item.id === findingId);
          if (!found) throw new Error(`Finding ${findingId} not found`);
          return found;
        })
      : reportType === 'final'
        ? allFindings.filter((item) => item.status !== 'archived')
        : [];

    const severityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
    const sortedVulns = [...selectedVulns].sort((a, b) => (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9));
    const severityCounts = new Map<string, number>();
    for (const vuln of sortedVulns) {
      severityCounts.set(vuln.severity, (severityCounts.get(vuln.severity) ?? 0) + 1);
    }

    const lines: string[] = [];
    const sectionHeadings: string[] = [];
    const pushHeading = (level: number, text: string) => {
      sectionHeadings.push(text);
      lines.push(`${'#'.repeat(level)} ${text}`, '');
    };

    lines.push(`# ${input.title.trim()}`, '');
    pushHeading(2, isZh ? '执行摘要' : 'Executive Summary');
    lines.push(input.summary?.trim() || (isZh ? '<!-- TODO: 补充执行摘要与总体风险结论 -->' : '<!-- TODO: Add executive summary and overall risk assessment -->'), '');

    if (reportType !== 'single') {
      pushHeading(2, isZh ? '测试范围与资产概览' : 'Scope and Asset Overview');
      if (targets.length > 0) {
        lines.push(
          isZh ? '| Asset ID | IP / Host | 域名 | 状态 | 漏洞数 |' : '| Asset ID | IP / Host | Domains | Status | Vulnerabilities |',
          '| :--- | :--- | :--- | :--- | ---: |',
          ...targets.slice(0, 60).map((t) => `| \`${t.id}\` | ${t.ip || t.hostname || '-'} | ${(t.domains ?? []).join(', ') || '-'} | ${t.status} | ${t.vulnCount} |`),
          '',
        );
      } else {
        lines.push(isZh ? '<!-- TODO: 补充测试范围与资产清单 -->' : '<!-- TODO: Add scope and asset inventory -->', '');
      }

      pushHeading(2, isZh ? '风险汇总' : 'Risk Summary');
      lines.push(
        isZh ? '| 严重等级 | 数量 |' : '| Severity | Count |',
        '| :--- | ---: |',
        ...['critical', 'high', 'medium', 'low', 'info']
          .filter((sev) => (severityCounts.get(sev) ?? 0) > 0)
          .map((sev) => `| ${sev.toUpperCase()} | ${severityCounts.get(sev)} |`),
        '',
      );
    }

    pushHeading(2, isZh ? '漏洞详情' : 'Vulnerability Details');
    if (sortedVulns.length === 0) {
      lines.push(isZh ? '_暂无关联漏洞。_' : '_No linked vulnerabilities._', '');
    }
    sortedVulns.forEach((vuln, idx) => {
      const heading = `V${idx + 1}: ${vuln.title} (${vuln.id})`;
      pushHeading(3, heading);
      const asset = targetById.get(vuln.assetId);
      const assetLabel = asset ? `${asset.ip || asset.hostname || vuln.assetId} (\`${vuln.assetId}\`)` : `\`${vuln.assetId}\``;
      lines.push(
        `- **${isZh ? '受影响资产' : 'Affected Asset'}**: ${assetLabel}`,
        `- **${isZh ? '严重等级' : 'Severity'}**: ${vuln.severity.toUpperCase()}${vuln.cve ? ` | **CVE**: ${vuln.cve}` : ''} | **${isZh ? '状态' : 'Status'}**: ${vuln.status}`,
        '',
      );
      if (vuln.description?.trim()) {
        lines.push(vuln.description.trim(), '');
      }
      const reproHeading = isZh ? '复现步骤' : 'Reproduction Steps';
      const obsHeading = isZh ? '可观察结果' : 'Observable Results';
      const hasNumberedSteps = /(?:^|\n)\s*1[.)]\s+\S/m.test(vuln.description ?? '');
      lines.push(
        `#### ${reproHeading}`,
        '',
        hasNumberedSteps
          ? (isZh ? `1. <!-- TODO: 将上方描述整理为可独立执行的 ${vuln.id} 完整复现步骤 -->` : `1. <!-- TODO: Refine exact reproducible steps for ${vuln.id} -->`)
          : (isZh ? `1. <!-- TODO: 补充 ${vuln.id} 的精确复现命令/请求与参数 -->` : `1. <!-- TODO: Add exact reproduction requests/commands for ${vuln.id} -->`),
        '',
        `#### ${obsHeading}`,
        '',
        isZh ? `<!-- TODO: 补充 ${vuln.id} 的可观察响应与边界突破证据 -->` : `<!-- TODO: Add observable response and verification evidence for ${vuln.id} -->`,
        '',
      );
      if (vuln.impact?.trim()) {
        lines.push(`**${isZh ? '验证影响' : 'Verified Impact'}**: ${vuln.impact.trim()}`, '');
      }
      const refs: string[] = [];
      for (const evId of vuln.evidenceIds) {
        const ev = evidenceById.get(evId);
        refs.push(ev ? `\`${evId}\` (${ev.title})` : `\`${evId}\``);
      }
      for (const fId of vuln.findingIds) {
        refs.push(`\`${fId}\``);
      }
      if (refs.length) {
        lines.push(`**${isZh ? '证据与发现引用' : 'Evidence & Finding References'}**: ${refs.join(', ')}`, '');
      }
      if (vuln.remediation?.trim()) {
        lines.push(`**${isZh ? '修复建议' : 'Remediation'}**: ${vuln.remediation.trim()}`, '');
      }
    });

    if (selectedFindings.length > 0 && reportType !== 'single') {
      pushHeading(2, isZh ? '关键发现汇总' : 'Key Findings Summary');
      lines.push(
        isZh ? '| Finding ID | 标题 | 类型 | 置信度 | 状态 |' : '| Finding ID | Title | Kind | Confidence | Status |',
        '| :--- | :--- | :--- | :--- | :--- |',
        ...selectedFindings.map((f) => `| \`${f.id}\` | ${f.title} | ${f.kind} | ${f.confidence} | ${f.status} |`),
        '',
      );
    }

    if (reportType !== 'single') {
      pushHeading(2, isZh ? '修复优先级与结论' : 'Remediation Priority and Conclusion');
      lines.push(isZh ? '<!-- TODO: 补充修复优先级建议、测试限制与总结 -->' : '<!-- TODO: Add remediation priorities, testing limitations, and conclusion -->', '');
    }

    const content = lines.join('\n');
    const todoCount = (content.match(/<!-- TODO:/g) ?? []).length;
    const report = this.upsertReport({
      id: input.id,
      title: input.title,
      status: 'draft',
      summary: input.summary ?? '',
      content,
      findingIds: selectedFindings.map((f) => f.id),
      vulnerabilityIds: sortedVulns.map((v) => v.id),
    });
    return { report, sectionHeadings, todoCount };
  }

  getManagedRecord(kind: ManagedRecordKind, id: string): FindingRecord | VulnerabilityRecord | EvidenceRecord | ReportRecord | null {
    if (kind === 'finding') return this.listFindings().find((record) => record.id === id) ?? null;
    if (kind === 'vulnerability') return this.listVulnerabilities().find((record) => record.id === id) ?? null;
    if (kind === 'evidence') return this.listEvidence().find((record) => record.id === id) ?? null;
    return this.listReports().find((record) => record.id === id) ?? null;
  }

  deleteManagedRecord(kind: ManagedRecordKind, id: string): boolean {
    return this.transaction(() => {
      if (kind === 'finding') {
        const result = this.db.prepare('DELETE FROM findings WHERE id = ?').run(id);
        if (result.changes === 0) return false;
        this.pruneReportReference('finding', id);
        return true;
      }
      if (kind === 'vulnerability') {
        const row = this.db.prepare('SELECT asset_id FROM vulnerabilities WHERE id = ?').get(id) as unknown as { asset_id: string } | undefined;
        if (!row) return false;
        this.db.prepare('DELETE FROM vulnerabilities WHERE id = ?').run(id);
        this.pruneReportReference('vulnerability', id);
        this.refreshAssetVulnerabilityCount(row.asset_id);
        return true;
      }
      const table = kind === 'evidence' ? 'evidence' : 'reports';
      return this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id).changes > 0;
    });
  }

  getLayoutState(requestedPerspective?: GraphPerspective): GraphLayoutState {
    const saved = this.db.prepare("SELECT value FROM graph_settings WHERE key = 'last_perspective'").get() as unknown as { value: string } | undefined;
    const perspective = requestedPerspective ?? (isGraphPerspective(saved?.value) ? saved.value : DEFAULT_LAYOUT_KEY);
    const view = this.db.prepare('SELECT x, y, scale FROM graph_views WHERE perspective = ?').get(perspective) as unknown as { x: number; y: number; scale: number } | undefined;
    const rows = this.db.prepare('SELECT asset_id, x, y FROM graph_positions WHERE perspective = ?').all(perspective) as unknown as Array<{ asset_id: string; x: number; y: number }>;
    return {
      perspective,
      view: view ?? { x: 0, y: 0, scale: 1 },
      positions: Object.fromEntries(rows.map((row) => [row.asset_id, { x: row.x, y: row.y }])),
    };
  }

  updateLayoutState(state: Partial<GraphLayoutState>) {
    const perspective = isGraphPerspective(state.perspective)
      ? state.perspective
      : this.getLayoutState().perspective;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO graph_settings (key, value) VALUES ('last_perspective', ?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value
    `).run(perspective);
    if (state.view) {
      this.db.prepare(`
        INSERT INTO graph_views (perspective, x, y, scale, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(perspective) DO UPDATE SET x=excluded.x, y=excluded.y, scale=excluded.scale, updated_at=excluded.updated_at
      `).run(perspective, state.view.x, state.view.y, state.view.scale, now);
    }
    if (state.positions) {
      this.db.prepare('DELETE FROM graph_positions WHERE perspective = ?').run(perspective);
      const statement = this.db.prepare(`
        INSERT INTO graph_positions (perspective, asset_id, x, y, updated_at) VALUES (?, ?, ?, ?, ?)
      `);
      for (const [assetId, point] of Object.entries(state.positions)) {
        if (this.hasAsset(assetId)) statement.run(perspective, assetId, point.x, point.y, now);
      }
    }
    return this.getLayoutState(perspective);
  }

  private createSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        semantic_key TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL CHECK(type IN ('local','host','domain','subnet','port','service','webapp','api','endpoint','parameter','certificate','identity')),
        label TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('untested','in_progress','scanned','vulnerable','compromised')),
        properties_json TEXT NOT NULL DEFAULT '{}',
        tags_json TEXT NOT NULL DEFAULT '[]',
        vuln_count INTEGER NOT NULL DEFAULT 0,
        ai_summary TEXT,
        first_seen TEXT NOT NULL,
        last_updated TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS endpoints (
        port_asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
        host_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        port INTEGER NOT NULL CHECK(port BETWEEN 1 AND 65535),
        protocol TEXT NOT NULL,
        state TEXT NOT NULL,
        service TEXT,
        version TEXT,
        product TEXT,
        extra TEXT,
        first_seen TEXT NOT NULL,
        last_seen TEXT NOT NULL,
        UNIQUE(host_asset_id, port, protocol)
      );
      CREATE TABLE IF NOT EXISTS relations (
        id TEXT PRIMARY KEY,
        source_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        target_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        type TEXT NOT NULL CHECK(type IN ('belongs_to','resolves_to','connected_to','attack_path')),
        semantic TEXT CHECK(semantic IS NULL OR semantic IN ('subdomain_of','member_of_subnet','port_of','service_of','api_of','endpoint_of','parameter_of','dns_resolves','served_by','secures','authenticates_to','attack_step')),
        label TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        evidence_count INTEGER NOT NULL DEFAULT 1,
        first_seen TEXT NOT NULL,
        last_seen TEXT NOT NULL,
        UNIQUE(source_asset_id, target_asset_id, type),
        CHECK(source_asset_id <> target_asset_id)
      );
      CREATE TABLE IF NOT EXISTS scan_runs (
        id TEXT PRIMARY KEY,
        tool TEXT NOT NULL,
        source_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS evidence (
        id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        source_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        title TEXT NOT NULL DEFAULT '',
        tool TEXT NOT NULL,
        kind TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        observed_at TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS asset_changes (
        id TEXT PRIMARY KEY,
        scan_run_id TEXT NOT NULL REFERENCES scan_runs(id) ON DELETE CASCADE,
        asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        kind TEXT NOT NULL CHECK(kind IN ('asset_added','endpoint_added','endpoint_changed','asset_updated')),
        field TEXT,
        label TEXT NOT NULL,
        before_value TEXT,
        after_value TEXT,
        observed_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS findings (
        id TEXT PRIMARY KEY,
        asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('observation','lead','hypothesis','behavior','access','note')),
        confidence TEXT NOT NULL CHECK(confidence IN ('low','medium','high')),
        status TEXT NOT NULL CHECK(status IN ('active','used','archived')),
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS finding_evidence (
        finding_id TEXT NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
        evidence_id TEXT NOT NULL REFERENCES evidence(id) ON DELETE CASCADE,
        PRIMARY KEY(finding_id, evidence_id)
      );
      CREATE TABLE IF NOT EXISTS vulnerabilities (
        id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        severity TEXT NOT NULL CHECK(severity IN ('critical','high','medium','low','info')),
        status TEXT NOT NULL CHECK(status IN ('confirmed','remediation','resolved','accepted')),
        description TEXT NOT NULL DEFAULT '',
        impact TEXT NOT NULL DEFAULT '',
        remediation TEXT NOT NULL DEFAULT '',
        cve TEXT,
        cwe TEXT,
        cvss REAL CHECK(cvss IS NULL OR (cvss >= 0 AND cvss <= 10)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vulnerability_findings (
        vulnerability_id TEXT NOT NULL REFERENCES vulnerabilities(id) ON DELETE CASCADE,
        finding_id TEXT NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
        PRIMARY KEY(vulnerability_id, finding_id)
      );
      CREATE TABLE IF NOT EXISTS vulnerability_evidence (
        vulnerability_id TEXT NOT NULL REFERENCES vulnerabilities(id) ON DELETE CASCADE,
        evidence_id TEXT NOT NULL REFERENCES evidence(id) ON DELETE CASCADE,
        PRIMARY KEY(vulnerability_id, evidence_id)
      );
      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('draft','final')),
        summary TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        finding_ids_json TEXT NOT NULL DEFAULT '[]',
        vulnerability_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS graph_positions (
        perspective TEXT NOT NULL CHECK(perspective IN ('network','domain','application')),
        asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        x REAL NOT NULL,
        y REAL NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(perspective, asset_id)
      );
      CREATE TABLE IF NOT EXISTS graph_views (
        perspective TEXT PRIMARY KEY CHECK(perspective IN ('network','domain','application')),
        x REAL NOT NULL,
        y REAL NOT NULL,
        scale REAL NOT NULL CHECK(scale > 0),
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS graph_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_assets_type ON assets(type);
      CREATE INDEX IF NOT EXISTS idx_relations_source ON relations(source_asset_id);
      CREATE INDEX IF NOT EXISTS idx_relations_target ON relations(target_asset_id);
      CREATE INDEX IF NOT EXISTS idx_asset_changes_scan ON asset_changes(scan_run_id);
      CREATE INDEX IF NOT EXISTS idx_findings_asset ON findings(asset_id);
      CREATE INDEX IF NOT EXISTS idx_vulnerabilities_asset ON vulnerabilities(asset_id);
      CREATE INDEX IF NOT EXISTS idx_evidence_asset ON evidence(asset_id);
      CREATE INDEX IF NOT EXISTS idx_endpoints_port_asset ON endpoints(port_asset_id);
      CREATE INDEX IF NOT EXISTS idx_finding_evidence_evidence ON finding_evidence(evidence_id);
    `);
    this.ensureColumn('evidence', 'title', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('evidence', 'updated_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('reports', 'vulnerability_ids_json', "TEXT NOT NULL DEFAULT '[]'");
    this.db.prepare("UPDATE evidence SET title = tool || ': ' || kind WHERE title = ''").run();
    this.db.prepare("UPDATE evidence SET updated_at = observed_at WHERE updated_at = ''").run();
  }

  private pruneReportReference(kind: 'finding' | 'vulnerability', id: string) {
    const rows = this.db.prepare('SELECT id, finding_ids_json, vulnerability_ids_json FROM reports').all() as unknown as Array<{
      id: string;
      finding_ids_json: string;
      vulnerability_ids_json: string;
    }>;
    const column = kind === 'finding' ? 'finding_ids_json' : 'vulnerability_ids_json';
    const now = new Date().toISOString();
    for (const row of rows) {
      const current = parseStrings(row[column]);
      const next = current.filter((candidate) => candidate !== id);
      if (next.length !== current.length) {
        this.db.prepare(`UPDATE reports SET ${column} = ?, updated_at = ? WHERE id = ?`)
          .run(JSON.stringify(next), now, row.id);
      }
    }
  }

  private ensureColumn(table: string, column: string, definition: string) {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{ name: string }>;
    if (!columns.some((candidate) => candidate.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  private removeGeneratedRegistrationEvidence() {
    this.db.prepare(`
      DELETE FROM evidence
      WHERE source_asset_id IS NOT NULL
        AND kind IN ('host', 'domain', 'webapp')
        AND title = tool || ': ' || kind
    `).run();
  }

  private ensureLocalAsset() {
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT OR IGNORE INTO assets (
        id, semantic_key, type, label, status, properties_json, tags_json, vuln_count, first_seen, last_updated
      ) VALUES (?, ?, 'local', 'THIS DEVICE', 'scanned', '{}', '[]', 0, ?, ?)
    `).run(LOCAL_ASSET_ID, 'local:this-device', now, now);
  }

  private writeAssetRow(value: {
    id: string;
    semanticKey: string;
    type: string;
    label: string;
    status: string;
    properties: Record<string, unknown>;
    tags: string[];
    vulnCount: number;
    aiSummary?: string;
    firstSeen: string;
    lastUpdated: string;
  }) {
    this.db.prepare(`
      INSERT INTO assets (
        id, semantic_key, type, label, status, properties_json, tags_json, vuln_count, ai_summary, first_seen, last_updated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        semantic_key=excluded.semantic_key,
        label=excluded.label,
        status=excluded.status,
        properties_json=excluded.properties_json,
        tags_json=excluded.tags_json,
        vuln_count=excluded.vuln_count,
        ai_summary=excluded.ai_summary,
        last_updated=excluded.last_updated
    `).run(
      value.id,
      value.semanticKey,
      value.type,
      value.label,
      normalizeOperationalAssetStatus(value.status),
      JSON.stringify(value.properties),
      JSON.stringify(value.tags),
      value.vulnCount,
      value.aiSummary ?? null,
      value.firstSeen,
      value.lastUpdated,
    );
  }

  private assetFromRow(row: AssetRow): AssetRecord {
    return {
      id: row.id,
      key: row.semantic_key,
      type: row.type as AssetRecord['type'],
      label: row.label,
      status: normalizeOperationalAssetStatus(row.status),
      properties: parseProperties(row.properties_json),
      tags: parseStrings(row.tags_json),
      vulnCount: row.vuln_count,
      aiSummary: row.ai_summary ?? undefined,
      firstSeen: row.first_seen,
      lastUpdated: row.last_updated,
    };
  }

  private targetFromRows(row: AssetRow, endpoints: EndpointRow[]): StoredTarget {
    const properties = parseObject(row.properties_json);
    return {
      id: row.id,
      ip: typeof properties.ip === 'string' ? properties.ip : row.label,
      hostname: typeof properties.hostname === 'string' ? properties.hostname : undefined,
      domains: Array.isArray(properties.domains) ? properties.domains.filter((item): item is string => typeof item === 'string') : [],
      os: typeof properties.os === 'string' ? properties.os : undefined,
      status: normalizeOperationalAssetStatus(row.status),
      tags: parseStrings(row.tags_json),
      ports: endpoints.map((endpoint) => ({
        id: endpoint.port_asset_id,
        port: endpoint.port,
        protocol: endpoint.protocol,
        state: endpoint.state,
        service: endpoint.service ?? undefined,
        version: endpoint.version ?? undefined,
        firstSeen: endpoint.first_seen,
        lastSeen: endpoint.last_seen,
      })),
      services: endpoints.filter((endpoint) => endpoint.service).map((endpoint) => ({
        port: endpoint.port,
        protocol: endpoint.protocol,
        name: endpoint.service!,
        version: endpoint.version ?? undefined,
        product: endpoint.product ?? undefined,
        extra: endpoint.extra ?? undefined,
      })),
      vulnCount: row.vuln_count,
      aiSummary: row.ai_summary ?? undefined,
      firstSeen: row.first_seen,
      lastUpdated: row.last_updated,
    };
  }

  private refreshAssetVulnerabilityCount(assetId: string) {
    this.db.prepare(`
      UPDATE assets SET vuln_count = (
        SELECT COUNT(*) FROM vulnerabilities
        WHERE asset_id = ? AND status <> 'resolved'
      ), last_updated = ? WHERE id = ?
    `).run(assetId, new Date().toISOString(), assetId);
  }
}

interface FindingRow {
  id: string;
  asset_id: string | null;
  title: string;
  kind: FindingKind;
  confidence: FindingConfidence;
  status: FindingStatus;
  description: string;
  created_at: string;
  updated_at: string;
}

interface VulnerabilityRow {
  id: string;
  asset_id: string;
  title: string;
  severity: VulnerabilitySeverity;
  status: VulnerabilityStatus;
  description: string;
  impact: string;
  remediation: string;
  cve: string | null;
  cwe: string | null;
  cvss: number | null;
  created_at: string;
  updated_at: string;
}

interface EvidenceRow {
  id: string;
  asset_id: string;
  source_asset_id: string | null;
  title: string;
  tool: string;
  kind: string;
  detail: string;
  observed_at: string;
  updated_at: string;
}

interface ReportRow {
  id: string;
  title: string;
  status: ReportStatus;
  summary: string;
  content: string;
  finding_ids_json: string;
  vulnerability_ids_json: string;
  created_at: string;
  updated_at: string;
}

function findingFromRow(row: FindingRow, evidenceIds: string[]): FindingRecord {
  return {
    id: row.id,
    assetId: row.asset_id ?? undefined,
    title: row.title,
    kind: row.kind,
    confidence: row.confidence,
    status: row.status,
    description: row.description,
    evidenceIds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function vulnerabilityFromRow(
  row: VulnerabilityRow,
  findingIds: string[],
  evidenceIds: string[],
): VulnerabilityRecord {
  return {
    id: row.id,
    assetId: row.asset_id,
    title: row.title,
    severity: row.severity,
    status: row.status,
    description: row.description,
    impact: row.impact,
    remediation: row.remediation,
    cve: row.cve ?? undefined,
    cwe: row.cwe ?? undefined,
    cvss: row.cvss ?? undefined,
    findingIds,
    evidenceIds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function evidenceFromRow(row: EvidenceRow, findingIds: string[], vulnerabilityIds: string[]): EvidenceRecord {
  return {
    id: row.id,
    assetId: row.asset_id,
    sourceAssetId: row.source_asset_id ?? undefined,
    title: row.title,
    tool: row.tool,
    kind: row.kind,
    content: row.detail,
    findingIds,
    vulnerabilityIds,
    observedAt: row.observed_at,
    updatedAt: row.updated_at,
  };
}

function reportFromRow(row: ReportRow): ReportRecord {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    summary: row.summary,
    content: row.content,
    findingIds: parseStrings(row.finding_ids_json),
    vulnerabilityIds: parseStrings(row.vulnerability_ids_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseObject(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function parseProperties(value: string): AssetRecord['properties'] {
  return parseObject(value) as AssetRecord['properties'];
}

function parseStrings(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function unique(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

function relationId(sourceId: string, type: RelationType, targetId: string) {
  return `edge:${sourceId}:${type}:${targetId}`;
}

function isGraphPerspective(value: unknown): value is GraphPerspective {
  return value === 'network' || value === 'domain' || value === 'application';
}

function replaceLinks(
  db: DatabaseSync,
  table: 'vulnerability_findings' | 'vulnerability_evidence',
  ownerColumn: 'vulnerability_id',
  targetColumn: 'finding_id' | 'evidence_id',
  ownerId: string,
  targetIds: string[],
) {
  db.prepare(`DELETE FROM ${table} WHERE ${ownerColumn} = ?`).run(ownerId);
  const statement = db.prepare(`INSERT INTO ${table} (${ownerColumn}, ${targetColumn}) VALUES (?, ?)`);
  for (const targetId of targetIds) statement.run(ownerId, targetId);
}

function mergePorts(existing: StoredTarget['ports'], incoming: StoredTarget['ports'], now: string) {
  const merged = new Map(existing.map((port) => [`${port.port}/${port.protocol}`, port]));
  for (const port of incoming) {
    const key = `${port.port}/${port.protocol}`;
    const current = merged.get(key);
    merged.set(key, current ? { ...current, ...port, firstSeen: current.firstSeen, lastSeen: now } : port);
  }
  return [...merged.values()];
}

function mergeServices(existing: StoredTarget['services'], incoming: StoredTarget['services']) {
  const merged = new Map(existing.map((service) => [`${service.port}/${service.protocol}`, service]));
  for (const service of incoming) {
    const key = `${service.port}/${service.protocol}`;
    merged.set(key, { ...merged.get(key), ...service });
  }
  return [...merged.values()];
}
