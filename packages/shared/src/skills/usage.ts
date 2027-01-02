/**
 * Skill usage on this machine (SKL-05, the Coding Agent's skill usage report): how often each
 * skill was used, by day, for Settings → Skills (sort, the "Not used in 30 days" badge, "N uses
 * in N days") and for the skill list's budget, which drops the least used skills' descriptions
 * first.
 *
 * A use is a skill the user mentioned or ran as `/name`, a SKILL.md the agent read, or a call
 * to the Skill tool: once per skill per message. Kept in `<config>/skill-usage.json` by skill
 * slug, with the uses of the last 90 days only.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from '../utils/guarded-fs.ts';
import { dirname, join } from 'path';
import { CONFIG_DIR } from '../config/paths.ts';
import type { SkillUseCount } from './skill-list.ts';

export const SKILL_USAGE_FILE_NAME = 'skill-usage.json';
/** A skill not used in this many days gets the "Not used in 30 days" badge. */
export const SKILL_UNUSED_DAYS = 30;
/** Uses older than this many days are forgotten. */
export const SKILL_USAGE_KEPT_DAYS = 90;

/** One skill's uses: the total kept, the last day used, and the uses of each day. */
export interface StoredSkillUse {
  count: number;
  /** The last local day it was used (YYYY-MM-DD). */
  lastUsed: string;
  /** Uses per local day (YYYY-MM-DD), the last 90 days only. */
  days: Record<string, number>;
}

export type SkillUsage = Record<string, StoredSkillUse>;

interface SkillUsageFile {
  version: 1;
  skills: SkillUsage;
}

/** A date as its local day, YYYY-MM-DD. */
export function localDay(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** The local day `days` days before `day` (YYYY-MM-DD). */
export function dayBefore(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return localDay(new Date(y!, (m ?? 1) - 1, (d ?? 1) - days));
}

export function skillUsagePath(configDir: string = CONFIG_DIR): string {
  return join(configDir, SKILL_USAGE_FILE_NAME);
}

function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** The usage as stored, with anything malformed left out. */
export function readSkillUsage(configDir: string = CONFIG_DIR): SkillUsage {
  const path = skillUsagePath(configDir);
  if (!existsSync(path)) return {};
  try {
    const raw = JSON.parse(readFileSync(path, 'utf-8')) as Partial<SkillUsageFile>;
    const usage: SkillUsage = {};
    for (const [name, entry] of Object.entries(raw.skills ?? {})) {
      if (!entry || typeof entry !== 'object') continue;
      const days: Record<string, number> = {};
      for (const [day, count] of Object.entries(entry.days ?? {})) {
        if (isDay(day) && typeof count === 'number' && count > 0) days[day] = Math.floor(count);
      }
      const dayList = Object.keys(days).sort();
      if (dayList.length === 0) continue;
      usage[name] = {
        count: dayList.reduce((sum, day) => sum + days[day]!, 0),
        lastUsed: dayList[dayList.length - 1]!,
        days,
      };
    }
    return usage;
  } catch {
    return {};
  }
}

function writeSkillUsage(usage: SkillUsage, configDir: string): void {
  const path = skillUsagePath(configDir);
  mkdirSync(dirname(path), { recursive: true });
  const file: SkillUsageFile = { version: 1, skills: usage };
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(file, null, 2), 'utf-8');
  renameSync(temp, path);
}

/** Drop the days older than the kept window, and skills with none left. */
export function pruneSkillUsage(usage: SkillUsage, today: string): SkillUsage {
  const oldest = dayBefore(today, SKILL_USAGE_KEPT_DAYS - 1);
  const pruned: SkillUsage = {};
  for (const [name, entry] of Object.entries(usage)) {
    const days = Object.fromEntries(Object.entries(entry.days).filter(([day]) => day >= oldest));
    const dayList = Object.keys(days).sort();
    if (dayList.length === 0) continue;
    pruned[name] = {
      count: dayList.reduce((sum, day) => sum + days[day]!, 0),
      lastUsed: dayList[dayList.length - 1]!,
      days,
    };
  }
  return pruned;
}

/** Count one use of each skill, today. Never throws: usage is a hint, not a record. */
export function recordSkillUse(names: string | readonly string[], now: Date = new Date(), configDir: string = CONFIG_DIR): void {
  const list = (typeof names === 'string' ? [names] : [...names]).filter(name => name.trim() !== '');
  if (list.length === 0) return;
  try {
    const today = localDay(now);
    const usage = readSkillUsage(configDir);
    for (const name of new Set(list)) {
      const entry = usage[name] ?? { count: 0, lastUsed: today, days: {} };
      entry.days[today] = (entry.days[today] ?? 0) + 1;
      usage[name] = entry;
    }
    writeSkillUsage(pruneSkillUsage(usage, today), configDir);
  } catch {
    // A usage count that could not be saved changes nothing else
  }
}

/** The counts the skill list's budget orders by. */
export function skillUseCounts(usage: Readonly<SkillUsage>): Record<string, SkillUseCount> {
  return Object.fromEntries(Object.entries(usage).map(([name, entry]) => [name, { count: entry.count, lastUsed: entry.lastUsed }]));
}

/** A skill's uses in the `windowDays` days up to and including `today`. */
export function skillUsesInWindow(entry: StoredSkillUse | undefined, today: string, windowDays: number = SKILL_UNUSED_DAYS): number {
  if (!entry) return 0;
  const oldest = dayBefore(today, windowDays - 1);
  let uses = 0;
  for (const [day, count] of Object.entries(entry.days)) {
    if (day >= oldest && day <= today) uses += count;
  }
  return uses;
}
