import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import fs from "fs";
import path from "path";

// Ensure data directory exists before importing modules that open the database
const dataDir = path.resolve("./data");
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

// Import and run migration before the server module prepares statements
const { db } = await import("../src/db/pool.js");
db.exec(`
  CREATE TABLE IF NOT EXISTS tasks (
    task_id TEXT PRIMARY KEY, task_name TEXT NOT NULL,
    schedule_type TEXT NOT NULL CHECK (schedule_type IN ('cron', 'once')),
    cron_expression TEXT, github_url TEXT NOT NULL, task_prompt TEXT NOT NULL,
    model TEXT, notify_telegram INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')), last_run TEXT, next_run TEXT,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'failed')),
    run_count INTEGER DEFAULT 0, last_result TEXT
  );
  CREATE TABLE IF NOT EXISTS execution_logs (
    log_id TEXT PRIMARY KEY, task_id TEXT REFERENCES tasks(task_id) ON DELETE CASCADE,
    started_at TEXT DEFAULT (datetime('now')), finished_at TEXT, duration_ms INTEGER,
    status TEXT CHECK (status IN ('running', 'success', 'failed', 'timeout')),
    command TEXT, output TEXT, error TEXT
  );
`);

// Dynamic import after directory setup and migration
const { createMcpServer } = await import("../src/server/mcp-server.js");

function getText(result: any): string {
  return (result.content[0] as { text: string }).text;
}

describe("MCP Server", () => {
  let client: Client;
  let closeTransport: () => Promise<void>;

  beforeAll(async () => {
    const server = createMcpServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    client = new Client({ name: "test-client", version: "1.0.0" });

    await server.connect(serverTransport);
    await client.connect(clientTransport);

    closeTransport = async () => {
      await client.close();
    };
  });

  afterAll(async () => {
    await closeTransport?.();
  });

  // ---- TOOLS ----

  describe("Tools", () => {
    it("should list all available tools", async () => {
      const { tools } = await client.listTools();
      expect(tools.length).toBeGreaterThan(0);

      const toolNames = tools.map((t) => t.name);
      expect(toolNames).toContain("create_task");
      expect(toolNames).toContain("list_tasks");
      expect(toolNames).toContain("get_task");
      expect(toolNames).toContain("delete_task");
      expect(toolNames).toContain("pause_task");
      expect(toolNames).toContain("resume_task");
      expect(toolNames).toContain("execute_now");
      expect(toolNames).toContain("get_logs");
    });

    it("should have exactly 8 tools", async () => {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(8);
    });

    it("should have descriptions for all tools", async () => {
      const { tools } = await client.listTools();
      for (const tool of tools) {
        expect(tool.description).toBeDefined();
        expect(tool.description!.length).toBeGreaterThan(0);
      }
    });

    it("should create a task", async () => {
      const result = await client.callTool({
        name: "create_task",
        arguments: {
          name: "Test Daily Task",
          github_url: "https://github.com/owner/repo",
          task_prompt: "Fix the failing tests",
          schedule: "daily 09:00",
        },
      });

      expect(result.content).toHaveLength(1);
      const text = getText(result);
      expect(text).toContain("Test Daily Task");
      expect(text).toContain("created successfully");
      expect(text).toContain("https://github.com/owner/repo");
      expect(text).toContain("0 9 * * *");
      expect(text).toContain("active");
    });

    it("should list tasks", async () => {
      const result = await client.callTool({
        name: "list_tasks",
        arguments: {},
      });

      expect(result.content).toHaveLength(1);
      const text = getText(result);
      expect(text).toContain("task(s)");
      expect(text).toContain("Test Daily Task");
    });

    it("should get a task by ID", async () => {
      const createResult = await client.callTool({
        name: "create_task",
        arguments: {
          name: "Fetch Task",
          github_url: "https://github.com/owner/repo",
          task_prompt: "Run linter",
          schedule: "cron: */10 * * * *",
        },
      });
      const text = getText(createResult);
      // Extract task ID from the verbose response
      const taskIdMatch = text.match(/Task ID: ([a-f0-9-]+)/);
      expect(taskIdMatch).toBeTruthy();
      const taskId = taskIdMatch![1];

      const getResult = await client.callTool({
        name: "get_task",
        arguments: { task_id: taskId },
      });

      const getText2 = getText(getResult);
      expect(getText2).toContain(taskId);
      expect(getText2).toContain("Fetch Task");
      expect(getText2).toContain("https://github.com/owner/repo");
    });

    it("should delete a task", async () => {
      const createResult = await client.callTool({
        name: "create_task",
        arguments: {
          name: "Delete Me",
          github_url: "https://github.com/owner/repo",
          task_prompt: "test",
          schedule: "daily 12:00",
        },
      });
      const taskId = getText(createResult).match(/Task ID: ([a-f0-9-]+)/)![1];

      const deleteResult = await client.callTool({
        name: "delete_task",
        arguments: { task_id: taskId },
      });
      expect(getText(deleteResult)).toContain("deleted");
    });

    it("should pause and resume a task", async () => {
      const createResult = await client.callTool({
        name: "create_task",
        arguments: {
          name: "Pause Me",
          github_url: "https://github.com/owner/repo",
          task_prompt: "test",
          schedule: "daily 08:00",
        },
      });
      const taskId = getText(createResult).match(/Task ID: ([a-f0-9-]+)/)![1];

      const pauseResult = await client.callTool({
        name: "pause_task",
        arguments: { task_id: taskId },
      });
      expect(getText(pauseResult)).toContain("paused");

      const resumeResult = await client.callTool({
        name: "resume_task",
        arguments: { task_id: taskId },
      });
      expect(getText(resumeResult)).toContain("resumed");
    });

    it("should handle non-existent task gracefully", async () => {
      const result = await client.callTool({
        name: "get_task",
        arguments: { task_id: "non-existent-id" },
      });
      expect(result.isError).toBe(true);
    });

    it("should get execution logs (empty)", async () => {
      const result = await client.callTool({
        name: "get_logs",
        arguments: {},
      });
      const text = getText(result);
      // Either "No execution logs yet" or shows logs
      expect(text.length).toBeGreaterThan(0);
    });

    it("should create task with cron expression", async () => {
      const result = await client.callTool({
        name: "create_task",
        arguments: {
          name: "Cron Task",
          github_url: "https://github.com/owner/repo",
          task_prompt: "Update dependencies",
          schedule: "cron: */15 * * * *",
        },
      });
      const text = getText(result);
      expect(text).toContain("*/15 * * * *");
      expect(text).toContain("Cron");
    });

    it("should create task with German natural language", async () => {
      const result = await client.callTool({
        name: "create_task",
        arguments: {
          name: "German Schedule",
          github_url: "https://github.com/owner/repo",
          task_prompt: "Review code",
          schedule: "jeden montag 10:00",
        },
      });
      const text = getText(result);
      expect(text).toContain("0 10 * * 1");
    });

    it("should create one-time task with ISO timestamp", async () => {
      const result = await client.callTool({
        name: "create_task",
        arguments: {
          name: "One-time Task",
          github_url: "https://github.com/owner/repo",
          task_prompt: "Deploy to production",
          schedule: "2027-01-15T14:00",
        },
      });
      const text = getText(result);
      expect(text).toContain("one-time");
    });

    it("should list tasks filtered by status", async () => {
      const createResult = await client.callTool({
        name: "create_task",
        arguments: {
          name: "Filter Active",
          github_url: "https://github.com/owner/repo",
          task_prompt: "test",
          schedule: "daily 09:00",
        },
      });
      const taskId = getText(createResult).match(/Task ID: ([a-f0-9-]+)/)![1];
      await client.callTool({ name: "pause_task", arguments: { task_id: taskId } });

      const pausedResult = await client.callTool({
        name: "list_tasks",
        arguments: { status: "paused" },
      });
      const text = getText(pausedResult);
      expect(text).toContain("paused");
      expect(text).toContain("Filter Active");
    });

    it("should handle execute_now on non-existent task", async () => {
      const result = await client.callTool({
        name: "execute_now",
        arguments: { task_id: "non-existent-id-123" },
      });
      expect(result.isError).toBe(true);
    });

    it("should handle pause on non-existent task", async () => {
      const result = await client.callTool({
        name: "pause_task",
        arguments: { task_id: "non-existent-id-456" },
      });
      expect(result.isError).toBe(true);
    });

    it("should handle resume on non-existent task", async () => {
      const result = await client.callTool({
        name: "resume_task",
        arguments: { task_id: "non-existent-id-789" },
      });
      expect(result.isError).toBe(true);
    });

    it("should handle delete on non-existent task", async () => {
      const result = await client.callTool({
        name: "delete_task",
        arguments: { task_id: "non-existent-id-000" },
      });
      expect(getText(result)).toContain("not found");
    });
  });

  // ---- RESOURCES ----

  describe("Resources", () => {
    it("should list available resources", async () => {
      const { resources } = await client.listResources();
      expect(resources.length).toBeGreaterThan(0);

      const uris = resources.map((r) => r.uri);
      expect(uris).toContain("sched-mcp://info");
      expect(uris).toContain("sched-mcp://tasks");
      expect(uris).toContain("sched-mcp://logs/recent");
    });

    it("should read server info resource", async () => {
      const result = await client.readResource({ uri: "sched-mcp://info" });
      expect(result.contents).toHaveLength(1);

      const info = JSON.parse(result.contents[0].text as string);
      expect(info.name).toBe("Sched_MCP");
      expect(info.version).toBe("2.1.0");
      expect(info.status).toBe("running");
      expect(info.description).toContain("Claude Code");
    });

    it("should read tasks list resource", async () => {
      const result = await client.readResource({ uri: "sched-mcp://tasks" });
      expect(result.contents).toHaveLength(1);

      const tasks = JSON.parse(result.contents[0].text as string);
      expect(Array.isArray(tasks)).toBe(true);
    });

    it("should read recent logs resource", async () => {
      const result = await client.readResource({ uri: "sched-mcp://logs/recent" });
      expect(result.contents).toHaveLength(1);

      const logs = JSON.parse(result.contents[0].text as string);
      expect(Array.isArray(logs)).toBe(true);
    });

    it("should list resource templates", async () => {
      const { resourceTemplates } = await client.listResourceTemplates();
      expect(resourceTemplates.length).toBeGreaterThan(0);

      const uriTemplates = resourceTemplates.map((r) => r.uriTemplate);
      expect(uriTemplates).toContain("sched-mcp://tasks/{task_id}");
      expect(uriTemplates).toContain("sched-mcp://tasks/{task_id}/logs");
    });

    it("should read a task by ID via resource template", async () => {
      const createResult = await client.callTool({
        name: "create_task",
        arguments: {
          name: "Resource Template Test",
          github_url: "https://github.com/owner/repo",
          task_prompt: "test resource",
          schedule: "daily 10:00",
        },
      });
      const taskId = getText(createResult).match(/Task ID: ([a-f0-9-]+)/)![1];

      const result = await client.readResource({ uri: `sched-mcp://tasks/${taskId}` });
      expect(result.contents).toHaveLength(1);
      const task = JSON.parse(result.contents[0].text as string);
      expect(task.task_id).toBe(taskId);
      expect(task.task_name).toBe("Resource Template Test");
      expect(task.github_url).toBe("https://github.com/owner/repo");
    });

    it("should return error for non-existent task resource", async () => {
      const result = await client.readResource({ uri: "sched-mcp://tasks/nonexistent-123" });
      expect(result.contents).toHaveLength(1);
      const data = JSON.parse(result.contents[0].text as string);
      expect(data.error).toBe("Task not found");
    });

    it("should have correct mimeType on all resources", async () => {
      const { resources } = await client.listResources();
      for (const resource of resources) {
        expect(resource.mimeType).toBe("application/json");
      }
    });
  });

  // ---- PROMPTS ----

  describe("Prompts", () => {
    it("should list available prompts", async () => {
      const { prompts } = await client.listPrompts();
      expect(prompts.length).toBeGreaterThan(0);

      const promptNames = prompts.map((p) => p.name);
      expect(promptNames).toContain("schedule-claude-task");
      expect(promptNames).toContain("debug-task");
    });

    it("should have exactly 2 prompts", async () => {
      const { prompts } = await client.listPrompts();
      expect(prompts).toHaveLength(2);
    });

    it("should get schedule-claude-task prompt", async () => {
      const result = await client.getPrompt({
        name: "schedule-claude-task",
        arguments: { description: "Run tests on my repo every morning at 8am" },
      });

      expect(result.messages).toHaveLength(1);
      expect(result.messages[0].role).toBe("user");
      const content = result.messages[0].content as { text: string };
      expect(content.text).toContain("Run tests on my repo every morning at 8am");
      expect(content.text).toContain("create_task");
    });

    it("should get debug-task prompt", async () => {
      const createResult = await client.callTool({
        name: "create_task",
        arguments: {
          name: "Debug Me",
          github_url: "https://github.com/owner/repo",
          task_prompt: "debug test",
          schedule: "daily 07:00",
        },
      });
      const taskId = getText(createResult).match(/Task ID: ([a-f0-9-]+)/)![1];

      const result = await client.getPrompt({
        name: "debug-task",
        arguments: { task_id: taskId },
      });

      expect(result.messages).toHaveLength(1);
      expect(result.messages[0].role).toBe("user");
      const content = result.messages[0].content as { text: string };
      expect(content.text).toContain("Debug Me");
      expect(content.text).toContain(taskId);
    });
  });
});
