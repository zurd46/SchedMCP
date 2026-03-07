import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import Database, { type Database as DatabaseType } from "better-sqlite3";
import { randomUUID } from "crypto";

let db: DatabaseType;

interface TaskRow {
  task_id: string;
  task_name: string;
  schedule_type: string;
  cron_expression: string | null;
  github_url: string;
  task_prompt: string;
  created_at: string;
  updated_at: string;
  last_run: string | null;
  next_run: string | null;
  status: string;
  run_count: number;
  last_result: string | null;
}

beforeAll(() => {
  db = new Database(":memory:");
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      task_id         TEXT PRIMARY KEY,
      task_name       TEXT NOT NULL,
      schedule_type   TEXT NOT NULL CHECK (schedule_type IN ('cron', 'once')),
      cron_expression TEXT,
      github_url      TEXT NOT NULL,
      task_prompt     TEXT NOT NULL,
      model           TEXT,
      notify_telegram INTEGER DEFAULT 0,
      created_at      TEXT DEFAULT (datetime('now')),
      updated_at      TEXT DEFAULT (datetime('now')),
      last_run        TEXT,
      next_run        TEXT,
      status          TEXT DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'failed')),
      run_count       INTEGER DEFAULT 0,
      last_result     TEXT
    );

    CREATE TABLE IF NOT EXISTS execution_logs (
      log_id       TEXT PRIMARY KEY,
      task_id      TEXT REFERENCES tasks(task_id) ON DELETE CASCADE,
      started_at   TEXT DEFAULT (datetime('now')),
      finished_at  TEXT,
      duration_ms  INTEGER,
      status       TEXT CHECK (status IN ('running', 'success', 'failed', 'timeout')),
      command      TEXT,
      output       TEXT,
      error        TEXT
    );
  `);
});

afterAll(() => {
  db.close();
});

beforeEach(() => {
  db.exec("DELETE FROM execution_logs");
  db.exec("DELETE FROM tasks");
});

describe("Task Store (SQLite)", () => {
  describe("create task", () => {
    it("should create a task and return it", () => {
      const id = randomUUID();
      db.prepare(`
        INSERT INTO tasks (task_id, task_name, schedule_type, cron_expression, github_url, task_prompt)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, "Test Task", "cron", "0 9 * * 1", "https://github.com/owner/repo", "Fix the tests");

      const task = db.prepare("SELECT * FROM tasks WHERE task_id = ?").get(id) as TaskRow;
      expect(task).toBeDefined();
      expect(task.task_name).toBe("Test Task");
      expect(task.schedule_type).toBe("cron");
      expect(task.cron_expression).toBe("0 9 * * 1");
      expect(task.github_url).toBe("https://github.com/owner/repo");
      expect(task.task_prompt).toBe("Fix the tests");
      expect(task.status).toBe("active");
      expect(task.run_count).toBe(0);
    });

    it("should reject invalid schedule_type", () => {
      const id = randomUUID();
      expect(() => {
        db.prepare(`
          INSERT INTO tasks (task_id, task_name, schedule_type, github_url, task_prompt)
          VALUES (?, ?, ?, ?, ?)
        `).run(id, "Bad Task", "invalid", "https://github.com/o/r", "test");
      }).toThrow();
    });

    it("should reject invalid status", () => {
      const id = randomUUID();
      db.prepare(`
        INSERT INTO tasks (task_id, task_name, schedule_type, github_url, task_prompt)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, "Test", "cron", "https://github.com/o/r", "test");

      expect(() => {
        db.prepare("UPDATE tasks SET status = ? WHERE task_id = ?").run("invalid_status", id);
      }).toThrow();
    });
  });

  describe("list tasks", () => {
    it("should list all tasks", () => {
      for (let i = 0; i < 3; i++) {
        db.prepare(`
          INSERT INTO tasks (task_id, task_name, schedule_type, github_url, task_prompt)
          VALUES (?, ?, ?, ?, ?)
        `).run(randomUUID(), `Task ${i}`, "cron", "https://github.com/o/r", "test");
      }

      const tasks = db.prepare("SELECT * FROM tasks").all();
      expect(tasks).toHaveLength(3);
    });

    it("should filter by status", () => {
      db.prepare(`INSERT INTO tasks (task_id, task_name, schedule_type, github_url, task_prompt, status) VALUES (?, ?, ?, ?, ?, ?)`).run(randomUUID(), "Active", "cron", "https://github.com/o/r", "test", "active");
      db.prepare(`INSERT INTO tasks (task_id, task_name, schedule_type, github_url, task_prompt, status) VALUES (?, ?, ?, ?, ?, ?)`).run(randomUUID(), "Paused", "cron", "https://github.com/o/r", "test", "paused");

      const active = db.prepare("SELECT * FROM tasks WHERE status = ?").all("active");
      expect(active).toHaveLength(1);

      const paused = db.prepare("SELECT * FROM tasks WHERE status = ?").all("paused");
      expect(paused).toHaveLength(1);
    });
  });

  describe("update task", () => {
    it("should update task status", () => {
      const id = randomUUID();
      db.prepare(`INSERT INTO tasks (task_id, task_name, schedule_type, github_url, task_prompt) VALUES (?, ?, ?, ?, ?)`).run(id, "Test", "cron", "https://github.com/o/r", "test");

      db.prepare("UPDATE tasks SET status = ? WHERE task_id = ?").run("paused", id);
      const task = db.prepare("SELECT * FROM tasks WHERE task_id = ?").get(id) as TaskRow;
      expect(task.status).toBe("paused");
    });

    it("should update run_count and last_run", () => {
      const id = randomUUID();
      db.prepare(`INSERT INTO tasks (task_id, task_name, schedule_type, github_url, task_prompt) VALUES (?, ?, ?, ?, ?)`).run(id, "Test", "cron", "https://github.com/o/r", "test");

      const now = new Date().toISOString();
      db.prepare("UPDATE tasks SET run_count = run_count + 1, last_run = ? WHERE task_id = ?").run(now, id);

      const task = db.prepare("SELECT * FROM tasks WHERE task_id = ?").get(id) as TaskRow;
      expect(task.run_count).toBe(1);
      expect(task.last_run).toBe(now);
    });
  });

  describe("delete task", () => {
    it("should delete a task", () => {
      const id = randomUUID();
      db.prepare(`INSERT INTO tasks (task_id, task_name, schedule_type, github_url, task_prompt) VALUES (?, ?, ?, ?, ?)`).run(id, "Test", "cron", "https://github.com/o/r", "test");

      const result = db.prepare("DELETE FROM tasks WHERE task_id = ?").run(id);
      expect(result.changes).toBe(1);

      const task = db.prepare("SELECT * FROM tasks WHERE task_id = ?").get(id);
      expect(task).toBeUndefined();
    });

    it("should cascade delete execution logs", () => {
      const taskId = randomUUID();
      const logId = randomUUID();

      db.prepare(`INSERT INTO tasks (task_id, task_name, schedule_type, github_url, task_prompt) VALUES (?, ?, ?, ?, ?)`).run(taskId, "Test", "cron", "https://github.com/o/r", "test");
      db.prepare(`INSERT INTO execution_logs (log_id, task_id, status, command) VALUES (?, ?, ?, ?)`).run(logId, taskId, "success", "claude --print");

      db.prepare("DELETE FROM tasks WHERE task_id = ?").run(taskId);

      const log = db.prepare("SELECT * FROM execution_logs WHERE task_id = ?").get(taskId);
      expect(log).toBeUndefined();
    });
  });

  describe("execution logs", () => {
    it("should insert and retrieve execution logs", () => {
      const taskId = randomUUID();
      db.prepare(`INSERT INTO tasks (task_id, task_name, schedule_type, github_url, task_prompt) VALUES (?, ?, ?, ?, ?)`).run(taskId, "Test", "cron", "https://github.com/o/r", "test");

      for (let i = 0; i < 3; i++) {
        db.prepare(`
          INSERT INTO execution_logs (log_id, task_id, status, command, output, duration_ms)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(randomUUID(), taskId, "success", "claude --print", "output", 100 + i);
      }

      const logs = db.prepare("SELECT * FROM execution_logs WHERE task_id = ? ORDER BY started_at DESC").all(taskId);
      expect(logs).toHaveLength(3);
    });
  });

  describe("active cron tasks query", () => {
    it("should only return active cron tasks with expressions", () => {
      db.prepare(`INSERT INTO tasks (task_id, task_name, schedule_type, cron_expression, github_url, task_prompt, status) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), "Active Cron", "cron", "0 9 * * *", "https://github.com/o/r", "test", "active");
      db.prepare(`INSERT INTO tasks (task_id, task_name, schedule_type, github_url, task_prompt, status) VALUES (?, ?, ?, ?, ?, ?)`).run(randomUUID(), "Once Task", "once", "https://github.com/o/r", "test", "active");
      db.prepare(`INSERT INTO tasks (task_id, task_name, schedule_type, cron_expression, github_url, task_prompt, status) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), "Paused Cron", "cron", "0 10 * * *", "https://github.com/o/r", "test", "paused");

      const activeCron = db.prepare("SELECT * FROM tasks WHERE status = 'active' AND schedule_type = 'cron' AND cron_expression IS NOT NULL").all();
      expect(activeCron).toHaveLength(1);
      expect((activeCron[0] as TaskRow).task_name).toBe("Active Cron");
    });
  });
});
