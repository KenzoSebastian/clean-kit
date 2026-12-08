# Changelog — Perbaikan 8 Edge Cases & Penambahan Aturan/Fitur CLI

- **Tanggal & Waktu:** `2026-12-08 17:08 WIB`
- **AI Agent:** `Antigravity`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-08 17:09 WIB`)*

## Ringkasan Perubahan
- **`[MODIFIED]` `src/core/cleaner.mjs`:** Menyamakan `lastFreedBytes`/`lastSavedBytes`, menghitung `totalFreedAllTimeBytes` & `totalRuns`, menulis riwayat pembersihan langsung ke `clean-kit.log` saat `!dryRun`, menghormati `enabledRules: []`, serta mendukung filter `onlyRuleIds` / `excludeRuleIds`.
- **`[MODIFIED]` `src/core/scanner.mjs`:** Menambahkan filter `onlyRuleIds` / `excludeRuleIds`.
- **`[MODIFIED]` `src/core/updater.mjs`:** Menambahkan `lastAutoPullDate` (agar auto-pull bisa retry bila sebelumnya offline), `isEphemeralInstallRoot()`, dan guard working tree bersih saat update clone `npx`.
- **`[MODIFIED]` `src/scheduler/linux.mjs`:** Menggunakan `/bin/sh -c` lookup dinamis `node`/`bun` di `systemd` agar tidak putus saat upgrade `nvm`/`fnm`.
- **`[MODIFIED]` `src/rules/browsers.mjs`:** Memperluas dukungan profile Windows (`Default`, `Profile *`) Chrome/Brave/Edge, Service Worker Brave/Edge lintas OS, serta aturan baru `browser:firefox-cache`.
- **`[MODIFIED]` `src/rules/dev-caches.mjs`:** Menambahkan `dev:playwright-puppeteer` (Tier 1) dan `dev:xcode-gradle-cache` (Tier 2 opt-in).
- **`[MODIFIED]` `src/rules/messaging.mjs`:** Menambahkan target WhatsApp `desktop.WhatsApp` & `tmp`, plus aturan baru `app:desktop-apps-cache` (Discord/Slack/Spotify), `app:telegram-cache` (Tier 2), dan `system:trash-old` (> 30 hari, Tier 2).
- **`[MODIFIED]` `src/rules/projects-report.mjs`:** Menaikkan kedalaman pemindaian monorepo Tier 3 menjadi 4 level.
- **`[MODIFIED]` `bin/cli.mjs` & `README.md`:** Memperbaiki sinkronisasi `--uninstall`/`--setup` terhadap `config.json`, estimasi prompt setup akurat per aturan terpilih, lock auto-pull di `--once`, handoff re-exec dari cache `_npx` ke `~/.clean-kit/app`, validasi error `--os=`, serta flag `--logs`, `--only=`, `--exclude=`, dan total akumulasi hemat di `--status`.
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:** Menambahkan test #9, #10, dan #11.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`11/11` tests)
- `clean-kit --list-rules`, `clean-kit --status`, `clean-kit --logs`: **PASS**
- Scan kebocoran path/token: **PASS** (`ZERO_LEAKAGE_OK`)
