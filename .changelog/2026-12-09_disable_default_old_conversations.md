# Changelog — Proteksi `explicitOnly` untuk `ai:old-conversations` (Lintas Perangkat)

- **Tanggal & Waktu:** `2026-12-09 22:24 WIB`
- **AI Agent:** `Antigravity`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-09 22:23 WIB`)*

## Ringkasan Perubahan
- **`[MODIFIED]` `src/rules/ai-agents.mjs`:** Mengubah `ai:old-conversations` menjadi `defaultEnabled: false` dan `explicitOnly: true` dengan peringatan *ghost chat* di sidebar.
- **`[MODIFIED]` `src/core/cleaner.mjs`:** Menambahkan guard `(!r.explicitOnly || isExplicitOnlyRun)` sehingga perangkat lain yang sudah terlanjur menyimpan `ai:old-conversations` di `config.json` lama otomatis terlindungi begitu *auto-pull* berjalan (aturan hanya jalan jika dipanggil eksplisit via `--only=ai:old-conversations`).
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:** Memperbarui test #4 untuk memverifikasi bahwa config lama dengan `ai:old-conversations` tidak menghapus `.db` otomatis saat `--once`, namun tetap bekerja bila dipanggil lewat `onlyRuleIds`.
- **`[MODIFIED]` `~/.clean-kit/config.json` (lokal):** Menghapus `ai:old-conversations` dari `enabledRules` di perangkat ini.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`14/14` tests)
- `git push origin main`: **PASS**
