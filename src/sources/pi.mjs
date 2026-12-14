// pi sessions: <PI_CODING_AGENT_DIR>/sessions/<encoded cwd>/<timestamp>_<id>.jsonl.
// Every assistant message carries its own usage, including the cost when the provider reports one.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createFileCache, jsonLines, listJsonlFiles, makeRecord, num } from './common.mjs';

const cache = createFileCache();

export function piRoots({ env = process.env, home = homedir() } = {}) {
  const dir = env.PI_CODING_AGENT_DIR && env.PI_CODING_AGENT_DIR.trim()
    ? env.PI_CODING_AGENT_DIR.trim()
    : join(home, '.pi', 'agent');
  return [dir];
}

function parseFile(text, path) {
  let cwd = '';
  let sessionId = '';
  const rows = new Map();
  for (const obj of jsonLines(text)) {
    if (obj?.type === 'session') {
      cwd = obj.cwd || cwd;
      sessionId = obj.id || sessionId;
      continue;
    }
    if (obj?.type !== 'message') continue;
    const message = obj.message;
    const usage = message?.usage;
    if (message?.role !== 'assistant' || !usage || typeof usage !== 'object') continue;
    const timestampMs = Date.parse(obj.timestamp);
    if (!Number.isFinite(timestampMs)) continue;
    const provider = message.provider || '';
    const model = message.model || 'unknown';
    const cost = num(usage.cost?.total);
    rows.set(obj.id || `${obj.timestamp}:${rows.size}`, makeRecord({
      id: `${sessionId || path}:${obj.id || obj.timestamp}`,
      conversationId: sessionId,
      projectPath: cwd,
      timestampMs,
      model,
      modelFull: provider ? `${provider}/${model}` : model,
      agent: 'pi',
      origin: provider,
      inputTokens: num(usage.input),
      cacheReadTokens: num(usage.cacheRead),
      cacheWriteTokens: num(usage.cacheWrite),
      outputTokens: num(usage.output),
      thinkingTokens: num(usage.reasoning),
      durationMs: Number.isFinite(message.durationMs) ? message.durationMs : null,
      status: message.stopReason === 'error' ? 'error' : 'success',
      costUsd: cost > 0 ? cost : null
    }));
  }
  return [...rows.values()];
}

export function scanPi(roots) {
  const records = [];
  const sources = [];
  for (const root of roots) {
    const files = listJsonlFiles(join(root, 'sessions'));
    const list = files.length ? files : listJsonlFiles(root);
    for (const file of list) records.push(...cache.read(file, parseFile));
    sources.push({ id: root, label: root, files: list.length });
  }
  return { records, sources };
}
