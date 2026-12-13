/** Tanggal & jam selalu ditampilkan memakai zona waktu outlet (dipilih Owner saat setup). */
let outletTimeZone = 'Asia/Jakarta';
export function setOutletTimeZone(tz: string) {
  outletTimeZone = tz;
}

const TZ_LABEL: Record<string, string> = { 'Asia/Jakarta': 'WIB', 'Asia/Makassar': 'WITA', 'Asia/Jayapura': 'WIT' };
export function tzLabel(tz = outletTimeZone) {
  return TZ_LABEL[tz] ?? tz;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const s = new Intl.DateTimeFormat('id-ID', {
    timeZone: outletTimeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
  return `${s} ${tzLabel()}`;
}

export function formatDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  // Tanggal tanpa jam (YYYY-MM-DD) tidak digeser zona waktu.
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1)),
  );
}

export function formatRelative(iso: string | null | undefined): string {
  if (!iso) return 'belum pernah';
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return 'baru saja';
  if (min < 60) return `${min} menit lalu`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} jam lalu`;
  const d = Math.round(h / 24);
  if (d < 31) return `${d} hari lalu`;
  return formatDateTime(iso);
}

/** Ringkas user-agent menjadi nama perangkat yang mudah dibaca. */
export function deviceName(ua: string | null): string {
  if (!ua) return 'Perangkat tidak dikenal';
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone/iPad' : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Lainnya';
  const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} · ${os}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts.at(-1)![0] : '')).toUpperCase();
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('id-ID', { timeZone: outletTimeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

/** Tanggal hari ini (YYYY-MM-DD) menurut zona waktu outlet. */
export function outletToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: outletTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** "baru saja", "4 mnt", "1 jam 5 mnt" — untuk lama menunggu di antrean. */
export function waitLabel(fromIso: string, nowMs: number): string {
  const min = Math.max(0, Math.floor((nowMs - new Date(fromIso).getTime()) / 60000));
  if (min < 1) return 'baru saja';
  if (min < 60) return `${min} mnt`;
  return `${Math.floor(min / 60)} jam ${min % 60} mnt`;
}
