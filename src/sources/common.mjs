// Shared helpers for the transcript sources. Every source turns its own file format into the
// same record shape, so the aggregation in ../aggregate.mjs never learns where a row came from.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const DAY_MS = 86400000;

/** Every *.jsonl under `root`, depth-limited and without following into node_modules. */
export function listJsonlFiles(root, { maxDepth = 8, maxFiles = 20000 } = {}) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth || out.length >= maxFiles) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (out.length >= maxFiles) return;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
        walk(path, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        out.push(path);
      }
    }
  };
  walk(root, 0);
  return out;
}

/** `mtime:size`, or '' when the file cannot be read. */
export function fileStamp(path) {
  try {
    const st = statSync(path);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return '';
  }
}

/**
 * Parsed records per file, keyed by path and invalidated by `fileStamp`. A transcript only grows,
 * so a changed file is simply read again; unchanged files cost one stat.
 */
export function createFileCache() {
  const cache = new Map();
  return {
    /** `parse(path, text)` returns the records for that file. */
    read(path, parse) {
      const stamp = fileStamp(path);
      if (!stamp) return [];
      const hit = cache.get(path);
      if (hit && hit.stamp === stamp) return hit.records;
      let text;
      try { text = readFileSync(path, 'utf8'); } catch { return []; }
      const records = parse(text, path);
      cache.set(path, { stamp, records });
      return records;
    },
    prune(livePaths) {
      for (const key of cache.keys()) if (!livePaths.has(key)) cache.delete(key);
    },
    get size() { return cache.size; }
  };
}

/** Yields the JSON objects of a JSONL text, skipping lines that do not parse. */
export function* jsonLines(text) {
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    const line = text.slice(start, end).trim();
    start = end + 1;
    if (!line) continue;
    try { yield JSON.parse(line); } catch { /* a half-written line */ }
  }
}

export function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function lastSegment(path) {
  const parts = String(path || '').replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

/** The record every source produces. Fields the aggregation reads are marked. */
export function makeRecord({
  id, conversationId = '', projectPath = '', projectName = '', timestampMs,
  model, modelFull = '', agent, origin = '', role = 'execution',
  inputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0, outputTokens = 0, thinkingTokens = 0,
  ttftMs = null, streamingMs = null, durationMs = null, tps = null, tpsMode = null,
  status = 'success', error = '', retries = 0, retryErrors = [], costUsd = null, approximate = false
}) {
  const totalIn = inputTokens + cacheReadTokens;
  return {
    id: String(id),
    conversationId: String(conversationId || ''),
    projectName: projectName || lastSegment(projectPath),
    projectPath: String(projectPath || '').replace(/\\/g, '/'),
    timestampMs: Number.isFinite(timestampMs) ? timestampMs : null,
    model: String(model || 'unknown'),
    modelFull: String(modelFull || model || ''),
    agent,
    source: agent,
    origin,
    role,
    inputTokens: num(inputTokens),
    cacheReadTokens: num(cacheReadTokens),
    cacheWriteTokens: num(cacheWriteTokens),
    outputTokens: num(outputTokens),
    thinkingTokens: num(thinkingTokens),
    cacheHitPercent: totalIn > 0 ? Number((cacheReadTokens / totalIn * 100).toFixed(1)) : null,
    ttftMs: Number.isFinite(ttftMs) && ttftMs > 0 ? ttftMs : null,
    streamingMs: Number.isFinite(streamingMs) && streamingMs > 0 ? streamingMs : null,
    durationMs: Number.isFinite(durationMs) && durationMs > 0 ? durationMs : null,
    tps: Number.isFinite(tps) && tps > 0 ? tps : null,
    tpsMode,
    status,
    error: String(error || ''),
    retries: Number.isInteger(retries) ? retries : 0,
    retryErrors: Array.isArray(retryErrors) ? retryErrors : [],
    costUsd: Number.isFinite(costUsd) ? costUsd : null,
    approximate
  };
}

export { DAY_MS };
