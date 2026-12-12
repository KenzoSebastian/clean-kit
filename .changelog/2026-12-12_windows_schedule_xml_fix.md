# Changelog — Fix Jadwal Otomatis Windows (`The task XML is malformed`)

- **Tanggal & Waktu:** `2026-12-12 21:32 WIB`
- **AI Agent:** `Claude Code`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-12 21:32 WIB` — repo pribadi, commit & push langsung)*

## Masalah
Saat `--setup` di Windows, pemasangan jadwal gagal: `ERROR: The task XML is malformed. (1,2)::ERROR: one root element.` Di layar tetap muncul ✓ hijau dan config mencatat jadwal aktif.

## Penyebab
- File XML untuk `schtasks /XML` ditulis dengan `'utf16le'` tanpa BOM. `schtasks` hanya membaca UTF-16 bila ada BOM, sehingga byte dibaca sebagai ANSI dan gagal di karakter ke-2.
- `LogonTrigger` tanpa `UserId` berlaku untuk semua user dan hanya bisa didaftarkan Administrator.

## Ringkasan Perubahan
- **`[MODIFIED]` `src/scheduler/windows.mjs`:** tulis BOM `\uFEFF` di awal file; tambah `currentWindowsUserId()` dan pasang `UserId` di `LogonTrigger` + `<Principals>` (`InteractiveToken`, `LeastPrivilege`) agar bisa dibuat dari terminal biasa; hasil kini punya `ok` dan pesan error dirapikan ke 1 baris.
- **`[MODIFIED]` `bin/cli.mjs`:** bila jadwal gagal, tampil `✗` kuning + saran coba lagi, dan `scheduleEnabled` tidak dicatat aktif.
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:** assert `UserId` di trigger & principal serta `currentWindowsUserId()`.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`33/33`)
- File XML hasil tulis diawali `FF FE` dan valid di-parse sebagai XML UTF-16 (root `Task`, karakter `&` di path ter-escape): **PASS**
- `schtasks /Create` di Windows asli: **NOT RUN** — perlu dicoba pemilik.
