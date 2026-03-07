import { db } from "./pool.js";

const migration = `
CREATE TABLE IF NOT EXISTS tasks (
  task_id         TEXT PRIMARY KEY,
  task_name       TEXT NOT NULL,
  schedule_type   TEXT NOT NULL CHECK (schedule_type IN ('cron', 'once', 'natural')),
  cron_expression TEXT,
  tool_type       TEXT NOT NULL,
  command         TEXT NOT NULL,
  payload         TEXT DEFAULT '{}',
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

CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_next_run ON tasks(next_run);
CREATE INDEX IF NOT EXISTS idx_execution_logs_task_id ON execution_logs(task_id);
CREATE INDEX IF NOT EXISTS idx_execution_logs_started_at ON execution_logs(started_at);
`;

function migrate() {
  console.log("Running database migration...");
  db.exec(migration);
  console.log("Migration completed successfully.");
}

migrate();
