import { exec } from "child_process";
import { promisify } from "util";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";

const execAsync = promisify(exec);

export interface ClaudeResult {
  exitCode: number;
  output: string;
  error: string;
  durationMs: number;
}

export interface ClaudeExecOptions {
  projectDir: string;
  taskPrompt: string;
  systemPrompt?: string;
  model?: string | null;
}

/**
 * Execute a task via Claude Code CLI (`claude --print`).
 *
 * Prompt caching: The system context is passed via `--append-system-prompt`
 * which gets cached by the API across repeated runs (same prefix = cache hit).
 * The user task prompt is passed as the main argument and varies per execution.
 */
export async function runClaudeCode(opts: ClaudeExecOptions): Promise<ClaudeResult> {
  const startTime = Date.now();

  const claudeBin = config.claude.bin;
  const args = ["--print"];

  // Per-task model overrides global config
  const model = opts.model || config.claude.model;
  if (model) {
    args.push("--model", model);
  }

  if (config.claude.maxTurns) {
    args.push("--max-turns", String(config.claude.maxTurns));
  }

  if (config.claude.permissionMode) {
    args.push("--permission-mode", config.claude.permissionMode);
  }

  // System context via --append-system-prompt for prompt caching.
  // This prefix stays identical across runs of the same task,
  // so the API can cache it and only process the varying user prompt.
  if (opts.systemPrompt) {
    args.push("--append-system-prompt", JSON.stringify(opts.systemPrompt));
  }

  const cmd = `${claudeBin} ${args.join(" ")} ${JSON.stringify(opts.taskPrompt)}`;

  logger.info("Executing Claude Code via CLI", {
    projectDir: opts.projectDir,
    model: model || "default",
    prompt: opts.taskPrompt.slice(0, 200),
    hasSystemPrompt: !!opts.systemPrompt,
  });

  try {
    const { stdout, stderr } = await execAsync(cmd, {
      cwd: opts.projectDir,
      timeout: config.claude.timeoutMs,
      maxBuffer: 1024 * 1024 * 50,
      env: {
        ...process.env,
        ...(config.claude.apiKey ? { ANTHROPIC_API_KEY: config.claude.apiKey } : {}),
        ...(config.git.token ? { GITHUB_TOKEN: config.git.token } : {}),
        ...(config.telegram.botToken ? { TELEGRAM_BOT_TOKEN: config.telegram.botToken } : {}),
        ...(config.telegram.chatId ? { TELEGRAM_CHAT_ID: config.telegram.chatId } : {}),
      },
    });

    const durationMs = Date.now() - startTime;
    logger.info("Claude Code CLI execution completed", { durationMs, exitCode: 0, model: model || "default" });

    return { exitCode: 0, output: stdout, error: stderr, durationMs };
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    const exitCode = err.code ?? 1;
    const output = err.stdout ?? "";
    const error = err.stderr ?? err.message;

    logger.error("Claude Code CLI execution failed", { durationMs, exitCode, error: String(error).slice(0, 500) });

    return { exitCode, output, error, durationMs };
  }
}
