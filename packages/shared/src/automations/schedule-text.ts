/**
 * `/schedule` text (COW-02): read a schedule written in plain English at the start
 * of the text, such as "every weekday at 9 summarise new issues", and split it into
 * a 5-field cron expression and the task's prompt.
 *
 * Understood (case-insensitive, an optional leading "every"/"each"/"on"):
 * - a cron expression: `0 9 * * 1-5 summarise new issues`
 * - `every minute`, `every 15 minutes`, `hourly` / `every hour`, `every 2 hours`
 * - days: `daily` / `every day`, `weekdays` / `every weekday`, `weekends`,
 *   `monday`, `mon and wed`, `tue, thu`, `monthly` / `every month on the 1st`
 * - times: `at 9`, `at 9am`, `at 9:30 pm`, `at 21:00`, `at noon`, `at midnight`,
 *   `every morning` (9:00), `every evening` (18:00); a time may also come before the
 *   days (`at 9pm every day`, `at 9 on weekdays`)
 *
 * A day without a time runs at 9:00. Pure, so the renderer can use it.
 */

export interface ParsedScheduleText {
  /** 5-field cron expression. */
  cron: string;
  /** The text after the schedule: what the task should do (may be empty). */
  prompt: string;
  /** The part of the text that was read as the schedule. */
  scheduleText: string;
}

const DAY_NUMBERS: Record<string, number> = {
  sun: 0, sunday: 0, sundays: 0,
  mon: 1, monday: 1, mondays: 1,
  tue: 2, tues: 2, tuesday: 2, tuesdays: 2,
  wed: 3, wednesday: 3, wednesdays: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, thursdays: 4,
  fri: 5, friday: 5, fridays: 5,
  sat: 6, saturday: 6, saturdays: 6,
};

const DAY_WORD = Object.keys(DAY_NUMBERS).sort((a, b) => b.length - a.length).join('|');
const CRON_FIELD = String.raw`[\d*/,\-?LW#A-Za-z]+`;

interface Time { hour: number; minute: number }

/** `9`, `9am`, `9:30 pm`, `21:00`, `noon`, `midnight` → hour and minute. */
function parseTime(text: string): Time | null {
  const word = text.trim().toLowerCase();
  if (word === 'noon' || word === 'midday') return { hour: 12, minute: 0 };
  if (word === 'midnight') return { hour: 0, minute: 0 };
  const match = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/.exec(word);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.replace(/\./g, '');
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'pm' && hour !== 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
  } else if (hour > 23) {
    return null;
  }
  return { hour, minute };
}

const TIME_PATTERN = String.raw`(?:noon|midday|midnight|\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?)`;

/** What remains after the schedule, without a joining word ("to", ",", ":", "-"). */
function cleanPrompt(rest: string): string {
  return rest.replace(/^\s*(?:[,:;–—-]\s*)*(?:(?:to|and)\s+)?/i, '').trim();
}

function result(cron: string, text: string, consumed: number): ParsedScheduleText {
  return { cron, prompt: cleanPrompt(text.slice(consumed)), scheduleText: text.slice(0, consumed).trim() };
}

/**
 * Read the schedule at the start of `text`. Null when the text does not start
 * with a schedule this function understands.
 */
export function parseScheduleText(input: string): ParsedScheduleText | null {
  const text = input.trim();
  if (!text) return null;

  // A cron expression typed as is.
  const cronMatch = new RegExp(String.raw`^(${CRON_FIELD}(?:\s+${CRON_FIELD}){4})(?=\s|$)`).exec(text);
  if (cronMatch && /^[\d*]/.test(cronMatch[1]!) && /[\d*]/.test(cronMatch[1]!.split(/\s+/)[1]!)) {
    return result(cronMatch[1]!.replace(/\s+/g, ' '), text, cronMatch[0].length);
  }

  const lead = String.raw`^(?:(?:every|each|on)\s+)?`;

  // Intervals: every minute / every N minutes / hourly / every N hours.
  let m = new RegExp(String.raw`^(?:every|each)\s+minute\b`, 'i').exec(text);
  if (m) return result('* * * * *', text, m[0].length);
  m = new RegExp(String.raw`^(?:every|each)\s+(\d{1,2})\s*(?:minutes|mins|min|m)\b`, 'i').exec(text);
  if (m) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 59) return result(n === 1 ? '* * * * *' : `*/${n} * * * *`, text, m[0].length);
    return null;
  }
  m = new RegExp(String.raw`^(?:hourly|(?:every|each)\s+hour)\b`, 'i').exec(text);
  if (m) return result('0 * * * *', text, m[0].length);
  m = new RegExp(String.raw`^(?:every|each)\s+(\d{1,2})\s*(?:hours|hrs|hr|h)\b`, 'i').exec(text);
  if (m) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 23) return result(n === 1 ? '0 * * * *' : `0 */${n} * * *`, text, m[0].length);
    return null;
  }

  // Days, then an optional time.
  let days: string | null = null;
  let dayOfMonth = '*';
  let defaultTime: Time = { hour: 9, minute: 0 };
  let consumed = 0;

  const dayPatterns: Array<[RegExp, (match: RegExpExecArray) => void]> = [
    [new RegExp(`${lead}(?:weekdays?|work\\s*days?|business\\s+days?)\\b`, 'i'), () => { days = '1-5'; }],
    [new RegExp(`${lead}(?:weekends?)\\b`, 'i'), () => { days = '0,6'; }],
    [new RegExp(String.raw`^(?:daily|(?:every|each)\s+day)\b`, 'i'), () => { days = '*'; }],
    [new RegExp(String.raw`^(?:every|each)\s+morning\b`, 'i'), () => { days = '*'; }],
    [new RegExp(String.raw`^(?:every|each)\s+(?:evening|night)\b`, 'i'), () => { days = '*'; defaultTime = { hour: 18, minute: 0 }; }],
    [new RegExp(String.raw`^(?:monthly|(?:every|each)\s+month)(?:\s+on\s+the\s+(\d{1,2})(?:st|nd|rd|th)?)?\b`, 'i'), (match) => {
      days = '*';
      const day = match[1] ? Number(match[1]) : 1;
      dayOfMonth = String(day >= 1 && day <= 31 ? day : 1);
    }],
    [new RegExp(`${lead}((?:${DAY_WORD})(?:\\s*(?:,|and|&)\\s*(?:${DAY_WORD}))*)\\b`, 'i'), (match) => {
      const numbers = [...new Set(match[1]!.toLowerCase().split(/\s*(?:,|and|&)\s*/).map(d => DAY_NUMBERS[d]!))].sort((a, b) => a - b);
      days = numbers.join(',');
    }],
  ];
  /** Reads the days at the start of `part`; returns how many characters they took (0 = none). */
  const readDays = (part: string): number => {
    for (const [pattern, apply] of dayPatterns) {
      const match = pattern.exec(part);
      if (match) {
        apply(match);
        if (/morning/i.test(match[0])) defaultTime = { hour: 9, minute: 0 };
        return match[0].length;
      }
    }
    return 0;
  };
  consumed = readDays(text);

  // "at 9" alone (no day) means every day.
  const timeMatch = new RegExp(String.raw`^\s*(?:in\s+the\s+(morning|evening)\s+)?(?:at\s+)(${TIME_PATTERN})(?=[\s,.;:]|$)`, 'i').exec(text.slice(consumed));
  let time = defaultTime;
  if (timeMatch) {
    const parsed = parseTime(timeMatch[2]!);
    if (!parsed) return null;
    time = parsed;
    consumed += timeMatch[0].length;
    if (days === null) {
      // The time can come first: "at 9pm every day", "at 9 on weekdays".
      const rest = text.slice(consumed);
      const gap = rest.length - rest.trimStart().length;
      const taken = readDays(rest.trimStart());
      if (taken > 0) consumed += gap + taken;
      else days = '*';
    }
  }
  if (days === null) return null;
  return result(`${time.minute} ${time.hour} ${dayOfMonth} * ${days}`, text, consumed);
}

/** The schedule the new-task form starts with when the text names none: weekdays at 9:00. */
export const DEFAULT_SCHEDULE_CRON = '0 9 * * 1-5';

/** What `/schedule` fills the new scheduled task form with. */
export interface ScheduleDraft {
  name: string;
  prompt: string;
  cron: string;
  /** True when the text after `/schedule` started with a schedule `parseScheduleText` read. */
  scheduleFromText: boolean;
}

/**
 * Fill the new scheduled task form from `/schedule <args>` and the conversation it was
 * typed in (COW-02): the schedule and prompt come from the text when it has them; a
 * missing prompt is the conversation's latest request (its last user message that is not
 * a `/` command), named after the conversation.
 */
export function buildScheduleDraft(
  args: string,
  conversation: { title?: string; userMessages?: readonly string[] } = {},
): ScheduleDraft {
  const text = args.trim();
  const parsed = parseScheduleText(text);
  const typedPrompt = parsed ? parsed.prompt : text;
  const lastRequest = [...(conversation.userMessages ?? [])]
    .reverse()
    .map(m => m.trim())
    .find(m => m.length > 0 && !m.startsWith('/'));
  const fromConversation = !typedPrompt && !!lastRequest;
  return {
    name: fromConversation ? (conversation.title?.trim() ?? '') : '',
    prompt: typedPrompt || lastRequest || '',
    cron: parsed?.cron ?? DEFAULT_SCHEDULE_CRON,
    scheduleFromText: !!parsed,
  };
}
