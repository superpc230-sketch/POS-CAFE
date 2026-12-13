import type { ReactNode } from 'react';

export function AuthLayout({ title, subtitle, children, wide }: { title: string; subtitle?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className="auth-page">
      <main className={`auth-card${wide ? ' wide' : ''}`}>
        <img className="auth-logo" src="/brand/logo.png" alt="The Five Coffee & Resto" width={120} height={120} />
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
        {children}
      </main>
    </div>
  );
}
