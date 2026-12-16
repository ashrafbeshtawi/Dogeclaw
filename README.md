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
- **Admin ("god") agent**: tick **Admin agent** in an agent's settings and it can inspect, create and edit the other agents, read their conversations, analyze their performance and message them (see below)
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

### Hardening

The agent's `db_*` tools connect as a restricted `dogeclaw` Postgres role with the fixed password `dogeclaw-agent-pw`. To change it, run `ALTER ROLE dogeclaw WITH PASSWORD '…'` and update it in `agent/src/lib/databaseUrls.js` and `migrations/sql/V2__create_role.sql`, then build your own image.

## Built-in tools

These are the exact names the model sees, so use them when a skill or system prompt refers to a tool. Update this list when a tool is added or renamed.

- `run_command`: run shell commands in the container's workspace
- `file_operation`: read, write, append, list and delete files in the workspace
- `add_cron` / `list_crons` / `get_cron` / `remove_cron`: the agent manages its own scheduled runs
- `db_list_tables` / `db_describe_table` / `db_run_sql`: Postgres through the restricted role (only when the agent DB URL is set)
- `web_search` / `web_fetch`: search the web and read pages
- `http_request`: raw HTTP calls for JSON/REST APIs
- `search_history`: search the current conversation's full history
- `read_skill` / `create_skill` / `update_skill` / `delete_skill`: load skills on demand, and let the agent write and remove them (only when the agent DB URL is set)
- MCP servers: their tools show up as `mcp_<server>_<tool>`

Admin agents only:

- `list_agents` / `list_models` / `get_agent`: inspect every agent: prompt, model, skills (with content), MCP servers, channels, cron jobs
- `create_agent` / `update_agent`: create and edit non-admin agents
- `get_agent_conversations`: read an agent's recent sessions and messages
- `analyze_agent_performance`: message volume, unanswered messages, fallback replies, turn latency, tool calls and per-tool error rates, cron success over a time window (token usage and cost are not recorded)
- `send_message_to_agent` / `relay_message`: talk to an agent, or pass a message from one agent to another; the recipient runs a normal turn in a dedicated `agent-<from>-to-<to>` session (visible in the chat UI) and its reply is returned

Guard rails: only the operator can grant the admin flag; admin agents cannot create or edit admin agents (themselves included) and cannot delete agents; messaging is one level deep (no messaging yourself, other admins, or from a run that was itself triggered by an agent message); API keys, bot tokens and similar secrets are redacted from everything the tools return.

## Development

```bash
git clone https://github.com/ashrafbeshtawi/Dogeclaw.git
cd Dogeclaw
cp .env.example .env
docker compose up -d      # http://localhost:3000, admin / changeme
```

Code in `agent/src` reloads on save. `bin/` has shortcuts: `logs`, `shell`, `restart`, `build`, `install` and `seed` (starter agents and skills including the `overseer` admin agent, plus a model and a Telegram bot when their keys are set in `.env`).

- **Tests**: Playwright, see [tests/README.md](tests/README.md)
- **Styles**: after changing page markup run `cd frontend && npm install && npm run build`; design notes are in [DESIGN.md](DESIGN.md)
- **Release**: push a `vX.Y.Z` tag and CI publishes `ghcr.io/ashrafbeshtawi/dogeclaw` for amd64 and arm64

## License

MIT
