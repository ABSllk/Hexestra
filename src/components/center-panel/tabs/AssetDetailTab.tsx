import { useI18n } from '@/i18n';
import { listOpenPorts } from '@/lib/targetPresentation';
import { useSessionStore } from '@/stores';
import type { Target } from '@/types';
import { RecordDetailField, RecordDetailPage, RecordDetailSection, RecordUnavailable } from './RecordDetailPage';

export function AssetDetailTab({ assetId }: { assetId: unknown }) {
  const { t } = useI18n();
  const target = useSessionStore((state) => state.targets.find((item) => item.id === assetId));
  const asset = useSessionStore((state) => state.assets.find((item) => item.id === assetId));
  const record = target ?? asset;

  if (!record) return <RecordUnavailable>{t('assets.detailsUnavailable')}</RecordUnavailable>;

  const title = target?.hostname || target?.ip || asset?.label || t('nav.assets');
  const scope = record.scopeAnnotation
    ? t(record.scopeAnnotation === 'authorized' ? 'assets.authorized' : 'assets.excluded')
    : undefined;
  const subtitle = [target ? t('assets.host') : asset?.type, record.status.replaceAll('_', ' '), scope]
    .filter(Boolean)
    .join(' / ');

  return (
    <RecordDetailPage eyebrow={t('nav.assets')} title={title} subtitle={subtitle} sensitiveTitle>
      <dl className="grid max-w-3xl grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3">
        {target && <>
          <RecordDetailField label={t('assets.ipAddress')} value={target.ip} sensitive />
          {target.hostname && <RecordDetailField label={t('assets.hostname')} value={target.hostname} sensitive />}
          {target.os && <RecordDetailField label={t('assets.os')} value={target.os} sensitive />}
          {target.domains.length > 0 && <RecordDetailField label={t('assets.domains')} value={target.domains.join(', ')} sensitive />}
        </>}
        {asset && Object.entries(asset.properties).map(([key, value]) => (
          <RecordDetailField
            key={key}
            label={key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ')}
            value={Array.isArray(value) ? value.join(', ') : String(value)}
            sensitive
          />
        ))}
        <RecordDetailField label={t('assets.vulnerabilityCount')} value={String(record.vulnCount)} />
      </dl>

      {target && <OpenPorts target={target} />}
      {record.aiSummary && (
        <RecordDetailSection title={t('assets.aiSummary')}>
          <p data-presentation-sensitive className="wrap-anywhere whitespace-pre-wrap text-sm leading-6 text-text-secondary">
            {record.aiSummary}
          </p>
        </RecordDetailSection>
      )}
    </RecordDetailPage>
  );
}

function OpenPorts({ target }: { target: Target }) {
  const { t } = useI18n();
  const ports = listOpenPorts(target);
  const heading = t('assets.openPorts');

  return (
    <RecordDetailSection title={heading}>
      {ports.length > 0 ? (
        <div className="rounded border border-border-subtle bg-panel px-4">
          <table className="w-full table-fixed text-left font-mono text-[11px] leading-5 text-text-secondary" aria-label={heading}>
            <thead className="border-b border-border-subtle text-text-muted">
              <tr>
                <th scope="col" className="w-1/4 wrap-anywhere py-2 pr-2 font-medium">{t('assets.port')}</th>
                <th scope="col" className="w-1/4 wrap-anywhere py-2 pr-2 font-medium">{t('assets.service')}</th>
                <th scope="col" className="wrap-anywhere py-2 font-medium">{t('assets.serviceVersion')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {ports.map((port) => (
                <tr key={port.id}>
                  <td className="wrap-anywhere py-2 pr-2">
                    <span data-presentation-sensitive>{port.endpoint}</span>
                  </td>
                  <td className="wrap-anywhere py-2 pr-2">
                    <span data-presentation-sensitive>{port.service}</span>
                  </td>
                  <td className="wrap-anywhere py-2">
                    {port.serviceDetail ? <span data-presentation-sensitive>{port.serviceDetail}</span> : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-text-muted">{t('assets.noOpenPorts')}</p>
      )}
    </RecordDetailSection>
  );
}
