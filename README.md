# Cafe POS + Mini-ERP

Aplikasi kasir (POS) dan Mini-ERP untuk cafe: PWA tablet-first dengan offline mode di satu tablet POS, data utama di VPS.

> **Status: Tahap analisis. Belum ada kode aplikasi.**
> Sesuai blueprint §0 dan §18, implementasi baru dimulai setelah Owner menyetujui analisis di bawah dan menjawab [keputusan yang dibutuhkan](docs/analisis/08-keputusan-yang-dibutuhkan.md).

## Isi repository

| Lokasi | Isi |
|---|---|
| [`docs/blueprint/`](docs/blueprint/Blueprint_Cafe_POS_Mini_ERP_v2.md) | Blueprint v2.0 dari Owner (sumber kebutuhan) |
| [`docs/analisis/01-ringkasan-sistem.md`](docs/analisis/01-ringkasan-sistem.md) | Pemahaman sistem, CONFIRMED vs TBD |
| [`docs/analisis/02-usulan-stack.md`](docs/analisis/02-usulan-stack.md) | Usulan teknologi dan alasannya |
| [`docs/analisis/03-diagram-arsitektur-workflow.md`](docs/analisis/03-diagram-arsitektur-workflow.md) | Diagram arsitektur, setup Owner, POS online/offline, booking, inventaris, payroll |
| [`docs/analisis/04-erd-database.md`](docs/analisis/04-erd-database.md) | ERD dan rancangan database |
| [`docs/analisis/05-role-permission-privasi.md`](docs/analisis/05-role-permission-privasi.md) | Matriks role, approval, privasi |
| [`docs/analisis/06-risiko-teknis.md`](docs/analisis/06-risiko-teknis.md) | Risiko teknis dan penanganannya |
| [`docs/analisis/07-fase-deliverable-acceptance.md`](docs/analisis/07-fase-deliverable-acceptance.md) | Fase, deliverable, acceptance test |
| [`docs/analisis/08-keputusan-yang-dibutuhkan.md`](docs/analisis/08-keputusan-yang-dibutuhkan.md) | **Pertanyaan untuk Owner** |
| [`design-system/`](design-system/README.md) | Design system warna dasar #FDEB9E: token, panduan, pratinjau visual |

## Melihat pratinjau tampilan

Buka `design-system/preview.html` di browser (cukup klik dua kali file-nya setelah diunduh).
