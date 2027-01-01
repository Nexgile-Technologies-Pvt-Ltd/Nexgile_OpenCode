/**
 * RPO-7.2: the places one session is kept to. A long recovery run gives each of its answers one area of a repository;
 * that answer must not read another area's code, however it asks for it. The places are part of the ignore checker's
 * snapshot (`AgentIgnoreSnapshot.only`), so every tool that leaves out ignored files leaves out what is outside too:
 * the file and search tools, the code graph, the history of lines, and the Pi subprocess that filters a tool's result.
 *
 * It is a list of what is allowed: a path that nothing here recognises is outside.
 */
import { realpathSync } from '../utils/guarded-fs.ts';
import * as nodePath from 'node:path';

export interface AgentReadScope {
  /** The folder the places are in (the repository's checkout), absolute; null: no code at all. */
  folder: string | null;
  /** As a run writes them: `/` everything, `src/billing/` a folder with all below it, `src/*` the files right in a folder, `src/main.ts` one file. */
  places: readonly string[];
  /** The session's own folders, absolute: long tool results are saved there to be read in parts. */
  own: readonly string[];
}

/**
 * Where a path is: `inside` a place; `files`, a folder of which only its own files may be read; `above`, a folder on the
 * way to a place (its listing shows only what leads to one); or `outside`.
 */
export type ScopedPlace = 'inside' | 'files' | 'above' | 'outside';

type PathApi = Pick<typeof nodePath, 'relative' | 'resolve' | 'sep'>;

interface ScopeIndex {
  all: boolean;
  /** `src/billing/` */
  trees: Set<string>;
  /** `src/` of `src/*`; empty for the repository's own top folder */
  ownFiles: Set<string>;
  files: Set<string>;
  /** Folders on the way to a place, `src/`. */
  above: Set<string>;
}

const indexes = new WeakMap<AgentReadScope, ScopeIndex>();

function indexOf(scope: AgentReadScope, nocase: boolean): ScopeIndex {
  let index = indexes.get(scope);
  if (index) return index;
  index = { all: false, trees: new Set(), ownFiles: new Set(), files: new Set(), above: new Set() };
  for (const written of scope.places) {
    const place = nocase ? written.toLowerCase() : written;
    if (place === '/') index.all = true;
    else if (place === '*' || place.endsWith('/*')) index.ownFiles.add(place.slice(0, -1));
    else if (place.endsWith('/')) index.trees.add(place);
    else index.files.add(place);
    for (let at = place.indexOf('/'); at >= 0 && at < place.length - 1; at = place.indexOf('/', at + 1)) index.above.add(place.slice(0, at + 1));
  }
  indexes.set(scope, index);
  return index;
}

/** `path` below `folder` with forward slashes, empty for the folder itself; null when it is not in it. */
function below(folder: string, path: string, nocase: boolean, { sep }: PathApi): string | null {
  const [f, p] = nocase ? [folder.toLowerCase(), path.toLowerCase()] : [folder, path];
  if (f === p) return '';
  const prefix = f.endsWith(sep) ? f : f + sep;
  return p.startsWith(prefix) ? p.slice(prefix.length).split(sep).join('/') : null;
}

function placeBelow(index: ScopeIndex, rel: string, isDir: () => boolean): ScopedPlace {
  if (index.all || index.files.has(rel)) return 'inside';
  for (let at = rel.indexOf('/'); at >= 0; at = rel.indexOf('/', at + 1)) if (index.trees.has(rel.slice(0, at + 1))) return 'inside';
  const folder = rel ? `${rel}/` : '';
  if (index.trees.has(folder)) return 'inside';
  if (index.ownFiles.has(folder)) return 'files';
  if (!folder || index.above.has(folder)) return 'above';
  return index.ownFiles.has(rel.slice(0, rel.lastIndexOf('/') + 1)) && !isDir() ? 'inside' : 'outside';
}

function real(path: string): string | null {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}

/** Where the absolute path `abs` is for a session that is kept to `scope`. A link that leads elsewhere is where it leads. */
export function scopedPlace(scope: AgentReadScope, abs: string, { isDir, nocase = false, pathApi = nodePath }: { isDir: () => boolean; nocase?: boolean; pathApi?: PathApi }): ScopedPlace {
  const at = (path: string, folder: string | null, own: readonly string[]): ScopedPlace => {
    if (own.some((o) => below(o, path, nocase, pathApi) !== null)) return 'inside';
    if (folder === null) return 'outside';
    const rel = below(folder, path, nocase, pathApi);
    if (rel !== null) return placeBelow(indexOf(scope, nocase), rel, isDir);
    return below(path, folder, nocase, pathApi) !== null ? 'above' : 'outside';
  };
  const named = at(abs, scope.folder, scope.own);
  if (named === 'outside' || named === 'above') return named;
  const target = real(abs);
  if (target === null || target === abs) return named;
  return at(target, scope.folder && (real(scope.folder) ?? scope.folder), scope.own.map((o) => real(o) ?? o));
}

/** The places as an agent is told them, the first ones only. */
export function describeReadScope(scope: AgentReadScope, most = 20): string {
  if (scope.folder === null || scope.places.length === 0) return 'This work reads no code at all.';
  const said = scope.places.slice(0, most).map((p) => `\`${p}\``).join(', ');
  const more = scope.places.length - most;
  return `It may read only these places of ${scope.folder}: ${said}${more > 0 ? ` and ${more} more` : ''}.`;
}
