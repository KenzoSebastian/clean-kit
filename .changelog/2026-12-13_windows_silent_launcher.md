# Changelog — Jadwal Windows Tanpa Jendela Console (Launcher `wscript` Tersembunyi)

- **Tanggal & Waktu:** `2026-12-13 00:58 WIB`
- **AI Agent:** `Claude Code`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-13 00:58 WIB` — repo pribadi, commit & push langsung)*

## Masalah
Task `CleanKitDailyHousekeeper` menjalankan `node.exe` langsung dengan token interaktif. `node.exe` adalah program console, jadi jendela console muncul setiap jadwal 00:00 dan setiap login.

## Ringkasan Perubahan
- **`[MODIFIED]` `src/scheduler/windows.mjs`:** tambah `buildWindowsSilentVbs()` + `windowsLauncherPath()`. Saat `--setup`, launcher `~/.clean-kit/clean-kit-silent.vbs` ditulis (UTF-16LE + BOM agar path non-ASCII aman) dan task kini menjalankan `wscript.exe //B //Nologo "<launcher>"`. Launcher memakai `WScript.Quit sh.Run(..., 0, True)`: jendela node tersembunyi, tetapi wscript menunggu node selesai dan meneruskan exit code, sehingga "Last Result" Task Scheduler tetap jujur dan `IgnoreNew` tetap mencegah run tumpang tindih. Uninstall ikut menghapus launcher.
- **`[MODIFIED]` `src/scheduler/index.mjs`:** teruskan `homeDir` ke install/uninstall Windows.
- **`[MODIFIED]` `tests/clean-kit.test.mjs`:** assert XML memanggil `wscript.exe` (bukan `node.exe`) dan isi baris `Run` launcher.
- **`[MODIFIED]` `README.md`:** keterangan jadwal Windows menyebut launcher tersembunyi.

Launcher disimpan di folder state (`~/.clean-kit/`), bukan di clone `~/.clean-kit/app`, agar auto-pull tidak melihat file asing.

## Hasil Verifikasi (Windows 11 asli)
- `npm run check`: **PASS**
- `npm test`: **27/34** — 4 gagal, **identik dengan baseline `HEAD` (`de43d2f`)** yang diuji terpisah di host Windows yang sama: 2× `EPERM symlink` (butuh Developer Mode/Admin), 1× test Linux schedule (`systemctl` tiruan berbasis shell), 1× test updater. Test jadwal yang diubah: **PASS**. Di macOS/Linux belum dijalankan ulang (**NOT RUN**).
- Launcher dibangkitkan dari fungsi asli → `wscript //B //Nologo` menjalankan skrip dummy dengan argumen `--clean --once` dan exit code `3` diteruskan: **PASS**
- Task asli dipasang ulang via `installSchedule()`: `ok: true`, State `Ready`, Execute `wscript.exe`, trigger Daily + Logon, principal `Interactive`/`Limited`: **PASS**
- Tidak munculnya jendela saat task benar-benar jalan (00:00 / login): **NOT RUN** — perlu dicek pemilik.
