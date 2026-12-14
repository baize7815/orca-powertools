// Turns the records of every source into the payload the panel draws. The per-model, per-project and
// speed statistics come from core/agy/dashboard.mjs (agy-powertools); the heat map, the source split
// and the event lists are built here because no other source has them.
import { projectIdentity, summarizeProjects, summarizeRequestSpeed, summarizeRequests } from './agy/dashboard.mjs';
import { DAY_MS } from '../sources/common.mjs';

export const AGENT_LABELS = {
  antigravity: 'Antigravity',
  claude: 'Claude Code',
  codex: 'Codex',
  pi: 'pi',
  'orca-index': 'Orca 索引'
};

export function agentLabel(agent) {
  return AGENT_LABELS[agent] || agent;
}

const PRESETS = {
  today: { days: 1, alignDay: true },
  '24h': { hours: 24 },
  '7d': { days: 7 },
  '30d': { days: 30 },
  '90d': { days: 90 },
  '365d': { days: 365 }
};

/** `all` starts at the oldest record, or a year back when there is none. */
export function resolveRange(preset, now = Date.now(), oldestMs = null) {
  if (preset === 'all') {
    const start = Number.isFinite(oldestMs) ? oldestMs : now - 365 * DAY_MS;
    return { preset, start: Math.min(start, now - DAY_MS), end: now };
  }
  const spec = PRESETS[preset] || PRESETS['7d'];
  if (spec.alignDay) {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { preset, start: start.getTime(), end: now };
  }
  const span = spec.hours ? spec.hours * 3600000 : spec.days * DAY_MS;
  return { preset, start: now - span, end: now };
}

function dayKey(date) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function tokensOf(request) {
  return (request.inputTokens || 0) + (request.cacheReadTokens || 0) + (request.outputTokens || 0);
}

function buildHeat(selected, start, end) {
  const span = Math.max(1, end - start);
  if (span >= 21 * DAY_MS) {
    const first = new Date(start);
    first.setHours(0, 0, 0, 0);
    first.setDate(first.getDate() - first.getDay());
    const byDay = new Map();
    for (const request of selected) {
      const key = dayKey(new Date(request.timestampMs));
      const cell = byDay.get(key) || { tokens: 0, requests: 0, cost: 0 };
      cell.tokens += tokensOf(request);
      cell.requests += 1;
      cell.cost += request.costUsd || 0;
      byDay.set(key, cell);
    }
    const cells = [];
    for (let at = first.getTime(); at < end; at += DAY_MS) {
      const hit = byDay.get(dayKey(new Date(at)));
      cells.push({ start: at, end: at + DAY_MS, tokens: hit?.tokens || 0, requests: hit?.requests || 0, cost: hit?.cost || 0 });
    }
    return { mode: 'day', cells };
  }
  const buckets = 371;
  const step = span / buckets;
  const cells = Array.from({ length: buckets }, (_, index) => ({
    start: start + index * step,
    end: start + (index + 1) * step,
    tokens: 0,
    requests: 0,
    cost: 0
  }));
  for (const request of selected) {
    const index = Math.min(buckets - 1, Math.max(0, Math.floor((request.timestampMs - start) / step)));
    const cell = cells[index];
    cell.tokens += tokensOf(request);
    cell.requests += 1;
    cell.cost += request.costUsd || 0;
  }
  return { mode: 'time', cells };
}

function buildSources(selected) {
  const byAgent = new Map();
  for (const request of selected) {
    const agent = request.agent || 'unknown';
    const entry = byAgent.get(agent) || { id: agent, label: agentLabel(agent), requests: 0, tokens: 0, cost: 0, priced: 0, approximate: false };
    entry.requests += 1;
    entry.tokens += tokensOf(request);
    if (Number.isFinite(request.costUsd)) { entry.cost += request.costUsd; entry.priced += 1; }
    if (request.approximate) entry.approximate = true;
    byAgent.set(agent, entry);
  }
  return [...byAgent.values()].sort((a, b) => b.tokens - a.tokens || a.id.localeCompare(b.id));
}

function projectSpark(selected, start, end, projectId) {
  const buckets = 32;
  const width = Math.max(1, end - start);
  const spark = new Array(buckets).fill(0);
  for (const request of selected) {
    if (projectIdentity(request).id !== projectId) continue;
    const index = Math.min(buckets - 1, Math.max(0, Math.floor((request.timestampMs - start) / width * buckets)));
    spark[index] += tokensOf(request);
  }
  return spark;
}

function slimEvent(request) {
  return {
    id: request.id,
    timestampMs: request.timestampMs,
    agent: request.agent,
    model: request.model,
    modelFull: request.modelFull,
    project: request.projectName || '',
    projectPath: request.projectPath || '',
    conversationId: request.conversationId || '',
    inputTokens: request.inputTokens || 0,
    cacheReadTokens: request.cacheReadTokens || 0,
    cacheWriteTokens: request.cacheWriteTokens || 0,
    outputTokens: request.outputTokens || 0,
    tokens: tokensOf(request),
    costUsd: Number.isFinite(request.costUsd) ? request.costUsd : null,
    ttftMs: request.ttftMs ?? null,
    tps: request.tps ?? null,
    status: request.status || 'success',
    error: request.error || '',
    approximate: Boolean(request.approximate)
  };
}

/**
 * `requests` are every record of every source, already priced. The panel asks again with another
 * range or source, so nothing here is cached.
 */
export function buildReport(requests, { start, end, preset = '7d', source = 'all', limit = 200 } = {}) {
  const selected = requests.filter(request =>
    Number.isFinite(request.timestampMs) &&
    request.timestampMs >= start && request.timestampMs < end &&
    (source === 'all' || request.agent === source));
  const summary = summarizeRequests(selected, { start, end }, [], { source: 'all' });
  const speed = summarizeRequestSpeed(selected);
  const projects = summarizeProjects(selected).map(project => ({
    ...project,
    spark: projectSpark(selected, start, end, project.id)
  }));
  const unpriced = new Map();
  for (const request of selected) {
    if (!Number.isFinite(request.costUsd)) unpriced.set(request.model, (unpriced.get(request.model) || 0) + 1);
  }
  const sorted = selected.slice().sort((a, b) => b.timestampMs - a.timestampMs);
  return {
    generatedAt: Date.now(),
    range: { preset, start, end },
    source,
    totals: {
      requests: selected.length,
      success: summary.success,
      errors: summary.errors,
      recorded: summary.recorded,
      retryErrors: summary.retryErrorCount,
      tokens: summary.tokens,
      inputTokens: summary.inputTokens,
      cacheReadTokens: summary.cacheReadTokens,
      outputTokens: summary.outputTokens,
      thinkingTokens: summary.thinkingTokens,
      cacheHitPercent: summary.cacheHitPercent,
      cost: summary.cost,
      priced: summary.priced,
      avgTtftMs: summary.avgTtftMs ?? null,
      avgTps: speed.avgTps ?? null,
      peakTps: speed.peakTps ?? null,
      unpricedModels: [...unpriced.entries()].map(([model, count]) => ({ model, requests: count }))
    },
    points: summary.points,
    heat: buildHeat(selected, start, end),
    models: summary.models.map(model => ({
      id: model.id,
      requests: model.requests,
      success: model.success,
      errors: model.errors,
      recorded: model.recorded,
      retryErrorCount: model.retryErrorCount,
      tokens: model.tokens,
      inputTokens: model.inputTokens,
      cacheReadTokens: model.cacheReadTokens,
      outputTokens: model.outputTokens,
      thinkingTokens: model.thinkingTokens,
      cost: model.cost,
      priced: model.priced,
      cacheHitPercent: model.cacheHitPercent,
      avgTtftMs: model.avgTtftMs ?? null,
      avgTps: model.avgTps ?? null,
      peakTps: model.peakTps ?? null,
      health: model.healthBuckets
    })),
    projects,
    sources: buildSources(selected),
    events: sorted.slice(0, limit).map(slimEvent),
    eventsTruncated: sorted.length > limit,
    errors: sorted.filter(request => request.status === 'error').slice(0, limit).map(slimEvent)
  };
}
