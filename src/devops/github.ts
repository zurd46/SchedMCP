import { executeCommand, type CliResult } from "../cli/executor.js";

export const githubAdapter = {
  async getCommits(repo: string, limit = 10): Promise<CliResult> {
    return executeCommand(`gh api repos/${repo}/commits --jq '.[0:${limit}] | .[] | {sha: .sha[0:7], message: .commit.message, author: .commit.author.name, date: .commit.author.date}'`);
  },

  async listRepos(owner?: string): Promise<CliResult> {
    const cmd = owner ? `gh repo list ${owner} --json name,description,updatedAt` : `gh repo list --json name,description,updatedAt`;
    return executeCommand(cmd);
  },

  async repoView(repo: string): Promise<CliResult> {
    return executeCommand(`gh repo view ${repo}`);
  },

  async listPRs(repo: string, state = "open"): Promise<CliResult> {
    return executeCommand(`gh pr list --repo ${repo} --state ${state} --json number,title,author,createdAt`);
  },

  async listIssues(repo: string, state = "open"): Promise<CliResult> {
    return executeCommand(`gh issue list --repo ${repo} --state ${state} --json number,title,author,createdAt`);
  },

  async createIssue(repo: string, title: string, body?: string): Promise<CliResult> {
    const bodyFlag = body ? ` --body "${body.replace(/"/g, '\\"')}"` : "";
    return executeCommand(`gh issue create --repo ${repo} --title "${title.replace(/"/g, '\\"')}"${bodyFlag}`);
  },

  async triggerWorkflow(repo: string, workflow: string, ref = "main"): Promise<CliResult> {
    return executeCommand(`gh workflow run ${workflow} --repo ${repo} --ref ${ref}`);
  },

  async listWorkflowRuns(repo: string): Promise<CliResult> {
    return executeCommand(`gh run list --repo ${repo} --json databaseId,status,conclusion,name,createdAt --limit 10`);
  },

  async runCustom(args: string): Promise<CliResult> {
    return executeCommand(`gh ${args}`);
  },
};
