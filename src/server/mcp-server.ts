import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { taskStore } from "../db/task-store.js";
import { parseSchedule } from "../scheduler/parser.js";
import { scheduleCron, unscheduleCron, getScheduledTaskIds } from "../scheduler/engine.js";
import { executeTask } from "../orchestrator/orchestrator.js";
import { logger } from "../utils/logger.js";

export function createMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: "Sched_MCP",
      version: "2.0.0",
    },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
        logging: {},
      },
    }
  );

  // ============================================================
  // TOOLS
  // ============================================================

  server.tool(
    "create_task",
    "Schedule a Claude Code task to run against a GitHub repository at a specific time or recurring schedule",
    {
      name: z.string().describe("Name for the task"),
      github_url: z.string().describe("GitHub repository URL (e.g., 'https://github.com/owner/repo'). Private repos supported if GITHUB_TOKEN is set."),
      task_prompt: z.string().describe("The task/prompt to send to Claude Code (e.g., 'Fix the failing tests in src/utils')"),
      schedule: z.string().describe("When to run: natural language ('daily 09:00', 'every monday 14:00', 'täglich 08:30'), cron ('cron: 0 9 * * 1'), or ISO timestamp ('2026-04-12T14:00')"),
      notify_telegram: z.boolean().optional().describe("Send Telegram notification after execution (default: false)"),
    },
    async ({ name, github_url, task_prompt, schedule, notify_telegram }) => {
      const parsed = parseSchedule(schedule);
      const task = taskStore.create({
        task_name: name,
        schedule_type: parsed.schedule_type,
        cron_expression: parsed.cron_expression,
        github_url,
        task_prompt,
        notify_telegram: notify_telegram ?? false,
        next_run: parsed.next_run,
      });

      if (parsed.schedule_type === "cron") {
        scheduleCron(task);
      }

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              task_id: task.task_id,
              task_name: task.task_name,
              github_url: task.github_url,
              schedule: parsed.description,
              cron_expression: parsed.cron_expression,
              next_run: task.next_run,
              status: task.status,
            }, null, 2),
          },
        ],
      };
    }
  );

  server.tool(
    "list_tasks",
    "List all scheduled Claude Code tasks",
    {
      status: z.enum(["active", "paused", "completed", "failed"]).optional().describe("Filter by task status"),
    },
    async ({ status }) => {
      const tasks = taskStore.list(status);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              tasks.map((t) => ({
                task_id: t.task_id,
                task_name: t.task_name,
                github_url: t.github_url,
                task_prompt: t.task_prompt.slice(0, 100),
                schedule_type: t.schedule_type,
                cron_expression: t.cron_expression,
                status: t.status,
                next_run: t.next_run,
                last_run: t.last_run,
                run_count: t.run_count,
              })),
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.tool(
    "get_task",
    "Get details of a specific task by ID",
    {
      task_id: z.string().describe("The task ID"),
    },
    async ({ task_id }) => {
      const task = taskStore.getById(task_id);
      if (!task) {
        return { content: [{ type: "text" as const, text: `Task not found: ${task_id}` }], isError: true };
      }
      return { content: [{ type: "text" as const, text: JSON.stringify(task, null, 2) }] };
    }
  );

  server.tool(
    "delete_task",
    "Delete a scheduled task",
    {
      task_id: z.string().describe("The task ID to delete"),
    },
    async ({ task_id }) => {
      unscheduleCron(task_id);
      const deleted = taskStore.delete(task_id);
      return {
        content: [
          {
            type: "text" as const,
            text: deleted ? `Task ${task_id} deleted.` : `Task ${task_id} not found.`,
          },
        ],
      };
    }
  );

  server.tool(
    "pause_task",
    "Pause an active task",
    {
      task_id: z.string().describe("The task ID to pause"),
    },
    async ({ task_id }) => {
      unscheduleCron(task_id);
      const task = taskStore.update(task_id, { status: "paused" });
      if (!task) return { content: [{ type: "text" as const, text: `Task ${task_id} not found.` }], isError: true };
      return { content: [{ type: "text" as const, text: `Task ${task_id} paused.` }] };
    }
  );

  server.tool(
    "resume_task",
    "Resume a paused task",
    {
      task_id: z.string().describe("The task ID to resume"),
    },
    async ({ task_id }) => {
      const task = taskStore.update(task_id, { status: "active" });
      if (!task) return { content: [{ type: "text" as const, text: `Task ${task_id} not found.` }], isError: true };
      if (task.cron_expression) scheduleCron(task);
      return { content: [{ type: "text" as const, text: `Task ${task_id} resumed.` }] };
    }
  );

  server.tool(
    "execute_now",
    "Immediately execute a task (clone repo + run Claude Code) without waiting for schedule",
    {
      task_id: z.string().describe("The task ID to execute now"),
    },
    async ({ task_id }) => {
      const task = taskStore.getById(task_id);
      if (!task) return { content: [{ type: "text" as const, text: `Task ${task_id} not found.` }], isError: true };
      const result = await executeTask(task);
      return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.tool(
    "get_logs",
    "Get execution logs for a task or recent logs",
    {
      task_id: z.string().optional().describe("Task ID (omit for recent logs across all tasks)"),
      limit: z.number().optional().describe("Number of log entries (default: 20)"),
    },
    async ({ task_id, limit }) => {
      const logs = task_id
        ? taskStore.getExecutionLogs(task_id, limit)
        : taskStore.getRecentLogs(limit);
      return { content: [{ type: "text" as const, text: JSON.stringify(logs, null, 2) }] };
    }
  );

  // ============================================================
  // RESOURCES
  // ============================================================

  server.resource(
    "server-info",
    "sched-mcp://info",
    {
      description: "Sched_MCP server status and configuration",
      mimeType: "application/json",
    },
    async () => {
      const activeTasks = taskStore.list("active");
      const scheduledIds = getScheduledTaskIds();
      return {
        contents: [
          {
            uri: "sched-mcp://info",
            mimeType: "application/json",
            text: JSON.stringify({
              name: "Sched_MCP",
              version: "2.0.0",
              description: "Time-triggered Claude Code executor for GitHub repositories",
              status: "running",
              activeTasks: activeTasks.length,
              scheduledCronJobs: scheduledIds.length,
              supportedTransports: ["stdio", "streamable-http", "sse"],
            }, null, 2),
          },
        ],
      };
    }
  );

  server.resource(
    "task",
    new ResourceTemplate("sched-mcp://tasks/{task_id}", { list: undefined }),
    {
      description: "Get details of a task by ID",
      mimeType: "application/json",
    },
    async (uri, { task_id }) => {
      const task = taskStore.getById(task_id as string);
      if (!task) {
        return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify({ error: "Task not found" }) }] };
      }
      return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(task, null, 2) }] };
    }
  );

  server.resource(
    "tasks-list",
    "sched-mcp://tasks",
    {
      description: "List of all tasks",
      mimeType: "application/json",
    },
    async () => {
      const tasks = taskStore.list();
      return {
        contents: [{ uri: "sched-mcp://tasks", mimeType: "application/json", text: JSON.stringify(tasks, null, 2) }],
      };
    }
  );

  server.resource(
    "task-logs",
    new ResourceTemplate("sched-mcp://tasks/{task_id}/logs", { list: undefined }),
    {
      description: "Execution logs for a task",
      mimeType: "application/json",
    },
    async (uri, { task_id }) => {
      const logs = taskStore.getExecutionLogs(task_id as string);
      return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(logs, null, 2) }] };
    }
  );

  server.resource(
    "recent-logs",
    "sched-mcp://logs/recent",
    {
      description: "Recent execution logs across all tasks",
      mimeType: "application/json",
    },
    async () => {
      const logs = taskStore.getRecentLogs(50);
      return {
        contents: [{ uri: "sched-mcp://logs/recent", mimeType: "application/json", text: JSON.stringify(logs, null, 2) }],
      };
    }
  );

  // ============================================================
  // PROMPTS
  // ============================================================

  server.prompt(
    "schedule-claude-task",
    "Interactive helper to schedule a Claude Code task for a GitHub repo",
    {
      description: z.string().describe("Describe what you want Claude Code to do on which repo"),
    },
    async ({ description }) => {
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: `The user wants to schedule a Claude Code task. Here is their description:\n\n"${description}"\n\nPlease help them by:\n1. Extracting the GitHub repository URL\n2. Formulating the task prompt for Claude Code\n3. Determining the schedule (one-time or recurring)\n4. Using the create_task tool with the right parameters\n\nThe create_task tool needs: name, github_url, task_prompt, schedule`,
            },
          },
        ],
      };
    }
  );

  server.prompt(
    "debug-task",
    "Help debug a failing task",
    {
      task_id: z.string().describe("The task ID to debug"),
    },
    async ({ task_id }) => {
      const task = taskStore.getById(task_id);
      const logs = taskStore.getExecutionLogs(task_id, 5);

      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: `Please help debug this failing Claude Code task.\n\nTask:\n${JSON.stringify(task, null, 2)}\n\nRecent Logs:\n${JSON.stringify(logs, null, 2)}\n\nAnalyze what might be wrong and suggest fixes.`,
            },
          },
        ],
      };
    }
  );

  return server;
}
