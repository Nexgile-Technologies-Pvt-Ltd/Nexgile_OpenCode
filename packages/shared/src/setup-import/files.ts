/** Reading a folder that somebody else filled (CLI-9): a repository, a home folder. Only plain files, only inside it, only up to a size. */
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync, statSync } from '../utils/guarded-fs.ts';
import { join, relative, sep, isAbsolute } from 'node:path';
import { SETUP_FILE_BYTES, type SetupNote } from './types.ts';
import { readProjectBytes } from '../agent/core/project-files.ts';

export const fingerprint = (...parts: Array<string | Buffer>): string => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(String(part.length)).update('\0').update(part);
  return hash.digest('hex').slice(0, 24);
};

export type ReadText = { text: string } | { note: SetupNote };

const NEVER = new Set(['.git', 'node_modules', '.DS_Store', 'Thumbs.db', 'desktop.ini']);
const MAX_DEPTH = 8;
const MAX_FILES = 5000;

export class Files {
  private readonly top: string | null;
  /** `left`: files of another computer whose text was not sent, with the reason */
  constructor(readonly root: string, private readonly left: ReadonlyMap<string, SetupNote> = new Map()) {
    let top: string | null = null;
    try { top = realpathSync(root); } catch { /* not there: nothing is found */ }
    this.top = top;
  }

  at(path: string): string { return join(this.root, ...path.split('/')); }

  /** The file or folder behind a path (links followed), when it lies inside the root */
  real(path: string): string | null {
    if (!this.top) return null;
    try {
      const real = realpathSync(this.at(path));
      const from = relative(this.top, real);
      return from === '' || (!from.startsWith(`..${sep}`) && from !== '..' && !isAbsolute(from)) ? real : null;
    } catch { return null; }
  }

  kind(path: string): 'file' | 'folder' | 'out' | null {
    try {
      const stat = statSync(this.at(path));
      if (!stat.isFile() && !stat.isDirectory()) return null;
      if (!this.real(path)) return 'out';
      return stat.isFile() ? 'file' : 'folder';
    } catch {
      // A link to nothing, or one that goes in a circle
      try { return lstatSync(this.at(path)).isSymbolicLink() ? 'out' : null; } catch { return null; }
    }
  }

  names(path: string): string[] {
    try { return readdirSync(this.at(path)).filter(name => !NEVER.has(name)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); } catch { return []; }
  }

  /** Files below a folder, as paths from it with `/`. `out`: links that lead out of the root. */
  walk(path: string, isDeep = true): { files: string[]; out: string[] } {
    const files: string[] = [];
    const out: string[] = [];
    const seen = new Set<string>();
    const visit = (folder: string, prefix: string, depth: number): void => {
      const real = this.real(folder);
      if (!real || seen.has(real) || depth > MAX_DEPTH) return;
      seen.add(real);
      let entries;
      try { entries = readdirSync(real, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)); } catch { return; }
      for (const entry of entries) {
        if (NEVER.has(entry.name) || files.length >= MAX_FILES) continue;
        const inner = `${folder}/${entry.name}`;
        const kind = entry.isSymbolicLink() ? this.kind(inner) : entry.isFile() ? 'file' : entry.isDirectory() ? 'folder' : null;
        if (kind === 'out') out.push(prefix + entry.name);
        else if (kind === 'file') files.push(prefix + entry.name);
        else if (kind === 'folder' && isDeep) visit(inner, `${prefix}${entry.name}/`, depth + 1);
      }
    };
    visit(path, '', 0);
    return { files, out };
  }

  size(path: string): number {
    try { return statSync(this.at(path)).size; } catch { return 0; }
  }

  text(path: string, limit = SETUP_FILE_BYTES): ReadText {
    const left = this.left.get(path);
    if (left) return { note: left };
    const kind = this.kind(path);
    if (kind === 'out') return { note: { key: 'leadsOut' } };
    if (kind !== 'file') return { note: { key: 'broken', params: { reason: 'ENOENT' } } };
    const size = this.size(path);
    if (size > limit) return { note: tooBig(size, limit) };
    let bytes: Buffer;
    try { bytes = readProjectBytes(this.at(path)); } catch (error) { return { note: { key: 'broken', params: { reason: (error as NodeJS.ErrnoException).code ?? 'read' } } }; }
    if (bytes.includes(0)) return { note: { key: 'notText' } };
    return { text: bytes.toString('utf-8').replace(/^\uFEFF/, '') };
  }

  /** Its text stayed on the other computer */
  isLeft(path: string): boolean { return this.left.has(path); }

  bytes(path: string): Buffer | null {
    if (this.kind(path) !== 'file') return null;
    try { return readProjectBytes(this.at(path)); } catch { return null; }
  }
}

export const tooBig = (size: number, limit: number): SetupNote => ({ key: 'tooBig', params: { size: megabytes(size), limit: megabytes(limit) } });
const megabytes = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB` : `${Math.ceil(bytes / 1024)} KB`);
