# Sched_MCP

MCP Scheduler Server - Time-Triggered Automation, CLI Execution and DevOps Integrations.

**Author:** Daniel Zurmühle

---

## Overview

Sched_MCP is a [Model Context Protocol](https://modelcontextprotocol.io/) server that enables AI agents to schedule, manage, and execute automated tasks. It translates natural language scheduling instructions into timed executions and orchestrates CLI tools, DevOps pipelines, and infrastructure automation.

```
Input: "Every Monday at 09:00 show all GitHub commits"

  -> cron: 0 9 * * 1
  -> tool: github_cli
  -> command: gh api repos/owner/repo/commits
```

## Architecture

```
+----------------------+
|   LLM / Agent Layer  |
+----------+-----------+
           |
     MCP Protocol (stdio / HTTP / SSE)
           |
+----------+-----------+
|      Sched_MCP       |
|----------------------|
| MCP Interface Layer  |
| Scheduler Engine     |
| Tool Orchestrator    |
| CLI Execution Layer  |
| DevOps Tool Adapters |
| Task Storage (SQLite)|
+----------+-----------+
           |
    +------+------+
    |             |
+---+---+   +----+----+
| APIs  |   | CLI     |
|       |   | gh      |
| HTTP  |   | vercel  |
|       |   | railway |
+-------+   +---------+
```

## Features

### MCP Protocol Support (All Standard Functions)

| Protocol  | Count | Description |
|-----------|-------|-------------|
| Tools     | 27    | Scheduling, CLI execution, GitHub, Vercel, Railway, Tool management |
| Resources | 5     | Server info, tasks list, task details, execution logs (incl. templates) |
| Prompts   | 4     | Schedule helper, debug task, DevOps status, schedule suggestions |
| Logging   | Yes   | Structured JSON logging with configurable levels |

### Transport Layers

| Transport       | Endpoint    | Auth |
|-----------------|-------------|------|
| stdio           | stdin/stdout | None |
| Streamable HTTP | `/mcp`      | JWT Bearer Token |
| SSE             | `/sse` + `/messages` | JWT Bearer Token |

### Scheduler Engine

- **BullMQ + Redis** for distributed job queuing
- **Croner** fallback when Redis is unavailable
- **Natural Language Parser** (English + German)
- **Cron expressions**, ISO timestamps, interval patterns

### Natural Language Examples

```
every monday 09:00          -> 0 9 * * 1
daily 07:30                 -> 30 7 * * *
every 5 minutes             -> */5 * * * *
täglich 08:00               -> 0 8 * * *
jeden freitag 18:00         -> 0 18 * * 5
monthly 06:00               -> 0 6 1 * *
cron: 0 */2 * * *           -> 0 */2 * * *
2026-04-12T14:00            -> one-time execution
```

### DevOps Integrations

- **GitHub CLI** - commits, PRs, issues, workflows, repos
- **Vercel CLI** - deploy, list deployments, manage environments
- **Railway CLI** - deploy, logs, restart, variables

### CLI Tool Management

- **check_tool** - Check if a CLI tool is installed
- **search_tool** - Search npm, brew, pip for tools
- **install_tool** - Install tools via package managers
- **ensure_tool** - Auto-detect and auto-install missing tools

### Security

- JWT authentication (HTTP/SSE transports)
- CLI command whitelist
- Dangerous pattern blocking (fork bombs, rm -rf /, etc.)
- Configurable execution timeouts
- Audit logging for all executions

## Quick Start

### 1. Install

```bash
npm install
```

### 2. Configure

```bash
cp .env.example .env
# Edit .env with your settings
```

### 3. Run

```bash
# stdio transport (default - for MCP clients like Claude Desktop)
npm run dev

# Streamable HTTP transport
npm run dev -- --transport http

# SSE transport
npm run dev -- --transport sse
```

### 4. Generate JWT Token (for HTTP/SSE)

```bash
npx tsx src/index.ts --generate-token --sub=admin --role=admin
```

## MCP Tools Reference

### Scheduling

| Tool | Description |
|------|-------------|
| `create_schedule` | Create a scheduled task from natural language or cron |
| `list_schedules` | List all scheduled tasks (optional status filter) |
| `get_schedule` | Get task details by ID |
| `delete_schedule` | Delete a scheduled task |
| `pause_schedule` | Pause an active task |
| `resume_schedule` | Resume a paused task |
| `execute_now` | Immediately execute a task |

### CLI

| Tool | Description |
|------|-------------|
| `run_cli` | Execute a whitelisted CLI command |

### GitHub

| Tool | Description |
|------|-------------|
| `github_commits` | Fetch recent commits |
| `github_repos` | List repositories |
| `github_prs` | List pull requests |
| `github_issues` | List issues |
| `github_create_issue` | Create a new issue |
| `github_workflow_trigger` | Trigger a GitHub Actions workflow |
| `github_custom` | Run any gh command |

### Vercel

| Tool | Description |
|------|-------------|
| `deploy_vercel` | Deploy to Vercel |
| `vercel_deployments` | List deployments |
| `vercel_custom` | Run any vercel command |

### Railway

| Tool | Description |
|------|-------------|
| `deploy_railway` | Deploy to Railway |
| `railway_logs` | View service logs |
| `railway_restart` | Restart a service |
| `railway_custom` | Run any railway command |

### Tool Management

| Tool | Description |
|------|-------------|
| `check_tool` | Check if a CLI tool is installed |
| `search_tool` | Search package managers for tools |
| `install_tool` | Install a tool (npm/brew/pip) |
| `ensure_tool` | Auto-install if missing |

### Logs

| Tool | Description |
|------|-------------|
| `get_execution_logs` | Get execution history |

## MCP Resources

| URI | Description |
|-----|-------------|
| `sched-mcp://info` | Server status and info |
| `sched-mcp://tasks` | All scheduled tasks |
| `sched-mcp://tasks/{task_id}` | Task details (template) |
| `sched-mcp://tasks/{task_id}/logs` | Task execution logs (template) |
| `sched-mcp://logs/recent` | Recent execution logs |

## MCP Prompts

| Prompt | Description |
|--------|-------------|
| `create-schedule-helper` | Interactive helper to create a scheduled task |
| `debug-task` | Analyze and debug a failing task |
| `devops-status` | Overview of all automation health |
| `schedule-suggestion` | Suggest optimal schedules by task type |

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3100` | HTTP/SSE server port |
| `HOST` | `0.0.0.0` | Server host |
| `TRANSPORT` | `stdio` | Transport: `stdio`, `http`, `sse` |
| `JWT_SECRET` | - | Secret key for JWT tokens |
| `JWT_ISSUER` | `sched-mcp` | JWT issuer claim |
| `DATABASE_PATH` | `./data/sched_mcp.db` | SQLite database path |
| `REDIS_URL` | `redis://localhost:6379` | Redis URL (optional) |
| `CLI_COMMAND_WHITELIST` | `gh,vercel,railway,...` | Allowed CLI commands |
| `CLI_TIMEOUT_MS` | `30000` | Command timeout |
| `LOG_LEVEL` | `info` | Log level: `debug`, `info`, `warn`, `error` |

## Claude Desktop Integration

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "sched-mcp": {
      "command": "node",
      "args": ["/path/to/SchedMCP/dist/index.js"],
      "env": {
        "DATABASE_PATH": "/path/to/SchedMCP/data/sched_mcp.db"
      }
    }
  }
}
```

For production, build first:

```bash
npm run build
```

## Testing

```bash
npm test           # Run all 73 tests
npm run test:watch # Watch mode
```

## Tech Stack

| Component | Technology |
|-----------|-----------|
| Runtime | Node.js + TypeScript |
| MCP SDK | @modelcontextprotocol/sdk |
| Scheduler | BullMQ + Redis / Croner |
| Database | SQLite (better-sqlite3) |
| HTTP | Express |
| Auth | JWT (jsonwebtoken) |
| Validation | Zod |
| Testing | Vitest |

## License

ISC
