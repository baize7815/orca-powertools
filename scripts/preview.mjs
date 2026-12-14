// Renders the panel outside Orca with real data, so the layout can be checked without loading the
// plugin: `node scripts/preview.mjs [preset] [source]` writes preview.html next to the plugin.
import { readFileSync, writeFileSync } from 'node:fs';
import { buildReport, resolveRange } from '../src/core/aggregate.mjs';
import { createScanner } from '../src/scan.mjs';

const preset = process.argv[2] || '30d';
const source = process.argv[3] || 'all';

const scanner = createScanner();
const scan = await scanner.scan({ force: true });
const oldest = scan.requests.reduce((min, r) => (Number.isFinite(r.timestampMs) && r.timestampMs < min ? r.timestampMs : min), Infinity);
const report = buildReport(scan.requests, { ...resolveRange(preset, Date.now(), Number.isFinite(oldest) ? oldest : null), source });
const meta = { scannedAt: scan.scannedAt, scanMs: scan.scanMs, records: scan.requests.length, sources: scan.sources, agents: scan.agents, pricing: scan.pricing };

const stub = `<script>
window.orca = {
  plugin: {
    request: async () => ({ report: ${JSON.stringify(report)}, meta: ${JSON.stringify(meta)} }),
    on: () => ({ dispose() {} })
  },
  settings: { get: async () => ({}), set: async () => {} }
};
</script>`;

const html = readFileSync(new URL('../panel/index.html', import.meta.url), 'utf8')
  .replace('<script>\n;(() => {', `${stub}\n<script>\n;(() => {`);
writeFileSync(new URL('../preview.html', import.meta.url), html);
console.log(`preview.html written: ${report.totals.requests} requests, ${report.totals.tokens} tokens, cost ${report.totals.cost}`);
