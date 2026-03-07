/**
 * Natural Language Schedule Parser
 * Converts human-readable scheduling instructions to cron expressions.
 */

interface ParseResult {
  schedule_type: "cron" | "once";
  cron_expression?: string;
  next_run?: string;
  description: string;
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, sonntag: 0, so: 0,
  monday: 1, mon: 1, montag: 1, mo: 1,
  tuesday: 2, tue: 2, dienstag: 2, di: 2,
  wednesday: 3, wed: 3, mittwoch: 3, mi: 3,
  thursday: 4, thu: 4, donnerstag: 4, do: 4,
  friday: 5, fri: 5, freitag: 5, fr: 5,
  saturday: 6, sat: 6, samstag: 6, sa: 6,
};

function extractTime(input: string): { hour: number; minute: number } | null {
  const match = input.match(/(\d{1,2})[:\.](\d{2})/);
  if (match) {
    return { hour: parseInt(match[1], 10), minute: parseInt(match[2], 10) };
  }
  const hourMatch = input.match(/at\s+(\d{1,2})\s*(am|pm)?/i);
  if (hourMatch) {
    let hour = parseInt(hourMatch[1], 10);
    if (hourMatch[2]?.toLowerCase() === "pm" && hour < 12) hour += 12;
    if (hourMatch[2]?.toLowerCase() === "am" && hour === 12) hour = 0;
    return { hour, minute: 0 };
  }
  return null;
}

export function parseSchedule(input: string): ParseResult {
  const lower = input.toLowerCase().trim();

  // Direct cron expression
  if (/^cron:\s*/.test(lower)) {
    const expr = input.replace(/^cron:\s*/i, "").trim();
    return { schedule_type: "cron", cron_expression: expr, description: `Cron: ${expr}` };
  }

  // ISO timestamp
  const isoMatch = lower.match(/\d{4}-\d{2}-\d{2}t\d{2}:\d{2}/);
  if (isoMatch) {
    return { schedule_type: "once", next_run: new Date(isoMatch[0]).toISOString(), description: `Once at ${isoMatch[0]}` };
  }

  const time = extractTime(lower);
  const h = time?.hour ?? 9;
  const m = time?.minute ?? 0;

  // Every X minutes/hours
  const intervalMatch = lower.match(/every\s+(\d+)\s+(minute|hour|min|hr|stunde|minuten?)/);
  if (intervalMatch) {
    const val = parseInt(intervalMatch[1], 10);
    const unit = intervalMatch[2];
    if (unit.startsWith("min") || unit.startsWith("minuten")) {
      return { schedule_type: "cron", cron_expression: `*/${val} * * * *`, description: `Every ${val} minutes` };
    }
    return { schedule_type: "cron", cron_expression: `0 */${val} * * *`, description: `Every ${val} hours` };
  }

  // Daily / Täglich
  if (/\b(daily|every\s*day|täglich|jeden\s*tag)\b/.test(lower)) {
    return { schedule_type: "cron", cron_expression: `${m} ${h} * * *`, description: `Daily at ${h}:${String(m).padStart(2, "0")}` };
  }

  // Hourly / Stündlich
  if (/\b(hourly|every\s*hour|stündlich|jede\s*stunde)\b/.test(lower)) {
    return { schedule_type: "cron", cron_expression: `${m} * * * *`, description: `Hourly at :${String(m).padStart(2, "0")}` };
  }

  // Weekdays / Werktags
  if (/\b(weekdays?|werktags|montag\s*bis\s*freitag)\b/.test(lower)) {
    return { schedule_type: "cron", cron_expression: `${m} ${h} * * 1-5`, description: `Weekdays at ${h}:${String(m).padStart(2, "0")}` };
  }

  // Monthly / Monatlich (must be before weekday matching to avoid "mo" match)
  if (/\b(monthly|every\s*month|monatlich|jeden\s*monat)\b/.test(lower)) {
    return { schedule_type: "cron", cron_expression: `${m} ${h} 1 * *`, description: `Monthly on 1st at ${h}:${String(m).padStart(2, "0")}` };
  }

  // Weekly / Wöchentlich
  if (/\b(weekly|every\s*week|wöchentlich|jede\s*woche)\b/.test(lower)) {
    return { schedule_type: "cron", cron_expression: `${m} ${h} * * 1`, description: `Weekly on Monday at ${h}:${String(m).padStart(2, "0")}` };
  }

  // Weekday patterns (every monday, jeden montag, etc.) - use word boundary regex
  for (const [name, day] of Object.entries(WEEKDAYS)) {
    const regex = new RegExp(`\\b${name}\\b`);
    if (regex.test(lower)) {
      return {
        schedule_type: "cron",
        cron_expression: `${m} ${h} * * ${day}`,
        description: `Every ${name} at ${h}:${String(m).padStart(2, "0")}`,
      };
    }
  }

  // Fallback: treat as one-time if we can parse any date-like info
  if (time) {
    const now = new Date();
    const target = new Date(now);
    target.setHours(h, m, 0, 0);
    if (target <= now) target.setDate(target.getDate() + 1);
    return { schedule_type: "once", next_run: target.toISOString(), description: `Once at ${h}:${String(m).padStart(2, "0")}` };
  }

  // Cannot parse - default to a cron placeholder
  return { schedule_type: "cron", cron_expression: `0 9 * * *`, description: `Default: daily at 09:00 (could not parse: ${input})` };
}
