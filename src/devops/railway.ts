import { executeCommand, type CliResult } from "../cli/executor.js";

export const railwayAdapter = {
  async deploy(service?: string): Promise<CliResult> {
    const svcFlag = service ? ` --service ${service}` : "";
    return executeCommand(`railway up${svcFlag}`);
  },

  async status(): Promise<CliResult> {
    return executeCommand("railway status");
  },

  async logs(service?: string, lines = 100): Promise<CliResult> {
    const svcFlag = service ? ` --service ${service}` : "";
    return executeCommand(`railway logs${svcFlag} --lines ${lines}`);
  },

  async listServices(): Promise<CliResult> {
    return executeCommand("railway service list");
  },

  async variables(service?: string): Promise<CliResult> {
    const svcFlag = service ? ` --service ${service}` : "";
    return executeCommand(`railway variables${svcFlag}`);
  },

  async restart(service?: string): Promise<CliResult> {
    const svcFlag = service ? ` --service ${service}` : "";
    return executeCommand(`railway redeploy${svcFlag}`);
  },

  async runCustom(args: string): Promise<CliResult> {
    return executeCommand(`railway ${args}`);
  },
};
