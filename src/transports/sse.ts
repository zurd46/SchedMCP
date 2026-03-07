import express from "express";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { config } from "../config.js";
import { verifyToken, extractBearerToken } from "../utils/jwt.js";
import { logger } from "../utils/logger.js";

export async function startSseTransport(server: McpServer) {
  const app = express();
  app.use(express.json());

  let sseTransport: SSEServerTransport | null = null;

  // JWT authentication middleware for /messages
  app.use("/messages", (req, res, next) => {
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

  // SSE endpoint - client connects here for streaming
  app.get("/sse", async (req, res) => {
    // Optional: verify token from query param for SSE connections
    const token = req.query.token as string | undefined;
    if (token) {
      try {
        verifyToken(token);
      } catch {
        res.status(403).json({ error: "Invalid token" });
        return;
      }
    }

    sseTransport = new SSEServerTransport("/messages", res);
    await server.connect(sseTransport);
    logger.info("SSE client connected");
  });

  // Messages endpoint - client sends requests here
  app.post("/messages", async (req, res) => {
    if (!sseTransport) {
      res.status(400).json({ error: "No SSE connection established. Connect to /sse first." });
      return;
    }
    await sseTransport.handlePostMessage(req, res, req.body);
  });

  // Health endpoint
  app.get("/health", (_req, res) => {
    res.json({ status: "ok", transport: "sse", timestamp: new Date().toISOString() });
  });

  app.listen(config.port, config.host, () => {
    logger.info(`MCP Server running on SSE at http://${config.host}:${config.port}/sse`);
  });
}
