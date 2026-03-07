import { describe, it, expect } from "vitest";
import { executeCommand } from "../src/cli/executor.js";

describe("CLI Executor", () => {
  describe("command execution", () => {
    it("should execute a simple echo command", async () => {
      const result = await executeCommand("node -e \"console.log('hello')\"");
      expect(result.exitCode).toBe(0);
      expect(result.stdout.trim()).toBe("hello");
      expect(result.timedOut).toBe(false);
    });

    it("should capture stderr", async () => {
      const result = await executeCommand("node -e \"console.error('oops')\"");
      expect(result.stderr.trim()).toBe("oops");
    });

    it("should return non-zero exit code on failure", async () => {
      const result = await executeCommand("node -e \"process.exit(42)\"");
      expect(result.exitCode).not.toBe(0);
    });

    it("should measure duration", async () => {
      const result = await executeCommand("node -e \"console.log('fast')\"");
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
      expect(result.durationMs).toBeLessThan(10000);
    });
  });

  describe("security - whitelist", () => {
    it("should reject commands not in whitelist", async () => {
      await expect(executeCommand("curl http://example.com")).rejects.toThrow("not in the whitelist");
    });

    it("should reject dangerous rm -rf / pattern", async () => {
      await expect(executeCommand("bash -c 'rm -rf /'")).rejects.toThrow();
    });
  });

  describe("whitelisted commands", () => {
    it("should allow node commands", async () => {
      const result = await executeCommand("node --version");
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("v");
    });

    it("should allow git commands", async () => {
      const result = await executeCommand("git --version");
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("git");
    });

    it("should allow npm commands", async () => {
      const result = await executeCommand("npm --version");
      expect(result.exitCode).toBe(0);
    });
  });
});
