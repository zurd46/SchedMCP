import express from "express";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { config } from "../config.js";
import { verifyToken, extractBearerToken } from "../utils/jwt.js";
import { logger } from "../utils/logger.js";

export async function startHttpTransport(server: McpServer) {
  const app = express();
  app.use(express.json());

  // JWT authentication middleware
  app.use("/mcp", (req, res, next) => {
    // Allow health checks without auth
    if (req.method === "GET" && req.path === "/mcp") {
      return next();
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: "Missing or invalid Authorization header" });
      return;
    }

    try {
      const payload = verifyToken(token);
      (req as any).user = payload;
      next();
    } catch (err) {
      res.status(403).json({ error: "Invalid or expired token" });
      return;
    }
  });

  // Streamable HTTP transport
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => crypto.randomUUID() });

  app.post("/mcp", async (req, res) => {
    await transport.handleRequest(req, res, req.body);
  });

  app.get("/mcp", async (req, res) => {
    await transport.handleRequest(req, res);
  });

  app.delete("/mcp", async (req, res) => {
    await transport.handleRequest(req, res);
  });

  // Health endpoint
  app.get("/health", (_req, res) => {
    res.json({ status: "ok", transport: "streamable-http", timestamp: new Date().toISOString() });
  });

  await server.connect(transport);

  app.listen(config.port, config.host, () => {
    logger.info(`MCP Server running on Streamable HTTP at http://${config.host}:${config.port}/mcp`);
  });
}
