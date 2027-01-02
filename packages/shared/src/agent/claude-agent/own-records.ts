/**
 * Claude Code's own record of each chat: `~/.claude/projects/<folder>/<id>.jsonl`, a folder of the same name with the runs of its helper
 * agents and answers that were too long for it, and some smaller files. A chat that goes on is read from there; without its record the
 * engine knows nothing of it, and the app tells it what it has itself (`recoveryContextOf`).
 *
 * Claude Code throws records away that nobody used for 30 days. Five seconds after it starts it does so for all of them, also for the ones of
 * the app's chats, which the person still sees in their list and may go on with. So the app's own runs keep them for a year, unless the
 * person's settings say how long. The person's own Claude Code on the same machine goes by its own settings.
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Settings } from '@anthropic-ai/claude-agent-sdk';
import { getClaudeConfigDir, getClaudeUserSettingsFile } from '../../claude-code-sync/paths.ts';
import { isSandboxForced } from '../../sandbox/settings.ts';
import { readJsonFileSync } from '../../utils/files.ts';
import { debug } from '../../utils/debug.ts';

const KEPT_DAYS = 365;
const DAY = 24 * 60 * 60 * 1000;
/** What a record is called by. Nothing else is ever removed by its name. */
const RECORD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** How long the app's own runs keep the records: the person's own number counts, which Claude Code reads by itself. */
export function keepsRecords(): Pick<Settings, 'cleanupPeriodDays'> {
  // In the cloud the program reads no file of settings
  if (isSandboxForced()) return { cleanupPeriodDays: KEPT_DAYS };
  try {
    const file = getClaudeUserSettingsFile();
    if (existsSync(file) && readJsonFileSync<Settings | null>(file)?.cleanupPeriodDays !== undefined) return {};
  } catch {
    // Claude Code says itself what is wrong with the file, and removes nothing until it can read it
    return {};
  }
  return { cleanupPeriodDays: KEPT_DAYS };
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function foldersOfRecords(): string[] {
  const projects = join(getClaudeConfigDir(), 'projects');
  try {
    return readdirSync(projects, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => join(projects, entry.name));
  } catch {
    return [];
  }
}

async function removeAll(places: readonly string[]): Promise<void> {
  for (const place of places) {
    try {
      if (existsSync(place)) await rm(place, { recursive: true, force: true });
    } catch (error) {
      debug(`[records] ${place} stays: ${messageOf(error)}`);
    }
  }
}

/** What Claude Code keeps of one chat beside its record. */
const besideOf = (id: string): string[] => [
  ...['file-history', 'session-env', 'tasks', 'todos'].map(kind => join(getClaudeConfigDir(), kind, id)),
  join(getClaudeConfigDir(), 'debug', `${id}.txt`),
];

/** Takes the record of a chat away that somebody deleted. Never throws. */
export async function removeRecord(id: string | undefined): Promise<void> {
  if (!id || !RECORD_ID.test(id)) return;
  await removeAll([...foldersOfRecords().flatMap(folder => [join(folder, `${id}.jsonl`), join(folder, id)]), ...besideOf(id)]);
}

/**
 * For a disk that is full: takes the records away that nobody used for `days`, the oldest first, until there is room. Their chats go on with what the
 * app has of them. Returns how many went. Only for a machine on which all of them are the app's own. Never throws.
 */
export async function removeOldRecords(hasRoom: () => boolean | Promise<boolean>, { days = 30, now = Date.now() }: { days?: number; now?: number } = {}): Promise<number> {
  const old: Array<{ id: string; folder: string; usedAt: number }> = [];
  for (const folder of foldersOfRecords()) {
    try {
      for (const name of readdirSync(folder)) {
        const id = name.endsWith('.jsonl') ? name.slice(0, -'.jsonl'.length) : '';
        if (!RECORD_ID.test(id)) continue;
        const usedAt = statSync(join(folder, name), { throwIfNoEntry: false })?.mtimeMs ?? now;
        if (now - usedAt > days * DAY) old.push({ id, folder, usedAt });
      }
    } catch (error) {
      debug(`[records] ${folder} cannot be read: ${messageOf(error)}`);
    }
  }
  let gone = 0;
  for (const { id, folder } of old.sort((a, b) => a.usedAt - b.usedAt)) {
    if (await hasRoom()) break;
    await removeAll([join(folder, `${id}.jsonl`), join(folder, id), ...besideOf(id)]);
    gone += 1;
  }
  return gone;
}
