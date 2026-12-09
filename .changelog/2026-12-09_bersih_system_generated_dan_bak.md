# Changelog — Pembersihan `.system_generated` & Aturan Lintas AI Agent / IDE

- **Tanggal & Waktu:** `2026-12-09 13:20 WIB`
- **AI Agent:** `Antigravity`
- **Status:** `COMPLETED ✅` *(Approved: `2026-12-09 13:18 WIB`)*

## Ringkasan Perubahan
- **`[MODIFIED]` `src/rules/ai-agents.mjs`:** Memperluas `ai:runtime-logs-and-updaters` untuk membersihkan dump `.system_generated/{logs,steps,tasks,messages}` (> 3 hari; >= 24 jam saat `--force`) dan `conversation_summaries.db.bak`.
- **`[CREATED]` `src/rules/ai-ecosystem.mjs` & `[MODIFIED]` `src/rules/index.mjs`:** Menambahkan 3 aturan lintas OS untuk ekosistem AI coding agents & IDEs:
  - `ai:cli-agents-cache` *(Tier 1)* — Claude Code (`debug`, `shell-snapshots`, `claude-cli-nodejs`), Codex CLI (`cache`, `log`, `logs_*.sqlite*`), OpenCode (`cache`, `log`), Copilot CLI (`logs`, `cache`, `tmp`). Melindungi penuh `~/.claude.json`, `settings.json`, `MEMORY.md`, `auth.json`, `opencode.db`, dan `~/.gemini/tmp/chats`.
  - `ai:ide-editors-cache` *(Tier 1)* — Cursor, Windsurf, VS Code, Trae, Kiro (`Cache_Data`, `Code Cache`, `GPUCache`, `logs`, `Crashpad`, & `CachedData` lama menyisakan 1 terbaru), dan Zed OS caches. Melindungi `User/`, `globalStorage/`, `workspaceStorage/`, `~/.codeium/windsurf/cascade/`.
  - `ai:agents-old-checkpoints` *(Tier 2 · Opt-in > 14 hari)* — Claude `file-history/`, Codex `sessions/`, serta Cline/Roo Code/Kilo Code shadow Git checkpoints `tasks/`.
- **`[MODIFIED]` `README.md` & `tests/clean-kit.test.mjs`:** Memperbarui peta arsitektur dan menambahkan test #12, #13, dan #14.

## Hasil Verifikasi
- `npm run check`: **PASS**
- `npm test`: **PASS** (`14/14` tests)
- `clean-kit --clean --only=ai:runtime-logs-and-updaters`: **PASS** (`1.48 GB` dibersihkan)
- Scan kebocoran path/token: **PASS** (`ZERO_LEAKAGE_OK`)
