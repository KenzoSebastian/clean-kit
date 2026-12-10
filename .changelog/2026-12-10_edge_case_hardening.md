# Changelog — Hardening Edge Case: Flag Salah Ketik, `--clean` ≠ `--force`, Jadwal, Lock, SQLite

- **Tanggal & Waktu:** `2026-12-10 21:29 WIB`
- **AI Agent:** `Claude Code`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-10 21:29 WIB` — repo pribadi, commit & push langsung)*

## Latar Belakang
Audit `edge-case-hunter` menemukan 8 celah. Semuanya sudah ditambal, lalu diserang lagi oleh workflow review 4 dimensi (11 temuan, 5 lolos verifikasi). Kelima temuan itu juga sudah ditambal.

## Ringkasan Perubahan
- **`[MODIFIED]` `bin/cli.mjs`:**
  - Flag yang tidak dikenal (`--dryrun`, `--only x` pakai spasi), ID aturan yang tidak dikenal, dan `--only=`/`--exclude=` kosong kini **menghentikan CLI dengan exit 1 sebelum ada file yang disentuh**. CLI juga menyarankan flag yang benar.
  - `--clean` tidak lagi otomatis berarti `--force`. Menu interaktif, wizard setup, dan pembersihan pertama juga mengikuti `--force` hanya bila diminta.
  - Teks bantuan kini punya baris `--force`.
  - `--dry-run --os=<lain>` kini benar-benar mensimulasikan path OS target.
- **`[MODIFIED]` `src/core/cleaner.mjs`:** `lastCleanDate` hanya ditulis untuk run penuh. Run `--only`/`--exclude`, atau run yang semua aturannya error, tidak lagi membuat jadwal malam melewatkan hari itu.
- **`[MODIFIED]` `src/core/config.mjs`:**
  - Lock dibuat atomik dengan `O_EXCL`.
  - Pemilik yang masih hidup dihormati, termasuk proses milik user lain (`EPERM`).
  - Batas basi 2 jam, ditambah aturan bahwa lock dari sebelum boot dianggap basi.
  - Lock setengah tertulis diberi grace 30 detik.
  - Lock yang hilang di tengah pengecekan tidak di-unlink.
  - Lock hanya dilepas oleh pemiliknya.
- **`[MODIFIED]` `src/rules/ai-ecosystem.mjs`:**
  - Log SQLite Codex (`logs_*.sqlite` + `-wal`/`-shm`/`-journal`) dihapus sebagai satu set, hanya bila anggota terbarunya sudah idle > 3 hari (> 1 jam saat `--force`).
  - Sidecar dihapus lebih dulu.
  - Set yang punya anggota symlink tidak disentuh.
- **`[MODIFIED]` `src/scheduler/macos.mjs` + `index.mjs`:** LaunchAgent kini menyimpan path runtime hasil setup sebagai fallback `$2`, sehingga jadwal tetap jalan di Mac yang Node-nya dari nvm/fnm/volta.
- **`[MODIFIED]` `src/scheduler/linux.mjs`:** fallback systemd `exec "$2" --clean --once` (path CLI ikut hilang) diperbaiki menjadi `exec "$2" "$1" --clean --once`.
- **`[MODIFIED]` `src/ui/global-bin.mjs`:** cabang `git config --global --add credential.helper ''` dihapus, karena bisa mematikan Keychain untuk GitLab/Bitbucket.
- **`[MODIFIED]` `src/core/fs-safe.mjs`:** kalau folder induk di `pruneStaleSubfolders` tidak bisa dibaca, hal itu dicatat sebagai `skippedLocked` dan aturan tidak dihentikan.
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:**
  - 9 test regresi baru. Test CLI kini memakai sandbox penuh: HOME, TMPDIR, XDG, dan AppData semuanya diarahkan ke folder sementara.
  - `import.meta.dirname` diganti `fileURLToPath` supaya kompatibel dengan Node 18.
- **`[MODIFIED]` `README.md`:** contoh `--only` diganti ke ID yang ada di semua OS, ditambah penjelasan `--clean` vs `--force`.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`33/33`)
- Mutation check (test baru dijalankan pada kode lama/HEAD): **8 test gagal sesuai harapan**. Artinya test benar-benar menangkap bug-nya.
- Review adversarial via workflow (4 reviewer + verifier): 5 temuan terkonfirmasi, semuanya ditambal.
- Jadwal Mac ini: Node Homebrew dan jadwal aktif (`lastCleanDate` hari ini) — **PASS**
- Jadwal di laptop ber-nvm & unit Linux yang sudah terpasang: **NOT RUN**. Plist/unit lama perlu dibuat ulang dengan `clean-kit --setup` setelah pull.

## Catatan Insiden
Saat audit, satu uji coba memakai `HOME` sandbox tanpa `TMPDIR` sandbox. Karena flag salah ketik `--dryrun` masih diabaikan oleh kode lama, `$TMPDIR/node-compile-cache` (41.4 MB, cache Node yang dibuat ulang otomatis) di Mac ini ikut terhapus. Kejadian ini membuktikan bug #1. Test baru kini selalu memakai sandbox penuh.
