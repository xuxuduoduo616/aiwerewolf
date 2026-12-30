# Claude, GPT, and Grok dialogue integration

Claude Haiku 5.5, GPT-6 Luna, and Grok 4.3 write daytime dialogue and private
wolf chat. Like every other route, they only affect expression. Rules, votes,
abilities, and action selection stay in the game engine.

| Route | Vendor | Endpoint | Reasoning | Output limit | USD input / output per 1M tokens | Per-call ceiling |
| --- | --- | --- | --- | --- | --- | --- |
| `claude-haiku-5-5` | Anthropic | `/v1/messages` | `low` effort | 2,048 | 0.10 / 0.50 | $0.005 |
| `gpt-6-luna` | OpenAI | `/v1/responses` | `low` effort | 2,048 | 0.10 / 0.50 | $0.005 |
| `grok-4.3` | xAI | `/v1/responses` | `none` | 768 | 1.25 / 2.50 | $0.03 |

Rates were checked on 2026-12-30. Cache discounts are not assumed.

## Configuration

Netlify AI Gateway injects the credentials into Functions v2, so a deployed
site needs no new keys:

- `ANTHROPIC_API_KEY` and `ANTHROPIC_BASE_URL`
- `OPENAI_API_KEY` and `OPENAI_BASE_URL`
- `XAI_API_KEY` and `XAI_BASE_URL`

If a vendor's key is absent, the adapter uses `NETLIFY_AI_GATEWAY_KEY` and
`NETLIFY_AI_GATEWAY_URL`. To bill a vendor directly, set that vendor's key as a
secret in Netlify and leave its base URL unset. Netlify does not override a key
you set. Never prefix these variables with `VITE_`.

Locally, `npx netlify dev` on a linked site with a production deploy receives
the same gateway credentials.

## Discovery and seats

Gateway routes are checked against the public AI Gateway provider catalog,
shared with Gemini discovery. Owner-supplied keys are checked against the
vendor's `/v1/models`. A complete result is cached for 60 seconds per instance.

All three models join **Multi-AI Models** and are also listed under
**Single-Model Options**. Seats are filled round-robin, with one model per
vendor placed first so that every available vendor appears even when the pool
has more models than the board has AI seats. Claude and GPT lead the order and
take the first extra seats. The server's default model is unchanged.

## Requests and failures

- Claude receives a system instruction and one user message. Only `text`
  blocks are read, and only `end_turn` counts as complete.
- GPT and Grok use the Responses API with `store: false` and JSON mode. Only
  `output_text` parts are read, and only `completed` counts as complete.
- Grok's output limit excludes reasoning tokens, so its reasoning is off.
- Each route makes one upstream attempt with a 20-second timeout. Failures use
  the shared circuit breaker, rate limit, and daily budget.
- Usage settles the reservation. Claude's cached input and any reasoning that
  appears only in `total_tokens` are included.

## Costs

AI Gateway converts $1 of model usage into 180 Netlify credits, and Netlify
pauses sites when credits run out. These routes share the daily
`ADAPTER_DAILY_BUDGET_USD` limit. There is no monthly cap in the adapter.

## Verification

Unit and browser tests use mocked providers. They cover discovery, request
shape, parsing, settlement, and seat routing. Real generation, latency, and
dialogue quality need a check on a deployed site.

Sources: [Netlify AI Gateway](https://docs.netlify.com/build/ai-gateway/overview/),
[Claude effort](https://platform.claude.com/docs/en/build-with-claude/effort),
[GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna),
[Grok 4.3](https://docs.x.ai/developers/models/grok-4.3).
