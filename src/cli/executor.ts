import { exec, spawn } from "child_process";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

function validateCommand(command: string): void {
  const binary = command.trim().split(/\s+/)[0];
  // Strip path prefix to get binary name
  const baseName = binary.split("/").pop() || binary;

  if (!config.cli.whitelist.includes(baseName)) {
    throw new Error(
      `Command "${baseName}" is not in the whitelist. Allowed: ${config.cli.whitelist.join(", ")}`
    );
  }

  // Block dangerous patterns
  const dangerous = [
    /rm\s+-rf\s+\//,
    /:\(\)\{\s*:\|:\s*&\s*\};:/,  // fork bomb
    />\s*\/dev\/sd/,
    /mkfs\./,
    /dd\s+if=/,
  ];
  for (const pattern of dangerous) {
    if (pattern.test(command)) {
      throw new Error("Command blocked: contains dangerous pattern");
    }
  }
}

export async function executeCommand(command: string): Promise<CliResult> {
  validateCommand(command);

  const startTime = Date.now();

  return new Promise((resolve) => {
    const child = exec(command, {
      timeout: config.cli.timeoutMs,
      maxBuffer: 1024 * 1024 * 10, // 10MB
      env: { ...process.env },
    }, (error, stdout, stderr) => {
      const durationMs = Date.now() - startTime;
      const timedOut = error?.killed === true;
      const exitCode = error?.code
        ? (typeof error.code === "number" ? error.code : 1)
        : 0;

      logger.info("CLI execution completed", {
        command: command.slice(0, 200),
        exitCode,
        durationMs,
        timedOut,
      });

      resolve({
        exitCode: exitCode as number,
        stdout: stdout.toString(),
        stderr: stderr.toString(),
        timedOut,
        durationMs,
      });
    });
  });
}

export async function executeCommandStreaming(
  command: string,
  onData: (chunk: string) => void
): Promise<CliResult> {
  validateCommand(command);

  const startTime = Date.now();
  const args = command.split(/\s+/);
  const bin = args.shift()!;

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const child = spawn(bin, args, {
      timeout: config.cli.timeoutMs,
      env: { ...process.env },
      shell: true,
    });

    child.stdout.on("data", (data: Buffer) => {
      const chunk = data.toString();
      stdout += chunk;
      onData(chunk);
    });

    child.stderr.on("data", (data: Buffer) => {
      stderr += data.toString();
    });

    child.on("close", (code) => {
      const durationMs = Date.now() - startTime;
      resolve({
        exitCode: code ?? 1,
        stdout,
        stderr,
        timedOut,
        durationMs,
      });
    });

    child.on("error", (err) => {
      const durationMs = Date.now() - startTime;
      resolve({
        exitCode: 1,
        stdout,
        stderr: err.message,
        timedOut: false,
        durationMs,
      });
    });

    // Timeout handler
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, config.cli.timeoutMs);

    child.on("close", () => clearTimeout(timer));
  });
}
