import jwt from "jsonwebtoken";
import { config } from "../config.js";

export interface JwtPayload {
  sub: string;
  role: "admin" | "user" | "agent";
  iat?: number;
  exp?: number;
}

export function generateToken(payload: Omit<JwtPayload, "iat" | "exp">, expiresIn = "24h"): string {
  return jwt.sign(payload, config.jwt.secret, {
    issuer: config.jwt.issuer,
    expiresIn: expiresIn as any,
  } as jwt.SignOptions);
}

export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, config.jwt.secret, {
    issuer: config.jwt.issuer,
  }) as JwtPayload;
}

export function extractBearerToken(authHeader?: string): string | null {
  if (!authHeader?.startsWith("Bearer ")) return null;
  return authHeader.slice(7);
}
