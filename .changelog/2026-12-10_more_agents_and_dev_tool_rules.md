# Changelog — Aturan Tambahan: Tool Dev, AI Agent Baru, Versi Lama CLI, & Laporan Model/SDK

- **Tanggal & Waktu:** `2026-12-10 20:55 WIB`
- **AI Agent:** `Claude Code`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-10 20:55 WIB` — repo pribadi, commit & push langsung; cakupan dipilih pemilik: "semua kelompok")*

## Ringkasan Perubahan
- **`[MODIFIED]` `src/core/fs-safe.mjs`:** `pruneStaleSubfolders()` dipindah dari `ai-ecosystem.mjs` & diekspor (hapus subfolder utuh bila tak tersentuh > N hari) agar dipakai lintas modul.
- **`[MODIFIED]` `src/rules/dev-caches.mjs`:** Aturan baru `dev:tool-download-caches` (🟢, default aktif) — `node-gyp`, Next.js SWC, DotSlash, Electron/electron-builder, Deno, Composer, NuGet `v3-cache`/`http-cache`, Vercel CLI; per-OS path. Non-force hanya menghapus entri utuh yang tak tersentuh > 30 hari (tidak ada binary setengah terhapus); `--force` mengosongkan semua.
- **`[MODIFIED]` `src/rules/messaging.mjs`:** `app:desktop-apps-cache` + Zoom macOS (`fsCachedData`, `WebKit`; `ZoomCefWebView` dilewati karena bisa berisi cookie SSO).
- **`[MODIFIED]` `src/rules/ai-ecosystem.mjs`:**
  - `ai:cli-agents-cache` + log Hermes Agent (`~/.hermes/logs`, `profiles/*/logs`), Factory Droid (`~/.factory/logs`), Qwen Code (`~/.qwen/logs/runs`), goose (`~/.local/state/goose/logs`, `~/Library/Logs/Goose`).
  - `ai:agents-old-checkpoints` + checkpoint Gemini CLI/Qwen (`~/.{gemini,qwen}/tmp/*/checkpoints`), shadow history Gemini (`~/.gemini/history/*`, utuh per repo), transkrip JSONL Hermes & Factory > 14 hari.
  - Aturan baru `ai:old-cli-releases` (🟡, default aktif) — rilis lama Claude Code (`~/.local/share/claude/versions`) & Codex (`~/.codex/packages/standalone/releases`); selalu sisakan target launcher/`current`, versi terbaru, & rilis < 2 hari.
- **`[MODIFIED]` `src/rules/projects-report.mjs`:** Aturan baru `report:ai-models-and-sdks` (🔴 laporan saja) — Ollama, LM Studio, Hugging Face, Android system-images/AVD, Xcode DeviceSupport/Simulator, Gradle wrapper, Maven, NuGet packages, Dart/Flutter pub, Rust toolchains + perintah hapus resminya.
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:** Test #18–#22 untuk seluruh aturan baru; test Tier 3 lama disesuaikan (kini ada 2 aturan laporan).
- **`[MODIFIED]` `README.md`:** Contoh tabel label risiko diperbarui.

## Riset & Batasan
- Sumber jalur: dokumentasi resmi Hermes Agent, Gemini CLI (session management & checkpointing), Qwen Code (data privacy & checkpointing), Factory Droid CLI reference, goose logging guide.
- **Crush (Charm) belum dimasukkan:** lokasi log berbeda antar versi (`~/.crush/logs` vs `./.crush/logs` per proyek); perlu konfirmasi via `crush dirs` di mesin yang memakainya.
- Windows: log goose & Zoom belum dicakup (jalur belum terverifikasi).
- Config lama dengan `enabledRules` eksplisit tidak otomatis menyalakan aturan baru → jalankan `clean-kit --setup`.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`22/22` tests)
- `clean-kit --scan` di Mac ini: `dev:tool-download-caches` **95.3 MB** (normal) / **646.5 MB** (`--force`); aturan lain 0 B karena tool belum terpasang/baru 1 versi — **PASS**
- Jumlah aturan: macOS 27, Linux 26, Windows 25; ID unik — **PASS**
- Pengujian nyata di mesin Linux/Windows & dengan Hermes/goose/Factory terpasang: **NOT RUN**.
