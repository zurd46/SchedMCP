import { exec } from "child_process";
import { promisify } from "util";
import { config } from "./config.js";
import { db } from "./db/pool.js";
import { createMcpServer } from "./server/mcp-server.js";
import { startScheduler, stopScheduler } from "./scheduler/engine.js";
import { startStdioTransport } from "./transports/stdio.js";
import { startHttpTransport } from "./transports/http.js";
import { startSseTransport } from "./transports/sse.js";
import { generateToken } from "./utils/jwt.js";
import { logger } from "./utils/logger.js";
import fs from "fs";
import path from "path";

const execAsync = promisify(exec);

// Parse CLI args for transport override
const args = process.argv.slice(2);
const transportArg = args.find((a) => a.startsWith("--transport"))?.split("=")[1]
  || (args.indexOf("--transport") !== -1 ? args[args.indexOf("--transport") + 1] : undefined);

const transport = (transportArg || config.transport) as "stdio" | "http" | "sse";

// Generate token command
if (args.includes("--generate-token")) {
  const sub = args.find((a) => a.startsWith("--sub="))?.split("=")[1] || "admin";
  const role = (args.find((a) => a.startsWith("--role="))?.split("=")[1] || "admin") as "admin" | "user" | "agent";
  const token = generateToken({ sub, role });
  console.log(`\nGenerated JWT Token:\n${token}\n`);
  process.exit(0);
}

async function main() {
  // Ensure data directory exists
  const dataDir = path.dirname(config.database.path);
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  // Ensure repos directory exists
  if (!fs.existsSync(config.git.reposDir)) {
    fs.mkdirSync(config.git.reposDir, { recursive: true });
  }

  // Run migrations
  logger.info("Running database migrations...");

  // Drop old schema if it exists (v1 had tool_type/command/payload columns)
  const tableInfo = db.prepare("PRAGMA table_info(tasks)").all() as { name: string }[];
  if (tableInfo.length > 0 && tableInfo.some((c) => c.name === "tool_type")) {
    logger.info("Detected v1 schema, migrating to v2...");
    db.exec("DROP TABLE IF EXISTS execution_logs; DROP TABLE IF EXISTS tasks;");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      task_id         TEXT PRIMARY KEY,
      task_name       TEXT NOT NULL,
      schedule_type   TEXT NOT NULL CHECK (schedule_type IN ('cron', 'once')),
      cron_expression TEXT,
      github_url      TEXT NOT NULL,
      task_prompt     TEXT NOT NULL,
      model           TEXT,
      notify_telegram INTEGER DEFAULT 0,
      created_at      TEXT DEFAULT (datetime('now')),
      updated_at      TEXT DEFAULT (datetime('now')),
      last_run        TEXT,
      next_run        TEXT,
      status          TEXT DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'failed')),
      run_count       INTEGER DEFAULT 0,
      last_result     TEXT
    );

    CREATE TABLE IF NOT EXISTS execution_logs (
      log_id       TEXT PRIMARY KEY,
      task_id      TEXT REFERENCES tasks(task_id) ON DELETE CASCADE,
      started_at   TEXT DEFAULT (datetime('now')),
      finished_at  TEXT,
      duration_ms  INTEGER,
      status       TEXT CHECK (status IN ('running', 'success', 'failed', 'timeout')),
      command      TEXT,
      output       TEXT,
      error        TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_next_run ON tasks(next_run);
    CREATE INDEX IF NOT EXISTS idx_execution_logs_task_id ON execution_logs(task_id);
    CREATE INDEX IF NOT EXISTS idx_execution_logs_started_at ON execution_logs(started_at);
  `);

  // Add notify_telegram column if missing (v2 -> v2.1 migration)
  const cols = db.prepare("PRAGMA table_info(tasks)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "notify_telegram")) {
    db.exec("ALTER TABLE tasks ADD COLUMN notify_telegram INTEGER DEFAULT 0;");
    logger.info("Added notify_telegram column");
  }

  // Add model column if missing (v2.1 -> v2.2 migration)
  if (!cols.some((c) => c.name === "model")) {
    db.exec("ALTER TABLE tasks ADD COLUMN model TEXT;");
    logger.info("Added model column");
  }

  logger.info("Database ready");

  // Verify Claude CLI is available
  try {
    const { stdout } = await execAsync(`${config.claude.bin} --version`);
    const version = stdout.trim();
    logger.info("Claude CLI found", { version, bin: config.claude.bin });
  } catch {
    logger.error("Claude CLI not found! Install with: npm install -g @anthropic-ai/claude-code", { bin: config.claude.bin });
    process.exit(1);
  }

  // Verify ANTHROPIC_API_KEY is set for CLI authentication
  if (!config.claude.apiKey) {
    logger.warn("ANTHROPIC_API_KEY is not set. Claude CLI needs authentication via API key or 'claude login'.");
  }

  // Create MCP server
  const server = createMcpServer();

  // Start scheduler engine
  await startScheduler();

  // Start the appropriate transport
  switch (transport) {
    case "stdio":
      await startStdioTransport(server);
      break;
    case "http":
      await startHttpTransport(server);
      break;
    case "sse":
      await startSseTransport(server);
      break;
    default:
      logger.error(`Unknown transport: ${transport}`);
      process.exit(1);
  }

  // Graceful shutdown
  const shutdown = async () => {
    logger.info("Shutting down...");
    await stopScheduler();
    db.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  logger.error("Fatal error", { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
