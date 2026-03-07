import { randomUUID, createHash } from "crypto";
import { config } from "../config.js";
import { generateToken } from "../utils/jwt.js";
import { logger } from "../utils/logger.js";

// ── In-memory stores (sufficient for single-instance deployment) ─────

interface AuthCode {
  code: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  expiresAt: number;
}

interface RegisteredClient {
  client_id: string;
  client_secret: string;
  redirect_uris: string[];
  client_name: string;
  created_at: number;
}

const authCodes = new Map<string, AuthCode>();
const registeredClients = new Map<string, RegisteredClient>();

// Clean up expired auth codes every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [code, data] of authCodes) {
    if (data.expiresAt < now) authCodes.delete(code);
  }
}, 5 * 60 * 1000);

// ── Client Registration ─────────────────────────────────────────────

export function registerClient(params: {
  redirect_uris: string[];
  client_name?: string;
  grant_types?: string[];
  response_types?: string[];
  token_endpoint_auth_method?: string;
}): RegisteredClient {
  const client: RegisteredClient = {
    client_id: randomUUID(),
    client_secret: randomUUID(),
    redirect_uris: params.redirect_uris,
    client_name: params.client_name || "MCP Client",
    created_at: Date.now(),
  };
  registeredClients.set(client.client_id, client);
  logger.info("OAuth client registered", { client_id: client.client_id, client_name: client.client_name });
  return client;
}

function getClient(clientId: string): RegisteredClient | undefined {
  return registeredClients.get(clientId);
}

// ── Authorization ───────────────────────────────────────────────────

export function createAuthCode(params: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
}): string {
  const client = getClient(params.clientId);
  if (!client) throw new Error("Unknown client_id");
  if (!client.redirect_uris.includes(params.redirectUri)) {
    throw new Error("Invalid redirect_uri");
  }

  const code = randomUUID();
  authCodes.set(code, {
    code,
    clientId: params.clientId,
    redirectUri: params.redirectUri,
    codeChallenge: params.codeChallenge,
    codeChallengeMethod: params.codeChallengeMethod,
    expiresAt: Date.now() + 10 * 60 * 1000, // 10 minutes
  });

  logger.info("Auth code created", { client_id: params.clientId });
  return code;
}

// ── Token Exchange ──────────────────────────────────────────────────

export function exchangeCodeForToken(params: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}): { access_token: string; token_type: string; expires_in: number } {
  const authCode = authCodes.get(params.code);
  if (!authCode) throw new Error("Invalid authorization code");
  if (authCode.expiresAt < Date.now()) {
    authCodes.delete(params.code);
    throw new Error("Authorization code expired");
  }
  if (authCode.clientId !== params.clientId) throw new Error("Client ID mismatch");
  if (authCode.redirectUri !== params.redirectUri) throw new Error("Redirect URI mismatch");

  // Verify PKCE
  if (!verifyPkce(params.codeVerifier, authCode.codeChallenge, authCode.codeChallengeMethod)) {
    throw new Error("PKCE verification failed");
  }

  // Consume the code (one-time use)
  authCodes.delete(params.code);

  // Generate a JWT access token
  const expiresIn = 86400; // 24 hours
  const accessToken = generateToken({ sub: `oauth:${params.clientId}`, role: "admin" }, `${expiresIn}s`);

  logger.info("Token issued via OAuth", { client_id: params.clientId });
  return { access_token: accessToken, token_type: "Bearer", expires_in: expiresIn };
}

// ── PKCE Helpers ────────────────────────────────────────────────────

function verifyPkce(verifier: string, challenge: string, method: string): boolean {
  if (method === "S256") {
    const hash = createHash("sha256").update(verifier).digest("base64url");
    return hash === challenge;
  }
  if (method === "plain") {
    return verifier === challenge;
  }
  return false;
}

// ── OAuth Metadata ──────────────────────────────────────────────────

export function getOAuthMetadata(baseUrl: string) {
  return {
    issuer: baseUrl,
    authorization_endpoint: `${baseUrl}/oauth/authorize`,
    token_endpoint: `${baseUrl}/oauth/token`,
    registration_endpoint: `${baseUrl}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    token_endpoint_auth_methods_supported: ["client_secret_post", "none"],
    code_challenge_methods_supported: ["S256", "plain"],
    scopes_supported: ["mcp"],
  };
}
