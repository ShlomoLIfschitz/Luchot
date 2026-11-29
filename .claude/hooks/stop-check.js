#!/usr/bin/env node
// Stop: if this session changed files in the project, check that the work log
// was updated and (unless requireCommit is false) the changed files are
// committed. Sessions that changed no files are never flagged.
// Stop fires at the end of every turn, so the default stopMode "remind" only
// shows the user what is missing; stopMode "block" makes Claude keep going.
// With workLogDir set, a new or changed file in that folder (one file per entry)
// counts as the work log update; the single workLog file still counts too.
// Files are grouped by the git checkout they live in (the project, or a worktree such as
// <project>/.claude/worktrees/<name>/): each checkout needs its own work log update, and
// git status runs there. The config is always read from the project.
// Also suggests a new session (never blocks): every turn once the transcript passes
// longSessionBytes, and once per work log entry write when it passes taskEndBytes
// (a task just closed: the natural point to switch).
//
// Config (optional): .claude/workflow.json
//   { "workLog": "WORK_LOG.md", "workLogDir": "docs/worklog", "requireCommit": true, "stopMode": "remind" }
//   Size keys are best left to the defaults in lib.js: longSessionBytes 1258291 (1.2 MB), taskEndBytes 629146 (0.6 MB).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { readStdin, projectDir, workflowConfig, readChanged, changedSince, isInside, worktreeRoot, samePath, logEvent } = require('./lib');

// A work log entry the change list didn't see (written by a shell command, retro 2026-11-22 P1):
// it counts if git shows it new or changed in this checkout, or committed since the session began.
function logInGit(root, rels, since) {
  const st = spawnSync('git', ['status', '--porcelain', '--', ...rels], { cwd: root, encoding: 'utf8', timeout: 15000 });
  if (st.status !== 0) return false;
  if (st.stdout.trim()) return true;
  if (!since) return false;
  const lg = spawnSync('git', ['log', '-20', '--format=%ct', '--', ...rels], { cwd: root, encoding: 'utf8', timeout: 15000 });
  if (lg.status !== 0) return false;
  const start = Math.floor(since / 1000);
  return lg.stdout.split(/\r?\n/).filter(Boolean).some(t => Number(t) >= start);
}

function uncommitted(dir, files) {
  const r = spawnSync('git', ['status', '--porcelain', '--', ...files], { cwd: dir, encoding: 'utf8', timeout: 15000 });
  if (r.status !== 0) return null; // not a git repo, or git missing
  return r.stdout.split(/\r?\n/).filter(Boolean).map(l => l.slice(3));
}

// The newest work log entry this session wrote (path + mtime), or null.
function entryWritten(changed, dir, cfg) {
  let best = null;
  for (const f of changed) {
    if (!/\.md$/i.test(f) || /_TEMPLATE\.md$/i.test(f)) continue;
    const root = worktreeRoot(f, dir);
    const inLog = samePath(f, path.resolve(root, cfg.workLog)) || (cfg.workLogDir && isInside(f, path.resolve(root, cfg.workLogDir)));
    if (!inLog) continue;
    try { const m = fs.statSync(f).mtimeMs; if (!best || m > best.m) best = { f, m }; } catch { /* deleted */ }
  }
  return best;
}

// Shown once per entry write, so it doesn't repeat every turn after.
function firstTimeFor(sessionId, mark) {
  const file = path.join(os.tmpdir(), 'claude-workflow', `${String(sessionId || 'unknown').replace(/[^\w-]/g, '_')}.boundary`);
  try { if (fs.readFileSync(file, 'utf8') === mark) return false; } catch { /* first time */ }
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, mark); } catch { /* best effort */ }
  return true;
}

function longSessionNote(input, cfg, changed, dir) {
  let size;
  try { size = input.transcript_path ? fs.statSync(input.transcript_path).size : 0; } catch { return null; }
  if (size > cfg.longSessionBytes) {
    return 'Long session. Suggest to Shlomo that the next task start in a new session: write or point to a docs/handoffs/ file and name it (see "Session boundaries" in CLAUDE.md).';
  }
  const entry = size > cfg.taskEndBytes ? entryWritten(changed, dir, cfg) : null;
  if (entry && firstTimeFor(input.session_id, `${entry.f}|${entry.m}`)) {
    return 'A task just closed (work log entry written) and the session is past the task-boundary size. Suggest to Shlomo that the next task start in a new session, naming the handoff file to open with.';
  }
  return null;
}

readStdin().then(input => {
  // Already continuing because of this hook: let it stop, or it loops forever.
  if (input.stop_hook_active) process.exit(0);

  const dir = projectDir(input);
  const cfg = workflowConfig(dir);
  const changed = readChanged(input.session_id).filter(f => isInside(f, dir));
  const note = longSessionNote(input, cfg, changed, dir);
  const since = changedSince(input.session_id);

  const problems = [];
  const missing = []; // for the event log
  let left = [];
  const groups = new Map(); // checkout root -> files changed in it
  for (const f of changed) {
    const root = worktreeRoot(f, dir);
    const k = root.toLowerCase();
    if (!groups.has(k)) groups.set(k, { root, files: [] });
    groups.get(k).files.push(f);
  }
  for (const { root, files } of groups.values()) {
    const where = samePath(root, dir) ? '' : `In ${path.relative(dir, root).split(path.sep).join('/')}: `;
    const workLog = path.resolve(root, cfg.workLog);
    const logDir = cfg.workLogDir ? path.resolve(root, cfg.workLogDir) : null;
    const logRels = [workLog, logDir].filter(Boolean).map(p => path.relative(root, p) || '.');
    if (!files.some(f => samePath(f, workLog) || (logDir && isInside(f, logDir))) && !logInGit(root, logRels, since)) {
      problems.push(where + (logDir
        ? `No work log entry this session: add ${cfg.workLogDir}/YYYY-MM-DD-<topic>.md.`
        : `${cfg.workLog} was not updated this session.`));
      if (!missing.includes('work-log')) missing.push('work-log');
    }
    if (cfg.requireCommit) {
      const rel = uncommitted(root, files.map(f => path.relative(root, f))) || [];
      if (rel.length) {
        problems.push(`${where}Uncommitted changes: ${rel.join(', ')}.`);
        if (!missing.includes('commit')) missing.push('commit');
        left.push(...rel.map(r => path.relative(dir, path.resolve(root, r)).split(path.sep).join('/')));
      }
    }
  }
  if (problems.length) {
    logEvent(input, 'stop-check', { mode: cfg.stopMode === 'block' ? 'block' : 'remind', missing, workLog: cfg.workLog, uncommitted: left });
  }

  if (problems.length && cfg.stopMode !== 'block') {
    const msg = `Reminder: ${problems.join(' ')}`;
    process.stdout.write(JSON.stringify({ systemMessage: note ? `${msg}\n${note}` : msg }));
  } else if (problems.length) {
    process.stdout.write(JSON.stringify({
      decision: 'block',
      reason: `Not done yet. ${problems.join(' ')} Update the work log with what changed and the verification output, then commit (or ask Shlomo if committing should wait).`,
      ...(note ? { systemMessage: note } : {}),
    }));
  } else if (note) {
    process.stdout.write(JSON.stringify({ systemMessage: note }));
  }
  process.exit(0);
});
