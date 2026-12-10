# Changelog — Aturan Pembersihan T3 Code (`ai:t3code-runtime`)

- **Tanggal & Waktu:** `2026-12-10 09:15 WIB`
- **AI Agent:** `Claude Code`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-10 09:19 WIB`)*

## Ringkasan Perubahan
- **`[MODIFIED]` `src/rules/ai-ecosystem.mjs`:** Menambahkan `runT3CodeRuntime()` dan aturan Tier 1 `ai:t3code-runtime` (macOS/Linux/Windows, `defaultEnabled: true`):
  - `~/.t3/userdata/logs/`: hapus file > 7 hari; saat `--force` juga arsip rotasi `*.ndjson.<n>` berapa pun umurnya. Log aktif (`*.trace.ndjson`, `renderer-history.ndjson`, `provider/events.*.log` baru) **tidak pernah** di-wipe paksa karena T3 biasanya menyala 24/7.
  - `<appSupport>/t3code-v2/`: `Cache/Cache_Data`, `Code Cache`, `GPUCache`, `DawnGraphiteCache`, `DawnWebGPUCache`, `GraphiteDawnCache` > 3 hari (atau semua saat `--force`), konsisten dengan `ai:ide-editors-cache`.
  - `neverTouch`: `statev2.sqlite*`, `server-owner.sqlite*`, `secrets/`, `clerk/`, `providers/`, `attachments/`, `worktrees/`, `scratch/`, `settings.json`, `keybindings.json`, `IndexedDB`, `Local Storage`, `Partitions`, `Cookies`.
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:** Test #15 — memverifikasi pruning berbasis umur, sapuan rotasi hanya saat `--force`, log aktif tetap aman, dan 9 file sensitif tidak tersentuh.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`15/15` tests)
- `clean-kit --scan` (dry-run, Mac ini): **PASS** — normal `0 B` (T3 baru terpasang < 7 hari), `--force` `67.7 MB` (263 file).
- `clean-kit --help` menampilkan `ai:t3code-runtime`: **PASS**

## Catatan & Risiko
- Penghematan kecil & stabil (~60–80 MB) karena T3 sudah merotasi log sendiri (maks `.4`).
- Perangkat yang sudah punya `enabledRules` eksplisit di `config.json` tidak otomatis mengaktifkan aturan ini; aktifkan lewat `clean-kit --setup`.
- Asumsi: riwayat thread tersimpan di `statev2.sqlite`, sehingga `provider/events.*.log` hanya log debug (tidak memicu ghost thread).
