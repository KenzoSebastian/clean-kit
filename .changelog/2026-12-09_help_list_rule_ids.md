# Changelog — Tampilkan Daftar ID & Deskripsi Aturan di `--help`

- **Tanggal & Waktu:** `2026-12-09 22:28 WIB`
- **AI Agent:** `Antigravity`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-09 22:30 WIB`)*

## Ringkasan Perubahan
- **`[MODIFIED]` `bin/cli.mjs`:** Memperbarui `printHelp(osId)` agar menampilkan daftar lengkap ID aturan, badge tier, tag `[khusus --only]`, dan deskripsi aturan untuk OS target langsung di bawah daftar opsi `--help`, serta menambahkan tag `[khusus --only]` di `printRuleList(osId)`.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`14/14` tests)
- `clean-kit --help`: **PASS**
