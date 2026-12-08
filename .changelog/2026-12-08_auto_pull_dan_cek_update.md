---
date: 2026-12-08
time: "16:18 WIB"
timezone: Asia/Jakarta
task: Tambah fitur auto-pull malam hari serta flag --fetch dan --pull di clean-kit
prompt: Tambahkan fitur auto-pull tiap malam dan command cek/tarik update repo GitHub seperti di agent-kit
author: Antigravity
---

# Auto-Pull Malam Hari & Flag `--fetch` / `--pull`

## Ringkasan Perubahan
Menambahkan modul updater Git untuk `clean-kit` sehingga perangkat mana pun yang menginstal (termasuk lewat `npx github:KenzoSebastian/clean-kit#main` yang kini di-clone ke `~/.clean-kit/app`) otomatis melakukan `git pull --ff-only` setiap jadwal malam hari (`00:00` + *catch-up* saat bangun/nyala) dan bisa dicek/ditarik manual via `--fetch` dan `--pull`.

## Berkas yang Ditambah / Diubah
- `[CREATED]` `src/core/updater.mjs` — `resolvePersistentInstallRoot()` (clone Git ke `~/.clean-kit/app` saat install `npx`), `inspectRepoUpdate()`, dan `pullRepoUpdate()` dengan perlindungan anti-dirty tree & timeout jaringan.
- `[MODIFIED]` `bin/cli.mjs` — Menambahkan flag `--fetch`, `--pull`, auto-pull 1x/hari sebelum eksekusi `--clean --once` (termasuk re-exec skrip terbaru bila ada commit baru), serta menampilkan `Terakhir cek remote` dan `Terakhir auto-pull` di `--status`.
- `[MODIFIED]` `README.md` — Mendokumentasikan `--fetch`, `--pull`, dan auto-pull malam hari.
- `[MODIFIED]` `tests/clean-kit.test.mjs` — Menambah unit test lokal dengan bare Git repo untuk memverifikasi `--fetch`, blokir dirty tree, & `--pull` fast-forward.

## Verifikasi Aktual
- `npm run check` — **PASS**
- `npm test` (`7/7` tests) — **PASS**
- `clean-kit --fetch`, `clean-kit --pull`, `clean-kit --status` — **PASS**

## Status & Persetujuan
- **Status:** `COMPLETED ✅`
