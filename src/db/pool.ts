import Database, { type Database as DatabaseType } from "better-sqlite3";
import { config } from "../config.js";

const dbPath = config.database.path;
export const db: DatabaseType = new Database(dbPath);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
