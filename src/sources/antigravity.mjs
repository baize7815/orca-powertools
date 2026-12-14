// Antigravity: the conversation databases the desktop app and Orca's Antigravity sessions write.
// The reader (core/agy/analytics.mjs, from agy-powertools) already returns records in this shape;
// here they only get the agent fields the other sources set.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { usageDashboard } from '../core/agy/analytics.mjs';

export function antigravityDirs({ env = process.env, home = homedir() } = {}) {
  const dirs = [];
  const primary = env.ANTIGRAVITY_APP_DATA_DIR || join(home, '.gemini', 'antigravity');
  if (existsSync(join(primary, 'conversations'))) dirs.push(primary);
  return dirs;
}

export function scanAntigravity(dirs, { force = false, maxAgeMs = 0 } = {}) {
  const records = [];
  const sources = [];
  const errors = [];
  for (const dir of dirs) {
    let data;
    try {
      data = usageDashboard(dir, { force, maxAgeMs, includeOrcaAcp: true, includeT3Acp: false, includeExternalAcp: false });
    } catch (error) {
      sources.push({ id: dir, label: dir, files: 0, error: String(error?.message || error) });
      continue;
    }
    for (const request of data.requests || []) {
      records.push({
        ...request,
        agent: 'antigravity',
        source: 'antigravity',
        origin: request.source || 'app',
        modelFull: request.responseModel || request.model || ''
      });
    }
    for (const error of data.errors || []) {
      errors.push({ ...error, agent: 'antigravity', source: 'antigravity' });
    }
    sources.push({ id: dir, label: dir, files: data.totalRequests || 0, updatedAtMs: data.updatedAtMs || null });
  }
  return { records, errors, sources };
}
