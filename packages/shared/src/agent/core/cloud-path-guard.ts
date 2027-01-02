/**
 * The agent's own file tools in the cloud (RUN-16 step 9).
 *
 * Commands run in bubblewrap with the runner's files hidden, but the agent's file tools (`Read`, `Write`, `Edit`,
 * `MultiEdit`, `Glob`, `Grep`, `NotebookEdit`, and Pi's `Ls` and `Find`) run in the agent process itself, which can
 * see the runner's files and its own `/proc`. In forced mode (`NEXGILE_SANDBOX_REQUIRED=1`, the cloud runner) a call
 * whose path, after `~` expansion and `realpath` (a symbolic link counts as its target), is on the deny list below is
 * refused with `CLOUD_PATH_REFUSAL`, as is a `Glob`, `Grep`, `Ls` or `Find` whose search root holds a path on it
 * (`/`, `/data`, `/run`). There is no prompt, no "Always Allow", and no permission rule or mode turns it off:
 * `runPreToolUseChecks` asks this before anything else.
 *
 * The deny list: `/proc`, `/sys`, `/run/nexgile`, `/run/nexgile-bootstrap`, the volume's identity and lease files
 * (`<data>/.nexgile-volume.json`, `<data>/.lease`), the config folder's top-level `*.json` and `*.jsonl` files and
 * its `credentials.enc*` files, its `browser/` folder (RUN-06's profiles), the Claude CLI's
 * `<home>/.claude/.credentials.json`, and what the runner's processes keep in `/tmp` for one chat (`sandbox/work-folders.ts`). The session's own folders and thread worktrees in the config folder stay
 * readable. The desktop never sets the forced mode, so its file tools are unchanged.
 *
 * A session that is kept apart (`setSessionKeptApart`: an answer of the Specs agent, whose workspace works for a whole
 * project) reads nothing in the config folder but its own folder, the skills and the agent's guides: the other sessions
 * there are other people's chats. The files that `call_llm`, `spawn_session` and `send_agent_message` attach go by the
 * same list as those of the file tools, for every session.
 *
 * It answers before the tool opens the file, and a command can put a link there in between. What a tool gets then is held by two more things (#2305): Pi's file
 * tools go by the file that they have open (`project-files.ts`), and the Claude program, and whatever searches, starts without a view of these places
 * (`sandbox/agent-view.ts`). The container is the boundary to everybody else (D2).
 */

import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { resolveConfigDir } from '../../config/paths.ts';
import { engineTempRoot } from '../../sandbox/engine-output.ts';
import { ORG_PLUGINS_DIR } from '../../plugins/paths.ts';
import { isSandboxForced } from '../../sandbox/settings.ts';
import { WORK_FOLDERS } from '../../sandbox/work-folders.ts';
import { realPlace } from '../../utils/file-place.ts';
import { isSessionKeptApart } from '../session-scoped-tool-callback-registry.ts';
import { filesHandedOver, placesOf } from './handed-over.ts';

/** What a refused path was, for the metric and the log line (never the path itself). */
export type CloudPathClass = 'proc' | 'sys' | 'run' | 'config' | 'volume' | 'home';

export const CLOUD_PATH_REFUSAL = 'This path is not available to the agent in the cloud.';

export interface CloudDenyEntry {
  path: string;
  pathClass: CloudPathClass;
  /** tree: the path and everything in it; file: exactly the path; config-top: the folder's own settings and credential files. */
  kind: 'tree' | 'file' | 'config-top';
  /** Of a tree: folders in it that are not on the list. */
  except?: readonly string[];
}

export interface CloudDenyFolders {
  /** The volume (`NEXGILE_RUNNER_DATA_DIR`, `/data`). */
  dataDir: string;
  /** `NEXGILE_CONFIG_DIR`. */
  configDir: string;
  /** The runner's home folder (`HOME`, `/data/home`). */
  homeDir: string;
}

/** The deny list for the runner's folders. */
export function cloudDenyList(folders: CloudDenyFolders): CloudDenyEntry[] {
  const data = resolve(folders.dataDir);
  const config = resolve(folders.configDir);
  return [
    { path: '/proc', pathClass: 'proc', kind: 'tree' },
    { path: '/sys', pathClass: 'sys', kind: 'tree' },
    { path: '/run/nexgile', pathClass: 'run', kind: 'tree' },
    { path: '/run/nexgile-bootstrap', pathClass: 'run', kind: 'tree' },
    { path: join(data, '.nexgile-volume.json'), pathClass: 'volume', kind: 'file' },
    { path: join(data, '.lease'), pathClass: 'volume', kind: 'file' },
    { path: config, pathClass: 'config', kind: 'config-top' },
    { path: join(config, 'browser'), pathClass: 'config', kind: 'tree' },
    { path: join(resolve(folders.homeDir), '.claude', '.credentials.json'), pathClass: 'home', kind: 'file' },
    // Of each chat alone (CTL-8); `cloudFileToolRefusal` lets the chat's own through
    { path: engineTempRoot(), pathClass: 'run', kind: 'tree' },
    // The `/tmp` of each chat's commands, and what an agent's process loads (#2305)
    { path: WORK_FOLDERS, pathClass: 'run', kind: 'tree' },
  ];
}

/**
 * What a session that is kept apart may not read: the config folder, but for its own folder, the skills and the
 * organisation's plugins (their scripts and files) and the agent's guides. The same folders as its commands see (`SessionSandbox`).
 */
export function keptApartDenyEntry(configDir: string, sessionPath: string | undefined): CloudDenyEntry {
  const config = resolve(configDir);
  const folders = (dir: string) => { try { return readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { return []; } };
  const except = [
    ...(sessionPath ? [resolve(sessionPath)] : []),
    join(config, 'docs'),
    ...folders(config).filter(name => name === 'skills' || name.startsWith('skills-')).map(name => join(config, name)),
    ...folders(join(config, 'org-skills')).map(id => join(config, 'org-skills', id, 'checkouts')),
    join(config, ORG_PLUGINS_DIR),
  ];
  return { path: config, pathClass: 'config', kind: 'tree', except: [...new Set(except.flatMap(path => [path, realPlace(path)]))] };
}

let configured: CloudDenyEntry[] | null = null;

/** The cloud runner sets the list for its folders at start; null goes back to the default. */
export function setCloudDenyList(entries: readonly CloudDenyEntry[] | null): void {
  configured = entries ? entries.map(entry => ({ ...entry, path: resolve(entry.path) })) : null;
}

/** The list in force: the runner's, else one for the folders this process was started with. */
export function getCloudDenyList(env: NodeJS.ProcessEnv = process.env): CloudDenyEntry[] {
  if (configured) return [...configured];
  return cloudDenyList({ dataDir: env.NEXGILE_RUNNER_DATA_DIR || '/data', configDir: resolveConfigDir(env), homeDir: env.HOME || homedir() });
}

function inside(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

function isConfigTopFile(path: string, configDir: string): boolean {
  if (dirname(path) !== configDir) return false;
  const name = basename(path);
  // With what is made of them: `config.json.bak-<date>`, and the file that takes the place of one while it is written
  return /\.jsonl?(\.|$)/.test(name) || name.startsWith('credentials.enc');
}

function classOf(path: string, list: readonly CloudDenyEntry[]): CloudPathClass | null {
  for (const entry of list) {
    if (entry.kind === 'tree' ? inside(path, entry.path) && !entry.except?.some(folder => inside(path, folder)) : entry.kind === 'file' ? path === entry.path : isConfigTopFile(path, entry.path)) return entry.pathClass;
  }
  return null;
}

/** How long it is known where a closed folder is. These are the runner's own, which no command of an agent can move or put a link in the place of. */
const CLOSED_PLACE_KEPT_MS = 1_000;
const closedPlaces = new Map<string, { place: string; until: number }>();

/**
 * The real place of an entry of the list. Everything that reads files asks for all of them with each file, and whoever reads a whole repository does nothing else
 * then: of 100,000 files the code search spent half of its time here (#2305). What is asked for is looked up each time; only where the closed folders are is not.
 */
function closedPlace(path: string): string {
  const now = performance.now();
  const known = closedPlaces.get(path);
  if (known && now < known.until) return known.place;
  // One entry for each place on the lists of this process, and those of a chat that is kept apart
  if (closedPlaces.size >= 500) closedPlaces.clear();
  const place = realPlace(path);
  closedPlaces.set(path, { place, until: now + CLOSED_PLACE_KEPT_MS });
  return place;
}

/**
 * The list with the real place of each entry beside the one it is known by. A Mac's temporary folder (MCH-11) is behind a link, `/var` to
 * `/private/var`: whoever asked for it by its real path was let in.
 */
function withRealPlaces(list: readonly CloudDenyEntry[]): CloudDenyEntry[] {
  return list.flatMap((entry) => {
    const real = closedPlace(entry.path);
    return real === entry.path ? [entry] : [entry, { ...entry, path: real }];
  });
}

/** The class of a file path on the deny list (as written or as its target), or null. */
export function classifyCloudPath(path: string, list: readonly CloudDenyEntry[] = getCloudDenyList()): CloudPathClass | null {
  const lexical = resolve(path);
  const closed = withRealPlaces(list);
  return classOf(lexical, closed) ?? classOf(realPlace(lexical), closed);
}

/** The class of a deny-list path a search from `root` would reach (the root inside one, or one inside the root), or null. */
export function classifyCloudSearchRoot(root: string, list: readonly CloudDenyEntry[] = getCloudDenyList()): CloudPathClass | null {
  const closed = withRealPlaces(list);
  for (const candidate of new Set([resolve(root), realPlace(resolve(root))])) {
    const within = classOf(candidate, closed);
    if (within) return within;
    for (const entry of closed) if (inside(entry.path, candidate)) return entry.pathClass;
  }
  return null;
}

/** What the Claude engine wrote of each chat (CTL-8): with the values of secrets in it, which a file tool hides when it answers and an attachment would not. */
const engineChats = (home: string): CloudDenyEntry => ({ path: join(home, '.claude', 'projects'), pathClass: 'home', kind: 'tree' });

/**
 * Whether a path that a person asks the app for (a file to read, a folder to search or to work in) is closed in the
 * cloud: it is on the deny list, or holds something that is. The temporary folder is one of the folders the app reads,
 * and the runner keeps there what belongs to one person; the home folder is another, with what the engine wrote of every
 * chat's commands. Never on the desktop, where the computer is the person's.
 */
export function isClosedInCloud(path: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return isSandboxForced(env) && classifyCloudSearchRoot(path, [...getCloudDenyList(env), engineChats(env.HOME || homedir())]) !== null;
}

/**
 * Whether a path of a project leads over a link to something on the deny list. The app itself reads and writes there (`utils/guarded-fs.ts`), and what it names
 * by itself, its own settings among them, it may: so a path that is on the list as it is written is not one of these. `real` is where the file is, when it is open.
 */
export function leadsToClosed(path: string, env: NodeJS.ProcessEnv = process.env, real: string = realPlace(resolve(path))): boolean {
  if (!isSandboxForced(env)) return false;
  const named = resolve(path);
  if (named === real) return false;
  const closed = withRealPlaces([...getCloudDenyList(env), engineChats(env.HOME || homedir())]);
  return classOf(named, closed) === null && classOf(real, closed) !== null;
}

/** File tools and the field that holds their path (Pi's tools name it `path`). */
const FILE_TOOLS: Record<string, { field: 'file_path' | 'notebook_path' | 'path'; search: boolean }> = {
  Read: { field: 'file_path', search: false },
  Write: { field: 'file_path', search: false },
  Edit: { field: 'file_path', search: false },
  MultiEdit: { field: 'file_path', search: false },
  NotebookEdit: { field: 'notebook_path', search: false },
  NotebookRead: { field: 'notebook_path', search: false },
  Glob: { field: 'path', search: true },
  Grep: { field: 'path', search: true },
  LS: { field: 'path', search: true },
  // Pi's names
  Ls: { field: 'path', search: true },
  Find: { field: 'path', search: true },
};

export function expandHome(path: string, home: string): string {
  if (path === '~') return home;
  if (path.startsWith('~/')) return join(home, path.slice(2));
  return path;
}

/**
 * The folder a glob pattern starts in, from the search root: its fixed leading part (`/proc/*\/environ` → `/proc`,
 * `../../run/nexgile/*` from `/data/workspace/repo` → `/data/run/nexgile`, `src/**` → `<root>/src`).
 */
function globRoot(pattern: string, root: string): string {
  const fixed: string[] = [];
  for (const part of pattern.split('/')) {
    if (/[*?[\]{}]/.test(part)) break;
    fixed.push(part);
  }
  const prefix = fixed.join('/');
  if (isAbsolute(pattern)) return prefix || '/';
  return resolve(root, prefix);
}

export interface CloudPathRefusal {
  tool: string;
  pathClass: CloudPathClass;
}

export interface CloudPathGuardContext {
  /** Where relative paths start (the session's working directory). */
  cwd: string;
  sessionId?: string;
  /** The session's folder: where a relative path of an attachment starts, and what a session kept apart may read. */
  sessionPath?: string;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

/** What is closed to the file tools of one session: the list in force, without what the engine keeps for this chat, and with the other chats for one that is kept apart. */
export function closedToFileTools(ctx: Omit<CloudPathGuardContext, 'cwd'>, ownTemp = true): CloudDenyEntry[] {
  const temp = engineTempRoot();
  const own = ownTemp && ctx.sessionId ? join(temp, ctx.sessionId) : null;
  const list = getCloudDenyList(ctx.env ?? process.env)
    .map(entry => (own && entry.path === temp ? { ...entry, except: [own, realPlace(own)] } : entry));
  if (isSessionKeptApart(ctx.sessionId)) {
    const config = list.find(entry => entry.kind === 'config-top')?.path ?? resolveConfigDir(ctx.env ?? process.env);
    list.push(keptApartDenyEntry(config, ctx.sessionPath));
  }
  return list;
}

/** Why a file tool does not find what a command left in `/tmp`, in place of "no such file", and does not write there what no command would find. */
export const COMMANDS_TEMP_REFUSAL = 'In this workspace `/tmp` is the commands\' own: the file tools do not see what is there, and a command would not see what they write there. Read or write this file with a command, or use a file in the working folder.';

/**
 * In the cloud each chat's commands have a `/tmp` of their own (`sandbox/backends.ts`), which is not the one of the agent's program: a picture that a command
 * took was "not found", and a script was "written" that no command could run. What is there for the program itself, such as the long output of a command, stays open.
 */
export function commandsTempRefusal(toolName: string, input: Record<string, unknown>, ctx: CloudPathGuardContext): string | null {
  const tool = FILE_TOOLS[toolName];
  if (!tool || !isSandboxForced(ctx.env ?? process.env)) return null;
  const raw = input[tool.field] ?? input.path ?? input.file_path;
  if (typeof raw !== 'string') return null;
  const path = resolve(ctx.cwd, raw.trim());
  const isIn = (folder: string | undefined) => !!folder && (path === folder || path.startsWith(`${folder}${sep}`));
  // The app's own folder is never the commands': where it lies in `/tmp`, as in a test, the checks of its files say what holds
  return isIn('/tmp') && !isIn(ctx.cwd) && !isIn(ctx.sessionPath) && !isIn(resolveConfigDir()) && !existsSync(path) ? COMMANDS_TEMP_REFUSAL : null;
}

type Observer = (refusal: CloudPathRefusal & { sessionId?: string }) => void;
let observer: Observer | null = null;

/** The runner's metric and log line for each refusal (`runner_file_tool_refused_total`, `sandbox.file_tool_refused`). */
export function setCloudPathGuardObserver(next: Observer | null): void {
  observer = next;
}

/**
 * Whether the cloud refuses this file tool call, and why (the path's class). Null on the desktop, for any other
 * tool, and for a path that is not on the deny list. Never throws.
 */
export function cloudFileToolRefusal(toolName: string, input: Record<string, unknown>, ctx: CloudPathGuardContext): CloudPathRefusal | null {
  try {
    if (!isSandboxForced(ctx.env ?? process.env)) return null;
    const tool = FILE_TOOLS[toolName];
    const attached = tool ? null : filesHandedOver(toolName, input, ctx.sessionId);
    if (!tool && !attached) return null;
    const home = ctx.homeDir ?? ctx.env?.HOME ?? process.env.HOME ?? homedir();
    const list = closedToFileTools(ctx, !!tool);
    if (attached) list.push(engineChats(home));
    const raw = (tool ? input[tool.field] : undefined) ?? input.path ?? input.file_path ?? input.notebook_path;
    const given = typeof raw === 'string' && raw.trim() ? resolve(ctx.cwd, expandHome(raw.trim(), home)) : null;
    let pathClass: CloudPathClass | null = null;
    if (!tool) {
      // From the session's folder, as `call_llm` reads a relative path, and from the working directory
      for (const path of attached ?? []) {
        for (const place of placesOf(expandHome(path.trim(), home), [ctx.sessionPath, ctx.cwd])) pathClass ??= classifyCloudPath(place, list);
      }
    } else if (tool.search) {
      const root = given ?? resolve(ctx.cwd);
      pathClass = classifyCloudSearchRoot(root, list);
      // A pattern searches from its own fixed part (`Glob` `/proc/*/environ`, `../../run/*`); Grep's is a regex
      const pattern = toolName !== 'Grep' && typeof input.pattern === 'string' ? expandHome(input.pattern.trim(), home) : '';
      if (!pathClass && pattern) pathClass = classifyCloudSearchRoot(globRoot(pattern, root), list);
    } else if (given) {
      pathClass = classifyCloudPath(given, list);
    }
    if (!pathClass) return null;
    const refusal = { tool: toolName, pathClass };
    try {
      observer?.({ ...refusal, ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}) });
    } catch {
      // The metric never changes the answer
    }
    return refusal;
  } catch {
    return null;
  }
}
