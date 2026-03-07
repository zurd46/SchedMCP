import dotenv from "dotenv";
dotenv.config();

export const config = {
  port: parseInt(process.env.PORT || "3100", 10),
  host: process.env.HOST || "0.0.0.0",
  transport: (process.env.TRANSPORT || "stdio") as "stdio" | "http" | "sse",

  jwt: {
    secret: process.env.JWT_SECRET || "change-this-secret",
    issuer: process.env.JWT_ISSUER || "sched-mcp",
  },

  database: {
    path: process.env.DATABASE_PATH || "./data/sched_mcp.db",
  },

  redis: {
    url: process.env.REDIS_URL && process.env.REDIS_URL !== "none" ? process.env.REDIS_URL : "",
  },

  git: {
    reposDir: process.env.GIT_REPOS_DIR || "./data/repos",
    token: process.env.GITHUB_TOKEN || "",
  },

  claude: {
    // Execution mode: "sdk" (programmatic, for remote/server) or "cli" (shell exec)
    mode: (process.env.CLAUDE_MODE || "sdk") as "sdk" | "cli",
    bin: process.env.CLAUDE_BIN || "claude",
    apiKey: process.env.ANTHROPIC_API_KEY || "",
    model: process.env.CLAUDE_MODEL || "",
    maxTurns: parseInt(process.env.CLAUDE_MAX_TURNS || "0", 10) || 0,
    timeoutMs: parseInt(process.env.CLAUDE_TIMEOUT_MS || "600000", 10), // 10 min default
    permissionMode: (process.env.CLAUDE_PERMISSION_MODE || "bypassPermissions") as "default" | "acceptEdits" | "bypassPermissions",
  },

  oauth: {
    // Public base URL for OAuth redirects (e.g. https://schedmcp-production.up.railway.app)
    baseUrl: process.env.OAUTH_BASE_URL || "",
  },

  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN || "",
    chatId: process.env.TELEGRAM_CHAT_ID || "",
  },

  // Default timezone for cron schedules (IANA format)
  timezone: process.env.TZ || "Europe/Zurich",

  logLevel: process.env.LOG_LEVEL || "info",
};
