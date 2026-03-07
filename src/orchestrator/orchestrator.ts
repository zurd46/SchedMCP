import { taskStore, type Task } from "../db/task-store.js";
import { ensureRepo } from "../git/repo-manager.js";
import { runClaudeCode } from "../claude/executor.js";
import { logger } from "../utils/logger.js";

export interface ExecutionResult {
  task_id: string;
  status: "success" | "failed" | "timeout";
  output: string;
  error?: string;
  durationMs: number;
}

export async function executeTask(task: Task): Promise<ExecutionResult> {
  const startedAt = new Date().toISOString();
  logger.info("Executing task", { task_id: task.task_id, github_url: task.github_url });

  try {
    // 1. Clone or pull the repo
    const projectDir = await ensureRepo(task.github_url);

    // 2. Run Claude Code headless against the repo
    const result = await runClaudeCode(projectDir, task.task_prompt);

    const status = result.exitCode === 0 ? "success" as const : "failed" as const;

    taskStore.logExecution({
      task_id: task.task_id,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      duration_ms: result.durationMs,
      status,
      command: `claude --print "${task.task_prompt.slice(0, 200)}"`,
      output: result.output.slice(0, 50000),
      error: result.error.slice(0, 10000) || null,
    });

    taskStore.update(task.task_id, {
      last_run: new Date().toISOString(),
      run_count: task.run_count + 1,
      last_result: { status, outputPreview: result.output.slice(0, 500) },
      status: task.schedule_type === "once" ? "completed" : task.status,
    });

    return {
      task_id: task.task_id,
      status,
      output: result.output,
      error: result.error || undefined,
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
      command: `claude --print "${task.task_prompt.slice(0, 200)}"`,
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
