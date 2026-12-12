# clean-kit

CLI pemindai & pembersih storage modular lintas sistem operasi (**macOS**, **Linux / WSL**, dan **Windows**) tanpa dependensi eksternal (*zero-dependency* Node.js ESM `>= 18`).

Dirancang dengan prinsip **Safety-First**: seluruh aturan bersifat *allowlist* terkurasi, tidak pernah mengikuti symlink, melewati file terkunci secara aman, serta melindungi penuh data login, cookies, bookmark, folder proyek, stiker, media chat, dan gambar unggahan pengguna.

---

## 1. Fitur Utama

- **Deteksi OS Otomatis & Pemilih OS:** Mendukung **macOS** (`LaunchAgent`), **Linux / WSL** (`systemd --user` timer), dan **Windows** (`Task Scheduler`).
- **Pemindaian Sebelum Hapus (`--scan`):** Menghitung ukuran riil setiap kategori aman sebelum kamu memilih apa yang dibersihkan.
- **3 Label Risiko (apa akibatnya kalau dihapus):**

  | Label | Artinya | Contoh |
  | :--- | :--- | :--- |
  | 🟢 **Aman** | Cuma cache — dibuat ulang otomatis oleh aplikasinya, tidak ada yang hilang. | Cache `npm`/`bun`/`pnpm`/`Homebrew`/`pip`/`cargo`, unduhan tool dev tak terpakai > 30 hari (`node-gyp`, Next.js SWC, DotSlash, Electron, Deno, Composer, NuGet, Vercel), cache disk browser, log & cache AI agents/IDE (Claude Code, Codex, OpenCode, Copilot, Antigravity, Hermes, Factory Droid, Qwen Code, goose, Cursor, Windsurf, dll.), cache WhatsApp/Discord/Slack/Spotify/Zoom. |
  | 🟡 **Ada Efek Samping** | Aman, tapi terasa: download ulang file besar, build pertama lebih lambat, atau riwayat lama hilang. | Model AI lokal Chrome (`OptGuideOnDeviceModel`), Xcode `DerivedData`/Gradle, Trash `> 30 hari`, checkpoint & riwayat sesi AI lama `> 14 hari` (Claude, Codex, Gemini CLI, Qwen, Hermes, Factory, Cline/Roo), versi lama Claude Code & Codex hasil auto-update. |
  | 🔴 **Cuma Dilaporkan** | Tidak pernah dihapus — hanya ditampilkan ukurannya, kamu yang putuskan. | Folder build proyek (`node_modules`, `.next`, `dist`, `.astro`, `target` `>= 50 MB`); model AI lokal (Ollama, LM Studio, Hugging Face) & SDK besar (Android, Xcode, Gradle, Maven, NuGet, Flutter, Rust) beserta perintah hapus resminya. |

  Di terminal, ketiganya tampil sebagai `●` berwarna hijau / kuning / merah dan daftar aturan dikelompokkan berurutan dari yang paling aman. Label risiko **terpisah** dari status aktif: tiap aturan juga ditandai `[aktif default]` (langsung ikut dibersihkan setelah setup), `[nyalakan manual]` (centang dulu di `--setup`), atau `[khusus --only]` (hanya jalan lewat `--only=<id>`). Daftar lengkap per OS: `clean-kit --list-rules`. *(Untuk kontributor: di kode, label ini adalah field `tier: 1 | 2 | 3`.)*
- **Jadwal Jam 00:00 + Catch-Up Bangun/Nyala Pagi:**
  - **macOS:** `LaunchAgent` (`StartCalendarInterval` 00:00 + `RunAtLoad` + `StartInterval` 30 menit).
  - **Linux / WSL:** `systemd --user` timer (`OnCalendar=00:00` + `Persistent=true`).
  - **Windows:** Task Scheduler (`CalendarTrigger 00:00` + `LogonTrigger` + `StartWhenAvailable=true`), dijalankan lewat launcher `wscript` tersembunyi (`~/.clean-kit/clean-kit-silent.vbs`) agar tidak muncul jendela console.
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

# 2. Pindai ukuran seluruh kategori tanpa menghapus apa pun
clean-kit --scan
clean-kit --scan --scan-dir=~/work
clean-kit --only=dev:npm-cache --clean          # ID aturan wajib persis (cek: clean-kit --list-rules)

# 3. Simulasi pembersihan tanpa mengubah file
clean-kit --dry-run

# 4. Jalankan pembersihan manual sekarang (atau kecualikan aturan tertentu)
#    --clean tetap menghormati batas umur tiap aturan (sama seperti jadwal malam & --dry-run);
#    tambah --force hanya jika memang ingin menyapu semua cache aman tanpa batas umur.
clean-kit --clean
clean-kit --clean --exclude=ai:old-conversations
clean-kit --dry-run --force    # pratinjau dulu sebelum --clean --force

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
