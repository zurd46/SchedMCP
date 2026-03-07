import { exec } from "child_process";
import { promisify } from "util";
import Anthropic from "@anthropic-ai/sdk";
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
 * Execute a task via Claude.
 * - "sdk": Uses @anthropic-ai/sdk Messages API with tool_use (bash, file ops)
 * - "cli": Uses `claude --print` shell command (for local usage with Claude CLI installed)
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

// ── SDK Mode (Anthropic Messages API with tool use) ─────────────────

const BASH_TOOL: Anthropic.Tool = {
  name: "bash",
  description: "Execute a bash command and return stdout/stderr. Use for git, curl, npm, etc.",
  input_schema: {
    type: "object" as const,
    properties: {
      command: { type: "string", description: "The bash command to execute" },
    },
    required: ["command"],
  },
};

async function executeBash(command: string, cwd: string): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execAsync(command, {
      cwd,
      timeout: 120_000,
      maxBuffer: 1024 * 1024 * 10,
      env: {
        ...process.env,
        GITHUB_TOKEN: config.git.token,
        TELEGRAM_BOT_TOKEN: config.telegram.botToken,
        TELEGRAM_CHAT_ID: config.telegram.chatId,
        ANTHROPIC_API_KEY: config.claude.apiKey,
      },
    });
    return { stdout, stderr, exitCode: 0 };
  } catch (err: any) {
    return {
      stdout: err.stdout || "",
      stderr: err.stderr || err.message,
      exitCode: err.code ?? 1,
    };
  }
}

async function runWithSdk(
  projectDir: string,
  taskPrompt: string,
): Promise<ClaudeResult> {
  const startTime = Date.now();

  logger.info("Executing via Anthropic API with tool use", {
    projectDir,
    prompt: taskPrompt.slice(0, 200),
    model: config.claude.model || "claude-sonnet-4-6",
  });

  try {
    const client = new Anthropic({ apiKey: config.claude.apiKey });

    const systemPrompt = [
      `You are an autonomous coding agent executing a scheduled task.`,
      `Working directory: ${projectDir}`,
      `You have a bash tool to execute commands. Use it to accomplish the task.`,
      `Available environment variables: GITHUB_TOKEN, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID.`,
      `Execute the task completely and autonomously. Do not ask questions.`,
      `When done, provide a summary of what you did.`,
    ].join("\n");

    const messages: Anthropic.MessageParam[] = [
      { role: "user", content: taskPrompt },
    ];

    const outputParts: string[] = [];
    const maxTurns = config.claude.maxTurns || 20;
    let turns = 0;

    while (turns < maxTurns) {
      turns++;

      const response = await client.messages.create({
        model: config.claude.model || "claude-sonnet-4-6",
        max_tokens: 8192,
        system: systemPrompt,
        tools: [BASH_TOOL],
        messages,
      });

      // Collect text blocks
      for (const block of response.content) {
        if (block.type === "text") {
          outputParts.push(block.text);
          logger.info("Claude text response", { turn: turns, text: block.text.slice(0, 200) });
        }
      }

      // Check for tool use
      const toolUseBlocks = response.content.filter((b) => b.type === "tool_use");

      if (toolUseBlocks.length === 0 || response.stop_reason === "end_turn") {
        // No more tool calls, done
        break;
      }

      // Execute tool calls
      const toolResults: Anthropic.MessageParam = {
        role: "user",
        content: [],
      };

      for (const toolBlock of toolUseBlocks) {
        if (toolBlock.type !== "tool_use") continue;

        const input = toolBlock.input as { command: string };
        logger.info("Executing bash command", { turn: turns, command: input.command.slice(0, 200) });

        const result = await executeBash(input.command, projectDir);
        const output = [result.stdout, result.stderr].filter(Boolean).join("\n").slice(0, 20000);

        outputParts.push(`$ ${input.command}\n${output}`);

        (toolResults.content as Anthropic.ToolResultBlockParam[]).push({
          type: "tool_result",
          tool_use_id: toolBlock.id,
          content: output || "(no output)",
        });
      }

      // Add assistant response + tool results to conversation
      messages.push({ role: "assistant", content: response.content });
      messages.push(toolResults);
    }

    const output = outputParts.join("\n\n");
    const durationMs = Date.now() - startTime;

    logger.info("Anthropic API execution completed", { durationMs, turns, outputLength: output.length });

    return { exitCode: 0, output, error: "", durationMs };
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    const error = err.message || String(err);

    logger.error("Anthropic API execution failed", { durationMs, error: error.slice(0, 500) });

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
