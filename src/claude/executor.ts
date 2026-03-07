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

/**
 * Execute a task via Claude Code CLI (`claude --print`).
 */
export async function runClaudeCode(
  projectDir: string,
  taskPrompt: string,
): Promise<ClaudeResult> {
  const startTime = Date.now();

  const claudeBin = config.claude.bin;
  const args = ["--print"];

  if (config.claude.model) {
    args.push("--model", config.claude.model);
  }

  if (config.claude.maxTurns) {
    args.push("--max-turns", String(config.claude.maxTurns));
  }

  if (config.claude.permissionMode) {
    args.push("--permission-mode", config.claude.permissionMode);
  }

  const cmd = `${claudeBin} ${args.join(" ")} ${JSON.stringify(taskPrompt)}`;

  logger.info("Executing Claude Code via CLI", {
    projectDir,
    prompt: taskPrompt.slice(0, 200),
  });

  try {
    const { stdout, stderr } = await execAsync(cmd, {
      cwd: projectDir,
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
    logger.info("Claude Code CLI execution completed", { durationMs, exitCode: 0 });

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
