/**
 * Uji kecepatan tablet (Fase 7). Pekerjaan tetap yang mirip layar kasir: menyalin data tagihan (seperti foto data),
 * menghitung total dan menulis rupiah, lalu mengurutkan antrean. Hasilnya dalam milidetik: makin kecil makin cepat.
 * Tidak menyentuh data cafe dan tidak memakai internet.
 */

interface BenchItem {
  id: string;
  name: string;
  qty: number;
  price: number;
  note: string | null;
}

function once(): number {
  const t0 = performance.now();
  const bills = Array.from({ length: 400 }, (_, b) => ({
    id: `b${b}`,
    billNo: `261214-A${String(b).padStart(3, '0')}`,
    items: Array.from({ length: 6 }, (_, i): BenchItem => ({ id: `${b}-${i}`, name: `Menu ${(b * 7 + i) % 80}`, qty: 1 + (i % 3), price: 10_000 + ((b + i) % 30) * 1_500, note: i % 4 ? null : 'tanpa gula' })),
  }));
  const copy = JSON.parse(JSON.stringify(bills)) as typeof bills;
  const fmt = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
  let sink = 0;
  for (const b of copy) {
    let total = 0;
    for (const it of b.items) {
      total += it.qty * it.price;
      sink += fmt.format(it.qty * it.price).length;
    }
    sink += fmt.format(total).length;
  }
  const queue = copy.flatMap((b) => b.items.map((it) => ({ key: `${b.billNo}|${it.id}`, at: (it.price * 7919 + it.qty) % 100_003 })));
  for (let r = 0; r < 4; r++) sink += queue.slice().sort((a, c) => a.at - c.at || a.key.localeCompare(c.key))[0]!.at;
  if (sink < 0) throw new Error('tidak mungkin');
  return performance.now() - t0;
}

/** Median dari beberapa putaran (putaran pertama sebagai pemanasan tidak dihitung). */
export function speedScore(rounds = 5): number {
  once();
  const times = Array.from({ length: rounds }, once).sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

/**
 * Batas skor (PROPOSED, dikalibrasi Fase 7 di Chromium dengan CPU diperlambat): komputer uji ≈ 4, CPU 4× lebih
 * lambat ≈ 21, 6× ≈ 30, 8× ≈ 46, 12× ≈ 58. Pada 4× layar kasir terukur tetap cepat (tambah menu ±130 ms,
 * kirim pesanan ±410 ms). "Siap" sampai ±6× lebih lambat; "Perlu dicek" sampai ±12×; di atas itu terasa tersendat.
 */
export const SPEED_OK_MS = 30;
export const SPEED_WARN_MS = 60;
