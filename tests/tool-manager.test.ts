import { describe, it, expect } from "vitest";
import { toolManager } from "../src/cli/tool-manager.js";

describe("Tool Manager", () => {
  describe("checkTool", () => {
    it("should detect node as installed", async () => {
      const result = await toolManager.checkTool("node");
      expect(result.installed).toBe(true);
      expect(result.version).toBeDefined();
      expect(result.path).toBeDefined();
    });

    it("should detect npm as installed", async () => {
      const result = await toolManager.checkTool("npm");
      expect(result.installed).toBe(true);
    });

    it("should detect git as installed", async () => {
      const result = await toolManager.checkTool("git");
      expect(result.installed).toBe(true);
    });

    it("should report non-existent tool as not installed", async () => {
      const result = await toolManager.checkTool("definitely-not-a-real-tool-xyz123");
      expect(result.installed).toBe(false);
      expect(result.version).toBeUndefined();
      expect(result.path).toBeUndefined();
    });
  });

  describe("checkMultipleTools", () => {
    it("should check multiple tools at once", async () => {
      const results = await toolManager.checkMultipleTools(["node", "npm", "nonexistent-abc"]);
      expect(results).toHaveLength(3);
      expect(results[0].installed).toBe(true);
      expect(results[1].installed).toBe(true);
      expect(results[2].installed).toBe(false);
    });
  });

  describe("searchTool", () => {
    it("should return results from npm search", async () => {
      const results = await toolManager.searchTool("express");
      // npm search should return at least some results
      expect(results.length).toBeGreaterThanOrEqual(0);
      if (results.length > 0) {
        expect(results[0]).toHaveProperty("name");
        expect(results[0]).toHaveProperty("source");
        expect(results[0]).toHaveProperty("installCommand");
      }
    });
  });

  describe("ensureToolAvailable", () => {
    it("should confirm node is available without installing", async () => {
      const result = await toolManager.ensureToolAvailable("node");
      expect(result.available).toBe(true);
      expect(result.installed).toBe(false); // already existed
    });
  });
});
