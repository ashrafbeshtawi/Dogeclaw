<p align="center">
  <img src="logo.png" alt="DogeClaw" width="260">
</p>

<h1 align="center">DogeClaw</h1>

<p align="center">
  Your own pack of AI agents: self-hosted, any model, in the browser, on Telegram and on a schedule.
</p>

<p align="center">
  <a href="https://dogeclaw.datenflow.de/"><b>dogeclaw.datenflow.de</b></a>
</p>

## Install

Open the **[installer](https://dogeclaw.datenflow.de/install)**. It asks how you want to run DogeClaw and gives you a ready-to-use `docker-compose.yml`. All you need is [Docker](https://docs.docker.com/get-docker/).

Then sign in at http://localhost:3000, open **Admin**, add a model and an agent, and start chatting.

## What you get

- **Multi-agent**: each agent has its own prompt, model and skills
- **Any model**: Ollama, OpenRouter or Google Gemini, chosen per agent
- **Telegram**: several bots, with voice, photos and video. Each bot only answers the user ids on its **Allowed Users** list; an empty list means nobody. Ignored users are logged with their id, ready to copy in
- **Tools**: shell, files, Postgres, web search, HTTP, and any MCP server
- **Cron**: agents schedule their own recurring runs
- **Web UI**: streaming chat that shows the model's thinking and tool calls

## Configuration

Environment variables of the `dogeclaw` container. Model API keys and Telegram bots are set on the admin page instead.

| Variable | Default | What it does |
| --- | --- | --- |
| `DOGECLAW_WEB_USER` / `DOGECLAW_WEB_PASSWORD` | `admin` / `changeme` | Web UI login |
| `DOGECLAW_WEB_SECRET` | none, set it | Session secret, e.g. `openssl rand -hex 32` |
| `POSTGRES_HOST` / `POSTGRES_PORT` | `postgres` / `5432` | Where the database runs |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `admin` / `changeme` / `dogeclaw` | Database login; migrations run with it on every start |
| `DOGECLAW_PORT` | `3000` | HTTP port |
| `DOGECLAW_OLLAMA_URL` | `http://ollama:11434` | Ollama address for local models |
| `DOGECLAW_TELEGRAM_MODE` / `DOGECLAW_WEBHOOK_URL` | `polling` / none | Set `webhook` plus the public HTTPS address to get Telegram updates pushed |
| `SENTRY_DSN` | none | Error reporting to Sentry or GlitchTip |
| `DOGECLAW_BROWSER` | `false` | `true` starts Camoufox inside the container and registers the `browser_*` tools |
| `DOGECLAW_BROWSER_PROXY_PORT` | `3129` | Localhost port of the egress proxy the browser's traffic goes through |

### Hardening

The agent's `db_*` tools connect as a restricted `dogeclaw` Postgres role with the fixed password `dogeclaw-agent-pw`. To change it, run `ALTER ROLE dogeclaw WITH PASSWORD '…'` and update it in `agent/src/lib/databaseUrls.js` and `migrations/sql/V2__create_role.sql`, then build your own image.

## Built-in tools

These are the exact names the model sees, so use them when a skill or system prompt refers to a tool. Update this list when a tool is added or renamed.

- `run_command`: run shell commands in the container's workspace
- `file_operation`: read, write, append, list and delete files in the workspace
- `add_cron` / `list_crons` / `get_cron` / `remove_cron`: the agent manages its own scheduled runs
- `db_list_tables` / `db_describe_table` / `db_run_sql`: Postgres through the restricted role (only when the agent DB URL is set)
- `web_search` / `web_fetch`: search the web and read pages
- `browser_open` / `browser_click` / `browser_type` / `browser_read` / `browser_screenshot` / `browser_close`: a real stealth browser ([Camoufox](https://camoufox.com)) for JS-rendered pages, logins and sites that block plain fetches (only when `DOGECLAW_BROWSER=true`, see below)
- `http_request`: raw HTTP calls for JSON/REST APIs
- `search_history`: search the current conversation's full history
- `read_skill` / `create_skill` / `update_skill` / `delete_skill`: load skills on demand, and let the agent write and remove them (only when the agent DB URL is set)
- MCP servers: their tools show up as `mcp_<server>_<tool>`

### Stealth browser (optional)

The `browser_*` tools drive [Camoufox](https://camoufox.com), a Firefox build hardened against bot detection. It ships inside the DogeClaw image and runs in the same container as an unprivileged user, reached over Playwright's websocket protocol on localhost. Enable it with:

```bash
DOGECLAW_BROWSER=true docker compose up --build
```

Each conversation gets its own browser context (cookies and logins persist across tool calls) that closes after 10 minutes idle or on `browser_close`; at most 5 are open at once. The browser's only way out is an egress proxy inside the agent (`lib/egressProxy.js`): every connection, including redirect hops and WebSockets, is checked with the same SSRF guard as `web_fetch`, and the proxy connects to exactly the address it checked, so DNS rebinding can't slip past it. Localhost goes through the proxy too, WebRTC and service workers are off. Screenshots land in the workspace under `files/screenshots/`. The Python Playwright installed with Camoufox in the `Dockerfile` must match `playwright-core` in `agent/package.json`.

## Development

```bash
git clone https://github.com/ashrafbeshtawi/Dogeclaw.git
cd Dogeclaw
cp .env.example .env
docker compose up -d      # http://localhost:3000, admin / changeme
```

Code in `agent/src` reloads on save. `bin/` has shortcuts: `logs`, `shell`, `restart`, `build`, `install` and `seed` (starter agents and skills, plus a model and a Telegram bot when their keys are set in `.env`).

- **Tests**: Playwright, see [tests/README.md](tests/README.md)
- **Styles**: after changing page markup run `cd frontend && npm install && npm run build`; design notes are in [DESIGN.md](DESIGN.md)
- **Release**: push a `vX.Y.Z` tag and CI publishes `ghcr.io/ashrafbeshtawi/dogeclaw` for amd64 and arm64

## License

MIT
