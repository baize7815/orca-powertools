// The plugin's worker: it owns the scanner and answers the panel. Nothing here touches Orca's UI;
// the panel asks for a report and draws it.
import { buildReport, resolveRange } from './core/aggregate.mjs';
import { createScanner } from './scan.mjs';

const DEFAULT_LIMIT = 200;

/** The bridge only carries JSON: drop undefined, and turn NaN/Infinity into null. */
function jsonSafe(value) {
  if (value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  // Array.from also fills the holes a sparse array has (agy leaves gaps in its health buckets).
  if (Array.isArray(value)) return Array.from(value, jsonSafe);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      out[key] = jsonSafe(item);
    }
    return out;
  }
  return value;
}

export default function activate(orca) {
  const scanner = createScanner({ host: orca.host });
  let settings = {};

  async function readSettings() {
    try { settings = await orca.settings.get(); } catch { settings = {}; }
    return settings;
  }

  function metaOf(scan) {
    return {
      scannedAt: scan.scannedAt,
      scanMs: scan.scanMs,
      records: scan.requests.length,
      sources: scan.sources,
      agents: scan.agents,
      pricing: scan.pricing
    };
  }

  async function answer(input = {}, { force = false } = {}) {
    await readSettings();
    const scan = force ? await scanner.scan({ force: true, settings }) : await scanner.current({ settings });
    const oldest = scan.requests.reduce(
      (min, request) => (Number.isFinite(request.timestampMs) && request.timestampMs < min ? request.timestampMs : min),
      Infinity
    );
    const range = resolveRange(input.preset || '30d', Date.now(), Number.isFinite(oldest) ? oldest : null);
    const limit = Number.isInteger(input.limit) && input.limit > 0 ? Math.min(input.limit, 1000) : DEFAULT_LIMIT;
    const report = buildReport(scan.requests, { ...range, source: input.source || 'all', limit });
    return jsonSafe({ report, meta: metaOf(scan) });
  }

  orca.panels.handle('usage.query', (input) => answer(input));
  orca.panels.handle('usage.refresh', (input) => answer(input, { force: true }));

  orca.panels.handle('prices.refresh', async () => {
    try {
      const pricing = await scanner.refreshPrices();
      orca.log(`Powertools: prices refreshed (${pricing.status})`);
      return jsonSafe({ ok: true, pricing });
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  });

  // An agent finishing a turn means new usage on disk; the open panel re-asks for it.
  try {
    orca.events.on('agent.status.changed', (payload) => {
      if (payload?.state === 'done' || payload?.mainAgent?.state === 'done') {
        orca.panels.post('usage.stale', { at: Date.now() });
      }
    });
  } catch (error) {
    orca.log(`Powertools: agent events unavailable (${error?.message || error})`);
  }

  orca.log('Powertools worker ready');
}
