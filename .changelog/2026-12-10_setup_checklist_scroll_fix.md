# Changelog — Perbaikan Tampilan Centang Kategori di `--setup`

- **Tanggal & Waktu:** `2026-12-10 20:41 WIB`
- **AI Agent:** `Claude Code`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-10 20:41 WIB` — repo pribadi, commit & push langsung)*

## Masalah
Daftar centang `--setup` berantakan saat digerakkan/dicentang:
1. Daftar (23 kategori + header) lebih tinggi dari layar → redraw `ESC[nA` tidak bisa naik melewati atas layar sehingga frame menumpuk.
2. `◼`/`◻` dirender 2 kolom (presentasi emoji) di banyak terminal → hitungan baris meleset.
3. Baris panjang soft-wrap & kolom ukuran tidak rata.

## Ringkasan Perubahan
- **`[MODIFIED]` `src/ui/prompts.mjs`:**
  - `renderFrame()` memotong tiap baris ke lebar terminal via `truncateLine()` (ANSI-aware) → selalu 1 baris fisik per baris; berlaku juga untuk `selectOne`/`confirmPrompt`.
  - `multiSelect()` kini punya jendela gulir setinggi terminal (`computeScrollOffset()`), penanda `↑/↓ N lagi`, judul grup non-pilih (`{ section }`) yang dilewati kursor, kotak `[x]`/`[ ]` 1-kolom, label rata & ukuran rata kanan, penghitung `(x/y dipilih)` yang mengabaikan ID usang di config.
- **`[MODIFIED]` `bin/cli.mjs`:** Item wizard `--setup` dikelompokkan per level risiko (judul `● Aman` / `● Ada Efek Samping`), hint hanya ukuran (`800.8 MB` / `belum ada`).
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:** Test #17 untuk `truncateLine()` & `computeScrollOffset()`.

## Revisi `2026-12-10 21:02 WIB` (permintaan pemilik)
- **Masalah:** label aturan yang panjang (mis. daftar semua agent/tool) membuat lebar kolom nama ~100 karakter sehingga kolom ukuran terdorong keluar layar.
- **`[MODIFIED]` `src/ui/prompts.mjs`:** `shortenLabel()` memendekkan label ke maks 52 karakter (atau sisa lebar terminal) dengan `…` — mempertahankan nama + item awal: `Cache Unduhan Tool Dev (node-gyp, Next.js SWC, …)`; lebar kolom dihitung ulang tiap redraw sehingga ukuran selalu terlihat.
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:** Test #23 untuk `shortenLabel()`.
- Verifikasi revisi: `npm run check` **PASS**, `npm test` 23/23 **PASS**, simulasi pseudo-terminal 120 & 80 kolom dengan label aturan asli: semua baris 71 kolom, ukuran rata kanan **PASS**.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`17/17` tests)
- Simulasi `multiSelect` di pseudo-terminal (`script`, 16 baris × 90 kolom, navigasi + centang + Enter): **PASS** — tinggi frame konstan 14 baris, scroll & judul grup benar, hasil `["b2"]` sesuai input.
- Wizard `clean-kit --setup` asli di terminal pemilik: **NOT RUN** — perlu cek manual.
