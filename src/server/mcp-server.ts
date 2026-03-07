import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { taskStore } from "../db/task-store.js";
import { parseSchedule } from "../scheduler/parser.js";
import { scheduleCron, unscheduleCron, getScheduledTaskIds } from "../scheduler/engine.js";
import { executeTask } from "../orchestrator/orchestrator.js";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";

/**
 * Enrich a short user prompt with system context so Claude Code knows about
 * available environment variables and capabilities.
 */
function enrichPrompt(taskPrompt: string, githubUrl: string): string {
  const parts: string[] = [];

  parts.push("SYSTEM CONTEXT (available to you automatically):");
  parts.push(`- Working directory: the cloned repo from ${githubUrl}`);

  if (config.git.token) {
    parts.push("- GITHUB_TOKEN is set as environment variable. Use it to access the GitHub REST API (e.g. curl -H 'Authorization: token $GITHUB_TOKEN' https://api.github.com/...). This token has access to all repos including private ones.");
  }
  if (config.telegram.botToken && config.telegram.chatId) {
    parts.push(`- TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set as environment variables. To send a Telegram message: curl -s -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/sendMessage" -H "Content-Type: application/json" -d '{"chat_id":"$TELEGRAM_CHAT_ID","text":"your message","parse_mode":"Markdown"}'`);
  }
  if (config.claude.apiKey) {
    parts.push("- ANTHROPIC_API_KEY is set as environment variable.");
  }

  // Extract GitHub username from URL if present
  const ghMatch = githubUrl.match(/github\.com[/:]([^/]+)/);
  if (ghMatch) {
    parts.push(`- GitHub user/org from repo URL: ${ghMatch[1]}`);
    parts.push(`- To list ALL repos (incl. private) of this user: curl -s -H "Authorization: token $GITHUB_TOKEN" "https://api.github.com/user/repos?per_page=100&type=all"`);
  }

  parts.push("");
  parts.push("USER TASK:");
  parts.push(taskPrompt);

  return parts.join("\n");
}

export function createMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: "Sched_MCP",
      version: "2.1.0",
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
    `Schedule a Claude Code task to run against a GitHub repository.

The task executes in this pipeline:
1. Clone/pull the GitHub repo (private repos supported via GITHUB_TOKEN)
2. Run Claude Code with the task prompt inside the repo directory
3. Claude Code has access to: GITHUB_TOKEN, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, ANTHROPIC_API_KEY
4. Log the result to the database
5. Optionally send a Telegram notification

Claude Code can do anything: fix bugs, create PRs, run scripts, call APIs, send messages.
The task prompt is automatically enriched with available environment variables and API access hints.

SHORT PROMPTS ARE FINE. Examples:
- "check all issues and fix errors"
- "alle commits von heute per telegram senden"
- "run tests and create PR if they pass"
The system automatically tells Claude Code about available tokens and APIs.

IMPORTANT for timezone: All cron schedules run in Europe/Zurich timezone automatically.
Use "daily 20:00" for 20:00 Zurich time -- no UTC conversion needed.`,
    {
      name: z.string().describe("Short name for the task (e.g. 'Daily Commit Report', 'Fix Issues EVAAgent')"),
      github_url: z.string().describe("GitHub repository URL (e.g. 'https://github.com/zurd46/EvaAgent'). Used as base repo for Claude Code. Private repos work if GITHUB_TOKEN is set."),
      task_prompt: z.string().describe("What Claude Code should do. Can be short/natural language -- the system enriches it with available API tokens and context automatically."),
      schedule: z.string().describe("When to run: 'daily 09:00', 'every monday 14:00', 'taeglich 20:00', 'cron: 0 9 * * 1', or '2026-04-12T14:00'. All times are Europe/Zurich."),
      notify_telegram: z.boolean().optional().describe("Send Telegram notification after each execution with status + output summary (default: false)"),
    },
    async ({ name, github_url, task_prompt, schedule, notify_telegram }) => {
      const parsed = parseSchedule(schedule);

      // Enrich the prompt with system context
      const enrichedPrompt = enrichPrompt(task_prompt, github_url);

      const task = taskStore.create({
        task_name: name,
        schedule_type: parsed.schedule_type,
        cron_expression: parsed.cron_expression,
        github_url,
        task_prompt: enrichedPrompt,
        notify_telegram: notify_telegram ?? false,
        next_run: parsed.next_run,
      });

      if (parsed.schedule_type === "cron") {
        scheduleCron(task);
      }

      const response = [
        `Task "${name}" created successfully.`,
        ``,
        `Details:`,
        `- Task ID: ${task.task_id}`,
        `- GitHub Repo: ${github_url}`,
        `- Schedule: ${parsed.description} (Europe/Zurich)`,
        `- Cron: ${parsed.cron_expression || "one-time"}`,
        `- Next Run: ${task.next_run || "pending"}`,
        `- Status: ${task.status}`,
        `- Telegram: ${notify_telegram ? "enabled" : "disabled"}`,
        ``,
        `Available to Claude Code during execution:`,
        `- GITHUB_TOKEN: ${config.git.token ? "set" : "NOT SET"}`,
        `- TELEGRAM_BOT_TOKEN: ${config.telegram.botToken ? "set" : "NOT SET"}`,
        `- TELEGRAM_CHAT_ID: ${config.telegram.chatId ? "set" : "NOT SET"}`,
        `- ANTHROPIC_API_KEY: ${config.claude.apiKey ? "set" : "NOT SET"}`,
        `- Claude Mode: ${config.claude.mode}`,
        `- Claude Model: ${config.claude.model || "default"}`,
        ``,
        `Original user prompt: ${task_prompt}`,
        `Enriched prompt (what Claude Code receives):`,
        enrichedPrompt.slice(0, 500) + (enrichedPrompt.length > 500 ? "..." : ""),
      ];

      return {
        content: [{ type: "text" as const, text: response.join("\n") }],
      };
    }
  );

  server.tool(
    "list_tasks",
    "List all scheduled Claude Code tasks with their status, schedule, and last run info",
    {
      status: z.enum(["active", "paused", "completed", "failed"]).optional().describe("Filter by task status"),
    },
    async ({ status }) => {
      const tasks = taskStore.list(status);

      if (tasks.length === 0) {
        return {
          content: [{ type: "text" as const, text: status ? `No tasks with status "${status}".` : "No tasks found. Use create_task to schedule one." }],
        };
      }

      const lines = [`Found ${tasks.length} task(s)${status ? ` with status "${status}"` : ""}:`, ""];
      for (const t of tasks) {
        lines.push(`--- ${t.task_name} ---`);
        lines.push(`  ID: ${t.task_id}`);
        lines.push(`  Repo: ${t.github_url}`);
        lines.push(`  Prompt: ${t.task_prompt.slice(0, 100)}...`);
        lines.push(`  Schedule: ${t.schedule_type} ${t.cron_expression || ""}`);
        lines.push(`  Status: ${t.status}`);
        lines.push(`  Next Run: ${t.next_run || "-"}`);
        lines.push(`  Last Run: ${t.last_run || "never"}`);
        lines.push(`  Run Count: ${t.run_count}`);
        lines.push(`  Telegram: ${t.notify_telegram ? "enabled" : "disabled"}`);
        if (t.last_result) {
          lines.push(`  Last Result: ${JSON.stringify(t.last_result)}`);
        }
        lines.push("");
      }

      return { content: [{ type: "text" as const, text: lines.join("\n") }] };
    }
  );

  server.tool(
    "get_task",
    "Get full details of a specific task including its enriched prompt and last result",
    {
      task_id: z.string().describe("The task ID"),
    },
    async ({ task_id }) => {
      const task = taskStore.getById(task_id);
      if (!task) {
        return { content: [{ type: "text" as const, text: `Task not found: ${task_id}. Use list_tasks to see all tasks.` }], isError: true };
      }

      const lines = [
        `Task: ${task.task_name}`,
        `ID: ${task.task_id}`,
        `Status: ${task.status}`,
        ``,
        `GitHub Repo: ${task.github_url}`,
        `Schedule: ${task.schedule_type} ${task.cron_expression || ""}`,
        `Next Run: ${task.next_run || "-"}`,
        `Last Run: ${task.last_run || "never"}`,
        `Run Count: ${task.run_count}`,
        `Telegram: ${task.notify_telegram ? "enabled" : "disabled"}`,
        `Created: ${task.created_at}`,
        `Updated: ${task.updated_at}`,
        ``,
        `Full Task Prompt:`,
        task.task_prompt,
        ``,
        `Last Result: ${task.last_result ? JSON.stringify(task.last_result, null, 2) : "none"}`,
      ];

      return { content: [{ type: "text" as const, text: lines.join("\n") }] };
    }
  );

  server.tool(
    "delete_task",
    "Delete a scheduled task and remove its cron job",
    {
      task_id: z.string().describe("The task ID to delete"),
    },
    async ({ task_id }) => {
      const task = taskStore.getById(task_id);
      unscheduleCron(task_id);
      const deleted = taskStore.delete(task_id);
      if (deleted) {
        return { content: [{ type: "text" as const, text: `Task "${task?.task_name || task_id}" deleted. Cron job removed.` }] };
      }
      return { content: [{ type: "text" as const, text: `Task ${task_id} not found. Use list_tasks to see all tasks.` }], isError: true };
    }
  );

  server.tool(
    "pause_task",
    "Pause an active task (stops cron execution but keeps the task)",
    {
      task_id: z.string().describe("The task ID to pause"),
    },
    async ({ task_id }) => {
      const existing = taskStore.getById(task_id);
      if (!existing) return { content: [{ type: "text" as const, text: `Task ${task_id} not found.` }], isError: true };
      unscheduleCron(task_id);
      taskStore.update(task_id, { status: "paused" });
      return { content: [{ type: "text" as const, text: `Task "${existing.task_name}" (${task_id}) paused. Cron job stopped. Use resume_task to reactivate.` }] };
    }
  );

  server.tool(
    "resume_task",
    "Resume a paused task (restarts cron execution)",
    {
      task_id: z.string().describe("The task ID to resume"),
    },
    async ({ task_id }) => {
      const task = taskStore.update(task_id, { status: "active" });
      if (!task) return { content: [{ type: "text" as const, text: `Task ${task_id} not found.` }], isError: true };
      if (task.cron_expression) scheduleCron(task);
      return { content: [{ type: "text" as const, text: `Task "${task.task_name}" (${task_id}) resumed. Cron job restarted: ${task.cron_expression || "none"}.` }] };
    }
  );

  server.tool(
    "execute_now",
    `Immediately execute a task without waiting for its schedule.

This runs the full pipeline:
1. Clone/pull the GitHub repo
2. Run Claude Code with the task prompt
3. Save execution log
4. Send Telegram notification (if enabled)

Returns detailed step-by-step execution log with output, errors, and duration.`,
    {
      task_id: z.string().describe("The task ID to execute now"),
    },
    async ({ task_id }) => {
      const task = taskStore.getById(task_id);
      if (!task) return { content: [{ type: "text" as const, text: `Task ${task_id} not found. Use list_tasks to see available tasks.` }], isError: true };

      const result = await executeTask(task);

      const lines = [
        `Execution Result for "${result.task_name}":`,
        `Status: ${result.status}`,
        `Duration: ${Math.round(result.durationMs / 1000)}s`,
        ``,
        `--- Execution Steps ---`,
        ...result.steps,
        ``,
      ];

      if (result.output) {
        lines.push(`--- Claude Code Output (first 2000 chars) ---`);
        lines.push(result.output.slice(0, 2000));
      }
      if (result.error) {
        lines.push(`--- Error ---`);
        lines.push(result.error.slice(0, 2000));
      }

      return { content: [{ type: "text" as const, text: lines.join("\n") }] };
    }
  );

  server.tool(
    "get_logs",
    "Get execution logs for a specific task or recent logs across all tasks. Shows status, duration, output, and errors.",
    {
      task_id: z.string().optional().describe("Task ID (omit for recent logs across all tasks)"),
      limit: z.number().optional().describe("Number of log entries (default: 20)"),
    },
    async ({ task_id, limit }) => {
      const logs = task_id
        ? taskStore.getExecutionLogs(task_id, limit)
        : taskStore.getRecentLogs(limit);

      if (logs.length === 0) {
        return { content: [{ type: "text" as const, text: task_id ? `No execution logs for task ${task_id}.` : "No execution logs yet." }] };
      }

      const lines = [`${logs.length} execution log(s)${task_id ? ` for task ${task_id}` : ""}:`, ""];
      for (const log of logs) {
        lines.push(`--- Log ${log.log_id} ---`);
        lines.push(`  Task: ${log.task_id}`);
        lines.push(`  Status: ${log.status}`);
        lines.push(`  Started: ${log.started_at}`);
        lines.push(`  Finished: ${log.finished_at || "running"}`);
        lines.push(`  Duration: ${log.duration_ms ? Math.round(log.duration_ms / 1000) + "s" : "-"}`);
        if (log.output) lines.push(`  Output: ${log.output.slice(0, 300)}${log.output.length > 300 ? "..." : ""}`);
        if (log.error) lines.push(`  Error: ${log.error.slice(0, 300)}${log.error.length > 300 ? "..." : ""}`);
        lines.push("");
      }

      return { content: [{ type: "text" as const, text: lines.join("\n") }] };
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
              version: "2.1.0",
              description: "Time-triggered Claude Code executor for GitHub repositories",
              status: "running",
              activeTasks: activeTasks.length,
              scheduledCronJobs: scheduledIds.length,
              timezone: config.timezone,
              claudeMode: config.claude.mode,
              claudeModel: config.claude.model || "default",
              hasGithubToken: !!config.git.token,
              hasTelegramBot: !!config.telegram.botToken,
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
              text: `The user wants to schedule a Claude Code task. Here is their description:\n\n"${description}"\n\nPlease help them by:\n1. Extracting the GitHub repository URL\n2. Formulating the task prompt for Claude Code\n3. Determining the schedule (one-time or recurring)\n4. Using the create_task tool with the right parameters\n\nIMPORTANT: The task prompt can be short and simple. The system automatically enriches it with available API tokens (GITHUB_TOKEN, TELEGRAM_BOT_TOKEN, etc.) and context. No need for long prompts.\n\nThe create_task tool needs: name, github_url, task_prompt, schedule, notify_telegram`,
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
