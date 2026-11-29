import { describe, expect, it } from 'vitest';
import {
  buildProjectBriefCapsule,
  CompactionGuard,
  isContextOverflowError,
} from '@electron/services/graph-compaction';

describe('graph-compaction (implicit project-level brief)', () => {
  it('identifies provider context-overflow errors accurately', () => {
    expect(isContextOverflowError(new Error('HTTP 413: prompt is too long for model'))).toBe(true);
    expect(isContextOverflowError(new Error('context_length_exceeded: maximum context length reached'))).toBe(true);
    expect(isContextOverflowError(new Error('Connection refused'))).toBe(false);
  });

  it('returns null for brand-new empty projects so no unnecessary brief is injected', () => {
    expect(buildProjectBriefCapsule({ reason: 'new_session', projectName: 'empty-proj' })).toBeNull();
  });

  it('builds a compact session-agnostic project brief purely from existing project records', () => {
    const capsule = buildProjectBriefCapsule({
      reason: 'new_session',
      projectName: 'htb',
      targets: [
        {
          id: 'host-1',
          ip: '192.168.1.70',
          hostname: 'domain.nas',
          status: 'vulnerable',
          vulnCount: 2,
          ports: [
            { id: 'p1', port: 80, protocol: 'tcp', state: 'open', firstSeen: '', lastSeen: '' },
            { id: 'p2', port: 443, protocol: 'tcp', state: 'closed', firstSeen: '', lastSeen: '' },
          ],
        },
      ],
      assets: [{ id: 'webapp-1', type: 'webapp', label: 'http://domain.nas', status: 'scanned', vulnCount: 1 }],
      findings: [
        { id: 'f1', assetId: 'host-1', title: 'Open registration on /api/register', kind: 'observation', status: 'active', confidence: 'high' },
        { id: 'f2', assetId: 'host-1', title: 'Archived note', kind: 'note', status: 'archived', confidence: 'low' },
      ],
      vulnerabilities: [
        { id: 'v1', assetId: 'host-1', title: 'Low issue', severity: 'low', status: 'confirmed' },
        { id: 'v2', assetId: 'host-1', title: 'Open proxy RCE chain', severity: 'critical', status: 'confirmed' },
      ],
      tasks: [
        { id: 't1', kind: 'objective', title: 'Initial recon', status: 'completed' },
        { id: 't2', kind: 'objective', title: 'Exploit proxy', status: 'in_progress' },
      ],
      evidenceCount: 14,
      reportCount: 1,
    });

    expect(capsule).toBeTruthy();
    expect(capsule).toContain('<hexestra_project_brief version="1" reason="new_session">');
    expect(capsule).toContain('</hexestra_project_brief>');
    const jsonLine = capsule!.split('\n')[1];
    const parsed = JSON.parse(jsonLine);
    expect(parsed.counts).toMatchObject({
      hosts: 1,
      nonHostAssets: 1,
      findings: 1,
      vulnerabilities: 2,
      evidence: 14,
      reports: 1,
      objectivesCompleted: 1,
      objectivesTotal: 2,
    });
    // Critical vulnerabilities sorted ahead of low
    expect(parsed.vulnerabilities[0].id).toBe('v2');
    // Archived findings excluded
    expect(parsed.findings).toHaveLength(1);
    expect(parsed.hosts[0].openPorts).toBe(1);
    expect(capsule!.length).toBeLessThan(1_800);
  });

  it('prevents recursive compaction loops and limits overflow retry to once per turn', () => {
    const guard = new CompactionGuard(120);
    expect(guard.shouldProactivelyCompact('rt1', 80)).toBe(false);
    expect(guard.shouldProactivelyCompact('rt1', 120)).toBe(true);
    expect(guard.beginCompaction('rt1')).toBe(true);
    expect(guard.beginCompaction('rt1')).toBe(false);
    expect(guard.shouldProactivelyCompact('rt1', 200)).toBe(false);
    guard.finishCompaction('rt1', 125);
    expect(guard.shouldProactivelyCompact('rt1', 200)).toBe(false);
    expect(guard.shouldProactivelyCompact('rt1', 245)).toBe(true);

    expect(guard.claimOverflowRetry('rt1', 'turn-1')).toBe(true);
    expect(guard.claimOverflowRetry('rt1', 'turn-1')).toBe(false);
    guard.clearOverflowRetry('rt1', 'turn-1');
    expect(guard.claimOverflowRetry('rt1', 'turn-1')).toBe(true);
  });
});
