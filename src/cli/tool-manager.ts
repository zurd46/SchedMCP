import { exec } from "child_process";
import { logger } from "../utils/logger.js";

interface ToolCheckResult {
  name: string;
  installed: boolean;
  version?: string;
  path?: string;
}

interface ToolSearchResult {
  name: string;
  source: "npm" | "brew" | "apt" | "pip" | "unknown";
  description?: string;
  installCommand: string;
}

interface InstallResult {
  name: string;
  success: boolean;
  output: string;
  error?: string;
  installCommand: string;
}

function execAsync(command: string, timeoutMs = 15000): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve) => {
    exec(command, { timeout: timeoutMs }, (error, stdout, stderr) => {
      resolve({
        stdout: stdout?.toString() || "",
        stderr: stderr?.toString() || "",
        exitCode: error ? (typeof error.code === "number" ? error.code : 1) : 0,
      });
    });
  });
}

export const toolManager = {
  async checkTool(name: string): Promise<ToolCheckResult> {
    // Try `which` to find the tool
    const whichResult = await execAsync(`which ${name}`);
    if (whichResult.exitCode === 0) {
      const toolPath = whichResult.stdout.trim();
      // Try to get version
      const versionResult = await execAsync(`${name} --version 2>/dev/null || ${name} -v 2>/dev/null || ${name} version 2>/dev/null`);
      return {
        name,
        installed: true,
        version: versionResult.stdout.trim().split("\n")[0] || undefined,
        path: toolPath,
      };
    }
    return { name, installed: false };
  },

  async checkMultipleTools(names: string[]): Promise<ToolCheckResult[]> {
    return Promise.all(names.map((n) => this.checkTool(n)));
  },

  async searchTool(query: string): Promise<ToolSearchResult[]> {
    const results: ToolSearchResult[] = [];

    // Search npm
    const npmResult = await execAsync(`npm search ${query} --json --long 2>/dev/null | head -c 5000`);
    if (npmResult.exitCode === 0 && npmResult.stdout.trim()) {
      try {
        const packages = JSON.parse(npmResult.stdout);
        if (Array.isArray(packages)) {
          for (const pkg of packages.slice(0, 5)) {
            results.push({
              name: pkg.name,
              source: "npm",
              description: pkg.description,
              installCommand: `npm install -g ${pkg.name}`,
            });
          }
        }
      } catch { /* ignore parse errors */ }
    }

    // Search brew (macOS)
    const brewResult = await execAsync(`brew search ${query} 2>/dev/null`);
    if (brewResult.exitCode === 0 && brewResult.stdout.trim()) {
      const formulae = brewResult.stdout.trim().split("\n")
        .filter((l) => l && !l.startsWith("==>"))
        .slice(0, 5);
      for (const formula of formulae) {
        const name = formula.trim();
        if (name) {
          results.push({
            name,
            source: "brew",
            installCommand: `brew install ${name}`,
          });
        }
      }
    }

    // Search pip
    const pipResult = await execAsync(`pip3 search ${query} 2>/dev/null || pip search ${query} 2>/dev/null`);
    if (pipResult.exitCode === 0 && pipResult.stdout.trim()) {
      const lines = pipResult.stdout.trim().split("\n").slice(0, 5);
      for (const line of lines) {
        const match = line.match(/^(\S+)\s+\(.*?\)\s*-\s*(.*)/);
        if (match) {
          results.push({
            name: match[1],
            source: "pip",
            description: match[2],
            installCommand: `pip3 install ${match[1]}`,
          });
        }
      }
    }

    return results;
  },

  async installTool(name: string, method?: "npm" | "brew" | "pip"): Promise<InstallResult> {
    let installCommand: string;

    if (method) {
      switch (method) {
        case "npm":
          installCommand = `npm install -g ${name}`;
          break;
        case "brew":
          installCommand = `brew install ${name}`;
          break;
        case "pip":
          installCommand = `pip3 install ${name}`;
          break;
      }
    } else {
      // Auto-detect best install method
      installCommand = await this.detectInstallMethod(name);
    }

    logger.info("Installing tool", { name, installCommand });
    const result = await execAsync(installCommand, 120000); // 2min timeout for installs

    const success = result.exitCode === 0;
    if (success) {
      logger.info("Tool installed successfully", { name });
    } else {
      logger.error("Tool installation failed", { name, error: result.stderr });
    }

    return {
      name,
      success,
      output: result.stdout,
      error: result.stderr || undefined,
      installCommand,
    };
  },

  async detectInstallMethod(name: string): Promise<string> {
    // Check if it's an npm package
    const npmCheck = await execAsync(`npm view ${name} name 2>/dev/null`);
    if (npmCheck.exitCode === 0) return `npm install -g ${name}`;

    // Check if it's a brew formula (macOS)
    const brewCheck = await execAsync(`brew info ${name} 2>/dev/null`);
    if (brewCheck.exitCode === 0 && !brewCheck.stderr.includes("No formulae")) return `brew install ${name}`;

    // Default to npm
    return `npm install -g ${name}`;
  },

  async ensureToolAvailable(name: string): Promise<{ available: boolean; installed: boolean; error?: string }> {
    const check = await this.checkTool(name);
    if (check.installed) {
      return { available: true, installed: false };
    }

    logger.info("Tool not found, attempting auto-install", { name });
    const installResult = await this.installTool(name);

    if (installResult.success) {
      return { available: true, installed: true };
    }

    return { available: false, installed: false, error: installResult.error };
  },
};
