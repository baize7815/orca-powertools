// Claude Code transcripts: <home>/projects/<encoded cwd>/<session>.jsonl, one JSON object per line.
// Only assistant lines carry usage; Claude Code writes one line per content block of the same
// message, so lines are deduplicated by message id.
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createFileCache, jsonLines, lastSegment, listJsonlFiles, makeRecord, num } from './common.mjs';

const cache = createFileCache();

/** Homes to read: the environment, the defaults, and the account containers Orca keeps. */
export function claudeRoots({ env = process.env, home = homedir(), orcaUserData = '', extra = [] } = {}) {
  const roots = new Set();
  for (const dir of String(env.CLAUDE_CONFIG_DIR || '').split(delimiter)) {
    if (dir.trim()) roots.add(dir.trim());
  }
  roots.add(join(home, '.claude'));
  roots.add(join(home, '.config', 'claude'));
  if (orcaUserData) roots.add(join(orcaUserData, 'claude-profiles'));
  for (const dir of extra) if (dir && dir.trim()) roots.add(dir.trim());
  return [...roots];
}

function parseFile(text, path) {
  const rows = new Map();
  for (const obj of jsonLines(text)) {
    if (obj?.type !== 'assistant') continue;
    const message = obj.message;
    const usage = message?.usage;
    if (!usage || typeof usage !== 'object') continue;
    if (message.model === '<synthetic>') continue;
    const timestampMs = Date.parse(obj.timestamp);
    if (!Number.isFinite(timestampMs)) continue;
    const key = message.id || `${obj.sessionId || ''}:${obj.timestamp}:${obj.requestId || ''}`;
    const isError = obj.isApiErrorMessage === true;
    const errorText = isError
      ? (Array.isArray(message.content) ? message.content : [])
        .map(part => (typeof part?.text === 'string' ? part.text : '')).join(' ').slice(0, 400)
      : '';
    rows.set(key, makeRecord({
      id: `${lastSegment(path)}:${key}`,
      conversationId: obj.sessionId || lastSegment(path).replace(/\.jsonl$/, ''),
      projectPath: obj.cwd || '',
      timestampMs,
      model: message.model || 'unknown',
      modelFull: message.model || '',
      agent: 'claude',
      origin: 'claude-code',
      inputTokens: num(usage.input_tokens),
      cacheReadTokens: num(usage.cache_read_input_tokens),
      cacheWriteTokens: num(usage.cache_creation_input_tokens),
      outputTokens: num(usage.output_tokens),
      status: isError ? 'error' : 'success',
      error: errorText
    }));
  }
  return [...rows.values()];
}

/** `roots` are Claude homes; a home without `projects/` is scanned as a folder of transcripts. */
export function scanClaude(roots) {
  const records = [];
  const sources = [];
  for (const root of roots) {
    const projectsDir = join(root, 'projects');
    const files = listJsonlFiles(projectsDir);
    const scanRoot = files.length ? projectsDir : root;
    const list = files.length ? files : listJsonlFiles(root);
    for (const file of list) records.push(...cache.read(file, parseFile));
    sources.push({ id: root, label: root, files: list.length, scanned: scanRoot });
  }
  return { records, sources };
}
