// Orca's own session index, for agents whose transcripts this plugin does not parse. It only knows
// a session's total tokens, so each session becomes one approximate record: enough to see that an
// agent is being used, not enough to split it by model or to price it.
import { makeRecord } from './common.mjs';

/** `listSessions` is `orca.host.call('agent.listSessions', { limit })` on the worker. */
export async function scanOrcaIndex(host, { exclude = [], limit = 500 } = {}) {
  if (!host?.has?.('agent.listSessions')) return { records: [], sources: [] };
  let response;
  try {
    response = await host.call('agent.listSessions', { limit });
  } catch (error) {
    return { records: [], sources: [{ id: 'orca-index', label: 'Orca 索引', files: 0, error: String(error?.message || error) }] };
  }
  const skipped = new Set(exclude);
  const records = [];
  const seen = new Set();
  for (const session of response?.sessions || []) {
    const agent = session.agent || 'unknown';
    if (skipped.has(agent) || !(session.totalTokens > 0)) continue;
    const id = `${agent}:${session.sessionId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    records.push(makeRecord({
      id,
      conversationId: session.sessionId,
      timestampMs: session.updatedAt,
      model: `${agent}（会话总量）`,
      modelFull: agent,
      agent: `index:${agent}`,
      origin: 'orca-index',
      inputTokens: session.totalTokens,
      status: 'recorded',
      approximate: true
    }));
  }
  return {
    records,
    sources: [{ id: 'orca-index', label: 'Orca 索引', files: records.length, truncated: Boolean(response?.truncated) }]
  };
}
