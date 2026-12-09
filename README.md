# clean-kit

CLI pemindai & pembersih storage modular lintas sistem operasi (**macOS**, **Linux / WSL**, dan **Windows**) tanpa dependensi eksternal (*zero-dependency* Node.js ESM `>= 18`).

Dirancang dengan prinsip **Safety-First**: seluruh aturan bersifat *allowlist* terkurasi, tidak pernah mengikuti symlink, melewati file terkunci secara aman, serta melindungi penuh data login, cookies, bookmark, folder proyek, stiker, media chat, dan gambar unggahan pengguna.

---

## 1. Fitur Utama

- **Deteksi OS Otomatis & Pemilih OS:** Mendukung **macOS** (`LaunchAgent`), **Linux / WSL** (`systemd --user` timer), dan **Windows** (`Task Scheduler`).
- **Pemindaian Sebelum Hapus (`--scan`):** Menghitung ukuran riil setiap kategori aman sebelum kamu memilih apa yang dibersihkan.
- **3 Tier Keamanan Ketat:**
  - **Tier 1 (Aman Otomatis):** Cache dev (`bun`, `npm`, `pnpm`, `yarn`, `Homebrew`, `pip`/`uv`, `cargo`, `TypeScript`, `node-compile-cache`), OS disk cache browser, rekaman sementara subagent `/browser` (`> 24 jam`), log runtime & sisa auto-updater (`ShipIt`, `agy.*.old`, `CachedData` lama), serta `Caches` & `Logs` WhatsApp Desktop.
  - **Tier 2 (Opt-in):** Model AI lokal Chrome (`OptGuideOnDeviceModel`), Chrome Service Worker `CacheStorage`/`ScriptCache` & `component_crx_cache`, serta riwayat sesi AI lama `> 7 hari` (selalu mengecualikan sesi `pinned`/`starred` & melindungi `.user_uploaded/`).
  - **Tier 3 (Laporan Scan Saja — Tidak Pernah Dihapus Otomatis):** Laporan folder build besar proyek (`node_modules`, `.next`, `dist`, `.astro`, `target` `>= 50 MB`).
- **Jadwal Jam 00:00 + Catch-Up Bangun/Nyala Pagi:**
  - **macOS:** `LaunchAgent` (`StartCalendarInterval` 00:00 + `RunAtLoad` + `StartInterval` 30 menit).
  - **Linux / WSL:** `systemd --user` timer (`OnCalendar=00:00` + `Persistent=true`).
  - **Windows:** Task Scheduler (`CalendarTrigger 00:00` + `LogonTrigger` + `StartWhenAvailable=true`).
  - Dikawal `lastCleanDate` di `~/.clean-kit/state.json` agar maksimal berjalan **1x per hari kalender**.

---

## 2. Cara Install & Pakai

```bash
# Install langsung dari GitHub di macOS, Linux/WSL, atau Windows (tanpa clone manual):
npx github:KenzoSebastian/clean-kit#main

# Atau jalankan dari repo lokal:
node ./bin/cli.mjs

# Setelah terpasang, jalankan "clean-kit" untuk menu aksi harian (atau "--setup" untuk ubah aturan):
clean-kit
clean-kit --setup

# 2. Pindai seluruh kategori (Tier 1–3) tanpa menghapus apa pun
clean-kit --scan
clean-kit --scan --scan-dir=~/work
clean-kit --only=app:whatsapp-cache --clean

# 3. Simulasi pembersihan tanpa mengubah file
clean-kit --dry-run

# 4. Jalankan pembersihan manual sekarang (atau kecualikan aturan tertentu)
clean-kit --clean
clean-kit --clean --exclude=ai:old-conversations

# 5. Cek update terbaru dari GitHub / tarik update sekarang
clean-kit --fetch
clean-kit --pull

# 6. Lihat status, riwayat log, jadwal otomatis, update terakhir, & sisa disk
clean-kit --status
clean-kit --logs

# 7. Lihat daftar aturan untuk OS tertentu
clean-kit --list-rules --os=macos
clean-kit --list-rules --os=linux
clean-kit --list-rules --os=windows

# 8. Lepas jadwal otomatis background
clean-kit --uninstall
```

> Saat dijalankan via `npx`, installer otomatis meng-clone repo ke `~/.clean-kit/app` agar tetap bisa melakukan **auto-pull setiap malam (00:00 + catch-up bangun/nyala pagi)** maupun cek update manual `--fetch` / `--pull` di laptop mana pun.

---

## 3. Arsitektur Modular

```text
clean-kit/
├── bin/cli.mjs              # Thin CLI router & interactive wizard
├── src/
│   ├── core/                # platform, fs-safe (anti-symlink/boundary), scanner, cleaner, updater, config, format
│   ├── rules/               # 1 domain = 1 modul lintas OS (dev-caches, browsers, ai-agents, ai-ecosystem, messaging, projects-report)
│   ├── scheduler/           # Installer jadwal lintas OS (macos.mjs, linux.mjs, windows.mjs)
│   └── ui/                  # Zero-dep interactive TUI prompts & installer perintah global
└── tests/                   # Automated unit & safety integration tests (node --test)
```

---

## 4. Pengembangan & Pengujian

```bash
npm run check   # Verifikasi syntax seluruh berkas ESM
npm test        # Jalankan unit & safety tests di sandbox terisolasi
```
