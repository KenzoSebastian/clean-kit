# Changelog — Menu Aksi Terpasang & Flag `--setup`

- **Tanggal & Waktu:** `2026-12-08 16:23 WIB`
- **AI Agent:** `Antigravity`
- **Status:** `COMPLETED ✅`

## Ringkasan Perubahan
- **`[MODIFIED]` `bin/cli.mjs`:** Menambahkan deteksi `isAlreadyInstalled()` + `runInstalledMenu()` saat `clean-kit` dijalankan tanpa argumen pada kondisi sudah terpasang (`scan`, `dry-run`, `clean` dengan konfirmasi, `status`, `update`, `setup`, `exit`), perilaku aman non-TTY (tampilkan `--status` + hint tanpa menimpa config), serta flag `--setup` / `--reconfigure` untuk membuka wizard pengaturan ulang.
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:** Menambahkan test #8 untuk memastikan pemanggilan `clean-kit` tanpa argumen di mode non-TTY tidak menimpa `config.json` yang sudah terpasang.
- **`[MODIFIED]` `README.md`:** Menambahkan dokumentasi perilaku menu aksi harian dan flag `--setup`.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`8/8` tests)
- `clean-kit --help`: **PASS**
