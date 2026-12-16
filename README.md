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
- **Telegram**: several bots, with voice, photos and video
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

The agent's `database` tool connects as a restricted `dogeclaw` Postgres role with the fixed password `dogeclaw-agent-pw`. To change it, run `ALTER ROLE dogeclaw WITH PASSWORD '…'` and update it in `agent/src/lib/databaseUrls.js` and `migrations/sql/V2__create_role.sql`, then build your own image.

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
