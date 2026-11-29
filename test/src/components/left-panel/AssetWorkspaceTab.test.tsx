import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore, useChatStore, useNetMapStore, usePentestTreeStore, useSessionStore, useTabStore } from '@/stores';
import type { AssetRecord, GraphNode, Session, Target } from '@/types';
import { AssetWorkspaceTab } from '@/components/left-panel/AssetWorkspaceTab';
import { serializeProjectWorkspace } from '@/stores/useTabStore';

const now = '2026-07-19T00:00:00.000Z';
const asset: AssetRecord = {
  id: 'domain-api', key: 'domain:api.example.com', type: 'domain', label: 'api.example.com', status: 'scanned',
  properties: { domain: 'api.example.com' }, tags: [], vulnCount: 0, firstSeen: now, lastUpdated: now,
};
const node: GraphNode = { id: asset.id, key: asset.key, label: asset.label, type: asset.type, status: asset.status, properties: asset.properties, portCount: 0, vulnCount: 0 };
const session: Session = { id: 'session-1', name: 'Test', status: 'active', scope: { mode: 'whitelist', allowRules: ['example.com'], excludeRules: [] }, opsecLevel: 'balanced', autonomyLevel: 'medium', createdAt: now, updatedAt: now, targetCount: 0, findingCount: 0, vulnerabilityCount: 0, basePath: 'test' };

describe('AssetWorkspaceTab', () => {
  beforeEach(() => {
    useSessionStore.setState({ currentSession: session, targets: [], assets: [asset], scanRuns: [{ id: 'scan-1', tool: 'subfinder', startedAt: now, completedAt: now, changeCount: 1 }], assetChanges: [{ id: 'change-1', scanRunId: 'scan-1', assetId: asset.id, kind: 'asset_added', label: 'domain api.example.com', observedAt: now }], updateScope: vi.fn() });
    useNetMapStore.setState({ nodes: [{ id: 'local-operator', label: 'THIS DEVICE', type: 'local', status: 'scanned', portCount: 0, vulnCount: 0 }, node], edges: [], selectedNodeId: null, highlightedNodeIds: [], layout: 'force', isLoading: false, error: null });
    useChatStore.setState({ sendMessage: vi.fn(), isProcessing: false });
    usePentestTreeStore.setState({ upsertTask: vi.fn() });
    useAppStore.setState({ isNetMapVisible: false });
    useTabStore.getState().resetProject();
    Object.defineProperty(window, 'hexestra', {
      configurable: true,
      value: { invoke: vi.fn().mockResolvedValue(undefined), on: vi.fn(), once: vi.fn(), send: vi.fn() },
    });
  });

  it('searches assets and exposes scan changes', () => {
    render(<AssetWorkspaceTab />);
    expect(screen.getAllByText('api.example.com').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('Search assets')).toHaveLength(1);
    expect(screen.queryByLabelText('Filter asset type')).not.toBeInTheDocument();
    fireEvent.focus(screen.getByLabelText('Search assets'));
    expect(screen.getByLabelText('Filter asset type')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Search assets')).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Search assets'), { target: { value: 'missing' } });
    expect(screen.getByText('No matching assets')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'changes' }));
    expect(screen.getByText('domain api.example.com')).toBeInTheDocument();
    expect(screen.getByText(/subfinder/i)).toBeInTheDocument();
  });

  it('collapses only the filters on outside interaction and keeps the query', () => {
    render(<AssetWorkspaceTab />);
    const search = screen.getByLabelText('Search assets');
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: 'api' } });
    expect(screen.getByLabelText('Filter asset type')).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByRole('tab', { name: 'changes' }));

    expect(screen.queryByLabelText('Filter asset type')).not.toBeInTheDocument();
    expect(search).toHaveValue('api');
  });

  it('edits project scope from the same workspace', () => {
    render(<AssetWorkspaceTab />);
    fireEvent.click(screen.getByRole('tab', { name: 'scope' }));
    fireEvent.change(screen.getByLabelText('Excluded rules'), { target: { value: 'auth.example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Scope' }));
    expect(useSessionStore.getState().updateScope).toHaveBeenCalledWith(expect.objectContaining({ excludeRules: ['auth.example.com'] }));
  });

  it('selects inventory assets and reuses the detail tab with NetMap hidden', () => {
    render(<AssetWorkspaceTab />);
    const row = screen.getByRole('button', { name: /api\.example\.com/i });
    fireEvent.click(row);
    fireEvent.click(row);
    expect(useNetMapStore.getState().selectedNodeId).toBe(node.id);
    expect(useAppStore.getState().isNetMapVisible).toBe(false);
    expect(useTabStore.getState().tabs.filter((tab) => tab.type === 'asset')).toHaveLength(1);
    expect(useTabStore.getState().activeTab()).toMatchObject({ type: 'asset', data: { assetId: node.id } });
    expect(serializeProjectWorkspace(useTabStore.getState()).tabs).toContainEqual(expect.objectContaining({
      type: 'asset', data: { assetId: node.id },
    }));
  });

  it('renders Identity credential values in the Assets inventory', () => {
    const identity: AssetRecord = {
      ...asset,
      id: 'identity-assets', key: 'identity:oidc:example:alice', type: 'identity', label: 'alice',
      properties: { provider: 'oidc', realm: 'example', principal: 'alice', credential_cookie: 'session=visible' },
    };
    useSessionStore.setState({ assets: [identity] });
    useNetMapStore.setState({ nodes: [{ ...node, id: identity.id, key: identity.key, type: identity.type, label: identity.label, properties: identity.properties }] });
    render(<AssetWorkspaceTab />);
    const credential = screen.getByText(/session=visible/);
    expect(credential).toBeInTheDocument();
    expect(credential.parentElement).toHaveClass('bg-raised/55');
    expect(credential.parentElement).not.toHaveAttribute('role', 'alert');
  });

  it('opens the asset context menu without changing selection and can reveal the NetMap', () => {
    render(<AssetWorkspaceTab />);
    const row = screen.getByRole('button', { name: /api\.example\.com/i });
    fireEvent.contextMenu(row, { clientX: 120, clientY: 80 });

    expect(useNetMapStore.getState().selectedNodeId).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'View in NetMap' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'View in NetMap' }));

    expect(useNetMapStore.getState().selectedNodeId).toBe(node.id);
    expect(useAppStore.getState().isNetMapVisible).toBe(true);
  });

  it('closes the asset context menu through Escape and outside interaction', () => {
    render(<AssetWorkspaceTab />);
    const row = screen.getByRole('button', { name: /api\.example\.com/i });
    fireEvent.contextMenu(row);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.contextMenu(row);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('copies asset data and opens a derived browser URL', async () => {
    render(<AssetWorkspaceTab />);
    const row = screen.getByRole('button', { name: /api\.example\.com/i });
    fireEvent.contextMenu(row);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy address' }));
    expect(window.hexestra.invoke).toHaveBeenCalledWith('clipboard:write-text', 'api.example.com');

    fireEvent.contextMenu(row);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy asset as JSON' }));
    expect(window.hexestra.invoke).toHaveBeenCalledWith('clipboard:write-text', JSON.stringify(asset, null, 2));

    fireEvent.contextMenu(row);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in Browser' }));
    await waitFor(() => expect(useTabStore.getState().tabs).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'browser', data: { url: 'https://api.example.com/' } }),
    ])));
  });

  it('does not offer browser navigation for a host without a known web endpoint', () => {
    const hostNode: GraphNode = { id: 'host-no-web', label: '192.0.2.44', type: 'host', status: 'scanned', ip: '192.0.2.44', portCount: 1, vulnCount: 0 };
    useSessionStore.setState({ targets: [], assets: [] });
    useNetMapStore.setState((state) => ({ ...state, nodes: [state.nodes[0], hostNode] }));
    render(<AssetWorkspaceTab />);

    fireEvent.contextMenu(screen.getByRole('button', { name: /192\.0\.2\.44/i }));
    expect(screen.queryByRole('menuitem', { name: 'Open in Browser' })).not.toBeInTheDocument();
  });

  it('rescan action reuses the Agent task request for excluded assets', async () => {
    render(<AssetWorkspaceTab />);
    const row = screen.getByRole('button', { name: /api\.example\.com/i });
    fireEvent.contextMenu(row);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rescan with Agent' }));

    await waitFor(() => {
      expect(usePentestTreeStore.getState().upsertTask).toHaveBeenCalledWith(expect.objectContaining({
        id: `asm-rescan-${node.id}`,
        primaryTacticId: 'TA0007',
        techniqueIds: ['T1046'],
        targetAssetIds: [node.id],
      }));
      expect(useChatStore.getState().sendMessage).toHaveBeenCalledWith(expect.stringContaining('api.example.com'));
    });

    useNetMapStore.setState((state) => ({ ...state, nodes: state.nodes.map((item) => item.id === node.id ? { ...item, scopeAnnotation: 'excluded' } : item) }));
    fireEvent.contextMenu(row);
    expect(screen.getByRole('menuitem', { name: 'Rescan with Agent' })).toBeEnabled();
  });

  it('asks the Agent to define an empty project scope', () => {
    useSessionStore.setState({ currentSession: { ...session, scope: { mode: 'blacklist', allowRules: [], excludeRules: [] } } });
    render(<AssetWorkspaceTab />);
    fireEvent.click(screen.getByRole('tab', { name: 'scope' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask Agent to maintain labels' }));
    expect(useChatStore.getState().sendMessage).toHaveBeenCalledWith(expect.stringContaining('scope_update'));
  });

  it('keeps host inventory rows compact when service details exist', () => {
    const host: Target = {
      id: 'host-api', ip: '192.0.2.80', hostname: 'api.internal', domains: ['api.internal'],
      status: 'scanned', tags: ['nmap'], vulnCount: 0, firstSeen: now, lastUpdated: now,
      ports: [
        { id: 'host-api:22/tcp', port: 22, protocol: 'tcp', state: 'open', service: 'ssh', version: 'OpenSSH 9.6', firstSeen: now, lastSeen: now },
        { id: 'host-api:443/tcp', port: 443, protocol: 'tcp', state: 'open', service: 'https', version: '1.25', firstSeen: now, lastSeen: now },
      ],
      services: [
        { port: 22, protocol: 'tcp', name: 'ssh', product: 'OpenSSH', version: '9.6' },
        { port: 443, protocol: 'tcp', name: 'https', product: 'nginx', version: '1.25' },
      ],
    };
    const hostNode: GraphNode = { id: host.id, key: `host:${host.ip}`, label: host.hostname!, type: 'host', status: host.status, ip: host.ip, hostname: host.hostname, portCount: 2, vulnCount: 0 };
    useSessionStore.setState({ targets: [host], assets: [] });
    useNetMapStore.setState({ nodes: [{ id: 'local-operator', label: 'THIS DEVICE', type: 'local', status: 'scanned', portCount: 0, vulnCount: 0 }, hostNode], edges: [], selectedNodeId: null, highlightedNodeIds: [], layout: 'force', isLoading: false, error: null });

    render(<AssetWorkspaceTab />);
    fireEvent.click(screen.getByRole('button', { name: /api\.internal/i }));

    expect(useNetMapStore.getState().selectedNodeId).toBe(host.id);
    expect(screen.getByText('2 ports')).toBeInTheDocument();
    expect(screen.queryByText('22/tcp')).not.toBeInTheDocument();
  });

  it('does not render an execution-blocking action for an excluded asset', () => {
    useNetMapStore.setState((state) => ({ ...state, nodes: state.nodes.map((item) => item.id === node.id ? { ...item, scopeAnnotation: 'excluded' } : item), selectedNodeId: node.id }));
    render(<AssetWorkspaceTab />);
    expect(screen.queryByText('EXCLUDED')).toBeInTheDocument();
  });
});
