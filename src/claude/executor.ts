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
 * Execute a task via Claude Code CLI in headless mode (--print).
 * Each invocation creates a fresh chat session against the given project directory.
 */
export async function runClaudeCode(
  projectDir: string,
  taskPrompt: string,
): Promise<ClaudeResult> {
  const startTime = Date.now();

  // Build the claude command
  // --print runs headless (no interactive UI), outputs result to stdout
  const claudeBin = config.claude.bin;
  const args = ["--print"];

  // Add model if configured
  if (config.claude.model) {
    args.push("--model", config.claude.model);
  }

  // Add max turns if configured
  if (config.claude.maxTurns) {
    args.push("--max-turns", String(config.claude.maxTurns));
  }

  const cmd = `${claudeBin} ${args.join(" ")} ${JSON.stringify(taskPrompt)}`;

  logger.info("Executing Claude Code", {
    projectDir,
    prompt: taskPrompt.slice(0, 200),
  });

  try {
    const { stdout, stderr } = await execAsync(cmd, {
      cwd: projectDir,
      timeout: config.claude.timeoutMs,
      maxBuffer: 1024 * 1024 * 50, // 50MB - Claude can produce a lot of output
      env: {
        ...process.env,
        // Ensure Claude Code picks up the right API key
        ...(config.claude.apiKey ? { ANTHROPIC_API_KEY: config.claude.apiKey } : {}),
      },
    });

    const durationMs = Date.now() - startTime;
    logger.info("Claude Code execution completed", { durationMs, exitCode: 0 });

    return { exitCode: 0, output: stdout, error: stderr, durationMs };
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    const exitCode = err.code ?? 1;
    const output = err.stdout ?? "";
    const error = err.stderr ?? err.message;

    logger.error("Claude Code execution failed", { durationMs, exitCode, error: String(error).slice(0, 500) });

    return { exitCode, output, error, durationMs };
  }
}
