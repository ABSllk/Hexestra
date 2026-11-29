import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useSessionStore } from '@/stores';
import type { AssetRecord, Target } from '@/types';
import { AssetDetailTab } from '@/components/center-panel/tabs/AssetDetailTab';

const now = '2026-08-03T00:00:00.000Z';
const target: Target = {
  id: 'host-api',
  ip: '192.0.2.80',
  hostname: 'api.internal',
  domains: ['api.internal'],
  status: 'scanned',
  tags: ['nmap'],
  vulnCount: 0,
  firstSeen: now,
  lastUpdated: now,
  ports: [
    { id: 'host-api:22/tcp', port: 22, protocol: 'tcp', state: 'open', service: 'ssh', version: 'OpenSSH 9.6', firstSeen: now, lastSeen: now },
    { id: 'host-api:443/tcp', port: 443, protocol: 'tcp', state: 'open', service: 'https', version: '1.25', firstSeen: now, lastSeen: now },
  ],
  services: [
    { port: 22, protocol: 'tcp', name: 'ssh', product: 'OpenSSH', version: '9.6' },
    { port: 443, protocol: 'tcp', name: 'https', product: 'nginx', version: '1.25' },
  ],
};
describe('AssetDetailTab', () => {
  beforeEach(() => {
    useSessionStore.setState({ targets: [target], assets: [] });
  });

  it('renders host details and a services table from live project records', () => {
    render(<AssetDetailTab assetId={target.id} />);

    const title = screen.getByRole('heading', { name: 'api.internal' });
    expect(title).toHaveAttribute('data-presentation-sensitive');
    expect(title.closest('header')).toHaveTextContent('Host / scanned');
    expect(screen.getByText('192.0.2.80')).toHaveAttribute('data-presentation-sensitive');
    expect(screen.getByRole('table', { name: 'Open ports and services' })).toBeInTheDocument();
    expect(screen.getByText('22/tcp')).toBeInTheDocument();
    expect(screen.getByText('443/tcp')).toBeInTheDocument();
    expect(screen.getByText('nginx 1.25')).toBeInTheDocument();

    act(() => useSessionStore.setState({ targets: [] }));
    expect(screen.getByText('Asset unavailable')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('displays identity credential values', () => {
    const identity: AssetRecord = {
      id: 'identity-alice', key: 'identity:oidc:example:alice', type: 'identity', label: 'alice', status: 'scanned',
      properties: { provider: 'oidc', realm: 'example', principal: 'alice', credential_token: 'visible-token' },
      tags: [], vulnCount: 0, firstSeen: now, lastUpdated: now,
    };
    useSessionStore.setState({ assets: [identity], targets: [] });
    render(<AssetDetailTab assetId={identity.id} />);
    expect(screen.getByText('visible-token')).toBeInTheDocument();
  });
});
