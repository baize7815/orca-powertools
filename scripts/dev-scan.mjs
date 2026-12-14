// Runs the scanner and the aggregation outside Orca, so the data layer can be checked with plain
// node: `node scripts/dev-scan.mjs [preset] [source]`.
import { buildReport, resolveRange } from '../src/core/aggregate.mjs';
import { createScanner } from '../src/scan.mjs';

const preset = process.argv[2] || '30d';
const source = process.argv[3] || 'all';

const scanner = createScanner();
const scan = await scanner.scan({ force: true });
console.log(`scan ${scan.scanMs}ms, ${scan.requests.length} records`);
for (const entry of scan.sources) {
  console.log(`  source ${entry.id} files=${entry.files}${entry.error ? ` error=${entry.error}` : ''}`);
}
for (const agent of scan.agents) console.log(`  agent ${agent.id} requests=${agent.requests}`);

const oldest = scan.requests.reduce((min, r) => (Number.isFinite(r.timestampMs) && r.timestampMs < min ? r.timestampMs : min), Infinity);
const range = resolveRange(preset, Date.now(), Number.isFinite(oldest) ? oldest : null);
const report = buildReport(scan.requests, { ...range, source });
console.log(`\nrange ${preset} ${new Date(range.start).toISOString()} .. ${new Date(range.end).toISOString()}`);
console.log('totals', JSON.stringify(report.totals, null, 1));
console.log('sources', JSON.stringify(report.sources));
console.log('models');
for (const model of report.models.slice(0, 12)) {
  console.log(`  ${model.id.padEnd(28)} req=${String(model.requests).padStart(5)} tokens=${String(model.tokens).padStart(10)} cost=${model.cost == null ? '-' : model.cost.toFixed(4)} cache=${model.cacheHitPercent ?? '-'}%`);
}
console.log('projects');
for (const project of report.projects.slice(0, 8)) {
  console.log(`  ${String(project.displayName).padEnd(28)} req=${project.requests} tokens=${project.tokens} cost=${project.cost == null ? '-' : project.cost.toFixed(4)}`);
}
console.log(`heat ${report.heat.mode} cells=${report.heat.cells.length} nonEmpty=${report.heat.cells.filter(c => c.requests).length}`);
console.log(`events ${report.events.length} truncated=${report.eventsTruncated} errors=${report.errors.length}`);
