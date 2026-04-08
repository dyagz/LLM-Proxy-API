# LLM Proxy API

Browser-backed proxy framework for consumer AI products, with Anthropic-compatible and OpenAI-compatible frontends.

This repository currently includes:

- a browser provider for `meta.ai`
- a broker provider for Z.ai GLM
- an Anthropic-compatible `/v1/messages` frontend
- an OpenAI-compatible `/v1/chat/completions` frontend

## What It Does

The proxy lets you expose a local API for a browser-served model, optionally combining it with a separate tool-capable broker model.

Supported patterns:

- browser-only text generation
- broker-only tool execution
- broker tool planning plus browser final-answer synthesis

By default the server exposes:

- `meta-ai-proxy`
- `meta-ai-tools-proxy`

Those model ids are configurable through environment variables.

## Architecture

The code is split into three layers:

1. Frontends
   - `src/frontends/anthropic.js`
   - `src/frontends/openai.js`
2. Browser providers
   - `src/providers/browser/meta.js`
3. Broker providers
   - `src/providers/broker/zai.js`

Shared formatting and prompt adaptation live under `src/core/`.

## Caveats

- Browser-backed integrations are brittle. UI selectors, auth flows, and anti-bot behavior can change without notice.
- This is a single-session browser path today. Concurrent browser-backed requests are rejected while one request is in flight.
- Tool use in the `meta-ai-tools-proxy` path comes from the broker model, not from Meta itself.
- You are responsible for complying with the target provider's terms, product restrictions, and account policies.

## Quick Start

1. Install dependencies:

```bash
npm install
```

2. Copy the example env file:

```bash
copy .env.example .env
```

3. Configure `.env`.

At minimum, set browser launch details and any broker credentials you want to use.

Browser launch options:

- set `BROWSER_EXECUTABLE_PATH` to a Chrome or Chromium executable
- or set `BROWSER_CHANNEL` to an installed channel such as `chrome` or `msedge`

4. Open an interactive login session:

```bash
npm run login
```

5. Complete login in the opened browser window, then start the server:

```bash
npm start
```

## Environment Variables

See `.env.example` for the full list.

Important groups:

- `BROWSER_*`
  Controls the browser-backed provider, launch mode, selectors, and local profile directory.
- `BROKER_*`
  Controls the tool broker upstream.
- `FINAL_SYNTHESIS_MODE`
  `browser` uses the browser provider after tool results.
  `broker` uses the broker's final text directly.

Optional local integration variables:

- `BROKER_FROM_FACTORY`
- `FACTORY_SETTINGS_PATH`
- `FACTORY_BROKER_MODEL_ID`

These let the proxy import broker config from a local Droid or Factory install, but they are optional and disabled by default.

## Runtime Endpoints

- `GET /health`
- `GET /v1/models`
- `POST /v1/messages`
- `POST /v1/chat/completions`
- `GET /admin/status`
- `POST /admin/login`
- `POST /admin/headless`

`/admin/login` temporarily relaunches the browser in interactive mode using the same persistent profile. `/admin/headless` switches the server back to headless mode.

## Example Client Config

Anthropic-compatible:

```json
{
  "model": "meta-ai-proxy",
  "baseUrl": "http://localhost:8327",
  "apiKey": "local-dev-key",
  "provider": "anthropic"
}
```

OpenAI-compatible:

```json
{
  "model": "meta-ai-proxy",
  "baseUrl": "http://localhost:8327/v1",
  "apiKey": "local-dev-key",
  "provider": "openai"
}
```

## Local Helper Scripts

PowerShell helpers are included:

```powershell
.\start-byok-proxy.ps1
.\stop-byok-proxy.ps1
```

They keep runtime state under `.local/`, which is intentionally ignored by git.

Legacy wrappers are still present:

```powershell
.\start-meta-proxy.ps1
.\stop-meta-proxy.ps1
```

## Publishing Safety

Do not commit:

- `.env`
- `.local/`
- `profile/`
- `logs/`
- runtime `.log` files
- browser session data
- API keys or OAuth tokens

This repository is configured to ignore those by default, but you should still review `git status` before every commit.

## Extending It

To add another provider:

1. add a new provider module under `src/providers/browser/` or `src/providers/broker/`
2. map config in `src/config.js`
3. wire it into `src/index.js`
4. reuse the existing Anthropic and OpenAI frontend layers
