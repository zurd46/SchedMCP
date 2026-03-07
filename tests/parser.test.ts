import { describe, it, expect } from "vitest";
import { parseSchedule } from "../src/scheduler/parser.js";

describe("Schedule Parser", () => {
  describe("cron expressions", () => {
    it("should parse direct cron expression", () => {
      const result = parseSchedule("cron: 0 9 * * 1");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("0 9 * * 1");
    });

    it("should parse cron with different spacing", () => {
      const result = parseSchedule("cron:  */5 * * * *");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("*/5 * * * *");
    });
  });

  describe("ISO timestamps", () => {
    it("should parse ISO timestamp", () => {
      const result = parseSchedule("2026-04-12T14:00");
      expect(result.schedule_type).toBe("once");
      expect(result.next_run).toBeDefined();
    });
  });

  describe("natural language - daily", () => {
    it("should parse 'daily 07:30'", () => {
      const result = parseSchedule("daily 07:30");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("30 7 * * *");
    });

    it("should parse 'every day at 09:00'", () => {
      const result = parseSchedule("every day at 09:00");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("0 9 * * *");
    });

    it("should parse German 'täglich 08:00'", () => {
      const result = parseSchedule("täglich 08:00");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("0 8 * * *");
    });
  });

  describe("natural language - weekdays", () => {
    it("should parse 'every monday 09:00'", () => {
      const result = parseSchedule("every monday 09:00");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("0 9 * * 1");
    });

    it("should parse 'every friday at 17:00'", () => {
      const result = parseSchedule("every friday at 17:00");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("0 17 * * 5");
    });

    it("should parse German 'jeden montag 09:00'", () => {
      const result = parseSchedule("jeden montag 09:00");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("0 9 * * 1");
    });

    it("should parse German 'jeden freitag 18:00'", () => {
      const result = parseSchedule("jeden freitag 18:00");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("0 18 * * 5");
    });
  });

  describe("natural language - intervals", () => {
    it("should parse 'every 5 minutes'", () => {
      const result = parseSchedule("every 5 minutes");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("*/5 * * * *");
    });

    it("should parse 'every 2 hours'", () => {
      const result = parseSchedule("every 2 hours");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("0 */2 * * *");
    });
  });

  describe("natural language - other patterns", () => {
    it("should parse 'hourly'", () => {
      const result = parseSchedule("hourly");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toMatch(/^\d+ \* \* \* \*$/);
    });

    it("should parse 'weekly'", () => {
      const result = parseSchedule("weekly 10:00");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("0 10 * * 1");
    });

    it("should parse 'monthly'", () => {
      const result = parseSchedule("monthly 06:00");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("0 6 1 * *");
    });

    it("should parse 'weekdays 09:00'", () => {
      const result = parseSchedule("weekdays 09:00");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("0 9 * * 1-5");
    });
  });

  describe("fallback", () => {
    it("should provide default for unparseable input", () => {
      const result = parseSchedule("some random text without time");
      expect(result.schedule_type).toBe("cron");
      expect(result.cron_expression).toBe("0 9 * * *");
      expect(result.description).toContain("could not parse");
    });
  });
});
