import type { ReactNode } from 'react';

export function RecordDetailPage({ title, eyebrow, subtitle, sensitiveTitle, children }: {
  title: string;
  eyebrow: string;
  subtitle: string;
  sensitiveTitle?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="h-full overflow-y-auto bg-canvas px-8 py-7">
      <div className="mx-auto max-w-5xl space-y-5">
        <header className="border-b border-border-subtle pb-5">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-[0.18em] text-accent-teal">{eyebrow}</div>
          <h1 data-presentation-sensitive={sensitiveTitle} className="wrap-anywhere text-xl font-semibold text-text-primary">{title}</h1>
          <div className="mt-2 wrap-anywhere font-mono text-[11px] text-text-muted">{subtitle}</div>
        </header>
        {children}
      </div>
    </div>
  );
}

export function RecordDetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-[11px] uppercase tracking-widest text-text-muted">{title}</h2>
      {children}
    </section>
  );
}

export function RecordDetailField({ label, value, sensitive }: { label: string; value?: string; sensitive?: boolean }) {
  return (
    <div className="min-w-0 rounded border border-border-subtle bg-panel/50 p-3 text-xs text-text-muted">
      <dt className="mb-1 wrap-anywhere text-[11px] uppercase">{label}</dt>
      <dd data-presentation-sensitive={sensitive} className="wrap-anywhere font-mono text-text-secondary">{value || '—'}</dd>
    </div>
  );
}

export function RecordUnavailable({ children }: { children: ReactNode }) {
  return <div className="flex h-full items-center justify-center text-sm text-text-muted">{children}</div>;
}
