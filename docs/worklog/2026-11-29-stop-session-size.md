## 2026-11-29 — Stop hook suggests a new session sooner (ai-kit#37)

**Done**
- `.claude/hooks/stop-check.js` and `lib.js` copied from ai-kit (ai-kit#37, 8df1c70): new-session note at 1.2 MB of transcript (was 3 MB), and once after a work log entry is written past 0.6 MB.
- `.claude/workflow.json`: removed the pinned `longSessionBytes: 3145728` so the new defaults apply.

**Verification**
- Smoke run of `stop-check.js` with a 1.3 MB transcript → "Long session" note → `{"systemMessage":"Long session. Suggest …`.

**State:** working

**Next**
- None.
