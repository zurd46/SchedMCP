import { taskStore, type Task } from "../db/task-store.js";
import { executeCommand, type CliResult } from "../cli/executor.js";
import { githubAdapter } from "../devops/github.js";
import { vercelAdapter } from "../devops/vercel.js";
import { railwayAdapter } from "../devops/railway.js";
import { logger } from "../utils/logger.js";

export interface ExecutionResult {
  task_id: string;
  status: "success" | "failed" | "timeout";
  output: string;
  error?: string;
  durationMs: number;
}

async function executeTool(task: Task): Promise<CliResult> {
  const payload = task.payload as Record<string, string>;

  switch (task.tool_type) {
    case "github_cli":
    case "github_commits":
      if (task.command.startsWith("gh ")) {
        return executeCommand(task.command);
      }
      return githubAdapter.runCustom(task.command);

    case "deploy_vercel":
      return vercelAdapter.deploy(payload.project, payload.prod === "true");

    case "deploy_railway":
      return railwayAdapter.deploy(payload.service);

    case "vercel_cli":
      return vercelAdapter.runCustom(task.command);

    case "railway_cli":
      return railwayAdapter.runCustom(task.command);

    case "cli":
    case "bash":
    case "shell":
      return executeCommand(task.command);

    default:
      return executeCommand(task.command);
  }
}

export async function executeTask(task: Task): Promise<ExecutionResult> {
  const startedAt = new Date().toISOString();
  logger.info("Executing task", { task_id: task.task_id, tool_type: task.tool_type, command: task.command });

  try {
    const result = await executeTool(task);

    const status = result.timedOut ? "timeout" as const : (result.exitCode === 0 ? "success" as const : "failed" as const);

    taskStore.logExecution({
      task_id: task.task_id,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      duration_ms: result.durationMs,
      status,
      command: task.command,
      output: result.stdout.slice(0, 50000),
      error: result.stderr.slice(0, 10000) || null,
    });

    taskStore.update(task.task_id, {
      last_run: new Date().toISOString(),
      run_count: task.run_count + 1,
      last_result: { status, exitCode: result.exitCode, outputPreview: result.stdout.slice(0, 500) },
      status: task.schedule_type === "once" ? "completed" : task.status,
    });

    return {
      task_id: task.task_id,
      status,
      output: result.stdout,
      error: result.stderr || undefined,
      durationMs: result.durationMs,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);

    taskStore.logExecution({
      task_id: task.task_id,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      duration_ms: Date.now() - new Date(startedAt).getTime(),
      status: "failed",
      command: task.command,
      output: null,
      error: errorMsg,
    });

    taskStore.update(task.task_id, {
      last_run: new Date().toISOString(),
      run_count: task.run_count + 1,
      last_result: { status: "failed", error: errorMsg },
    });

    return {
      task_id: task.task_id,
      status: "failed",
      output: "",
      error: errorMsg,
      durationMs: Date.now() - new Date(startedAt).getTime(),
    };
  }
}
