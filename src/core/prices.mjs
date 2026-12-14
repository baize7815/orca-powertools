// One price resolver for every source. A record is priced by, in order: the cost its own provider
// reported, a manual override, the official Gemini/Claude rates agy-powertools ships, then the
// bundled LiteLLM/models.dev snapshot (src/core/price-catalog.mjs, from usage-insights, MIT).
import { estimateCost as agyEstimateCost } from './agy/pricing.mjs';
import { BUNDLED } from './price-catalog.mjs';

const byId = new Map();
for (const entry of BUNDLED) {
  byId.set(String(entry.id).toLowerCase(), entry);
  for (const alias of entry.aliases || []) byId.set(String(alias).toLowerCase(), entry);
}

function normalizeId(raw) {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/^models\//, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, '-');
}

/** `baize/wb-ai/minimax-m4` is tried whole, then from each `/` on. Channel-qualified catalog ids
 *  (`opencode/glm-5.4`) only match when the record names that channel, so another provider's price
 *  is never borrowed. */
function catalogEntry(modelFull) {
  const parts = normalizeId(modelFull).split('/').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const entry = byId.get(parts.slice(i).join('/'));
    if (entry) return entry;
  }
  return null;
}

function catalogCost(entry, tokens) {
  const write = typeof entry.cacheWrite === 'number'
    ? entry.cacheWrite
    : (entry.cacheWrite?.['5m'] ?? entry.cacheWrite?.default ?? 0);
  const read = Number.isFinite(entry.cacheRead) ? entry.cacheRead : entry.input;
  const cost = (
    tokens.input * entry.input +
    tokens.output * entry.output +
    tokens.cacheRead * read +
    tokens.cacheWrite * write
  ) / 1e6;
  return Number.isFinite(cost) ? cost : null;
}

/** `baize/mirasim/gemini-4-hydrogen` names the same model as `gemini-4-hydrogen`. */
function shortModel(modelFull) {
  const parts = String(modelFull || '').split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

/** `model=input,output,cacheRead,cacheWrite` per line, USD per million tokens. */
export function parsePriceOverrides(text) {
  const overrides = new Map();
  for (const line of String(text || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const model = normalizeId(trimmed.slice(0, eq));
    const [input, output, cacheRead, cacheWrite] = trimmed.slice(eq + 1).split(',').map(Number);
    if (!model || !Number.isFinite(input) || !Number.isFinite(output)) continue;
    overrides.set(model, {
      input,
      output,
      cacheRead: Number.isFinite(cacheRead) ? cacheRead : input,
      cacheWrite: Number.isFinite(cacheWrite) ? cacheWrite : 0
    });
  }
  return overrides;
}

export function createPrices({ rates = [], overrides = new Map(), pricingMode = 'promo' } = {}) {
  const price = (request) => {
    if (Number.isFinite(request.costUsd)) return request.costUsd;
    const tokens = {
      input: request.inputTokens || 0,
      output: request.outputTokens || 0,
      cacheRead: request.cacheReadTokens || 0,
      cacheWrite: request.cacheWriteTokens || 0
    };
    for (const key of [normalizeId(request.modelFull), normalizeId(request.model)]) {
      const override = overrides.get(key);
      if (override) {
        const cost = catalogCost(override, tokens);
        if (cost != null) return cost;
      }
    }
    const agy = (model) => agyEstimateCost({ ...request, model }, rates, { pricingMode });
    const catalog = () => {
      const entry = catalogEntry(request.modelFull) || catalogEntry(request.model);
      return entry ? catalogCost(entry, tokens) : null;
    };
    // Gemini prices come from the official page agy-powertools tracks; everything else from the catalog.
    const gemini = /gemini|orchestrator/i.test(request.model || '');
    const first = gemini ? () => agy(request.model) ?? agy(shortModel(request.modelFull || request.model)) : catalog;
    const second = gemini ? catalog : () => agy(request.model) ?? agy(shortModel(request.modelFull || request.model));
    return first() ?? second();
  };
  return {
    price,
    /** What a model would cost per million tokens, for the price table in the panel. */
    describe(modelFull) {
      const entry = catalogEntry(modelFull);
      const override = overrides.get(normalizeId(modelFull));
      const source = override || entry;
      return source
        ? {
            model: modelFull,
            input: source.input,
            output: source.output,
            cacheRead: source.cacheRead ?? source.input,
            cacheWrite: typeof source.cacheWrite === 'number' ? source.cacheWrite : (source.cacheWrite?.['5m'] ?? 0),
            origin: override ? 'override' : 'catalog'
          }
        : { model: modelFull, input: null, output: null, cacheRead: null, cacheWrite: null, origin: 'unpriced' };
    }
  };
}
