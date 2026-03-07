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
 * Execute a task via Claude Code.
 * Supports two modes:
 * - "sdk": Uses @anthropic-ai/claude-agent-sdk programmatically (recommended for remote/server)
 * - "cli": Uses `claude --print` shell command (for local usage)
 */
export async function runClaudeCode(
  projectDir: string,
  taskPrompt: string,
): Promise<ClaudeResult> {
  if (config.claude.mode === "sdk") {
    return runWithSdk(projectDir, taskPrompt);
  }
  return runWithCli(projectDir, taskPrompt);
}

// ── SDK Mode ──────────────────────────────────────────────────────────

async function runWithSdk(
  projectDir: string,
  taskPrompt: string,
): Promise<ClaudeResult> {
  const startTime = Date.now();

  logger.info("Executing Claude Code via SDK", {
    projectDir,
    prompt: taskPrompt.slice(0, 200),
    mode: "sdk",
  });

  try {
    const { query } = await import("@anthropic-ai/claude-agent-sdk");

    const options: Record<string, unknown> = {
      cwd: projectDir,
      permissionMode: config.claude.permissionMode,
      allowDangerouslySkipPermissions: config.claude.permissionMode === "bypassPermissions",
    };

    if (config.claude.model) {
      options.model = config.claude.model;
    }

    if (config.claude.maxTurns) {
      options.maxTurns = config.claude.maxTurns;
    }

    // Collect all output from the SDK conversation
    const outputParts: string[] = [];
    let lastResultText = "";

    const conversation = query({
      prompt: taskPrompt,
      options: options as any,
    });

    for await (const message of conversation) {
      if (message.type === "assistant") {
        // Collect assistant text messages
        for (const block of (message as any).content || []) {
          if (block.type === "text") {
            outputParts.push(block.text);
          }
        }
      } else if (message.type === "result") {
        // Final result
        lastResultText = (message as any).text || (message as any).result || "";
        if (lastResultText) outputParts.push(lastResultText);
      }
    }

    const output = outputParts.join("\n");
    const durationMs = Date.now() - startTime;

    logger.info("Claude Code SDK execution completed", { durationMs, outputLength: output.length });

    return { exitCode: 0, output, error: "", durationMs };
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    const error = err.message || String(err);

    logger.error("Claude Code SDK execution failed", { durationMs, error: error.slice(0, 500) });

    return { exitCode: 1, output: "", error, durationMs };
  }
}

// ── CLI Mode ──────────────────────────────────────────────────────────

async function runWithCli(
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

  const cmd = `${claudeBin} ${args.join(" ")} ${JSON.stringify(taskPrompt)}`;

  logger.info("Executing Claude Code via CLI", {
    projectDir,
    prompt: taskPrompt.slice(0, 200),
    mode: "cli",
  });

  try {
    const { stdout, stderr } = await execAsync(cmd, {
      cwd: projectDir,
      timeout: config.claude.timeoutMs,
      maxBuffer: 1024 * 1024 * 50,
      env: {
        ...process.env,
        ...(config.claude.apiKey ? { ANTHROPIC_API_KEY: config.claude.apiKey } : {}),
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
