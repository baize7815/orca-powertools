// Codex rollouts: <home>/sessions/<yyyy>/<mm>/<dd>/rollout-*.jsonl.
// Two shapes carry usage: `token_usage_record` (one per response, `usage` is that response) and the
// older `event_msg` / `token_count` (a running total plus the last response). A file that has the
// first shape is read from it alone, so the same response is never counted twice.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createFileCache, jsonLines, listJsonlFiles, makeRecord, num } from './common.mjs';

const cache = createFileCache();

export function codexRoots({ env = process.env, home = homedir(), orcaUserData = '', extra = [] } = {}) {
  const roots = new Set();
  if (env.CODEX_HOME && env.CODEX_HOME.trim()) roots.add(env.CODEX_HOME.trim());
  roots.add(join(home, '.codex'));
  if (orcaUserData) {
    roots.add(join(orcaUserData, 'codex-accounts'));
    roots.add(join(orcaUserData, 'codex-runtime-home', 'home', '.codex'));
  }
  for (const dir of extra) if (dir && dir.trim()) roots.add(dir.trim());
  return [...roots];
}

function usageToRecord(usage, base) {
  const cached = num(usage.cached_input_tokens);
  return makeRecord({
    ...base,
    inputTokens: Math.max(0, num(usage.input_tokens) - cached),
    cacheReadTokens: cached,
    cacheWriteTokens: num(usage.cache_write_input_tokens),
    outputTokens: num(usage.output_tokens),
    thinkingTokens: num(usage.reasoning_output_tokens)
  });
}

function parseFile(text, path) {
  let sessionId = '';
  let cwd = '';
  let model = 'codex';
  let turnId = '';
  const byRecord = new Map();
  const byEvent = new Map();
  for (const obj of jsonLines(text)) {
    const payload = obj?.payload && typeof obj.payload === 'object' ? obj.payload : {};
    if (obj?.type === 'session_meta') {
      sessionId = payload.id || sessionId;
      cwd = payload.cwd || cwd;
      continue;
    }
    if (obj?.type === 'turn_context') {
      model = payload.model || model;
      turnId = payload.turn_id || turnId;
      continue;
    }
    const timestampMs = Date.parse(obj?.timestamp);
    if (!Number.isFinite(timestampMs)) continue;
    const base = {
      conversationId: sessionId,
      projectPath: cwd,
      timestampMs,
      model,
      modelFull: model,
      agent: 'codex',
      origin: 'codex'
    };
    if (obj?.type === 'token_usage_record' && payload.usage) {
      const key = payload.response_id || `${turnId}:${obj.timestamp}`;
      byRecord.set(key, usageToRecord(payload.usage, {
        ...base,
        id: `${sessionId || path}:${key}`,
        model: payload.model || model,
        modelFull: payload.model || model
      }));
      continue;
    }
    if (obj?.type === 'event_msg' && payload.type === 'token_count') {
      const info = payload.info && typeof payload.info === 'object' ? payload.info : {};
      const usage = info.last_token_usage;
      if (!usage || typeof usage !== 'object') continue;
      // Codex repeats a token_count whose running total has not moved; the total is the identity.
      const key = JSON.stringify(info.total_token_usage || usage) + obj.timestamp;
      byEvent.set(key, usageToRecord(usage, { ...base, id: `${sessionId || path}:${key}` }));
    }
  }
  return byRecord.size ? [...byRecord.values()] : [...byEvent.values()];
}

export function scanCodex(roots) {
  const records = [];
  const sources = [];
  for (const root of roots) {
    const files = [
      ...listJsonlFiles(join(root, 'sessions')),
      ...listJsonlFiles(join(root, 'archived_sessions'))
    ];
    const list = files.length ? files : listJsonlFiles(root);
    for (const file of list) records.push(...cache.read(file, parseFile));
    sources.push({ id: root, label: root, files: list.length });
  }
  return { records, sources };
}
