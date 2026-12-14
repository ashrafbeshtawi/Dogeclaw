<p align="center">
  <img src="logo.png" alt="DogeClaw" width="320">
</p>

<h1 align="center">DogeClaw</h1>

<p align="center">
  Self-hosted, multi-agent AI assistant. Web UI + Telegram + cron + tools, multi-model.
</p>

<p align="center">
  <a href="https://github.com/ashrafbeshtawi/Dogeclaw/pkgs/container/dogeclaw"><img alt="agent image" src="https://img.shields.io/badge/ghcr.io-dogeclaw-blue"></a>
  <img alt="license" src="https://img.shields.io/badge/license-MIT-green">
</p>

---

## Installation

DogeClaw ships as a single public Docker image:

- `ghcr.io/ashrafbeshtawi/dogeclaw` — agent + web UI + Telegram + cron + tools + SQL migrations (applied in-process on boot)

Versioned with semver tags (`vX.Y.Z`) plus `:latest`, and built for `linux/amd64` and `linux/arm64`. The pre-v2 `dogeclaw-migrations` image is no longer published; v1.x tags stay queryable on GHCR for anyone on the old two-container topology.

You can run DogeClaw two ways:

### Local (clone & hack)

For development or local tinkering. Bundles Postgres, migrations, and the agent in a single `docker compose` stack with the source mounted into the container, so editing any `.js` file under `agent/src/` auto-restarts the process via `node --watch`.

```bash
git clone https://github.com/ashrafbeshtawi/Dogeclaw.git
cd Dogeclaw
cp .env.example .env       # adjust DOGECLAW_WEB_PASSWORD, secrets, etc.
docker compose up -d
```

Web UI: <http://localhost:3000> — log in with `admin` / `changeme` (override via `.env`), then visit `/admin` to add a model and an agent before chatting.

```bash
docker compose down        # stop
docker compose down -v     # stop + wipe state (postgres + workspace)
```

Helper scripts under `bin/`:
```
bin/build      docker compose build dogeclaw  (after Dockerfile changes)
bin/restart    docker compose restart dogeclaw
bin/install    reinstall deps inside the running container
bin/logs       tail logs
bin/shell      bash inside the container
bin/seed       load dev fixtures (model + skills + agents + telegram channel)
```

#### Dev fixtures

A fresh stack boots with an empty admin UI. To seed a starter model, a handful of skills, a few agents, and a telegram channel, fill in the fixture variables in `.env`:

```env
DOGECLAW_FIXTURE_OPENROUTER_API_KEY=sk-or-... # https://openrouter.ai/keys
DOGECLAW_FIXTURE_TELEGRAM_BOT_TOKEN=12345:AB... # from BotFather
```

The seeded model points at `deepseek/deepseek-v4-pro` via OpenRouter — edit `agent/scripts/seed-dev.js` to use a different one.

Then run the seeder once the stack is up:

```bash
bin/seed
```

The script is idempotent — re-running it leaves existing rows alone (or just refreshes the API key / bot token). Either fixture variable can be left blank to skip that piece; missing both is fine and only the skills + agents get seeded.

### Docker (consume the published image)

For real deployments. Drop the agent image into your own `docker-compose.yml` (or k8s manifest) alongside any Postgres 16+ instance, set the env vars, and you're done. SQL migrations run inside the agent container on boot — no separate migrations service needed.

The three secrets (Postgres password, web password, web cookie secret) are passed as **files**, not environment variables: anything running as root in the container can read the agent's environment from `/proc/1/environ`. Create them once on the host, readable only by their owner:

```bash
mkdir -p secrets && umask 077
printf '%s' "$DB_PASSWORD" > secrets/postgres_password   # the same password Postgres gets
printf '%s' 'your-web-password' > secrets/web_password
openssl rand -hex 32 > secrets/web_secret
chmod 600 secrets/*
```

The Postgres container keeps its password in its own environment: it is a different container, so the agent's commands can't read it, and the postgres image reads `POSTGRES_PASSWORD_FILE` after dropping to its own user, which can't open a `chmod 600` file.

```yaml
secrets:
  postgres_password: { file: ./secrets/postgres_password }
  web_password: { file: ./secrets/web_password }
  web_secret: { file: ./secrets/web_secret }

services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: admin
      POSTGRES_PASSWORD: ${DB_PASSWORD}
      POSTGRES_DB: dogeclaw
    volumes:
      - postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U admin"]
      interval: 5s
      retries: 5

  dogeclaw:
    image: ghcr.io/ashrafbeshtawi/dogeclaw:v2.0.1
    secrets: [postgres_password, web_password, web_secret]
    environment:
      # Postgres — the agent derives the two connection URLs (admin and
      # restricted-role) from these primitives. POSTGRES_HOST / POSTGRES_PORT
      # default to `postgres` / `5432` (the in-network address used by the
      # local-dev compose); override if your DB lives elsewhere.
      POSTGRES_HOST: postgres
      POSTGRES_PORT: "5432"
      POSTGRES_USER: admin
      POSTGRES_PASSWORD_FILE: /run/secrets/postgres_password
      POSTGRES_DB: dogeclaw
      # Web UI auth
      DOGECLAW_WEB_USER: admin
      DOGECLAW_WEB_PASSWORD_FILE: /run/secrets/web_password
      DOGECLAW_WEB_SECRET_FILE: /run/secrets/web_secret
      # Optional: local LLM backend
      DOGECLAW_OLLAMA_URL: ""
      # Optional: Telegram in prod (set to 'webhook' + provide a public URL)
      DOGECLAW_TELEGRAM_MODE: polling
      DOGECLAW_WEBHOOK_URL: ""
      # Optional: error reporting to a Sentry-compatible project (GlitchTip)
      SENTRY_DSN: ""
    ports:
      - "3000:3000"
    depends_on:
      postgres: { condition: service_healthy }

volumes:
  postgres_data:
```

`docker exec <agent> cat /proc/1/environ` then shows none of the three secrets. Shell commands the agent runs (`run_command`) run as the unprivileged `sandbox` user (uid 10001), which can read neither the agent's `/proc/<pid>/environ` nor the secret files (as long as they are `chmod 600` and owned by another uid on the host). The entrypoint gives `sandbox` the workspace `files/` directory, the commands' working directory. Because a command can plant symlinks in `files/` (and keep swapping them from a background loop), `file_operation` does its file work in a child process running as `sandbox` too, so the kernel refuses anything a command could not reach itself; on top of that it resolves every path to its real location, refuses anything outside `files/` and opens files with `O_NOFOLLOW`. Set `DOGECLAW_COMMAND_USER=root` to run commands as the agent again (e.g. for `apt-get install`), at the cost of that protection. MCP stdio servers still run as the agent.

The plain `POSTGRES_PASSWORD`, `DOGECLAW_WEB_PASSWORD` and `DOGECLAW_WEB_SECRET` variables still work (the local-dev compose uses them), but put the secrets back into the environment.

On boot, the agent applies any pending SQL migrations (connecting with the credentials above) and creates a restricted `dogeclaw` Postgres role with a fixed password (`dogeclaw-agent-pw`). The agent connects with this restricted role for its `db_*` tools, while admin operations use the `POSTGRES_USER` you set above. Multi-replica deploys are safe — a Postgres advisory lock serializes the migration step across replicas.

> Upgrading from v1.x? The old `dogeclaw-migrations` Flyway service is no longer needed. Remove it from your compose file when you upgrade — v2 will detect Flyway's history table on first boot and import its rows so V1..V12 don't re-run.

> **Upgrading from v2.0.0?** The `DOGECLAW_ADMIN_DATABASE_URL` and `DOGECLAW_DATABASE_URL` env vars are gone. Replace them with `POSTGRES_HOST` / `POSTGRES_PORT` / `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` as shown above.

#### Hardening: rotating the restricted role's password

The `dogeclaw` Postgres role is created with a default, well-known password (`dogeclaw-agent-pw`) so the agent can connect without extra configuration. For a hardened production deploy you should rotate it. The agent's source treats this password as a build-time constant, so rotation is a deliberate three-step process:

1. **In the database:** `psql … -c "ALTER ROLE dogeclaw WITH PASSWORD '<new-password>';"` against your running Postgres.
2. **In the source:** edit `AGENT_DB_PASSWORD` in [`agent/src/lib/databaseUrls.js`](agent/src/lib/databaseUrls.js) and the `'dogeclaw-agent-pw'` literal in [`migrations/sql/V2__create_role.sql`](migrations/sql/V2__create_role.sql), then rebuild and republish the image (or fork and ship from your own registry).
3. **Restart** the agent container so it picks up the new constant.

#### Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `POSTGRES_HOST` | no | `postgres` | DB host the agent connects to |
| `POSTGRES_PORT` | no | `5432` | DB port |
| `POSTGRES_USER` | yes | `admin` | Admin/superuser name (also runs migrations) |
| `POSTGRES_PASSWORD_FILE` | yes¹ | — | File holding the admin password |
| `POSTGRES_DB` | yes | `dogeclaw` | Database name |
| `DOGECLAW_WEB_USER` | yes | `admin` | Web UI login |
| `DOGECLAW_WEB_PASSWORD_FILE` | yes¹ | — | File holding the web UI password |
| `DOGECLAW_WEB_SECRET_FILE` | yes¹ | — | File holding the session secret (`openssl rand -hex 32`) |
| `DOGECLAW_COMMAND_USER` | no | `sandbox` | User `run_command` runs shell commands as; empty or `root` = as the agent |
| `DOGECLAW_PORT` | no | `3000` | HTTP port |
| `DOGECLAW_OLLAMA_URL` | no | — | Base URL of an Ollama instance for local models |
| `DOGECLAW_TELEGRAM_MODE` | no | `polling` | `polling` or `webhook` |
| `DOGECLAW_WEBHOOK_URL` | no | — | Public base URL when using `webhook` mode |
| `SENTRY_DSN` | no | — | DSN of a Sentry-compatible project (e.g. GlitchTip); blank disables error reporting |

¹ Or the plain variable without `_FILE` (`POSTGRES_PASSWORD`, default `changeme`; `DOGECLAW_WEB_PASSWORD`, default `changeme`; `DOGECLAW_WEB_SECRET`), which keeps the secret in the container's environment. A missing or empty `_FILE` stops the agent at startup; a file readable by every user is logged as a warning.

Model API keys (OpenRouter, Google Gemini, etc.) are configured per-model **at runtime via the admin UI**, not via env vars.

---

## Features

### Web UI
- Streaming chat with **live thinking display** for reasoning models
- **Collapsible tool calls** — see exactly what the agent did, with arguments and results
- Session management, conversation history
- **Image, audio & video upload** — attach media; the model receives it if it can consume it, otherwise sees an `[Attached: <type>]` hint so it can ask for text
- Agent picker — switch between configured agents per conversation
- Admin pages at `/admin` for managing models, agents, skills, channels, and MCP servers

### Multi-agent
Define any number of agents with their own:
- system prompt
- model assignment
- skill assignments

Each agent is a separate persona with its own behavior and toolset.

### Multi-model providers
Configure models per-agent across three providers, all routed through one unified streaming abstraction:
- **Ollama** — local LLMs
- **OpenRouter** — OpenAI-compatible gateway to hundreds of models
- **Google Gemini** — including Gemini 3+ with `thoughtSignature` preservation

### Telegram bots
- Multiple bots, each backed by a different agent, configured from the admin UI
- **Polling** mode (no public URL needed — perfect for local dev) or **webhook** mode for production
- **Allowed Users** is an allowlist of Telegram user ids: only those users get answers, and an **empty list means nobody is allowed**. Messages from anyone else are ignored and their user id is logged (`user <id> not in allowlist`), so you can copy it into the channel
- **Media routing** by the model's declared `accepts` list: voice / photo / video bytes are forwarded only to models that can consume them (e.g. Gemini via `inline_data`). Anything else turns into an `[Attached: <type>]` hint so the model still knows the user sent something
- Two response modes: **immediate** (reply per message) or **periodic** (batch and reply on a cron schedule)

### Skills system
Reusable knowledge / instructions stored in the DB, assignable per-agent (or marked public). The agent sees them in its system prompt as `[id] name: description` entries and uses the `read_skill` tool to pull the full content on demand — keeps system prompts compact while making large playbooks available.

### Built-in tools
These are the exact names the model sees, so use them when a skill or system prompt refers to a tool. Update this section when a tool is added or renamed.

- **`run_command`** (`tools/exec.js`) — run shell commands inside the container's workspace
- **`file_operation`** (`tools/files.js`) — read, write, append, list and delete files in the workspace
- **`add_cron` / `list_crons` / `get_cron` / `remove_cron`** (`tools/cron.js`) — let the agent manage its own scheduled tasks
- **`db_list_tables` / `db_describe_table` / `db_run_sql`** (`tools/db.js`) — Postgres access via the restricted role: list and describe the agent's tables, run SQL (only registered when the agent DB URL is set)
- **`web_search` / `web_fetch`** (`tools/web.js`) — search the web and fetch/parse pages with cheerio
- **`http_request`** (`tools/http.js`) — raw HTTP calls for JSON/REST APIs
- **`search_history`** (`tools/history.js`) — search the current conversation's full stored history
- **`read_skill` / `create_skill` / `update_skill` / `delete_skill`** (`tools/skills.js`) — load a skill's full content on demand, and let the agent write and remove skills (only registered when the agent DB URL is set)
- **MCP bridge** (`tools/mcp.js`) — connect any Model Context Protocol stdio server and expose its tools to the agent as `mcp_<server>_<tool>`

### Audio, image & video
Media is forwarded straight to the model when its `accepts` list covers the type — Ollama via `images`, Gemini via `inline_data`. For models that don't accept a given media type, the LLM message gets an `[Attached: <type>]` placeholder so the model can acknowledge it and ask the user for text. No on-box transcription stack.

### Cron
In-process cron scheduler. Both the agent (via the `add_cron` / `list_crons` / `get_cron` / `remove_cron` tools) and the admin UI can schedule recurring runs that hit a configured agent and (optionally) deliver the result to a Telegram chat.

The schedule lives in Postgres: each job's `next_run_at` is checked every 15 seconds, and a run is claimed with a single guarded `UPDATE` before it starts, so it runs exactly once even across restarts or a second instance. A recurring run missed by more than 15 minutes (e.g. the container was down) is skipped; one-shots always fire.

### MCP (Model Context Protocol)
Configure stdio MCP servers in the admin UI; their tools are dynamically registered alongside the built-ins, so the agent can use them without any code changes.

---

## Repo layout

```
dogeclaw/
├── Dockerfile              # slim Node-only agent image
├── entrypoint.sh           # runs npm install + node --watch on every start
├── docker-compose.yml      # local-dev: postgres + migrations + agent
├── .env.example
├── bin/                    # helper scripts (build, restart, install, logs, shell)
├── frontend/               # dev-only CSS toolchain (Tailwind v4 + daisyUI v5)
│   ├── package.json        # build/watch scripts — never shipped in the image
│   └── app.css             # theme + component styles → agent/src/web/public/app.css
├── agent/                  # JS source (mounted into the container at /opt/agent)
│   ├── package.json
│   └── src/
│       ├── index.js        # boot orchestrator
│       ├── agent.js        # core agent loop (LLM + tools)
│       ├── llm.js          # Ollama / OpenRouter / Gemini drivers
│       ├── lib/            # tiny pure helpers (composeUserText, sessionLock)
│       ├── db/             # pg pools, schema queries, migrate.js
│       ├── tools/          # built-in tool implementations
│       ├── cron/           # in-process cron scheduler
│       ├── channels/       # Telegram (multi-bot, polling/webhook)
│       ├── mcp/            # MCP stdio clients
│       └── web/            # Express + SSE chat + REST + admin UI
└── migrations/
    └── sql/                # V*.sql files; applied in-process on agent boot
        ├── V1__init.sql           # tables: agents, models, channels, skills, agent_skills
        ├── V2__create_role.sql    # CREATE ROLE dogeclaw
        └── V3__grants.sql         # GRANT SELECT / USAGE / CREATE
```

## Frontend styling

The three UI pages (`login`, chat, admin) are styled with **Tailwind CSS v4 + daisyUI v5**.
The generated stylesheet (`agent/src/web/public/app.css`) is **committed**, so the
Docker image needs no frontend build step and deployments work fully offline.

Rebuild it after changing any page markup or `frontend/app.css`:

```bash
cd frontend
npm install        # first time only
npm run build      # or: npm run watch
```

The theme (dark + DogeClaw red) is defined as a daisyUI theme in `frontend/app.css`.
Class names generated by the inline page JS (badges, chat bubbles, session items,
modals) are styled there too — they're load-bearing for the Playwright suite, so
rename them only together with the tests.

For a full design reference — tokens, component inventory, interaction
patterns, and the contracts a redesign must not break — see [DESIGN.md](DESIGN.md).

## CI/CD

GitHub Actions builds and publishes the agent image to GHCR on every push to `main` (`:main`) and on every git tag matching `v*` (`:vX.Y.Z`, `:X.Y`, `:X`, and `:latest`). Builds are multi-arch (`linux/amd64` + `linux/arm64`).

Cut a release:
```bash
git tag v1.2.3
git push origin v1.2.3
```

## License

MIT
