# Sched_MCP

**Time-Triggered Claude Code Executor for GitHub Repositories**

**Author:** Daniel Zurmuhle

---

## Overview

Sched_MCP is a [Model Context Protocol](https://modelcontextprotocol.io/) server that schedules and executes [Claude Code](https://docs.anthropic.com/en/docs/claude-code) tasks against GitHub repositories on a timer. It clones repos (including private ones), runs Claude Code headlessly via the CLI (`claude --print`), and sends results via Telegram.

```
Input:  "Every day at 09:00, check all issues on zurd46/EVAAgent,
         fix errors with Claude Code, and create PRs automatically."

  -> cron: 0 9 * * * (Europe/Zurich)
  -> git clone zurd46/EVAAgent
  -> Claude Code: analyze issues, fix code, create PRs
  -> Telegram: send status notification
```

Runs autonomously on Railway -- no open project, no chat, no manual intervention.

## Architecture

```
+------------------------+
|   MCP Client           |
|  (Claude Code / CLI)   |
+-----------+------------+
            |
      MCP Protocol (stdio / HTTP / SSE)
            |
+-----------+------------+
|       Sched_MCP        |
|------------------------|
| MCP Server (Tools,     |
|   Resources, Prompts)  |
| Scheduler Engine       |
|   (Croner + BullMQ)    |
| Orchestrator           |
| Claude Code CLI        |
|   (claude --print)     |
| Git Repo Manager       |
| Telegram Notifications |
| Task Storage (SQLite)  |
+-----------+------------+
            |
    +-------+-------+
    |               |
+---+----+    +-----+-----+
| GitHub |    | Telegram   |
| Repos  |    | Bot API    |
+--------+    +-----------+
```

## Features

- **Scheduled Claude Code execution** -- cron or one-time tasks against any GitHub repo
- **Private repo support** -- token-based authentication via `GITHUB_TOKEN`
- **Claude Code CLI** -- uses `claude --print` with `--permission-mode` and `--max-turns`
- **Natural language scheduling** -- English and German ("daily 09:00", "jeden montag 14:00")
- **Timezone-aware** -- all cron jobs run in `Europe/Zurich` (configurable via `TZ`)
- **Telegram notifications** -- success/failure alerts per task
- **MCP-native** -- 8 Tools, 5 Resources, 2 Prompts, structured logging
- **Three transports** -- stdio, Streamable HTTP (`/mcp`), SSE
- **JWT authentication** -- secured HTTP/SSE endpoints
- **OAuth 2.0 with PKCE** -- for Claude.ai web integration (dynamic client registration, consent page)
- **Persistent storage** -- SQLite with automatic schema migrations
- **Railway-ready** -- Docker deployment with volume persistence
- **Startup health check** -- verifies Claude CLI is installed and authenticated

## Prerequisites

Install Claude Code CLI globally:

```bash
npm install -g @anthropic-ai/claude-code
```

Authenticate (choose one):

```bash
# Option 1: API key (recommended for servers)
export ANTHROPIC_API_KEY=sk-ant-your-key

# Option 2: Interactive login (for local usage)
claude login
```

## Quick Start

### 1. Install

```bash
npm install
```

### 2. Configure

```bash
cp .env.example .env
# Edit .env with your API keys
```

### 3. Run

```bash
# stdio transport (default -- for MCP clients like Claude Desktop)
npm run dev

# Streamable HTTP transport (for remote access)
npm run dev -- --transport http

# SSE transport
npm run dev -- --transport sse
```

### 4. Generate JWT Token (for HTTP/SSE)

```bash
npx tsx src/index.ts --generate-token --sub=admin --role=admin
```

## Connect Claude Code to Sched_MCP

### Remote (Railway / HTTP)

Add to `~/.claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "schedulre": {
      "type": "streamable-http",
      "url": "https://schedmcp-production.up.railway.app/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_JWT_TOKEN>"
      }
    }
  }
}
```

Or via Claude Code CLI:

```bash
claude mcp add schedulre \
  --transport http \
  https://schedmcp-production.up.railway.app/mcp \
  --header "Authorization: Bearer <YOUR_JWT_TOKEN>"
```

### Local (stdio)

```json
{
  "mcpServers": {
    "schedulre": {
      "command": "node",
      "args": ["/path/to/SchedMCP/dist/index.js"],
      "env": {
        "DATABASE_PATH": "/path/to/SchedMCP/data/sched_mcp.db",
        "GITHUB_TOKEN": "ghp_your_token",
        "ANTHROPIC_API_KEY": "sk-ant-your-key"
      }
    }
  }
}
```

Build first: `npm run build`

### Claude.ai (Web) -- OAuth Integration

Sched_MCP supports OAuth 2.0 with PKCE for connecting via Claude.ai web integrations.

**OAuth Endpoints:**

| Endpoint | URL |
|----------|-----|
| Discovery | `https://schedmcp-production.up.railway.app/.well-known/oauth-authorization-server` |
| Registration | `https://schedmcp-production.up.railway.app/oauth/register` |
| Authorization | `https://schedmcp-production.up.railway.app/oauth/authorize` |
| Token | `https://schedmcp-production.up.railway.app/oauth/token` |

**How it works:**

1. Claude.ai discovers OAuth endpoints via `/.well-known/oauth-authorization-server`
2. Claude.ai dynamically registers as a client via `/oauth/register`
3. You are redirected to a consent page to approve the connection
4. After approval, Claude.ai receives an auth code and exchanges it for an access token via PKCE
5. The access token (JWT) is used for all subsequent MCP requests

**Setup on Claude.ai:**

1. Go to [claude.ai](https://claude.ai) -> Settings -> Integrations
2. Click "Add Integration" -> "Add custom MCP server"
3. Enter the server URL: `https://schedmcp-production.up.railway.app`
4. Claude.ai will auto-discover the OAuth flow and redirect you to approve
5. Click "Approve" on the consent page
6. Done -- all 8 Sched_MCP tools are now available in your Claude.ai chats

## MCP Tools

| Tool | Description |
|------|-------------|
| `create_task` | Schedule a Claude Code task for a GitHub repo (cron or one-time) |
| `list_tasks` | List all scheduled tasks (optional status filter) |
| `get_task` | Get task details by ID |
| `delete_task` | Delete a scheduled task |
| `pause_task` | Pause an active task |
| `resume_task` | Resume a paused task |
| `execute_now` | Immediately execute a task (clone repo + run Claude Code) |
| `get_logs` | Get execution logs for a task or recent logs |

### create_task Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `name` | string | yes | Name for the task |
| `github_url` | string | yes | GitHub repo URL (e.g. `https://github.com/owner/repo`) |
| `task_prompt` | string | yes | Prompt for Claude Code (e.g. "Fix failing tests in src/utils") |
| `schedule` | string | yes | Natural language, cron, or ISO timestamp (see below) |
| `notify_telegram` | boolean | no | Send Telegram notification after execution (default: false) |

## MCP Resources

| URI | Description |
|-----|-------------|
| `sched-mcp://info` | Server status and configuration |
| `sched-mcp://tasks` | All scheduled tasks |
| `sched-mcp://tasks/{task_id}` | Task details by ID |
| `sched-mcp://tasks/{task_id}/logs` | Execution logs for a task |
| `sched-mcp://logs/recent` | Recent execution logs across all tasks |

## MCP Prompts

| Prompt | Description |
|--------|-------------|
| `schedule-claude-task` | Interactive helper to schedule a Claude Code task |
| `debug-task` | Analyze and debug a failing task |

## Schedule Formats

### Natural Language (English + German)

```
daily 09:00                 -> 0 9 * * *
every monday 14:00          -> 0 14 * * 1
every 5 minutes             -> */5 * * * *
every 2 hours               -> 0 */2 * * *
weekly 10:00                -> 0 10 * * 1
weekdays 08:30              -> 30 8 * * 1-5
monthly 06:00               -> 0 6 1 * *
hourly                      -> 0 * * * *
taeglich 08:00              -> 0 8 * * *
jeden montag 09:00          -> 0 9 * * 1
jeden freitag 18:00         -> 0 18 * * 5
```

### Cron Expression

```
cron: 0 9 * * 1-5           -> Weekdays at 09:00
cron: */30 * * * *          -> Every 30 minutes
cron: 0 0 1 * *             -> Monthly at midnight
```

### ISO Timestamp (one-time)

```
2026-04-12T14:00            -> One-time execution
```

## Execution Pipeline

When a task triggers (cron fires or `execute_now` is called):

1. **Git Clone/Pull** -- clone the repo (or pull latest if already cloned), with token auth for private repos
2. **Claude Code CLI** -- run the task prompt via `claude --print` with configured permission mode
3. **Log Result** -- store execution log (status, output, duration, errors) in SQLite
4. **Update Task** -- update `last_run`, `run_count`, `next_run`, `last_result`
5. **Telegram** -- send notification if `notify_telegram` is enabled (on both success and failure)

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3100` | HTTP/SSE server port |
| `HOST` | `0.0.0.0` | Server bind address |
| `TRANSPORT` | `stdio` | Transport: `stdio`, `http`, `sse` |
| `JWT_SECRET` | - | Secret key for JWT tokens (required for HTTP/SSE) |
| `JWT_ISSUER` | `sched-mcp` | JWT issuer claim |
| `DATABASE_PATH` | `./data/sched_mcp.db` | SQLite database path |
| `REDIS_URL` | - | Redis URL for BullMQ (optional, cron-only without it) |
| `GIT_REPOS_DIR` | `./data/repos` | Directory for cloned repositories |
| `GITHUB_TOKEN` | - | GitHub Personal Access Token (for private repos, needs `repo` scope) |
| `CLAUDE_BIN` | `claude` | Path to Claude Code CLI binary |
| `ANTHROPIC_API_KEY` | - | Anthropic API key for Claude CLI authentication |
| `CLAUDE_MODEL` | - | Claude model to use (e.g. `claude-sonnet-4-6`) |
| `CLAUDE_MAX_TURNS` | `0` | Max conversation turns (0 = unlimited) |
| `CLAUDE_TIMEOUT_MS` | `600000` | Execution timeout in ms (default: 10 min) |
| `CLAUDE_PERMISSION_MODE` | `bypassPermissions` | Permission mode: `default`, `acceptEdits`, `bypassPermissions` |
| `OAUTH_BASE_URL` | - | Public base URL for OAuth (e.g. `https://schedmcp-production.up.railway.app`) |
| `TELEGRAM_BOT_TOKEN` | - | Telegram Bot API token |
| `TELEGRAM_CHAT_ID` | - | Telegram chat ID for notifications |
| `TZ` | `Europe/Zurich` | Timezone for cron schedules (IANA format) |
| `LOG_LEVEL` | `info` | Log level: `debug`, `info`, `warn`, `error` |

## Project Structure

```
src/
  index.ts                  # Entry point, DB migrations, CLI health check, startup
  config.ts                 # Central configuration from ENV
  auth/
    oauth.ts                # OAuth 2.0 + PKCE (client registration, auth codes, token exchange)
  claude/
    executor.ts             # Claude Code CLI execution (claude --print)
  db/
    pool.ts                 # SQLite connection (WAL mode)
    task-store.ts           # Task & execution log CRUD
  git/
    repo-manager.ts         # Clone/pull repos with token auth
  notifications/
    telegram.ts             # Telegram Bot API notifications
  orchestrator/
    orchestrator.ts         # Execution pipeline: git -> claude -> log -> notify
  scheduler/
    engine.ts               # Croner + BullMQ scheduler engine
    parser.ts               # Natural language schedule parser (EN + DE)
  server/
    mcp-server.ts           # MCP server: Tools, Resources, Prompts
  transports/
    stdio.ts                # stdio transport
    http.ts                 # Streamable HTTP transport (/mcp) + OAuth endpoints
    sse.ts                  # SSE transport (/sse + /messages)
  utils/
    jwt.ts                  # JWT token generation & verification
    logger.ts               # Structured JSON logger
```

## Railway Deployment

### Dockerfile

The project includes a production-ready Dockerfile with Claude Code CLI pre-installed:

```dockerfile
FROM node:22-slim
RUN apt-get update && apt-get install -y git && rm -rf /var/lib/apt/lists/*
RUN npm install -g @anthropic-ai/claude-code
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src/ ./src/
RUN npx tsc
RUN npm prune --omit=dev
ENV NODE_ENV=production TRANSPORT=http HOST=0.0.0.0
EXPOSE 3100
CMD ["node", "dist/index.js"]
```

### Railway Setup

1. Connect your GitHub repo to Railway
2. Set all environment variables (see Configuration above)
3. Attach a volume mounted at `/app/data` for persistent SQLite storage
4. Deploy -- the server auto-migrates the database and verifies Claude CLI on startup

### Required Railway ENV Variables

```
PORT=3100
TRANSPORT=http
JWT_SECRET=<your-secret>
DATABASE_PATH=/app/data/sched_mcp.db
GIT_REPOS_DIR=/app/data/repos
GITHUB_TOKEN=<ghp_your_token>
ANTHROPIC_API_KEY=<sk-ant-your-key>
CLAUDE_MODEL=claude-sonnet-4-6
CLAUDE_PERMISSION_MODE=bypassPermissions
OAUTH_BASE_URL=https://schedmcp-production.up.railway.app
TELEGRAM_BOT_TOKEN=<your-bot-token>
TELEGRAM_CHAT_ID=<your-chat-id>
TZ=Europe/Zurich
```

## Testing

```bash
npm test            # Run all tests
npm run test:watch  # Watch mode
```

## Tech Stack

| Component | Technology |
|-----------|-----------|
| Runtime | Node.js 22 + TypeScript |
| MCP SDK | @modelcontextprotocol/sdk |
| Claude Code | Claude Code CLI (`claude --print`) |
| Scheduler | Croner (+ BullMQ with Redis) |
| Database | SQLite (better-sqlite3, WAL mode) |
| HTTP | Express 5 |
| Auth | JWT (jsonwebtoken) |
| Validation | Zod |
| Testing | Vitest |
| Deployment | Docker + Railway |

## License

ISC
