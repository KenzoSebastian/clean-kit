# Changelog — Label Risiko Bahasa Awam (Pengganti "Tier 1/2/3")

- **Tanggal & Waktu:** `2026-12-10 20:28 WIB`
- **AI Agent:** `Claude Code`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-10 20:28 WIB` — repo pribadi, commit & push langsung)*

## Ringkasan Perubahan
- **`[MODIFIED]` `src/core/format.mjs`:** `TIER_INFO` + `formatTierBadge()` kini menampilkan `[● Aman]`, `[● Ada Efek Samping]`, `[○ Cuma Dilaporkan]` (simbol non-emoji agar aman di konsol Windows lama). Helper baru `formatTierLabel()`, `formatDefaultTag()` (`[aktif default]` / `[nyalakan manual]` / `[khusus --only]`), dan `formatTierLegend()`.
- **`[MODIFIED]` `bin/cli.mjs`:** Legenda arti label di `--help`, `--list-rules`, dan ringkasan `--scan`; tag status default dipisah dari label risiko; hint wizard `--setup` & teks opsi bantuan tidak lagi memakai istilah "Tier".
- **`[MODIFIED]` `src/rules/messaging.mjs`, `src/rules/ai-ecosystem.mjs`, `src/rules/ai-agents.mjs`:** Menghapus awalan "Opt-in" dari deskripsi aturan (kini diwakili tag `[nyalakan manual]` / `[khusus --only]`).
- **`[MODIFIED]` `README.md`:** Seksi "3 Tier Keamanan" diganti tabel "3 Label Risiko" + penjelasan status aktif; contoh `--scan` tanpa istilah Tier.

## Revisi `2026-12-10 20:36 WIB` (permintaan pemilik)
- **`[MODIFIED]` `src/core/format.mjs`:** `Cuma Dilaporkan` kini `●` merah (hijau → kuning → merah); helper baru `formatTierBullet()`, `formatTierHeading()`, `groupByTier()`.
- **`[MODIFIED]` `bin/cli.mjs`:** `--help`, `--list-rules`, dan `--scan` dikelompokkan berurutan Aman → Ada Efek Samping → Cuma Dilaporkan, dengan judul grup + baris kosong antar grup dan bullet `●` berwarna sesuai risiko; daftar pilihan `--setup` ikut diurutkan.
- **`[MODIFIED]` `README.md`:** Tabel label memakai 🟢/🟡/🔴 + penjelasan pengelompokan di terminal.
- Verifikasi revisi: `npm run check` **PASS**, `npm test` 15/15 **PASS**, preview `--list-rules`/`--scan` **PASS** (grup 16 / 7 / 1).

## Alasan
Label lama mencampur dua konsep: tingkat risiko dan status aktif default. Akibatnya `browser:chrome-sw-and-crx` & `browser:chrome-ai-model` berlabel "Tier 2 · Opt-in" padahal aktif sejak setup. Kini label hanya menjelaskan akibat penghapusan, status default ditampilkan terpisah. Nilai `tier: 1|2|3` di kode & config tidak berubah (kompatibel penuh).

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`15/15` tests)
- Preview `--help`, `--list-rules --os=macos`, `--scan --only=...`: **PASS** (legenda & tag tampil, kolom ringkasan rata)
- Wizard interaktif `--setup` (hint multiselect): **NOT RUN** — perlu cek manual.
