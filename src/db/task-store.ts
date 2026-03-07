import { db } from "./pool.js";
import { randomUUID } from "crypto";
import { logger } from "../utils/logger.js";

export interface Task {
  task_id: string;
  task_name: string;
  schedule_type: "cron" | "once";
  cron_expression: string | null;
  github_url: string;
  task_prompt: string;
  model: string | null;
  notify_telegram: boolean;
  created_at: string;
  updated_at: string;
  last_run: string | null;
  next_run: string | null;
  status: "active" | "paused" | "completed" | "failed";
  run_count: number;
  last_result: Record<string, unknown> | null;
}

export interface ExecutionLog {
  log_id: string;
  task_id: string;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  status: "running" | "success" | "failed" | "timeout";
  command: string | null;
  output: string | null;
  error: string | null;
}

export interface CreateTaskInput {
  task_name: string;
  schedule_type: "cron" | "once";
  cron_expression?: string;
  github_url: string;
  task_prompt: string;
  model?: string;
  notify_telegram?: boolean;
  next_run?: string;
}

function parseTask(row: Record<string, unknown>): Task {
  return {
    ...row,
    notify_telegram: row.notify_telegram === 1 || row.notify_telegram === true,
    last_result: row.last_result ? (typeof row.last_result === "string" ? JSON.parse(row.last_result as string) : row.last_result) : null,
  } as Task;
}

let _stmts: ReturnType<typeof initStmts> | null = null;

function initStmts() {
  return {
    insert: db.prepare(`
      INSERT INTO tasks (task_id, task_name, schedule_type, cron_expression, github_url, task_prompt, model, notify_telegram, next_run)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    getById: db.prepare("SELECT * FROM tasks WHERE task_id = ?"),
    listAll: db.prepare("SELECT * FROM tasks ORDER BY created_at DESC"),
    listByStatus: db.prepare("SELECT * FROM tasks WHERE status = ? ORDER BY created_at DESC"),
    delete: db.prepare("DELETE FROM tasks WHERE task_id = ?"),
    activeCron: db.prepare("SELECT * FROM tasks WHERE status = 'active' AND schedule_type = 'cron' AND cron_expression IS NOT NULL"),
    dueOnce: db.prepare("SELECT * FROM tasks WHERE status = 'active' AND schedule_type = 'once' AND next_run <= datetime('now')"),
    insertLog: db.prepare(`
      INSERT INTO execution_logs (log_id, task_id, started_at, finished_at, duration_ms, status, command, output, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    logsByTask: db.prepare("SELECT * FROM execution_logs WHERE task_id = ? ORDER BY started_at DESC LIMIT ?"),
    recentLogs: db.prepare("SELECT * FROM execution_logs ORDER BY started_at DESC LIMIT ?"),
  };
}

function stmts() {
  if (!_stmts) _stmts = initStmts();
  return _stmts;
}

export const taskStore = {
  create(input: CreateTaskInput): Task {
    const id = randomUUID();
    stmts().insert.run(
      id,
      input.task_name,
      input.schedule_type,
      input.cron_expression || null,
      input.github_url,
      input.task_prompt,
      input.model || null,
      input.notify_telegram ? 1 : 0,
      input.next_run || null
    );
    logger.info("Task created", { task_id: id });
    return parseTask(stmts().getById.get(id) as Record<string, unknown>);
  },

  getById(taskId: string): Task | null {
    const row = stmts().getById.get(taskId) as Record<string, unknown> | undefined;
    return row ? parseTask(row) : null;
  },

  list(status?: string): Task[] {
    const rows = status
      ? (stmts().listByStatus.all(status) as Record<string, unknown>[])
      : (stmts().listAll.all() as Record<string, unknown>[]);
    return rows.map(parseTask);
  },

  update(taskId: string, fields: Partial<Pick<Task, "status" | "last_run" | "next_run" | "run_count" | "last_result">>): Task | null {
    const setClauses: string[] = ["updated_at = datetime('now')"];
    const values: unknown[] = [];

    for (const [key, value] of Object.entries(fields)) {
      setClauses.push(`${key} = ?`);
      values.push(key === "last_result" ? JSON.stringify(value) : value);
    }

    values.push(taskId);
    db.prepare(`UPDATE tasks SET ${setClauses.join(", ")} WHERE task_id = ?`).run(...values);
    return this.getById(taskId);
  },

  delete(taskId: string): boolean {
    const result = stmts().delete.run(taskId);
    logger.info("Task deleted", { task_id: taskId });
    return result.changes > 0;
  },

  getActiveCronTasks(): Task[] {
    return (stmts().activeCron.all() as Record<string, unknown>[]).map(parseTask);
  },

  getDueOnceTasks(): Task[] {
    return (stmts().dueOnce.all() as Record<string, unknown>[]).map(parseTask);
  },

  logExecution(log: Omit<ExecutionLog, "log_id">): ExecutionLog {
    const id = randomUUID();
    stmts().insertLog.run(id, log.task_id, log.started_at, log.finished_at, log.duration_ms, log.status, log.command, log.output, log.error);
    return { log_id: id, ...log };
  },

  getExecutionLogs(taskId: string, limit = 20): ExecutionLog[] {
    return stmts().logsByTask.all(taskId, limit) as ExecutionLog[];
  },

  getRecentLogs(limit = 50): ExecutionLog[] {
    return stmts().recentLogs.all(limit) as ExecutionLog[];
  },
};
