/**
 * Skills in a monorepo's subfolders (SKL-06, the Coding Agent's SK-4): `apps/web/.nexgile/skills/…`,
 * `apps/api/.agents/skills/…`. Ported from the Coding Agent's `nestedSkills.ts` (synchronous here,
 * as skill loading is).
 *
 * One bounded search below the folder, breadth first so an app's own folder is reached before
 * the depths of its sources:
 *   - skills folders are read at most `NESTED_SKILLS_MAX_DEPTH` folders down (`apps/web` is 2);
 *     one a folder deeper is not read, and is a problem;
 *   - it never goes into `node_modules`, a hidden folder (`.git`, `.venv`, `.next`) or a link to
 *     a folder;
 *   - it visits at most `NESTED_SKILLS_MAX_FOLDERS` folders, and says so when it stops there;
 *   - a skills folder (or a skill in it) whose real path leaves the folder is a problem, never read.
 *
 * The folder's own skills folders are not nested skills: storage.ts reads them as before.
 *
 * A nested skill is called `<scope>:<name>`, where the scope is its subfolder's path with `/`
 * turned into `-` (`apps/web` → `apps-web`), so two apps can each have a `release-notes`.
 */

import { existsSync, readdirSync, realpathSync, statSync, type Dirent } from '../utils/guarded-fs.ts';
import { join, relative, isAbsolute, sep } from 'path';

/** Skills folders are read at most this many folders below the folder. */
export const NESTED_SKILLS_MAX_DEPTH = 6;
/** The search visits at most this many folders. */
export const NESTED_SKILLS_MAX_FOLDERS = 2_000;
/** The longest scope: with a skill name's 64 characters and the `:`, a name stays within 128. */
export const NESTED_SCOPE_MAX_LENGTH = 63;

/** The skills folders of a subfolder, the winner of a name first (`.nexgile` before `.agents`, as at the root). */
export const NESTED_SKILL_SOURCES: readonly string[] = ['.nexgile/skills', '.agents/skills'];

const SKIPPED_FOLDERS = new Set(['node_modules']);

/** One subfolder's skills folder. */
export interface NestedSkillsFolder {
  /** The subfolder, absolute. */
  folder: string;
  /** The subfolder, relative to the folder searched, `/`-separated (`apps/web`). */
  relativeFolder: string;
  /** Its skills' scope (`apps-web`). */
  scope: string;
  /** The skills folder, absolute. */
  dir: string;
  /** Its place in `NESTED_SKILL_SOURCES`: lower wins a name in the same subfolder. */
  precedence: number;
}

/** What kept a subfolder's skills folder from being read. */
export type NestedSearchProblem =
  | { code: 'nested-too-deep'; dir: string; relativeDir: string }
  | { code: 'outside-workspace'; dir: string; relativeDir: string }
  | { code: 'nested-scope'; dir: string; relativeDir: string; relativeFolder: string }
  | { code: 'nested-search-limit'; visited: number };

export interface NestedSkillsSearch {
  /** By `relativeFolder` (code-unit order), then by `precedence`. */
  folders: NestedSkillsFolder[];
  problems: NestedSearchProblem[];
  visited: number;
}

/**
 * The scope a subfolder's skills are called by: its relative path with each separator turned
 * into `-`, accents dropped, letters lowered, every run of other characters one `-`
 * (`apps/Web App` → `apps-web-app`). Undefined when nothing usable is left.
 */
export function nestedSkillScope(relativeFolder: string): string | undefined {
  const scope = relativeFolder
    .split(/[\\/]+/)
    .map(segment => segment
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, ''))
    .filter(Boolean)
    .join('-');
  return scope || undefined;
}

/** A nested skill's name: `<scope>:<name>`. */
export function nestedSkillName(scope: string, name: string): string {
  return `${scope}:${name}`;
}

/** Whether `candidate` is `root` or inside it. */
export function isInsideFolder(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

function entriesOf(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
}

const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Finds every subfolder's skills folder, bounded as the module comment says. Never throws. */
export function findNestedSkillFolders(
  root: string,
  options: { maxDepth?: number; maxFolders?: number } = {},
): NestedSkillsSearch {
  const maxDepth = options.maxDepth ?? NESTED_SKILLS_MAX_DEPTH;
  const maxFolders = options.maxFolders ?? NESTED_SKILLS_MAX_FOLDERS;
  const search: NestedSkillsSearch = { folders: [], problems: [], visited: 0 };
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    return search;
  }
  const firstSegments = new Set(NESTED_SKILL_SOURCES.map(source => source.split('/')[0]!));
  const queue: Array<[string, string, number]> = [[root, '', 0]];

  for (let next = 0; next < queue.length; next++) {
    if (search.visited >= maxFolders) {
      search.problems.push({ code: 'nested-search-limit', visited: search.visited });
      break;
    }
    const [folder, rel, depth] = queue[next]!;
    search.visited++;
    const entries = entriesOf(folder);

    if (depth > 0 && entries.some(entry => firstSegments.has(entry.name))) {
      addSkillFolders(search, folder, rel, depth, maxDepth, realRoot);
    }
    // One level past the deepest read, only to say that a skills folder there is not read
    if (depth > maxDepth) continue;

    const children = entries
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED_FOLDERS.has(entry.name))
      .map(entry => entry.name)
      .sort(byCodeUnits);
    for (const name of children) {
      queue.push([join(folder, name), rel ? `${rel}/${name}` : name, depth + 1]);
    }
  }

  search.folders.sort((a, b) => byCodeUnits(a.relativeFolder, b.relativeFolder) || a.precedence - b.precedence);
  return search;
}

function addSkillFolders(search: NestedSkillsSearch, folder: string, relativeFolder: string, depth: number, maxDepth: number, realRoot: string): void {
  NESTED_SKILL_SOURCES.forEach((source, precedence) => {
    const dir = join(folder, ...source.split('/'));
    const relativeDir = `${relativeFolder}/${source}`;
    try {
      if (!statSync(dir).isDirectory()) return;
    } catch {
      return;
    }
    if (depth > maxDepth) {
      search.problems.push({ code: 'nested-too-deep', dir, relativeDir });
      return;
    }
    let real: string;
    try {
      real = realpathSync(dir);
    } catch {
      return;
    }
    if (!isInsideFolder(realRoot, real)) {
      search.problems.push({ code: 'outside-workspace', dir, relativeDir });
      return;
    }
    const scope = nestedSkillScope(relativeFolder);
    if (!scope || scope.length > NESTED_SCOPE_MAX_LENGTH) {
      search.problems.push({ code: 'nested-scope', dir, relativeDir, relativeFolder });
      return;
    }
    search.folders.push({ folder, relativeFolder, scope, dir, precedence });
  });
}

/**
 * The skill folders a nested skills folder holds, each with whether its real path (and its
 * SKILL.md's, links followed) stays inside the folder searched. Folders without a SKILL.md are left out.
 */
export function listNestedSkillDirectories(root: string, dir: string): Array<{ name: string; skillDir: string; inside: boolean }> {
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    return [];
  }
  const found: Array<{ name: string; skillDir: string; inside: boolean }> = [];
  for (const entry of entriesOf(dir).sort((a, b) => byCodeUnits(a.name, b.name))) {
    const skillDir = join(dir, entry.name);
    const skillMd = join(skillDir, 'SKILL.md');
    try {
      if (!statSync(skillDir).isDirectory() || !existsSync(skillMd)) continue;
      const inside = isInsideFolder(realRoot, realpathSync(skillDir)) && isInsideFolder(realRoot, realpathSync(skillMd));
      found.push({ name: entry.name, skillDir, inside });
    } catch {
      continue;
    }
  }
  return found;
}
