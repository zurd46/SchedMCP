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
    schedule_type TEXT NOT NULL CHECK (schedule_type IN ('cron', 'once', 'natural')),
    cron_expression TEXT, tool_type TEXT NOT NULL, command TEXT NOT NULL,
    payload TEXT DEFAULT '{}', created_at TEXT DEFAULT (datetime('now')),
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
      expect(toolNames).toContain("create_schedule");
      expect(toolNames).toContain("list_schedules");
      expect(toolNames).toContain("delete_schedule");
      expect(toolNames).toContain("run_cli");
      expect(toolNames).toContain("github_commits");
      expect(toolNames).toContain("deploy_vercel");
      expect(toolNames).toContain("deploy_railway");
      expect(toolNames).toContain("check_tool");
      expect(toolNames).toContain("search_tool");
      expect(toolNames).toContain("install_tool");
      expect(toolNames).toContain("ensure_tool");
      expect(toolNames).toContain("get_execution_logs");
      expect(toolNames).toContain("pause_schedule");
      expect(toolNames).toContain("resume_schedule");
      expect(toolNames).toContain("execute_now");
    });

    it("should have descriptions for all tools", async () => {
      const { tools } = await client.listTools();
      for (const tool of tools) {
        expect(tool.description).toBeDefined();
        expect(tool.description!.length).toBeGreaterThan(0);
      }
    });

    it("should create a schedule", async () => {
      const result = await client.callTool({
        name: "create_schedule",
        arguments: {
          name: "Test Daily Task",
          schedule: "daily 09:00",
          tool_type: "cli",
          command: "node -e \"console.log('hello')\"",
        },
      });

      expect(result.content).toHaveLength(1);
      const text = (result.content[0] as { text: string }).text;
      const parsed = JSON.parse(text);
      expect(parsed.task_id).toBeDefined();
      expect(parsed.task_name).toBe("Test Daily Task");
      expect(parsed.cron_expression).toBe("0 9 * * *");
      expect(parsed.status).toBe("active");
    });

    it("should list schedules", async () => {
      const result = await client.callTool({
        name: "list_schedules",
        arguments: {},
      });

      expect(result.content).toHaveLength(1);
      const text = (result.content[0] as { text: string }).text;
      const tasks = JSON.parse(text);
      expect(Array.isArray(tasks)).toBe(true);
      expect(tasks.length).toBeGreaterThanOrEqual(1);
    });

    it("should get a schedule by ID", async () => {
      // First create a task
      const createResult = await client.callTool({
        name: "create_schedule",
        arguments: {
          name: "Fetch Task",
          schedule: "cron: */10 * * * *",
          tool_type: "cli",
          command: "node --version",
        },
      });
      const taskId = JSON.parse((createResult.content[0] as { text: string }).text).task_id;

      // Then fetch it
      const getResult = await client.callTool({
        name: "get_schedule",
        arguments: { task_id: taskId },
      });

      const task = JSON.parse((getResult.content[0] as { text: string }).text);
      expect(task.task_id).toBe(taskId);
      expect(task.task_name).toBe("Fetch Task");
    });

    it("should delete a schedule", async () => {
      // Create
      const createResult = await client.callTool({
        name: "create_schedule",
        arguments: {
          name: "Delete Me",
          schedule: "daily 12:00",
          tool_type: "cli",
          command: "echo delete",
        },
      });
      const taskId = JSON.parse((createResult.content[0] as { text: string }).text).task_id;

      // Delete
      const deleteResult = await client.callTool({
        name: "delete_schedule",
        arguments: { task_id: taskId },
      });
      expect((deleteResult.content[0] as { text: string }).text).toContain("deleted successfully");
    });

    it("should pause and resume a schedule", async () => {
      const createResult = await client.callTool({
        name: "create_schedule",
        arguments: {
          name: "Pause Me",
          schedule: "daily 08:00",
          tool_type: "cli",
          command: "echo pause",
        },
      });
      const taskId = JSON.parse((createResult.content[0] as { text: string }).text).task_id;

      // Pause
      const pauseResult = await client.callTool({
        name: "pause_schedule",
        arguments: { task_id: taskId },
      });
      expect((pauseResult.content[0] as { text: string }).text).toContain("paused");

      // Resume
      const resumeResult = await client.callTool({
        name: "resume_schedule",
        arguments: { task_id: taskId },
      });
      expect((resumeResult.content[0] as { text: string }).text).toContain("resumed");
    });

    it("should run CLI commands", async () => {
      const result = await client.callTool({
        name: "run_cli",
        arguments: { command: "node -e \"console.log('mcp-test')\"" },
      });

      const output = JSON.parse((result.content[0] as { text: string }).text);
      expect(output.exitCode).toBe(0);
      expect(output.stdout).toContain("mcp-test");
    });

    it("should check a tool", async () => {
      const result = await client.callTool({
        name: "check_tool",
        arguments: { name: "node" },
      });

      const output = JSON.parse((result.content[0] as { text: string }).text);
      expect(output.installed).toBe(true);
      expect(output.version).toBeDefined();
    });

    it("should handle non-existent task gracefully", async () => {
      const result = await client.callTool({
        name: "get_schedule",
        arguments: { task_id: "non-existent-id" },
      });
      expect(result.isError).toBe(true);
    });

    it("should get execution logs", async () => {
      const result = await client.callTool({
        name: "get_execution_logs",
        arguments: {},
      });
      const logs = JSON.parse((result.content[0] as { text: string }).text);
      expect(Array.isArray(logs)).toBe(true);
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
      expect(info.version).toBe("1.0.0");
      expect(info.status).toBe("running");
      expect(info.supportedTransports).toContain("stdio");
      expect(info.supportedTransports).toContain("streamable-http");
      expect(info.supportedTransports).toContain("sse");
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
  });

  // ---- PROMPTS ----

  describe("Prompts", () => {
    it("should list available prompts", async () => {
      const { prompts } = await client.listPrompts();
      expect(prompts.length).toBeGreaterThan(0);

      const promptNames = prompts.map((p) => p.name);
      expect(promptNames).toContain("create-schedule-helper");
      expect(promptNames).toContain("debug-task");
      expect(promptNames).toContain("devops-status");
      expect(promptNames).toContain("schedule-suggestion");
    });

    it("should get create-schedule-helper prompt", async () => {
      const result = await client.getPrompt({
        name: "create-schedule-helper",
        arguments: { description: "Deploy my app every morning at 8am" },
      });

      expect(result.messages).toHaveLength(1);
      expect(result.messages[0].role).toBe("user");
      const content = result.messages[0].content as { text: string };
      expect(content.text).toContain("Deploy my app every morning at 8am");
      expect(content.text).toContain("create_schedule");
    });

    it("should get devops-status prompt", async () => {
      const result = await client.getPrompt({
        name: "devops-status",
        arguments: {},
      });

      expect(result.messages).toHaveLength(1);
      expect(result.messages[0].role).toBe("user");
      const content = result.messages[0].content as { text: string };
      expect(content.text).toContain("DevOps status overview");
    });

    it("should get schedule-suggestion prompt", async () => {
      const result = await client.getPrompt({
        name: "schedule-suggestion",
        arguments: { task_type: "deployment" },
      });

      expect(result.messages).toHaveLength(1);
      const content = result.messages[0].content as { text: string };
      expect(content.text).toContain("deployment");
    });
  });
});
