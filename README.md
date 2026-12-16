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
| `DOGECLAW_WEB_USER` / `DOGECLAW_WEB_PASSWORD`¹ | `admin` / `changeme` | Web UI login |
| `DOGECLAW_WEB_SECRET`¹ | none, set it | Session secret, e.g. `openssl rand -hex 32` |
| `POSTGRES_HOST` / `POSTGRES_PORT` | `postgres` / `5432` | Where the database runs |
| `POSTGRES_USER` / `POSTGRES_PASSWORD`¹ / `POSTGRES_DB` | `admin` / `changeme` / `dogeclaw` | Database login; migrations run with it on every start |
| `DOGECLAW_COMMAND_USER` | `sandbox` | User `run_command` runs shell commands as; empty or `root` = as the agent |
| `DOGECLAW_PORT` | `3000` | HTTP port |
| `DOGECLAW_OLLAMA_URL` | `http://ollama:11434` | Ollama address for local models |
| `DOGECLAW_TELEGRAM_MODE` / `DOGECLAW_WEBHOOK_URL` | `polling` / none | Set `webhook` plus the public HTTPS address to get Telegram updates pushed |
| `SENTRY_DSN` | none | Error reporting to Sentry or GlitchTip |

¹ Better as a file: `POSTGRES_PASSWORD_FILE`, `DOGECLAW_WEB_PASSWORD_FILE` and `DOGECLAW_WEB_SECRET_FILE` read the secret from a file, so it stays out of the container's environment (see below). A missing or empty `_FILE` stops the agent at startup; a file readable by every user is logged as a warning.

### Hardening

**Secrets as files.** Anything running as root in the container can read the agent's environment from `/proc/1/environ`. For real deployments, create the three secrets once on the host, readable only by their owner, and pass them as Docker secrets:

```bash
mkdir -p secrets && umask 077
printf '%s' "$DB_PASSWORD" > secrets/postgres_password   # the same password Postgres gets
printf '%s' 'your-web-password' > secrets/web_password
openssl rand -hex 32 > secrets/web_secret
chmod 600 secrets/*
```

```yaml
secrets:
  postgres_password: { file: ./secrets/postgres_password }
  web_password: { file: ./secrets/web_password }
  web_secret: { file: ./secrets/web_secret }

services:
  dogeclaw:
    secrets: [postgres_password, web_password, web_secret]
    environment:
      POSTGRES_PASSWORD_FILE: /run/secrets/postgres_password
      DOGECLAW_WEB_PASSWORD_FILE: /run/secrets/web_password
      DOGECLAW_WEB_SECRET_FILE: /run/secrets/web_secret
```

The Postgres container keeps its password in its own environment: it is a different container, so the agent's commands can't read it, and the postgres image reads `POSTGRES_PASSWORD_FILE` after dropping to its own user, which can't open a `chmod 600` file. `docker exec <agent> cat /proc/1/environ` then shows none of the three secrets.

**Unprivileged commands.** Shell commands the agent runs (`run_command`) run as the unprivileged `sandbox` user (uid 10001), which can read neither the agent's `/proc/<pid>/environ` nor the secret files (as long as they are `chmod 600` and owned by another uid on the host). The entrypoint gives `sandbox` the workspace `files/` directory, the commands' working directory. Because a command can plant symlinks in `files/` (and keep swapping them from a background loop), `file_operation` does its file work in a child process running as `sandbox` too, so the kernel refuses anything a command could not reach itself; on top of that it resolves every path to its real location, refuses anything outside `files/` and opens files with `O_NOFOLLOW`. Set `DOGECLAW_COMMAND_USER=root` to run commands as the agent again (e.g. for `apt-get install`), at the cost of that protection. MCP stdio servers still run as the agent.

**Database role.** The agent's `db_*` tools connect as a restricted `dogeclaw` Postgres role with the fixed password `dogeclaw-agent-pw`. To change it, run `ALTER ROLE dogeclaw WITH PASSWORD '…'` and update it in `agent/src/lib/databaseUrls.js` and `migrations/sql/V2__create_role.sql`, then build your own image.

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
