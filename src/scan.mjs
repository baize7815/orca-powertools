// Runs every source, prices what it finds and keeps the result for the panel. A scan reads local
// files only; the Antigravity reader keeps its own per-database cache, the transcript sources cache
// per file, so a second scan is mostly stat calls.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createPricingStore } from './core/agy/pricing.mjs';
import { createPrices, parsePriceOverrides } from './core/prices.mjs';
import { antigravityDirs, scanAntigravity } from './sources/antigravity.mjs';
import { claudeRoots, scanClaude } from './sources/claude.mjs';
import { codexRoots, scanCodex } from './sources/codex.mjs';
import { scanOrcaIndex } from './sources/orca-index.mjs';
import { piRoots, scanPi } from './sources/pi.mjs';

/** Where this plugin keeps its own files (the price snapshot today). */
export function pluginDataDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (env.ORCA_POWERTOOLS_DATA_DIR) return env.ORCA_POWERTOOLS_DATA_DIR;
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'orca-powertools');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'orca-powertools');
  return join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'orca-powertools');
}

export function orcaUserDataDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (env.ORCA_USER_DATA_PATH) return env.ORCA_USER_DATA_PATH;
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'orca');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'orca');
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'orca');
}

export function createScanner({ host = null, env = process.env, home = homedir() } = {}) {
  const orcaUserData = orcaUserDataDir({ env, home });
  const pricing = createPricingStore(pluginDataDir({ env, home }), { home, env });
  let last = null;

  async function scan({ force = false, settings = {} } = {}) {
    const startedAt = Date.now();
    const sources = [];
    const requests = [];
    const splitList = value => String(value || '').split('\n').map(line => line.trim()).filter(Boolean);

    const antigravity = scanAntigravity(antigravityDirs({ env, home }), { force, maxAgeMs: force ? 0 : 30000 });
    requests.push(...antigravity.records);
    sources.push(...antigravity.sources);

    const claude = scanClaude(claudeRoots({ env, home, orcaUserData, extra: splitList(settings.extraClaudeFolders) }));
    requests.push(...claude.records);
    sources.push(...claude.sources);

    const codex = scanCodex(codexRoots({ env, home, orcaUserData, extra: splitList(settings.extraCodexFolders) }));
    requests.push(...codex.records);
    sources.push(...codex.sources);

    const pi = scanPi(piRoots({ env, home }));
    requests.push(...pi.records);
    sources.push(...pi.sources);

    if (host && settings.useOrcaIndex !== false) {
      const index = await scanOrcaIndex(host, { exclude: ['antigravity', 'claude', 'codex', 'pi'] });
      requests.push(...index.records);
      sources.push(...index.sources);
    }

    const prices = createPrices({
      rates: pricing.get()?.rates || [],
      overrides: parsePriceOverrides(settings.priceOverrides),
      pricingMode: settings.pricingMode === 'standard' ? 'standard' : 'promo'
    });
    // A turn that recorded no tokens and no cost (a refused call, an empty reply) is not usage.
    const used = requests.filter(request =>
      request.status === 'error' ||
      request.approximate ||
      request.inputTokens || request.cacheReadTokens || request.cacheWriteTokens || request.outputTokens ||
      Number.isFinite(request.costUsd));
    for (const request of used) {
      if (request.approximate) continue;
      const cost = prices.price(request);
      request.costUsd = Number.isFinite(cost) ? cost : null;
    }

    const agents = new Map();
    for (const request of used) {
      const entry = agents.get(request.agent) || { id: request.agent, requests: 0 };
      entry.requests += 1;
      agents.set(request.agent, entry);
    }
    last = {
      requests: used,
      sources,
      agents: [...agents.values()].sort((a, b) => b.requests - a.requests),
      scannedAt: Date.now(),
      scanMs: Date.now() - startedAt,
      pricing: { ...(pricing.get() || {}), rates: undefined }
    };
    return last;
  }

  return {
    scan,
    /** The last scan, or a fresh one when there is none or `maxAgeMs` has passed. */
    async current({ maxAgeMs = 30000, settings = {} } = {}) {
      if (!last || Date.now() - last.scannedAt > maxAgeMs) return scan({ settings });
      return last;
    },
    async refreshPrices() {
      const data = await pricing.refresh();
      return { ...data, rates: undefined };
    },
    get last() { return last; }
  };
}
