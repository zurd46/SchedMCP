import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { taskStore } from "../db/task-store.js";
import { parseSchedule } from "../scheduler/parser.js";
import { scheduleCron, unscheduleCron, getScheduledTaskIds } from "../scheduler/engine.js";
import { executeCommand } from "../cli/executor.js";
import { executeTask } from "../orchestrator/orchestrator.js";
import { githubAdapter } from "../devops/github.js";
import { vercelAdapter } from "../devops/vercel.js";
import { railwayAdapter } from "../devops/railway.js";
import { toolManager } from "../cli/tool-manager.js";
import { logger } from "../utils/logger.js";

export function createMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: "Sched_MCP",
      version: "1.0.0",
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

  // --- Scheduling Tools ---

  server.tool(
    "create_schedule",
    "Create a new scheduled task from natural language or cron expression",
    {
      name: z.string().describe("Name for the scheduled task"),
      schedule: z.string().describe("Schedule expression (natural language, cron, or ISO timestamp). Examples: 'every monday 09:00', 'daily 07:30', 'cron: 0 9 * * 1', '2026-04-12T14:00'"),
      tool_type: z.string().describe("Tool type to execute: cli, github_cli, deploy_vercel, deploy_railway, vercel_cli, railway_cli, bash, shell"),
      command: z.string().describe("The command or action to execute"),
      payload: z.string().optional().describe("Additional JSON payload for the task (as JSON string)"),
    },
    async ({ name, schedule, tool_type, command, payload }) => {
      const parsed = parseSchedule(schedule);
      const parsedPayload = payload ? JSON.parse(payload) : {};
      const task = taskStore.create({
        task_name: name,
        schedule_type: parsed.schedule_type,
        cron_expression: parsed.cron_expression,
        tool_type,
        command,
        payload: parsedPayload,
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
    "list_schedules",
    "List all scheduled tasks, optionally filtered by status",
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
                schedule_type: t.schedule_type,
                cron_expression: t.cron_expression,
                tool_type: t.tool_type,
                command: t.command,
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
    "get_schedule",
    "Get details of a specific scheduled task by ID",
    {
      task_id: z.string().describe("The task ID to retrieve"),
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
    "delete_schedule",
    "Delete a scheduled task by ID",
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
            text: deleted ? `Task ${task_id} deleted successfully.` : `Task ${task_id} not found.`,
          },
        ],
      };
    }
  );

  server.tool(
    "pause_schedule",
    "Pause an active scheduled task",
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
    "resume_schedule",
    "Resume a paused scheduled task",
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
    "Immediately execute a scheduled task (without waiting for its schedule)",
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

  // --- CLI Tools ---

  server.tool(
    "run_cli",
    "Execute a CLI command directly (subject to whitelist security)",
    {
      command: z.string().describe("The CLI command to execute"),
    },
    async ({ command }) => {
      const result = await executeCommand(command);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              exitCode: result.exitCode,
              stdout: result.stdout,
              stderr: result.stderr,
              timedOut: result.timedOut,
              durationMs: result.durationMs,
            }, null, 2),
          },
        ],
        isError: result.exitCode !== 0,
      };
    }
  );

  // --- GitHub Tools ---

  server.tool(
    "github_commits",
    "Fetch recent commits from a GitHub repository",
    {
      repo: z.string().describe("Repository in owner/name format (e.g., 'zurd46/EVAAgent')"),
      limit: z.number().optional().describe("Number of commits to fetch (default: 10)"),
    },
    async ({ repo, limit }) => {
      const result = await githubAdapter.getCommits(repo, limit);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  server.tool(
    "github_repos",
    "List GitHub repositories",
    {
      owner: z.string().optional().describe("GitHub owner/org to list repos for"),
    },
    async ({ owner }) => {
      const result = await githubAdapter.listRepos(owner);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  server.tool(
    "github_prs",
    "List pull requests for a repository",
    {
      repo: z.string().describe("Repository in owner/name format"),
      state: z.enum(["open", "closed", "all"]).optional().describe("PR state filter"),
    },
    async ({ repo, state }) => {
      const result = await githubAdapter.listPRs(repo, state);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  server.tool(
    "github_issues",
    "List issues for a repository",
    {
      repo: z.string().describe("Repository in owner/name format"),
      state: z.enum(["open", "closed", "all"]).optional().describe("Issue state filter"),
    },
    async ({ repo, state }) => {
      const result = await githubAdapter.listIssues(repo, state);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  server.tool(
    "github_create_issue",
    "Create a new GitHub issue",
    {
      repo: z.string().describe("Repository in owner/name format"),
      title: z.string().describe("Issue title"),
      body: z.string().optional().describe("Issue body/description"),
    },
    async ({ repo, title, body }) => {
      const result = await githubAdapter.createIssue(repo, title, body);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  server.tool(
    "github_workflow_trigger",
    "Trigger a GitHub Actions workflow",
    {
      repo: z.string().describe("Repository in owner/name format"),
      workflow: z.string().describe("Workflow filename or ID"),
      ref: z.string().optional().describe("Git ref (branch/tag, default: main)"),
    },
    async ({ repo, workflow, ref }) => {
      const result = await githubAdapter.triggerWorkflow(repo, workflow, ref);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  server.tool(
    "github_custom",
    "Run any GitHub CLI command",
    {
      args: z.string().describe("Arguments to pass to gh (e.g., 'repo view owner/repo')"),
    },
    async ({ args }) => {
      const result = await githubAdapter.runCustom(args);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  // --- Vercel Tools ---

  server.tool(
    "deploy_vercel",
    "Deploy a project to Vercel",
    {
      project: z.string().optional().describe("Project directory path"),
      prod: z.boolean().optional().describe("Deploy to production (default: false)"),
    },
    async ({ project, prod }) => {
      const result = await vercelAdapter.deploy(project, prod);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  server.tool(
    "vercel_deployments",
    "List Vercel deployments",
    {
      project: z.string().optional().describe("Project name"),
    },
    async ({ project }) => {
      const result = await vercelAdapter.listDeployments(project);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  server.tool(
    "vercel_custom",
    "Run any Vercel CLI command",
    {
      args: z.string().describe("Arguments to pass to vercel CLI"),
    },
    async ({ args }) => {
      const result = await vercelAdapter.runCustom(args);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  // --- Railway Tools ---

  server.tool(
    "deploy_railway",
    "Deploy a service to Railway",
    {
      service: z.string().optional().describe("Service name"),
    },
    async ({ service }) => {
      const result = await railwayAdapter.deploy(service);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  server.tool(
    "railway_logs",
    "View Railway service logs",
    {
      service: z.string().optional().describe("Service name"),
      lines: z.number().optional().describe("Number of log lines (default: 100)"),
    },
    async ({ service, lines }) => {
      const result = await railwayAdapter.logs(service, lines);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  server.tool(
    "railway_restart",
    "Restart a Railway service",
    {
      service: z.string().optional().describe("Service name"),
    },
    async ({ service }) => {
      const result = await railwayAdapter.restart(service);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  server.tool(
    "railway_custom",
    "Run any Railway CLI command",
    {
      args: z.string().describe("Arguments to pass to railway CLI"),
    },
    async ({ args }) => {
      const result = await railwayAdapter.runCustom(args);
      return {
        content: [{ type: "text" as const, text: result.stdout || result.stderr }],
        isError: result.exitCode !== 0,
      };
    }
  );

  // --- Execution Logs Tool ---

  server.tool(
    "get_execution_logs",
    "Get execution logs for a task or recent logs",
    {
      task_id: z.string().optional().describe("Task ID to get logs for (omit for recent logs)"),
      limit: z.number().optional().describe("Number of log entries (default: 20)"),
    },
    async ({ task_id, limit }) => {
      const logs = task_id
        ? taskStore.getExecutionLogs(task_id, limit)
        : taskStore.getRecentLogs(limit);
      return { content: [{ type: "text" as const, text: JSON.stringify(logs, null, 2) }] };
    }
  );

  // --- Tool Management Tools ---

  server.tool(
    "check_tool",
    "Check if a CLI tool is installed and get its version/path",
    {
      name: z.string().describe("Name of the CLI tool to check (e.g., 'gh', 'vercel', 'docker')"),
    },
    async ({ name }) => {
      const result = await toolManager.checkTool(name);
      return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
    }
  );

  server.tool(
    "search_tool",
    "Search for CLI tools in package managers (npm, brew, pip)",
    {
      query: z.string().describe("Search query for the tool (e.g., 'kubernetes cli', 'database migration')"),
    },
    async ({ query }) => {
      const results = await toolManager.searchTool(query);
      if (results.length === 0) {
        return { content: [{ type: "text" as const, text: `No tools found for query: "${query}"` }] };
      }
      return { content: [{ type: "text" as const, text: JSON.stringify(results, null, 2) }] };
    }
  );

  server.tool(
    "install_tool",
    "Install a CLI tool using a package manager (npm, brew, or pip). Auto-detects the best method if not specified.",
    {
      name: z.string().describe("Name of the tool/package to install"),
      method: z.enum(["npm", "brew", "pip"]).optional().describe("Package manager to use (auto-detected if omitted)"),
    },
    async ({ name, method }) => {
      const result = await toolManager.installTool(name, method);
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
        isError: !result.success,
      };
    }
  );

  server.tool(
    "ensure_tool",
    "Check if a tool is available and auto-install it if missing",
    {
      name: z.string().describe("Name of the CLI tool to ensure is available"),
    },
    async ({ name }) => {
      const result = await toolManager.ensureToolAvailable(name);
      let message: string;
      if (result.available && !result.installed) {
        message = `Tool "${name}" is already installed and available.`;
      } else if (result.available && result.installed) {
        message = `Tool "${name}" was not found and has been auto-installed successfully.`;
      } else {
        message = `Tool "${name}" is not available and could not be installed: ${result.error}`;
      }
      return {
        content: [{ type: "text" as const, text: message }],
        isError: !result.available,
      };
    }
  );

  // ============================================================
  // RESOURCES
  // ============================================================

  // Static resource: server info
  server.resource(
    "server-info",
    "sched-mcp://info",
    {
      description: "Sched_MCP Server information and status",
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
              version: "1.0.0",
              status: "running",
              activeTasks: activeTasks.length,
              scheduledCronJobs: scheduledIds.length,
              supportedTools: [
                "github_cli", "vercel_cli", "railway_cli",
                "cli", "bash", "shell",
              ],
              supportedTransports: ["stdio", "streamable-http", "sse"],
            }, null, 2),
          },
        ],
      };
    }
  );

  // Resource template: individual tasks
  server.resource(
    "task",
    new ResourceTemplate("sched-mcp://tasks/{task_id}", { list: undefined }),
    {
      description: "Get details of a scheduled task by ID",
      mimeType: "application/json",
    },
    async (uri, { task_id }) => {
      const task = taskStore.getById(task_id as string);
      if (!task) {
        return {
          contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify({ error: "Task not found" }) }],
        };
      }
      return {
        contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(task, null, 2) }],
      };
    }
  );

  // Static resource: all tasks list
  server.resource(
    "tasks-list",
    "sched-mcp://tasks",
    {
      description: "List of all scheduled tasks",
      mimeType: "application/json",
    },
    async () => {
      const tasks = taskStore.list();
      return {
        contents: [
          {
            uri: "sched-mcp://tasks",
            mimeType: "application/json",
            text: JSON.stringify(tasks, null, 2),
          },
        ],
      };
    }
  );

  // Resource template: execution logs per task
  server.resource(
    "task-logs",
    new ResourceTemplate("sched-mcp://tasks/{task_id}/logs", { list: undefined }),
    {
      description: "Execution logs for a specific task",
      mimeType: "application/json",
    },
    async (uri, { task_id }) => {
      const logs = taskStore.getExecutionLogs(task_id as string);
      return {
        contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(logs, null, 2) }],
      };
    }
  );

  // Static resource: recent execution logs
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
        contents: [
          {
            uri: "sched-mcp://logs/recent",
            mimeType: "application/json",
            text: JSON.stringify(logs, null, 2),
          },
        ],
      };
    }
  );

  // ============================================================
  // PROMPTS
  // ============================================================

  server.prompt(
    "create-schedule-helper",
    "Interactive helper to create a new scheduled task",
    {
      description: z.string().describe("Describe what you want to automate in natural language"),
    },
    async ({ description }) => {
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: `The user wants to create a scheduled automation task. Here is their description:\n\n"${description}"\n\nPlease help them by:\n1. Understanding what they want to schedule\n2. Determining the right schedule (cron, daily, weekly, etc.)\n3. Identifying the tool_type (github_cli, deploy_vercel, deploy_railway, cli, bash)\n4. Constructing the command\n5. Using the create_schedule tool with the right parameters\n\nAvailable tool types: cli, bash, shell, github_cli, github_commits, deploy_vercel, vercel_cli, deploy_railway, railway_cli`,
            },
          },
        ],
      };
    }
  );

  server.prompt(
    "debug-task",
    "Help debug a failing scheduled task",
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
              text: `Please help debug this scheduled task that may be failing.\n\nTask Details:\n${JSON.stringify(task, null, 2)}\n\nRecent Execution Logs:\n${JSON.stringify(logs, null, 2)}\n\nPlease analyze the task configuration and logs to identify:\n1. What might be causing failures\n2. Whether the command is correct\n3. Whether the schedule is correct\n4. Suggestions for fixing the issue`,
            },
          },
        ],
      };
    }
  );

  server.prompt(
    "devops-status",
    "Get an overview of all DevOps automation status",
    {},
    async () => {
      const tasks = taskStore.list();
      const recentLogs = taskStore.getRecentLogs(20);
      const scheduledIds = getScheduledTaskIds();

      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: `Please provide a DevOps status overview based on the following data:\n\nScheduled Tasks (${tasks.length} total):\n${JSON.stringify(tasks.map(t => ({ id: t.task_id, name: t.task_name, status: t.status, tool: t.tool_type, last_run: t.last_run, run_count: t.run_count })), null, 2)}\n\nActive Cron Jobs: ${scheduledIds.length}\n\nRecent Execution Logs:\n${JSON.stringify(recentLogs.slice(0, 10).map(l => ({ task_id: l.task_id, status: l.status, duration_ms: l.duration_ms, started_at: l.started_at })), null, 2)}\n\nPlease summarize:\n1. Overall health of automations\n2. Any failing or problematic tasks\n3. Recommendations for improvement`,
            },
          },
        ],
      };
    }
  );

  server.prompt(
    "schedule-suggestion",
    "Suggest optimal schedules based on task type",
    {
      task_type: z.string().describe("Type of task (e.g., 'deployment', 'monitoring', 'backup', 'reporting')"),
    },
    async ({ task_type }) => {
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: `The user wants to set up a "${task_type}" automation. Please suggest:\n\n1. Optimal scheduling frequency for this type of task\n2. Best time of day/week to run it\n3. Recommended tool_type from: cli, github_cli, deploy_vercel, deploy_railway, vercel_cli, railway_cli\n4. Example commands for common ${task_type} scenarios\n5. A ready-to-use create_schedule call\n\nConsider production safety, off-peak hours, and common DevOps best practices.`,
            },
          },
        ],
      };
    }
  );

  return server;
}
