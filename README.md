# Powertools (Orca plugin)

A usage dashboard for every agent Orca can read: request counts, tokens, cache hit rate, cost,
a heat map, a per-model health timeline, model/project distributions and a model table — the
layout agy-powertools has in Antigravity, rebuilt as an Orca panel.

## What it reads

| Source | Where | Granularity |
| --- | --- | --- |
| Antigravity | `~/.gemini/antigravity/conversations/*.db` and Orca's `agy-sessions/*` | per request: tokens, cache, TTFT, tok/s, errors |
| Claude Code | `~/.claude/projects/**/*.jsonl`, `CLAUDE_CONFIG_DIR`, Orca's `claude-profiles/*` | per assistant message |
| Codex | `~/.codex/sessions/**/rollout-*.jsonl`, `CODEX_HOME`, Orca's `codex-accounts/*` | per response |
| pi | `~/.pi/agent/sessions/**/*.jsonl` (`PI_CODING_AGENT_DIR`) | per assistant message, with the provider's own cost when it reports one |
| Everything else | Orca's session index (`agent.listSessions`) | session token totals only: no model split, no cost |

Nothing leaves the machine; the plugin only reads local files.

## Install

From GitHub (the published plugin, id `baize7815.powertools`):

```
orca plugin install baize7815/orca-powertools
```

Orca asks for approval the first time; re-run the command it prints with `--approve <fingerprint>`.
To work on it from a checkout instead:

```
orca plugin dev load ./orca-powertools --approve <fingerprint>
```

Open the panel from the right sidebar.

## Settings

Orca → Settings → Plugins → Powertools:

- **Extra Claude Code / Codex folders** — more transcript roots, one per line.
- **Price overrides** — `model=input,output,cacheRead,cacheWrite` per line, USD per million
  tokens, for models the bundled price list does not know.
- **Gemini pricing** — `promo` (default) or `standard`.
- **Include Orca's session index** — adds the session-total records for unparsed agents.

## Development

```
node scripts/dev-scan.mjs [preset] [source]   # scan + aggregate, prints the numbers
node scripts/dev-worker.mjs                   # drives the worker handlers with a stand-in Orca
node scripts/preview.mjs [preset] [source]    # writes preview.html: the panel with real data
orca plugin validate .
```

## Limits

- A model with no price in the bundled list and no override is counted in tokens but not in cost;
  the panel lists those models.
- Antigravity's database format is decoded by the reader taken from agy-powertools. A format
  change in Antigravity needs that reader updated.
- Orca-index records are session totals, marked as approximate and left out of cost.

## Credits

- `src/core/agy/*` — from [agy-powertools](https://github.com/WhiteBr1ck/agy-powertools) (MIT):
  the Antigravity database reader, the aggregation and the official Gemini/Claude prices.
- `src/core/price-catalog.mjs` — from
  [orca-usage-insights](https://github.com/Etherll/orca-usage-insights) (MIT): a LiteLLM /
  models.dev price snapshot.
