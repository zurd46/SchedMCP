import { taskStore, type Task } from "../db/task-store.js";
import { ensureRepo } from "../git/repo-manager.js";
import { runClaudeCode } from "../claude/executor.js";
import { sendTelegram } from "../notifications/telegram.js";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";

export interface ExecutionResult {
  task_id: string;
  task_name: string;
  status: "success" | "failed" | "timeout";
  steps: string[];
  output: string;
  error?: string;
  durationMs: number;
}

export async function executeTask(task: Task): Promise<ExecutionResult> {
  const startedAt = new Date().toISOString();
  const steps: string[] = [];

  steps.push(`[START] Executing task "${task.task_name}" (${task.task_id})`);
  steps.push(`[CONFIG] Repo: ${task.github_url}`);
  steps.push(`[CONFIG] Prompt: ${task.task_prompt.slice(0, 300)}${task.task_prompt.length > 300 ? "..." : ""}`);
  const taskModel = task.model || config.claude.model || "default";
  steps.push(`[CONFIG] Claude CLI: ${config.claude.bin}, Model: ${taskModel}`);
  steps.push(`[CONFIG] Telegram: ${task.notify_telegram ? "enabled" : "disabled"}`);

  logger.info("Executing task", { task_id: task.task_id, github_url: task.github_url, model: taskModel });

  try {
    // Step 1: Clone or pull repo
    steps.push(`[STEP 1/4] Cloning/pulling repository ${task.github_url}...`);
    const projectDir = await ensureRepo(task.github_url);
    steps.push(`[STEP 1/4] Repository ready at ${projectDir}`);

    // Step 2: Run Claude Code
    // Split system context (cacheable) from user prompt (varies).
    // --append-system-prompt content stays identical across runs -> prompt cache hit.
    const systemContext = buildSystemContext(task.github_url);
    steps.push(`[STEP 2/4] Running Claude Code via CLI (model: ${taskModel}, prompt caching: enabled)...`);
    const result = await runClaudeCode({
      projectDir,
      taskPrompt: task.task_prompt,
      systemPrompt: systemContext,
      model: task.model,
    });

    const status = result.exitCode === 0 ? "success" as const : "failed" as const;
    steps.push(`[STEP 2/4] Claude Code finished with exit code ${result.exitCode} in ${Math.round(result.durationMs / 1000)}s`);

    if (result.error) {
      steps.push(`[STEP 2/4] Claude Code stderr: ${result.error.slice(0, 1000)}`);
    }
    if (result.output) {
      steps.push(`[STEP 2/4] Claude Code output (first 1000 chars): ${result.output.slice(0, 1000)}`);
    } else {
      steps.push(`[STEP 2/4] Claude Code returned no output`);
    }

    // Step 3: Log execution
    steps.push(`[STEP 3/4] Saving execution log to database...`);
    taskStore.logExecution({
      task_id: task.task_id,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      duration_ms: result.durationMs,
      status,
      command: `claude "${task.task_prompt.slice(0, 200)}"`,
      output: result.output.slice(0, 50000),
      error: result.error.slice(0, 10000) || null,
    });

    taskStore.update(task.task_id, {
      last_run: new Date().toISOString(),
      run_count: task.run_count + 1,
      last_result: { status, outputPreview: result.output.slice(0, 500) },
      status: task.schedule_type === "once" ? "completed" : task.status,
    });
    steps.push(`[STEP 3/4] Execution log saved. Run count: ${task.run_count + 1}`);

    // Step 4: Telegram notification
    if (task.notify_telegram) {
      steps.push(`[STEP 4/4] Sending Telegram notification...`);
      const emoji = status === "success" ? "✅" : "❌";
      const sent = await sendTelegram(
        `${emoji} *Sched\\_MCP Task: ${escapeMarkdown(task.task_name)}*\n` +
        `Status: ${status}\n` +
        `Repo: ${escapeMarkdown(task.github_url)}\n` +
        `Duration: ${Math.round(result.durationMs / 1000)}s\n` +
        `Output: ${escapeMarkdown(result.output.slice(0, 500))}`
      );
      steps.push(sent ? `[STEP 4/4] Telegram notification sent` : `[STEP 4/4] Telegram notification failed (check bot token/chat ID)`);
    } else {
      steps.push(`[STEP 4/4] Telegram notification skipped (disabled)`);
    }

    steps.push(`[DONE] Task "${task.task_name}" completed with status: ${status} in ${Math.round(result.durationMs / 1000)}s`);

    return {
      task_id: task.task_id,
      task_name: task.task_name,
      status,
      steps,
      output: result.output,
      error: result.error || undefined,
      durationMs: result.durationMs,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    const errorStack = err instanceof Error ? err.stack : undefined;
    const durationMs = Date.now() - new Date(startedAt).getTime();

    steps.push(`[ERROR] Task failed after ${Math.round(durationMs / 1000)}s: ${errorMsg}`);
    if (errorStack) {
      steps.push(`[ERROR] Stack trace: ${errorStack.slice(0, 500)}`);
    }

    taskStore.logExecution({
      task_id: task.task_id,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      duration_ms: durationMs,
      status: "failed",
      command: `claude "${task.task_prompt.slice(0, 200)}"`,
      output: null,
      error: errorMsg,
    });

    taskStore.update(task.task_id, {
      last_run: new Date().toISOString(),
      run_count: task.run_count + 1,
      last_result: { status: "failed", error: errorMsg },
    });
    steps.push(`[ERROR] Execution log saved with status: failed`);

    if (task.notify_telegram) {
      steps.push(`[ERROR] Sending failure Telegram notification...`);
      const sent = await sendTelegram(
        `❌ *Sched\\_MCP Task FAILED: ${escapeMarkdown(task.task_name)}*\n` +
        `Repo: ${escapeMarkdown(task.github_url)}\n` +
        `Error: ${escapeMarkdown(errorMsg.slice(0, 500))}`
      );
      steps.push(sent ? `[ERROR] Failure notification sent` : `[ERROR] Failure notification also failed`);
    }

    steps.push(`[DONE] Task "${task.task_name}" FAILED after ${Math.round(durationMs / 1000)}s`);

    return {
      task_id: task.task_id,
      task_name: task.task_name,
      status: "failed",
      steps,
      output: "",
      error: errorMsg,
      durationMs,
    };
  }
}

/**
 * Build the system context that gets passed via --append-system-prompt.
 * This content is identical across runs of the same repo -> prompt cache hit.
 */
function buildSystemContext(githubUrl: string): string {
  const parts: string[] = [];

  parts.push("SYSTEM CONTEXT (available to you automatically):");

  if (config.git.token) {
    parts.push("- GITHUB_TOKEN is set. Use it for GitHub REST API (curl -H 'Authorization: token $GITHUB_TOKEN' https://api.github.com/...).");
  }
  if (config.telegram.botToken && config.telegram.chatId) {
    parts.push("- TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set. Use them to send Telegram messages.");
  }

  const ghMatch = githubUrl.match(/github\.com[/:]([^/]+)/);
  if (ghMatch) {
    parts.push(`- GitHub user/org: ${ghMatch[1]}`);
  }

  return parts.join("\n");
}

function escapeMarkdown(text: string): string {
  return text.replace(/[_*[\]()~`>#+\-=|{}.!]/g, "\\$&");
}
