/**
 * The lists that an agent may write as a file and that people change on the app's pages at the same time: the automations (scheduled tasks stand among them), the labels, the statuses,
 * the permissions, the MCP servers and the hooks. `Write` puts a whole file in the place of another. Written from what the agent read a minute ago, it takes away what somebody added
 * since, and nobody hears of it. So such a file is only replaced while it is as this session last read or wrote it: else the agent is told to read it again. This holds for each engine, and
 * for a list that the agent never looked at too; any other file is looked after by the engine itself (`pi-agent-server/src/tools/seen-files.ts`).
 */
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { AUTOMATIONS_CONFIG_FILE } from '../../automations/constants.ts';
import { detectConfigFileType } from '../../config/validators.ts';
import { HOOKS_JSON_FILE_NAME } from '../../hooks/hooks-file.ts';
import { MCP_CONFIG_FILE_NAME } from '../../mcp-config/index.ts';
import { existsSync, readFileSync } from '../../utils/guarded-fs.ts';
import { extractBashWriteTarget } from '../mode-manager.ts';

const LISTS: ReadonlySet<string> = new Set(['automations', 'labels', 'statuses', 'permissions']);
/** In the app's own folder, and in the `.nexgile` of a project. */
const NAMES: ReadonlySet<string> = new Set([AUTOMATIONS_CONFIG_FILE, MCP_CONFIG_FILE_NAME, HOOKS_JSON_FILE_NAME]);

const printOf = (text: string): string => createHash('sha256').update(text).digest('hex');

export class SeenSettings {
  /** What this session read or wrote of each, by its real place. */
  private readonly seen = new Map<string, Set<string>>();

  constructor(private readonly workspaceRootPath: string) {}

  /** The session reads `path` now. */
  noteRead(path: string): void {
    const now = this.isList(path) ? textOf(path) : null;
    if (now !== null) this.add(path, now);
  }

  /** Why this call would take away what somebody else wrote, or null. A `Write` or an `Edit` that goes on is known from then on. */
  refusal(toolName: string, input: Record<string, unknown>, workingDirectory?: string): string | null {
    const path = targetOf(toolName, input, workingDirectory ?? this.workspaceRootPath);
    if (!path || !this.isList(path)) return null;
    const now = textOf(path);
    const isKnown = now === null || this.seen.get(placeOf(path))?.has(printOf(now)) === true;
    // An edit changes its own lines only, whatever else came meanwhile
    if (toolName === 'Edit') {
      if (isKnown && now !== null) this.add(path, edited(now, input));
      return null;
    }
    if (!isKnown) {
      return `${path} is not as you last read it, or you have not read it yet. People change it on the app's pages too, and this would take away what they added. ` +
        'Read it now with the Read tool, keep everything that you were not asked to change, its ids included, and write it then. An Edit of the lines in question is safer.';
    }
    if (toolName === 'Write' && typeof input.content === 'string') this.add(path, input.content);
    return null;
  }

  /** The model lost what it had read. */
  forget(): void {
    this.seen.clear();
  }

  private isList(path: string): boolean {
    return NAMES.has(basename(path)) || LISTS.has(detectConfigFileType(path, this.workspaceRootPath)?.type ?? '');
  }

  private add(path: string, text: string): void {
    const place = placeOf(path);
    const prints = this.seen.get(place) ?? new Set<string>();
    this.seen.set(place, prints.add(printOf(text)));
  }
}

function targetOf(toolName: string, input: Record<string, unknown>, folder: string): string | null {
  if (toolName === 'Write' || toolName === 'Edit') return typeof input.file_path === 'string' ? resolve(folder, input.file_path) : null;
  if (toolName !== 'Bash' || typeof input.command !== 'string' || !input.command.includes('.json')) return null;
  const target = extractBashWriteTarget(input.command);
  return target ? resolve(folder, target) : null;
}

function edited(text: string, input: Record<string, unknown>): string {
  const { old_string: before, new_string: after, replace_all: isAll } = input;
  if (typeof before !== 'string' || typeof after !== 'string' || before === '') return text;
  return isAll === true ? text.split(before).join(after) : text.replace(before, () => after);
}

/** Null: there is no such file, or it cannot be read. */
function textOf(path: string): string | null {
  try {
    return existsSync(path) ? readFileSync(path, 'utf-8') : null;
  } catch {
    return null;
  }
}

/** A cloud runner's `~/.nexgile-opencode` is a link to its config folder. */
function placeOf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}
