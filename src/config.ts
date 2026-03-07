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
    url: process.env.REDIS_URL || "redis://localhost:6379",
  },

  cli: {
    whitelist: (process.env.CLI_COMMAND_WHITELIST || "gh,vercel,railway,git,npm,docker,python,node,bun").split(","),
    timeoutMs: parseInt(process.env.CLI_TIMEOUT_MS || "30000", 10),
    sandboxEnabled: process.env.CLI_SANDBOX_ENABLED === "true",
  },

  logLevel: process.env.LOG_LEVEL || "info",
};
