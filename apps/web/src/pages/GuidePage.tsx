import { useMemo, useState } from 'react';
import type { MeResponse } from '@pos/shared';
import { GUIDE, type GuideAudience } from '../guide/content';
import { can, canAny, useMe } from '../lib/auth';
import { invPerms } from './stock/common';
import { Alert, Card, PageHeader } from '../components/ui';

/** Bagian panduan yang relevan untuk pengguna ini (Owner melihat semuanya). */
export function guideAudiences(me: MeResponse): GuideAudience[] {
  if (me.user.isOwner) return GUIDE.map((s) => s.id);
  const out: GuideAudience[] = ['semua'];
  if (canAny(me, ['pos.order.manage', 'pos.payment.take'])) out.push('kasir');
  if (can(me, 'pos.queue.check')) out.push('dapur');
  if (invPerms(me).any) out.push('stok');
  if (can(me, 'cash.closing') || me.approvalScopes.length > 0) out.push('supervisor');
  return out;
}

/**
 * Panduan singkat bergambar per peran (Fase 7: pelatihan staf). Isi dari src/guide/content.ts.
 * Gambar tidak disimpan untuk offline (supaya tablet tidak berat); panduan dibuka saat ada internet.
 */
export function GuidePage() {
  const me = useMe();
  const sections = useMemo(() => {
    const allowed = new Set(guideAudiences(me));
    return GUIDE.filter((s) => allowed.has(s.id));
  }, [me]);
  const [active, setActive] = useState<GuideAudience>(sections[0]!.id);
  const section = sections.find((s) => s.id === active) ?? sections[0]!;

  return (
    <>
      <PageHeader title="Panduan" description="Petunjuk singkat bergambar untuk pekerjaan sehari-hari. Pilih bagian sesuai tugas Anda. Nama tombol di sini sama dengan yang tampil di aplikasi. Gambar memakai data contoh, bukan data cafe sebenarnya." />
      <div className="stack-lg">
        {sections.length > 1 && (
          <div className="chips wrap" role="tablist" aria-label="Bagian panduan">
            {sections.map((s) => (
              <button key={s.id} type="button" role="tab" aria-selected={s.id === section.id} className="chip" onClick={() => setActive(s.id)}>
                {s.title}
              </button>
            ))}
          </div>
        )}
        <p className="muted">{section.who}</p>
        {section.topics.map((t) => (
          <Card key={t.id} title={t.title}>
            <ol className="guide-steps">
              {t.steps.map((step, i) => (
                <li key={i}>
                  <p>{step.text}</p>
                  {step.img && (
                    <figure className="guide-shot">
                      <img src={`/panduan/${step.img}.webp`} alt={step.caption ?? `Contoh layar: ${t.title}`} loading="lazy" className={/-(hp|ponsel)-/.test(`-${step.img}`) ? 'narrow' : undefined} />
                      {step.caption && <figcaption className="small muted">{step.caption}</figcaption>}
                    </figure>
                  )}
                </li>
              ))}
            </ol>
            {t.notes && t.notes.length > 0 && (
              <Alert tone="info" title="Penting">
                <ul className="plain-list">
                  {t.notes.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              </Alert>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}
