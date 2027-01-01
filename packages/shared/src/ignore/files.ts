/**
 * Reads ignore files. Imports nothing from the app, because the checker of the Pi agent subprocess uses it too.
 */

import { readFileSync, statSync, type Stats } from '../utils/guarded-fs.ts';

interface CachedFile {
  mtimeMs: number;
  size: number;
  content: string | null;
}

const fileCache = new Map<string, CachedFile>();

/** Read a file through an mtime/size cache. Missing or unreadable files read as null. */
export function readIgnoreFileCached(path: string): string | null {
  let stat: Stats | undefined;
  try {
    // most folders have none, so a missing file is not an exception here
    stat = statSync(path, { throwIfNoEntry: false });
  } catch {
    // a folder on the way is a file, or may not be entered
  }
  if (!stat) {
    fileCache.delete(path);
    return null;
  }
  if (!stat.isFile()) return null;
  const cached = fileCache.get(path);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.content;
  let content: string | null;
  try {
    content = readFileSync(path, 'utf-8');
  } catch {
    content = null;
  }
  fileCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, content });
  return content;
}

/** Forget a file that was just written. */
export function forgetIgnoreFile(path: string): void {
  fileCache.delete(path);
}
