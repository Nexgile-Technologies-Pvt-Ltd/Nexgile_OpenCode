/**
 * `files`: a page reads its project's files, read-only (ART-46, #279), through ART-45's bridge.
 *
 * - **Read only.** `list` and `read`; nothing is ever written, every file is opened for reading.
 * - **Only the artifact's project folder** (the folder of the chat, project chat or thread that
 *   made it; a thread's is its worktree). A path is placed by its spelling first, with nothing on
 *   disk touched (`projectPathOf`: `..`, an absolute path, another drive, a UNC or device path, a
 *   Windows stream), then both it and the folder are followed through their links (`realpath`) and
 *   it must still be inside. Outside answers exactly as a missing file does (`not_found`).
 * - **No secrets.** A file that may hold secrets (`isSecretFilePath`: `.env*`, keys and
 *   certificates, anything under `keys/`, `private/`, `.ssh/`, …), judged under the name the page
 *   used and where a link leads, answers as missing and is left out of listings.
 * - **Bounded.** A listing gives at most `FILES_LIST_MAX_ENTRIES` entries and looks at most
 *   `FILES_LIST_MAX_SCANNED` names; a read gives at most `FILES_READ_MAX_BYTES` (read on with an offset).
 *
 * Node-only (fs).
 */

import { promises as fs } from 'fs';
import nodePath from 'path';

export const FILES_LIST_MAX_ENTRIES = 5000;
export const FILES_LIST_MAX_SCANNED = 50_000;
/** The most bytes one read gives: 1 MiB. */
export const FILES_READ_MAX_BYTES = 1024 * 1024;
const PATH_MAX = 1024;

/** Folders a recursive listing does not walk into (still listed; list them by their own path). */
const WALKS_PAST = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'vendor', '__pycache__', 'coverage', 'venv']);

export type ProjectFilesProblem = 'not_found' | 'bad_request' | 'unavailable';

export class ProjectFilesError extends Error {
  constructor(
    readonly code: ProjectFilesProblem,
    message: string,
  ) {
    super(message);
    this.name = 'ProjectFilesError';
  }
}

/** Missing, outside the project, or a file that may hold secrets: all the same answer. */
const notFound = () => new ProjectFilesError('not_found', 'There is no such file in this project.');

type PathRules = Pick<typeof nodePath, 'resolve' | 'relative' | 'isAbsolute' | 'sep' | 'parse'>;

const SECRET_FOLDERS = new Set(['keys', 'private', '.ssh', '.gnupg', '.aws', 'secrets']);
const SECRET_NAMES = new Set(['.netrc', '.npmrc', '.pypirc', '.pgpass', '.git-credentials', 'credentials', 'credentials.json', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519']);
const SECRET_EXTENSIONS = new Set(['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.ppk', '.asc', '.gpg', '.kdbx']);

/**
 * Whether a project path (relative, `/` or `\` separated) names a file that may hold secrets:
 * `.env` and `.env.*`, keys and certificates, credentials files, or anything under a `keys`,
 * `private`, `secrets`, `.ssh`, `.gnupg` or `.aws` folder. Case does not matter.
 */
export function isSecretFilePath(relativePath: string): boolean {
  const parts = relativePath.split(/[\\/]+/).filter((part) => part && part !== '.').map((part) => part.toLowerCase());
  if (parts.length === 0) return false;
  if (parts.slice(0, -1).some((part) => SECRET_FOLDERS.has(part))) return true;
  const name = parts[parts.length - 1]!;
  if (SECRET_FOLDERS.has(name)) return true;
  if (name === '.env' || name.startsWith('.env.') || name.endsWith('.env')) return true;
  if (SECRET_NAMES.has(name)) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)(_[a-z0-9]+)?$/.test(name)) return true;
  return SECRET_EXTENSIONS.has(nodePath.extname(name));
}

/** A filesystem root holds nothing: it is no project. */
function holdsNothing(folder: string, rules: PathRules): boolean {
  const resolved = rules.resolve(folder);
  return rules.parse(resolved).root === resolved;
}

/** Whether `candidate` is the folder `root` or inside it. */
export function isInsideFolder(root: string, candidate: string, rules: PathRules = nodePath): boolean {
  if (holdsNothing(root, rules)) return false;
  const relative = rules.relative(rules.resolve(root), rules.resolve(candidate));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${rules.sep}`) && !rules.isAbsolute(relative));
}

/**
 * Where a path a page named lands in the project `root`, by its spelling alone (nothing on disk
 * touched); undefined when it is no path of the project. Left out or `""` is the folder itself.
 */
export function projectPathOf(root: string, requested: unknown, rules: PathRules = nodePath): string | undefined {
  const named = requested === undefined || requested === null || requested === '' ? '.' : requested;
  if (typeof named !== 'string' || named.length > PATH_MAX || named.includes('\0')) return undefined;
  // Windows: a colon past the drive names a stream of a file (`a.txt:hidden`), never a file of the project
  if (rules.sep === '\\' && named.replace(/^[A-Za-z]:/, '').includes(':')) return undefined;
  // A UNC or device path never names a project file
  if (rules.sep === '\\' && /^[\\/]{2}/.test(named)) return undefined;
  const absolute = rules.resolve(root, named);
  return isInsideFolder(root, absolute, rules) ? absolute : undefined;
}

/** A project path as the page sees it: relative, with `/`; "." for the folder itself. */
export function projectNameOf(root: string, absolute: string, rules: PathRules = nodePath): string {
  const relative = rules.relative(rules.resolve(root), rules.resolve(absolute));
  return relative === '' ? '.' : relative.split(rules.sep).join('/');
}

interface Project {
  root: string;
  realRoot: string;
}

async function openProject(root: string | undefined): Promise<Project> {
  const realRoot = root ? await fs.realpath(root).catch(() => undefined) : undefined;
  if (!root || !realRoot || holdsNothing(root, nodePath) || holdsNothing(realRoot, nodePath)) {
    throw new ProjectFilesError('unavailable', 'This page has no project folder on this computer.');
  }
  return { root, realRoot };
}

/** A path the page named, found on disk inside the project, and not a secret under either name. */
async function find(project: Project, requested: unknown): Promise<{ name: string; real: string; stats: import('fs').Stats }> {
  const absolute = projectPathOf(project.root, requested);
  if (!absolute) throw notFound();
  const name = projectNameOf(project.root, absolute);
  if (name !== '.' && isSecretFilePath(name)) throw notFound();
  const real = await fs.realpath(absolute).catch(() => undefined);
  if (!real || !isInsideFolder(project.realRoot, real)) throw notFound();
  const realName = projectNameOf(project.realRoot, real);
  if (realName !== '.' && isSecretFilePath(realName)) throw notFound();
  const stats = await fs.stat(real).catch(() => undefined);
  if (!stats) throw notFound();
  return { name, real, stats };
}

export interface ProjectFileEntry {
  path: string;
  name: string;
  kind: 'file' | 'folder';
  /** Bytes, files only. */
  size?: number;
}

/** A folder of the project: its entries (subfolders too with `recursive`), without secrets or links that lead outside. */
export async function listProjectFiles(
  root: string | undefined,
  options: { path?: unknown; recursive?: unknown } = {},
): Promise<{ path: string; entries: ProjectFileEntry[]; truncated: boolean }> {
  const project = await openProject(root);
  const start = await find(project, options.path);
  if (!start.stats.isDirectory()) throw new ProjectFilesError('bad_request', `"${start.name}" is a file; read it with files.read.`);
  const recursive = options.recursive === true;
  const entries: ProjectFileEntry[] = [];
  let scanned = 0;
  let truncated = false;
  const queue: Array<{ name: string; real: string }> = [{ name: start.name, real: start.real }];
  while (queue.length > 0 && !truncated) {
    const folder = queue.shift()!;
    const children = await fs.readdir(folder.real, { withFileTypes: true }).catch(() => []);
    children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const child of children) {
      if (++scanned > FILES_LIST_MAX_SCANNED || entries.length >= FILES_LIST_MAX_ENTRIES) {
        truncated = true;
        break;
      }
      const name = folder.name === '.' ? child.name : `${folder.name}/${child.name}`;
      if (isSecretFilePath(name)) continue;
      let real = nodePath.join(folder.real, child.name);
      let stats: import('fs').Stats | undefined;
      if (child.isSymbolicLink()) {
        const target = await fs.realpath(real).catch(() => undefined);
        if (!target || !isInsideFolder(project.realRoot, target)) continue;
        if (isSecretFilePath(projectNameOf(project.realRoot, target))) continue;
        real = target;
      }
      stats = await fs.stat(real).catch(() => undefined);
      if (!stats) continue;
      if (stats.isDirectory()) {
        entries.push({ path: name, name: child.name, kind: 'folder' });
        if (recursive && !child.isSymbolicLink() && !child.name.startsWith('.') && !WALKS_PAST.has(child.name)) queue.push({ name, real });
      } else if (stats.isFile()) {
        entries.push({ path: name, name: child.name, kind: 'file', size: stats.size });
      }
    }
  }
  return { path: start.name, entries, truncated };
}

function byteCount(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new ProjectFilesError('bad_request', 'offset and length are whole numbers of bytes, 0 or more.');
  }
  return value;
}

/** At most 1 MiB of a project file from `offset`; `truncated` when the file goes on. */
export async function readProjectFile(
  root: string | undefined,
  requested: unknown,
  options: { offset?: unknown; length?: unknown } = {},
): Promise<{ path: string; size: number; offset: number; bytes: Buffer; truncated: boolean }> {
  const project = await openProject(root);
  const offset = byteCount(options.offset, 0);
  const length = Math.min(byteCount(options.length, FILES_READ_MAX_BYTES), FILES_READ_MAX_BYTES);
  const found = await find(project, requested);
  if (!found.stats.isFile()) throw new ProjectFilesError('bad_request', `"${found.name}" is a folder; list it with files.list.`);
  const handle = await fs.open(found.real, 'r');
  try {
    const size = (await handle.stat()).size;
    const take = Math.max(0, Math.min(length, size - offset));
    const bytes = Buffer.alloc(take);
    if (take > 0) await handle.read(bytes, 0, take, offset);
    return { path: found.name, size, offset, bytes, truncated: offset + take < size };
  } finally {
    await handle.close();
  }
}
