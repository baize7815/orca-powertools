// Drives src/worker.mjs with a stand-in for Orca, so the handlers can be checked without loading
// the plugin: `node scripts/dev-worker.mjs`.
import activate from '../src/worker.mjs';

const handlers = new Map();
const posted = [];
const orca = {
  host: { has: () => false, call: async () => ({ sessions: [] }) },
  settings: { get: async () => ({ priceOverrides: '', useOrcaIndex: false }) },
  panels: {
    handle: (name, handler) => handlers.set(name, handler),
    post: (event, payload) => posted.push({ event, payload })
  },
  events: { on: (event, handler) => { orca.eventHandler = handler; } },
  log: (message) => console.log(`[log] ${message}`)
};

await activate(orca);
console.log('handlers:', [...handlers.keys()].join(', '));

const first = await handlers.get('usage.query')({ preset: '30d', source: 'all' });
console.log(`query: ${first.report.totals.requests} requests, ${first.report.totals.tokens} tokens, cost ${first.report.totals.cost}, scan ${first.meta.scanMs}ms`);
console.log('sources:', first.report.sources.map((s) => `${s.id}=${s.requests}`).join(' '));
console.log('models:', first.report.models.filter((m) => m.requests).length, 'events:', first.report.events.length, 'errors:', first.report.errors.length);

const t = Date.now();
const second = await handlers.get('usage.query')({ preset: '7d', source: 'codex' });
console.log(`cached query: ${Date.now() - t}ms, ${second.report.totals.requests} codex requests in 7d`);

await orca.eventHandler({ state: 'done' });
console.log('posted:', posted.map((p) => p.event).join(', ') || '(none)');
