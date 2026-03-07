import { describe, it, expect } from "vitest";
import { generateToken, verifyToken, extractBearerToken } from "../src/utils/jwt.js";

describe("JWT Utilities", () => {
  describe("generateToken", () => {
    it("should generate a valid JWT token", () => {
      const token = generateToken({ sub: "test-user", role: "admin" });
      expect(token).toBeDefined();
      expect(typeof token).toBe("string");
      expect(token.split(".")).toHaveLength(3);
    });

    it("should generate tokens with different roles", () => {
      const adminToken = generateToken({ sub: "admin", role: "admin" });
      const userToken = generateToken({ sub: "user", role: "user" });
      const agentToken = generateToken({ sub: "agent", role: "agent" });

      expect(adminToken).not.toBe(userToken);
      expect(userToken).not.toBe(agentToken);
    });
  });

  describe("verifyToken", () => {
    it("should verify a valid token", () => {
      const token = generateToken({ sub: "test-user", role: "admin" });
      const payload = verifyToken(token);

      expect(payload.sub).toBe("test-user");
      expect(payload.role).toBe("admin");
      expect(payload.iat).toBeDefined();
      expect(payload.exp).toBeDefined();
    });

    it("should throw on invalid token", () => {
      expect(() => verifyToken("invalid.token.here")).toThrow();
    });

    it("should throw on tampered token", () => {
      const token = generateToken({ sub: "test", role: "admin" });
      const tampered = token.slice(0, -5) + "XXXXX";
      expect(() => verifyToken(tampered)).toThrow();
    });
  });

  describe("extractBearerToken", () => {
    it("should extract token from Bearer header", () => {
      const token = extractBearerToken("Bearer abc123xyz");
      expect(token).toBe("abc123xyz");
    });

    it("should return null for missing header", () => {
      expect(extractBearerToken(undefined)).toBeNull();
    });

    it("should return null for non-Bearer header", () => {
      expect(extractBearerToken("Basic abc123")).toBeNull();
    });

    it("should return null for empty string", () => {
      expect(extractBearerToken("")).toBeNull();
    });
  });
});
