import { Cron } from "croner";
import { config } from "../config.js";
import { taskStore, type Task } from "../db/task-store.js";
import { executeTask } from "../orchestrator/orchestrator.js";
import { logger } from "../utils/logger.js";

const cronJobs = new Map<string, Cron>();

let redisAvailable = false;
let queue: any = null;
let worker: any = null;

async function initRedis() {
  if (!config.redis.url) {
    logger.info("No REDIS_URL configured, using cron-only mode");
    return;
  }

  try {
    const { Queue, Worker } = await import("bullmq");

    queue = new Queue("sched-mcp-tasks", { connection: { url: config.redis.url } });

    worker = new Worker(
      "sched-mcp-tasks",
      async (job: any) => {
        const task = taskStore.getById(job.data.task_id);
        if (!task || task.status !== "active") {
          logger.warn("Skipping inactive/missing task", { task_id: job.data.task_id });
          return;
        }
        return executeTask(task);
      },
      { connection: { url: config.redis.url }, concurrency: 5 }
    );

    worker.on("failed", (job: any, err: Error) => {
      logger.error("Worker job failed", { jobId: job?.id, error: err.message });
    });

    // Test connection by waiting briefly
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Redis connection timeout")), 3000);
      worker.on("ready", () => { clearTimeout(timeout); resolve(); });
      worker.on("error", (err: Error) => { clearTimeout(timeout); reject(err); });
    });

    redisAvailable = true;
    logger.info("BullMQ worker started with Redis");
  } catch (err) {
    // Clean up failed connections silently
    try { if (worker) { await worker.close(); worker = null; } } catch {}
    try { if (queue) { await queue.close(); queue = null; } } catch {}
    redisAvailable = false;
    logger.info("Redis not available, using cron-only mode (direct execution)");
  }
}

export async function startScheduler() {
  logger.info("Starting scheduler engine");

  await initRedis();

  // Load and schedule all active cron tasks
  await loadCronTasks();

  // Poll for due one-time tasks every 30 seconds
  setInterval(async () => {
    try {
      const dueTasks = taskStore.getDueOnceTasks();
      for (const task of dueTasks) {
        logger.info("Executing due one-time task", { task_id: task.task_id });
        await executeTask(task);
      }
    } catch (err) {
      logger.error("Error polling due tasks", { error: err instanceof Error ? err.message : String(err) });
    }
  }, 30_000);

  logger.info("Scheduler engine started");
}

export async function loadCronTasks() {
  const tasks = taskStore.getActiveCronTasks();
  for (const task of tasks) {
    scheduleCron(task);
  }
  logger.info("Loaded cron tasks", { count: tasks.length });
}

export function scheduleCron(task: Task) {
  unscheduleCron(task.task_id);

  if (!task.cron_expression) return;

  try {
    const job = new Cron(task.cron_expression, { name: task.task_id, timezone: config.timezone }, async () => {
      logger.info("Cron triggered", { task_id: task.task_id });

      if (redisAvailable && queue) {
        try {
          await queue.add("execute", { task_id: task.task_id });
          return;
        } catch {
          // Fall through to direct execution
        }
      }

      const current = taskStore.getById(task.task_id);
      if (current && current.status === "active") {
        await executeTask(current);
      }
    });

    cronJobs.set(task.task_id, job);

    const nextRun = job.nextRun();
    if (nextRun) {
      taskStore.update(task.task_id, { next_run: nextRun.toISOString() });
    }

    logger.info("Cron scheduled", { task_id: task.task_id, cron: task.cron_expression });
  } catch (err) {
    logger.error("Failed to schedule cron", {
      task_id: task.task_id,
      cron: task.cron_expression,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function unscheduleCron(taskId: string) {
  const existing = cronJobs.get(taskId);
  if (existing) {
    existing.stop();
    cronJobs.delete(taskId);
    logger.info("Cron unscheduled", { task_id: taskId });
  }
}

export async function stopScheduler() {
  for (const [, job] of cronJobs) {
    job.stop();
  }
  cronJobs.clear();

  if (worker) {
    await worker.close();
    worker = null;
  }
  if (queue) {
    await queue.close();
    queue = null;
  }

  logger.info("Scheduler engine stopped");
}

export function getScheduledTaskIds(): string[] {
  return Array.from(cronJobs.keys());
}
