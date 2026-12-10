# Changelog — Instruksi Agent Repositori Pribadi (`AGENTS.md`)

- **Tanggal & Waktu:** `2026-12-10 20:19 WIB`
- **AI Agent:** `Claude Code`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-10 20:19 WIB` — izin commit & push langsung dari pemilik untuk repo pribadi)*

## Ringkasan Perubahan
- **`[CREATED]` `AGENTS.md`:** Menandai repo sebagai proyek pribadi di bawah pengecualian kebijakan cabang Git global: kerja langsung di `main`, commit + push setiap perubahan terverifikasi tanpa izin ulang; aturan keselamatan lain tetap berlaku.
- **`[CREATED]` `CLAUDE.md`:** Hanya berisi `@AGENTS.md` agar Claude Code memuat instruksi yang sama tanpa duplikasi.
- **`[CREATED]` `GEMINI.md`:** Hanya berisi `@./AGENTS.md` (import memori Gemini CLI) agar Gemini CLI ikut memuat instruksi yang sama.

## Hasil Verifikasi
- Perubahan dokumentasi saja; `npm run check` / `npm test`: **NOT RUN** (tidak ada kode yang berubah).

## Catatan & Risiko
- File ini tidak ikut dimuat ke rule set pembersihan; tidak ada perubahan perilaku CLI.
