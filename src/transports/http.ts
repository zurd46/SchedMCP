import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { config } from "../config.js";
import { verifyToken, extractBearerToken } from "../utils/jwt.js";
import { createMcpServer } from "../server/mcp-server.js";
import {
  getOAuthMetadata,
  registerClient,
  createAuthCode,
  exchangeCodeForToken,
} from "../auth/oauth.js";
import { logger } from "../utils/logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function startHttpTransport(_server: McpServer) {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Serve static files (icon etc.)
  app.use("/public", express.static(path.join(__dirname, "../../public")));

  // ── OAuth Discovery ─────────────────────────────────────────────

  app.get("/.well-known/oauth-authorization-server", (_req, res) => {
    const baseUrl = config.oauth.baseUrl || `${_req.protocol}://${_req.get("host")}`;
    res.json(getOAuthMetadata(baseUrl));
  });

  // ── OAuth Dynamic Client Registration (RFC 7591) ───────────────

  app.post("/oauth/register", (req, res) => {
    try {
      const client = registerClient({
        redirect_uris: req.body.redirect_uris,
        client_name: req.body.client_name,
        grant_types: req.body.grant_types,
        response_types: req.body.response_types,
        token_endpoint_auth_method: req.body.token_endpoint_auth_method,
      });
      res.status(201).json({
        client_id: client.client_id,
        client_secret: client.client_secret,
        redirect_uris: client.redirect_uris,
        client_name: client.client_name,
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "client_secret_post",
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Registration failed" });
    }
  });

  // ── OAuth Authorization Endpoint ────────────────────────────────

  app.get("/oauth/authorize", (req, res) => {
    const { client_id, redirect_uri, response_type, state, code_challenge, code_challenge_method, scope } = req.query as Record<string, string>;

    if (response_type !== "code") {
      res.status(400).json({ error: "unsupported_response_type" });
      return;
    }
    if (!client_id || !redirect_uri || !code_challenge) {
      res.status(400).json({ error: "invalid_request", error_description: "Missing required parameters" });
      return;
    }

    res.type("html").send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Sched_MCP - Authorize</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #e2e8f0; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .card { background: #1e293b; border-radius: 12px; padding: 2rem; max-width: 420px; width: 90%; box-shadow: 0 4px 24px rgba(0,0,0,0.3); }
    h1 { margin: 0 0 0.5rem; font-size: 1.5rem; color: #f8fafc; }
    p { color: #94a3b8; line-height: 1.6; margin: 0.5rem 0 1.5rem; }
    .scope { background: #334155; padding: 0.25rem 0.75rem; border-radius: 6px; display: inline-block; font-size: 0.875rem; color: #7dd3fc; margin-bottom: 1rem; }
    button { width: 100%; padding: 0.75rem; border: none; border-radius: 8px; font-size: 1rem; cursor: pointer; font-weight: 600; }
    .btn-approve { background: #3b82f6; color: white; margin-bottom: 0.5rem; }
    .btn-approve:hover { background: #2563eb; }
    .btn-deny { background: transparent; color: #94a3b8; border: 1px solid #475569; }
    .btn-deny:hover { background: #334155; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Sched_MCP</h1>
    <p>An application wants to connect to your Sched_MCP scheduler server.</p>
    <div class="scope">Scope: ${scope || "mcp"}</div>
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="client_id" value="${client_id}">
      <input type="hidden" name="redirect_uri" value="${redirect_uri}">
      <input type="hidden" name="state" value="${state || ""}">
      <input type="hidden" name="code_challenge" value="${code_challenge}">
      <input type="hidden" name="code_challenge_method" value="${code_challenge_method || "S256"}">
      <button type="submit" name="action" value="approve" class="btn-approve">Approve</button>
      <button type="submit" name="action" value="deny" class="btn-deny">Deny</button>
    </form>
  </div>
</body>
</html>`);
  });

  app.post("/oauth/authorize", (req, res) => {
    const { client_id, redirect_uri, state, code_challenge, code_challenge_method, action } = req.body;

    if (action === "deny") {
      const url = new URL(redirect_uri);
      url.searchParams.set("error", "access_denied");
      if (state) url.searchParams.set("state", state);
      res.redirect(url.toString());
      return;
    }

    try {
      const code = createAuthCode({
        clientId: client_id,
        redirectUri: redirect_uri,
        codeChallenge: code_challenge,
        codeChallengeMethod: code_challenge_method || "S256",
      });

      const url = new URL(redirect_uri);
      url.searchParams.set("code", code);
      if (state) url.searchParams.set("state", state);
      res.redirect(url.toString());
    } catch (err) {
      const url = new URL(redirect_uri);
      url.searchParams.set("error", "server_error");
      url.searchParams.set("error_description", err instanceof Error ? err.message : "Unknown error");
      if (state) url.searchParams.set("state", state);
      res.redirect(url.toString());
    }
  });

  // ── OAuth Token Endpoint ────────────────────────────────────────

  app.post("/oauth/token", (req, res) => {
    const { grant_type, code, redirect_uri, client_id, code_verifier } = req.body;

    if (grant_type !== "authorization_code") {
      res.status(400).json({ error: "unsupported_grant_type" });
      return;
    }

    try {
      const token = exchangeCodeForToken({
        code,
        clientId: client_id,
        redirectUri: redirect_uri,
        codeVerifier: code_verifier,
      });
      res.json(token);
    } catch (err) {
      res.status(400).json({ error: "invalid_grant", error_description: err instanceof Error ? err.message : "Token exchange failed" });
    }
  });

  // ── JWT / OAuth authentication middleware for MCP ────────────────

  app.use("/mcp", (req, res, next) => {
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

  // ── Streamable HTTP transport (multi-session) ────────────────────

  const sessions = new Map<string, StreamableHTTPServerTransport>();

  app.post("/mcp", async (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;

    if (sessionId && sessions.has(sessionId)) {
      const transport = sessions.get(sessionId)!;
      await transport.handleRequest(req, res, req.body);
      return;
    }

    // Stale session ID → tell client to re-initialize
    if (sessionId && !sessions.has(sessionId)) {
      res.status(404).json({ error: "Session not found. Please reconnect." });
      return;
    }

    // New session (no session ID): create a fresh McpServer + Transport pair
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
    });

    transport.onclose = () => {
      const sid = (transport as any).sessionId;
      if (sid) sessions.delete(sid);
      logger.info("MCP session closed", { sessionId: sid });
    };

    const mcpServer = createMcpServer();
    await mcpServer.connect(transport);

    await transport.handleRequest(req, res, req.body);

    const sid = (transport as any).sessionId;
    if (sid) {
      sessions.set(sid, transport);
      logger.info("MCP session created", { sessionId: sid });
    }
  });

  app.get("/mcp", async (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    if (sessionId && sessions.has(sessionId)) {
      await sessions.get(sessionId)!.handleRequest(req, res);
      return;
    }

    // Stale session ID → tell client to re-initialize
    if (sessionId && !sessions.has(sessionId)) {
      res.status(404).json({ error: "Session not found. Please reconnect." });
      return;
    }

    // No session yet — create a new one for SSE stream
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
    });

    transport.onclose = () => {
      const sid = (transport as any).sessionId;
      if (sid) sessions.delete(sid);
      logger.info("MCP session closed (GET)", { sessionId: sid });
    };

    const mcpServer = createMcpServer();
    await mcpServer.connect(transport);

    await transport.handleRequest(req, res);

    const sid = (transport as any).sessionId;
    if (sid) {
      sessions.set(sid, transport);
      logger.info("MCP session created (GET)", { sessionId: sid });
    }
  });

  app.delete("/mcp", async (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    if (!sessionId || !sessions.has(sessionId)) {
      res.status(400).json({ error: "Invalid or missing session ID" });
      return;
    }
    await sessions.get(sessionId)!.handleRequest(req, res);
  });

  // ── Health endpoint ─────────────────────────────────────────────

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", transport: "streamable-http", activeSessions: sessions.size, timestamp: new Date().toISOString() });
  });

  app.listen(config.port, config.host, () => {
    logger.info(`MCP Server running on Streamable HTTP at http://${config.host}:${config.port}/mcp`);
  });
}
