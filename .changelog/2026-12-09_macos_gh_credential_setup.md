# Changelog — Otomasi Git Credential `gh` saat Setup macOS

- **Tanggal & Waktu:** `2026-12-09 11:08 WIB`
- **AI Agent:** `Antigravity`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-09 11:06 WIB`)*

## Ringkasan Perubahan
- **`[MODIFIED]` `src/ui/global-bin.mjs` & `bin/cli.mjs`:** Menambahkan `ensureMacosGhCredentialHelper()` pada alur setup jadwal macOS agar jika `gh` sudah login, installer otomatis menimpa `osxkeychain` bawaan Xcode ke `gh auth git-credential` sehingga tidak memunculkan pop-up password Keychain saat auto-pull malam hari berjalan di background.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`11/11` tests)
