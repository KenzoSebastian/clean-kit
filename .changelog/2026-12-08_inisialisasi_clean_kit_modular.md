---
date: 2026-12-08
time: "15:35 WIB"
timezone: Asia/Jakarta
task: Inisialisasi CLI modular clean-kit lintas OS
prompt: Ubah mac-storage-housekeeper.mjs menjadi CLI modular umum bergaya agent-kit dengan pemilih OS, pemindai file aman, & jadwal otomatis 00:00 di ~/project/clean-kit
author: Antigravity
---

# Inisialisasi CLI Modular `clean-kit` Lintas OS

## Ringkasan Perubahan
Membangun repositori baru `clean-kit` (zero-dependency Node.js ESM `>= 18`) yang memecah skrip pembersih monolitik menjadi lapisan `core/`, `rules/`, `scheduler/`, dan `ui/` lintas OS (**macOS**, **Linux/WSL**, **Windows**) dengan klasifikasi **3 Tier Keamanan**, pemindai `--scan` tanpa hapus, perlindungan anti-symlink & boundary path, serta jadwal otomatis jam `00:00` + *catch-up* saat perangkat bangun/nyala. Sekaligus memigrasikan LaunchAgent lokal macOS dan memasang shortcut global `clean-kit` (beserta alias `clean-mac`).

## Berkas yang Dibuat / Dimigrasikan
- `[CREATED]` `package.json`, `.gitignore`, `README.md` — Konfigurasi paket ESM zero-dependency, bin `clean-kit`, & dokumentasi penggunaan.
- `[CREATED]` `bin/cli.mjs` — Thin CLI orchestrator (`--scan`, `--clean`, `--dry-run`, `--once`, `--status`, `--list-rules`, `--uninstall`, `--os=`, `--scan-dir=`, proteksi instalasi persisten `npx` ke `~/.clean-kit/app`, & wizard interaktif).
- `[CREATED]` `src/core/platform.mjs`, `format.mjs`, `config.mjs`, `fs-safe.mjs`, `scanner.mjs`, `cleaner.mjs` — Deteksi OS, resolusi path XDG/AppData/Library, proteksi anti-symlink & boundary delete, lockfile anti-race, scanner, & eksekutor pembersihan.
- `[CREATED]` `src/rules/index.mjs`, `dev-caches.mjs`, `browsers.mjs`, `ai-agents.mjs`, `messaging.mjs`, `projects-report.mjs` — Aturan pembersihan deklaratif lintas OS (Tier 1 Aman Otomatis, Tier 2 Opt-in, Tier 3 Laporan Scan Saja).
- `[CREATED]` `src/scheduler/index.mjs`, `macos.mjs`, `linux.mjs`, `windows.mjs` — Generator & installer jadwal harian 00:00 + *catch-up* (LaunchAgent, systemd `Persistent=true`, Task Scheduler `StartWhenAvailable=true`).
- `[CREATED]` `src/ui/prompts.mjs`, `global-bin.mjs` — TUI interaktif (selectOne, multiSelect, confirmPrompt) & installer perintah global.
- `[CREATED]` `tests/clean-kit.test.mjs` — Automated tests di sandbox sementara (boundary guard, anti-symlink, integritas WhatsApp Media/Stickers/Chat, `.user_uploaded/` & pinned AI chats, Tier 3 never-auto-delete, & template scheduler 3 OS).
- `[MIGRATED]` Mesin lokal: memasang `~/.local/bin/clean-kit` + `~/Library/LaunchAgents/com.clean-kit.housekeeper.plist`, melepas LaunchAgent & skrip monolitik lama, serta mengarahkan alias `clean-mac -> clean-kit`.

## Verifikasi Aktual
- `npm run check` (`node --check` seluruh berkas `.mjs`) — **PASS**
- `npm test` (`node --test ./tests/*.test.mjs`, 6/6 tests) — **PASS**
- Cek kebocoran path/nama lokal (`grep`) — **PASS** (`ZERO_LEAKAGE_VERIFIED`)
- `plutil -lint ~/Library/LaunchAgents/com.clean-kit.housekeeper.plist` — **PASS** (`OK`)
- `clean-kit --list-rules --os=windows`, `clean-kit --scan`, `clean-kit --dry-run`, `clean-kit --status` — **PASS**

## Status & Persetujuan
- **Status:** `COMPLETED ✅` (`Approved`)
- **Disetujui Pada:** `2026-12-08 15:45 WIB`
