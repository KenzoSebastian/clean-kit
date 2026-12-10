# Changelog — Fix `dev:playwright-puppeteer`: Jangan Hapus Browser yang Masih Dipakai

- **Tanggal & Waktu:** `2026-12-10 21:11 WIB`
- **AI Agent:** `Claude Code`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-10 21:11 WIB` — repo pribadi, commit & push langsung)*

## Masalah
Aturan lama menghapus file Playwright/Puppeteer yang berumur > 14 hari (dan semuanya saat `--force`). File browser unduhan tidak pernah dimodifikasi setelah instalasi, sehingga 14 hari setelah install **browser yang masih dipakai ikut terhapus** → tool (tes, MCP Chrome DevTools, dll.) gagal "Could not find Chrome" sampai di-install ulang manual.

## Ringkasan Perubahan
- **`[MODIFIED]` `src/rules/dev-caches.mjs`:** `dev:playwright-puppeteer` kini berbasis versi, bukan umur:
  - Puppeteer `~/.cache/puppeteer/<browser>/<platform>-<versi>/` → sisakan versi tertinggi per browser.
  - Playwright `ms-playwright/<nama>-<revisi>/` → sisakan revisi tertinggi per nama **plus** revisi yang masih dibutuhkan paket Playwright terpasang (registry resmi `.links` → `browsers.json`).
  - `--force` mengikuti aturan simpan yang sama; `.links/` tidak pernah disentuh.
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:** Test lama yang mengharapkan satu-satunya revisi Chromium terhapus disesuaikan (kini revisi lama terhapus, terbaru tetap); test #24 baru untuk Puppeteer multi-versi, Playwright `.links`, ffmpeg, dan `--force`.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`24/24` tests)
- `--scan` di Mac ini (Puppeteer Chrome 159 tunggal, 584 MB): **0 B** normal & `--force` → browser aktif aman — **PASS**
