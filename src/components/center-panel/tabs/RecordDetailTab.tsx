import { Select as StyledSelect } from '@/components/shared/Select';
import { useEffect, useState } from 'react';
import { MarkdownContent } from '@/components/right-panel/AgentTimelineMessage';
import { useNetMapStore, useSessionStore, useTabStore } from '@/stores';
import { openRecordTab } from '@/stores/useTabStore';
import { isManagedRecordKind } from '@/types';
import { RecordDetailField, RecordDetailPage, RecordDetailSection, RecordUnavailable } from './RecordDetailPage';
import type {
  AsmFinding,
  AsmFindingStatus,
  FindingConfidence,
  FindingKind,
  ManagedRecordKind,
  VulnerabilityRecord,
  VulnerabilitySeverity,
  VulnerabilityStatus,
} from '@/types';

const FINDING_KINDS: FindingKind[] = ['observation', 'lead', 'hypothesis', 'behavior', 'access', 'note'];
const FINDING_CONFIDENCES: FindingConfidence[] = ['low', 'medium', 'high'];
const FINDING_STATUSES: AsmFindingStatus[] = ['active', 'used', 'archived'];
const VULNERABILITY_SEVERITIES: VulnerabilitySeverity[] = ['critical', 'high', 'medium', 'low', 'info'];
const VULNERABILITY_STATUSES: VulnerabilityStatus[] = ['confirmed', 'remediation', 'resolved', 'accepted'];

export function RecordDetailTab({ tabId }: { tabId: string }) {
  const tab = useTabStore((state) => state.tabs.find((candidate) => candidate.id === tabId));
  const kind = tab?.data?.recordKind;
  const recordId = tab?.data?.recordId;
  if (!isRecordKind(kind) || typeof recordId !== 'string') return <MissingRecord />;
  return <RecordDetail key={`${kind}:${recordId}`} kind={kind} recordId={recordId} />;
}

function RecordDetail({ kind, recordId }: { kind: ManagedRecordKind; recordId: string }) {
  const findings = useSessionStore((state) => state.findings);
  const vulnerabilities = useSessionStore((state) => state.vulnerabilities);
  const evidence = useSessionStore((state) => state.evidenceRecords);
  const reports = useSessionStore((state) => state.reports);
  const upsertFinding = useSessionStore((state) => state.upsertFinding);
  const upsertVulnerability = useSessionStore((state) => state.upsertVulnerability);
  const nodes = useNetMapStore((state) => state.nodes);
  const labels = new Map(nodes.map((node) => [node.id, node.label]));

  if (kind === 'finding') {
    const record = findings.find((item) => item.id === recordId);
    return record
      ? <FindingDetail record={record} assetLabel={record.assetId ? labels.get(record.assetId) ?? record.assetId : 'Project-level'} onUpdate={(update) => void upsertFinding({ ...record, ...update })} />
      : <MissingRecord />;
  }
  if (kind === 'vulnerability') {
    const record = vulnerabilities.find((item) => item.id === recordId);
    return record
      ? <VulnerabilityDetail record={record} assetLabel={labels.get(record.assetId) ?? record.assetId} onUpdate={(update) => void upsertVulnerability({ ...record, ...update })} />
      : <MissingRecord />;
  }
  if (kind === 'evidence') {
    const record = evidence.find((item) => item.id === recordId);
    return record ? <RecordDetailPage title={record.title} eyebrow="Evidence" subtitle={`${labels.get(record.assetId) ?? record.assetId} / ${record.tool} / ${record.kind}`}>
      <RecordDetailSection title="Raw tool output"><pre className="max-h-[65vh] overflow-auto whitespace-pre-wrap break-words rounded border border-border-subtle bg-panel p-4 font-mono text-[11px] leading-5 text-text-secondary">{record.content || 'No raw output.'}</pre></RecordDetailSection>
      <References findingIds={record.findingIds} vulnerabilityIds={record.vulnerabilityIds} />
    </RecordDetailPage> : <MissingRecord />;
  }
  const record = reports.find((item) => item.id === recordId);
  return record ? <RecordDetailPage title={record.title} eyebrow="Report" subtitle={`${record.status} / ${formatTime(record.updatedAt)}`}>
    {record.summary && <RecordDetailSection title="Summary"><p className="text-sm leading-6 text-text-secondary">{record.summary}</p></RecordDetailSection>}
    <RecordDetailSection title="Content"><div className="rounded border border-border-subtle bg-panel/50 p-4 text-sm leading-6 text-text-secondary"><MarkdownContent content={record.content || '_Empty report_'} /></div></RecordDetailSection>
    <References findingIds={record.findingIds} vulnerabilityIds={record.vulnerabilityIds} />
  </RecordDetailPage> : <MissingRecord />;
}

function FindingDetail({ record, assetLabel, onUpdate }: { record: AsmFinding; assetLabel: string; onUpdate: (update: Partial<AsmFinding>) => void }) {
  return <RecordDetailPage title={record.title} eyebrow="Finding" subtitle={assetLabel}>
    <div className="grid max-w-3xl grid-cols-2 gap-3">
      <Select label="Finding kind" value={record.kind} values={FINDING_KINDS} onChange={(value) => onUpdate({ kind: value as FindingKind })} />
      <Select label="Finding confidence" value={record.confidence} values={FINDING_CONFIDENCES} onChange={(value) => onUpdate({ confidence: value as FindingConfidence })} />
    </div>
    <StatusButtons values={FINDING_STATUSES} value={record.status} onChange={(value) => onUpdate({ status: value as AsmFindingStatus })} />
    <TextArea label="Description" value={record.description} onChange={(description) => onUpdate({ description })} />
    <References evidenceIds={record.evidenceIds} />
  </RecordDetailPage>;
}

function VulnerabilityDetail({ record, assetLabel, onUpdate }: { record: VulnerabilityRecord; assetLabel: string; onUpdate: (update: Partial<VulnerabilityRecord>) => void }) {
  return <RecordDetailPage title={record.title} eyebrow="Vulnerability" subtitle={assetLabel}>
    <div className="grid max-w-3xl grid-cols-2 gap-3">
      <Select label="Vulnerability severity" value={record.severity} values={VULNERABILITY_SEVERITIES} onChange={(value) => onUpdate({ severity: value as VulnerabilitySeverity })} />
      <Select label="Vulnerability status" value={record.status} values={VULNERABILITY_STATUSES} onChange={(value) => onUpdate({ status: value as VulnerabilityStatus })} />
    </div>
    <dl className="grid max-w-3xl grid-cols-3 gap-3">
      <RecordDetailField label="CVE" value={record.cve} />
      <RecordDetailField label="CWE" value={record.cwe} />
      <RecordDetailField label="CVSS" value={record.cvss?.toString()} />
    </dl>
    <TextArea label="Description" value={record.description} onChange={(description) => onUpdate({ description })} />
    <TextArea label="Impact" value={record.impact} onChange={(impact) => onUpdate({ impact })} />
    <TextArea label="Remediation" value={record.remediation} onChange={(remediation) => onUpdate({ remediation })} />
    <References findingIds={record.findingIds} evidenceIds={record.evidenceIds} />
  </RecordDetailPage>;
}

function Select({ label, value, values, onChange }: { label: string; value: string; values: readonly string[]; onChange: (value: string) => void }) { return <label><span className="mb-1 block text-[11px] uppercase tracking-wide text-text-muted">{label}</span><StyledSelect aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className="h-9 w-full rounded border border-border-subtle bg-panel px-2 text-xs text-text-secondary">{values.map((item) => <option key={item}>{item}</option>)}</StyledSelect></label>; }
function StatusButtons({ values, value, onChange }: { values: readonly string[]; value: string; onChange: (value: string) => void }) { return <div className="flex flex-wrap gap-2">{values.map((item) => <button key={item} aria-pressed={item === value} onClick={() => onChange(item)} className={`rounded-full border border-transparent px-3 py-1.5 text-[11px] uppercase ${item === value ? 'bg-accent-blue/10 text-accent-blue' : 'text-text-muted hover:bg-raised/45 hover:text-text-secondary'}`}>{item}</button>)}</div>; }
function TextArea({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return <label className="block max-w-4xl"><span className="mb-1 block text-[11px] uppercase tracking-wide text-text-muted">{label}</span><textarea aria-label={label} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={() => { if (draft !== value) onChange(draft); }} rows={5} className="w-full resize-y rounded border border-border-subtle bg-panel p-3 text-sm leading-6 text-text-secondary outline-none focus:border-accent-blue/50" /></label>;
}
function References({ findingIds = [], vulnerabilityIds = [], evidenceIds = [] }: { findingIds?: string[]; vulnerabilityIds?: string[]; evidenceIds?: string[] }) {
  const findings = useSessionStore((state) => state.findings);
  const vulnerabilities = useSessionStore((state) => state.vulnerabilities);
  const evidence = useSessionStore((state) => state.evidenceRecords);
  const groups = [
    { label: 'Findings', kind: 'finding' as const, ids: findingIds, titles: new Map(findings.map((record) => [record.id, record.title])) },
    { label: 'Vulnerabilities', kind: 'vulnerability' as const, ids: vulnerabilityIds, titles: new Map(vulnerabilities.map((record) => [record.id, record.title])) },
    { label: 'Evidence', kind: 'evidence' as const, ids: evidenceIds, titles: new Map(evidence.map((record) => [record.id, record.title])) },
  ];
  return <div className="space-y-2">{groups.filter(({ ids }) => ids.length > 0).map(({ label, kind, ids, titles }) => <div key={label}>
    <div className="mb-1 text-[11px] uppercase tracking-wide text-text-muted">Linked {label}</div>
    <div className="flex flex-wrap gap-1">{ids.map((id) => {
      const title = titles.get(id);
      return title
        ? <button key={id} onClick={() => openRecordTab(kind, id, title)} className="rounded border border-border-subtle bg-panel px-2 py-1 text-left text-[11px] text-accent-blue hover:border-accent-blue/40 hover:bg-accent-blue/10">{title}</button>
        : <span key={id} className="rounded border border-border-subtle bg-panel px-2 py-1 text-[11px] text-text-muted">Unavailable record</span>;
    })}</div>
  </div>)}</div>;
}
function MissingRecord() { return <RecordUnavailable>This record is no longer available in the current project.</RecordUnavailable>; }
const isRecordKind = isManagedRecordKind;
function formatTime(value: string) { const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleString(); }
