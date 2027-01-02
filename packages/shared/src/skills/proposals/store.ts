import { randomBytes } from 'crypto';
import * as fs from '../../utils/guarded-fs-promises.ts';
import * as path from 'path';
import { resolveConfigDir } from '../../config/paths.ts';
import { SKILL_PROPOSAL_LIMITS } from './types.ts';

/**
 * What skill suggestions keep on disk (SKL-08, after the Coding Agent's store.ts), in
 * `<config>/skill-proposals/ledger.json`: per folder, when suggestions were shown (the cap
 * of 3 in any 24 hours) and which names were dismissed (none again for 30 days). The
 * suggestions themselves live on their chat cards. Nothing here is a skill: the skills
 * loader never reads this folder.
 */

export const SKILL_PROPOSALS_FOLDER = 'skill-proposals';
const LEDGER_FILE = 'ledger.json';

export function skillProposalsDirectory(configDir: string = resolveConfigDir()): string {
  return path.join(configDir, SKILL_PROPOSALS_FOLDER);
}

export function newProposalId(): string {
  return randomBytes(4).toString('hex');
}

/** A folder as the ledger keys it: resolved, without a trailing separator, any case on Windows. */
export function folderKey(folder: string, platform: NodeJS.Platform = process.platform): string {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const resolved = p.resolve(folder).replace(/[\\/]+$/, '') || p.sep;
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

interface FolderLedger {
  /** When each suggestion was shown, in ms. */
  shown: number[];
  /** Dismissed names, with when. */
  dismissed: Record<string, number>;
}

interface LedgerFile {
  version: 1;
  workspaces: Record<string, FolderLedger>;
}

function emptyLedger(): LedgerFile {
  return { version: 1, workspaces: {} };
}

function readFolder(value: unknown): FolderLedger {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const shown = Array.isArray(record.shown) ? record.shown.filter((at): at is number => typeof at === 'number') : [];
  const dismissed: Record<string, number> = {};
  if (typeof record.dismissed === 'object' && record.dismissed !== null) {
    for (const [name, at] of Object.entries(record.dismissed as Record<string, unknown>)) {
      if (typeof at === 'number') dismissed[name] = at;
    }
  }
  return { shown, dismissed };
}

/** Writes `text` to `file` through a temporary file and a rename, so a reader never sees half of it. */
async function writeAtomically(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await fs.writeFile(temporary, text, 'utf8');
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * The cap and the dismissals. Every call reads the file again, so a dismissal in one
 * window holds in every other at once; writes in this process are made one at a time.
 */
export class SkillProposalLedger {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly directory: string = skillProposalsDirectory(),
    private readonly now: () => number = Date.now,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  private get file(): string {
    return path.join(this.directory, LEDGER_FILE);
  }

  private async read(): Promise<LedgerFile> {
    let raw: string;
    try {
      raw = await fs.readFile(this.file, 'utf8');
    } catch {
      return emptyLedger();
    }
    try {
      const parsed = JSON.parse(raw) as { workspaces?: unknown };
      const ledger = emptyLedger();
      if (typeof parsed.workspaces === 'object' && parsed.workspaces !== null) {
        for (const [key, value] of Object.entries(parsed.workspaces as Record<string, unknown>)) {
          ledger.workspaces[key] = readFolder(value);
        }
      }
      return ledger;
    } catch {
      // A ledger that does not parse is started again: it only throttles.
      return emptyLedger();
    }
  }

  /** Drops what no longer counts: shows older than a day, dismissals older than 30 days. */
  private prune(ledger: LedgerFile): LedgerFile {
    const now = this.now();
    for (const [key, entry] of Object.entries(ledger.workspaces)) {
      entry.shown = entry.shown.filter(at => now - at < SKILL_PROPOSAL_LIMITS.DAY_MS).slice(-50);
      entry.dismissed = Object.fromEntries(
        Object.entries(entry.dismissed).filter(([, at]) => now - at < SKILL_PROPOSAL_LIMITS.DISMISSED_FOR_MS),
      );
      if (entry.shown.length === 0 && Object.keys(entry.dismissed).length === 0) delete ledger.workspaces[key];
    }
    return ledger;
  }

  private update(change: (entry: FolderLedger) => void, folder: string): Promise<void> {
    const run = this.queue.then(async () => {
      const ledger = this.prune(await this.read());
      const key = folderKey(folder, this.platform);
      const entry = ledger.workspaces[key] ?? { shown: [], dismissed: {} };
      change(entry);
      ledger.workspaces[key] = entry;
      await writeAtomically(this.file, `${JSON.stringify(this.prune(ledger), null, 2)}\n`);
    });
    this.queue = run.catch(() => {});
    return run;
  }

  private async entry(folder: string): Promise<FolderLedger> {
    await this.queue;
    const ledger = this.prune(await this.read());
    return ledger.workspaces[folderKey(folder, this.platform)] ?? { shown: [], dismissed: {} };
  }

  /** Suggestions shown for this folder in the last 24 hours. */
  async shownInLastDay(folder: string): Promise<number> {
    return (await this.entry(folder)).shown.length;
  }

  recordShown(folder: string): Promise<void> {
    const at = this.now();
    return this.update(entry => entry.shown.push(at), folder);
  }

  /** When `name` was dismissed for this folder, if within the last 30 days. */
  async dismissedAt(folder: string, name: string): Promise<number | undefined> {
    return (await this.entry(folder)).dismissed[name];
  }

  recordDismissed(folder: string, name: string): Promise<void> {
    const at = this.now();
    return this.update(entry => {
      entry.dismissed[name] = at;
    }, folder);
  }
}
