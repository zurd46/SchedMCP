import { exec } from "child_process";
import { promisify } from "util";
import path from "path";
import fs from "fs";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";

const execAsync = promisify(exec);

const REPOS_DIR = config.git.reposDir;

function repoSlug(url: string): string {
  // Extract owner/repo from GitHub URL
  const match = url.match(/github\.com[/:]([^/]+)\/([^/.]+)/);
  if (!match) throw new Error(`Invalid GitHub URL: ${url}`);
  return `${match[1]}--${match[2]}`;
}

export async function ensureRepo(githubUrl: string): Promise<string> {
  const slug = repoSlug(githubUrl);
  const repoPath = path.join(REPOS_DIR, slug);

  // Ensure repos directory exists
  if (!fs.existsSync(REPOS_DIR)) {
    fs.mkdirSync(REPOS_DIR, { recursive: true });
  }

  if (fs.existsSync(path.join(repoPath, ".git"))) {
    // Pull latest changes
    logger.info("Pulling latest changes", { repo: slug });
    try {
      await execAsync("git pull --ff-only", { cwd: repoPath, timeout: 60_000 });
    } catch (err) {
      logger.warn("Git pull failed, attempting fresh clone", { repo: slug, error: String(err) });
      fs.rmSync(repoPath, { recursive: true, force: true });
      await cloneRepo(githubUrl, repoPath);
    }
  } else {
    await cloneRepo(githubUrl, repoPath);
  }

  return repoPath;
}

async function cloneRepo(url: string, dest: string): Promise<void> {
  logger.info("Cloning repository", { url, dest });

  // Convert HTTPS URL to SSH if GIT_SSH_KEY is configured, or use token auth
  let cloneUrl = url;
  if (config.git.token) {
    // Use token-based auth for private repos
    cloneUrl = url.replace("https://github.com/", `https://${config.git.token}@github.com/`);
  }

  await execAsync(`git clone --depth 1 ${cloneUrl} ${dest}`, { timeout: 120_000 });
  logger.info("Repository cloned", { dest });
}
