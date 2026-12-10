# Changelog — Tampilan Tabel di Terminal (`--help`, `--list-rules`, `--scan`)

- **Tanggal & Waktu:** `2026-12-10 20:38 WIB`
- **AI Agent:** `Claude Code`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-10 20:38 WIB` — repo pribadi, commit & push langsung)*

## Ringkasan Perubahan
- **`[CREATED]` `src/core/table.mjs`:** Renderer tabel kotak (`┌─┬─┐`) zero-dependency: lebar kolom menyesuaikan terminal (fallback 100, batas 60–140), kolom teks panjang di-wrap di dalam sel, pengukuran lebar mengabaikan kode warna ANSI, baris judul grup (`section`) membentang penuh, opsi garis pemisah antar baris.
- **`[MODIFIED]` `src/core/format.mjs`:** Legenda kini berupa tabel (Level risiko + Kolom Default); `formatDefaultTag()` diganti `formatDefaultStatus()` (`aktif` / `manual` / `--only` / `—`) untuk kolom Default.
- **`[MODIFIED]` `bin/cli.mjs`:** `--help` (ID Aturan · Default · Nama), `--list-rules` (ID Aturan · Default · Nama & Keterangan + "Dilindungi"), `--scan` (Kategori · Ukuran · File + tabel Ringkasan Potensi Hemat), semuanya dikelompokkan per level risiko.
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:** Test #16 — semua baris tabel sama lebar, muat di `maxWidth`, teks panjang ter-wrap, ANSI tidak dihitung.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`16/16` tests)
- Lebar baris tabel konsisten di `--scan`, `--help`, `--list-rules` (macOS/Windows/Linux) dan legenda pada lebar terminal 70: **PASS**
- Tampilan di terminal Windows asli: **NOT RUN** (karakter garis kotak & `●` diasumsikan didukung konsol modern).
