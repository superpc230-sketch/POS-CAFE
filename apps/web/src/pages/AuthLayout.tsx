import type { ReactNode } from 'react';
import { Icon } from '../components/icons';

export function AuthLayout({ title, subtitle, children, wide }: { title: string; subtitle?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className="auth-page">
      <main className={`auth-card${wide ? ' wide' : ''}`}>
        <div className="auth-brand" aria-hidden>
          <Icon name="cup" />
        </div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
        {children}
      </main>
    </div>
  );
}
