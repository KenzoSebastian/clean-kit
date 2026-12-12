# Changelog — Pengamanan Jadwal Otomatis Linux / WSL

- **Tanggal & Waktu:** `2026-12-12 21:38 WIB`
- **AI Agent:** `Claude Code`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-12 21:38 WIB` — repo pribadi, commit & push langsung)*

## Latar Belakang
Setelah fix jadwal Windows, pemilik minta memastikan Linux tidak error. Linux memakai systemd user timer (bukan XML), jadi tidak kena bug BOM. Ada dua risiko yang ditemukan:
1. Baris `ExecStart=` menulis `"$1"`/`"$2"` dan path apa adanya. systemd memperlakukan `$` dan `%` sebagai karakter khusus; bentuk resmi untuk karakter literal adalah `$$` dan `%%`.
2. Bila `systemctl --user enable` gagal (WSL tanpa systemd, sesi tanpa user bus), CLI tetap menampilkan ✓ hijau "aktif".

## Ringkasan Perubahan
- **`[MODIFIED]` `src/scheduler/linux.mjs`:** `systemdQuote()` meng-escape `\\`, `"`, `$`, `%` untuk argumen path; script `sh -c` memakai `$$1`/`$$2`; hasil install kini punya `ok`, `pending`, alasan dari `systemctl`, dan `hint` perintah aktivasi manual (`LINUX_ENABLE_COMMAND`).
- **`[MODIFIED]` `bin/cli.mjs`:** status jadwal "tertulis, belum aktif" tampil `!` kuning + perintah aktivasi; tetap dicatat di config agar uninstall membersihkan file unit.
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:** helper `parseSystemdExecStart()` (model aturan systemd) dipakai untuk menjalankan `ExecStart` via `/bin/sh` asli, termasuk path berisi spasi, kutip, `$`, `%`; test baru install Linux dengan `systemctl` tiruan (sukses, gagal bus, tidak ada systemctl).

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`34/34`)
- Mutation check (hapus escape `$`): 1 test gagal sesuai harapan: **PASS**
- Linux/WSL asli dengan systemd sungguhan: **NOT RUN** — tidak ada Docker/VM Linux di mesin ini.
