import { executeCommand, type CliResult } from "../cli/executor.js";

export const vercelAdapter = {
  async deploy(project?: string, prod = false): Promise<CliResult> {
    let cmd = "vercel deploy --yes";
    if (prod) cmd += " --prod";
    if (project) cmd = `cd ${project} && ${cmd}`;
    return executeCommand(cmd);
  },

  async listDeployments(project?: string): Promise<CliResult> {
    const projFlag = project ? ` --scope ${project}` : "";
    return executeCommand(`vercel list${projFlag}`);
  },

  async getProjectInfo(): Promise<CliResult> {
    return executeCommand("vercel project ls");
  },

  async listEnv(project?: string): Promise<CliResult> {
    const projFlag = project ? ` ${project}` : "";
    return executeCommand(`vercel env ls${projFlag}`);
  },

  async promote(deploymentUrl: string): Promise<CliResult> {
    return executeCommand(`vercel promote ${deploymentUrl}`);
  },

  async runCustom(args: string): Promise<CliResult> {
    return executeCommand(`vercel ${args}`);
  },
};
