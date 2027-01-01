import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { existsSync, realpathSync } from 'node:fs';

function normalizePath(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

function isWithin(base: string, target: string): boolean {
  const normalizedBase = normalizePath(base);
  const normalizedTarget = normalizePath(target);
  const rel = relative(normalizedBase, normalizedTarget);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function realpathIfExists(path: string): string {
  return existsSync(path) ? realpathSync.native(path) : resolve(path);
}

/**
 * Whether a word that an agent gives for a source or a template is the name of one thing in its folder, and not a way out of it: `..`, a path, or nothing
 * at all. The app has the same for its own slugs (`packages/shared/src/utils/folder-name.ts`).
 */
export function isPlainName(name: unknown): name is string {
  return typeof name === 'string' && name.trim() !== '' && name !== '.' && name !== '..' && !/[/\\\0]/.test(name);
}

/**
 * Lexical + symlink-aware containment check for existing paths.
 */
export function isPathWithinDirectory(targetPath: string, baseDir: string): boolean {
  const resolvedTarget = resolve(targetPath);
  const resolvedBase = resolve(baseDir);

  if (!isWithin(resolvedBase, resolvedTarget)) {
    return false;
  }

  try {
    return isWithin(realpathIfExists(resolvedBase), realpathIfExists(resolvedTarget));
  } catch {
    // Nobody can say where it really is: a Mac does not say it of a file that this person may not read
    return false;
  }
}

/**
 * Containment check for output/creation paths.
 *
 * Prevents symlink escapes by validating the nearest existing ancestor's real path.
 */
export function isPathWithinDirectoryForCreation(targetPath: string, baseDir: string): boolean {
  const resolvedTarget = resolve(targetPath);
  const resolvedBase = resolve(baseDir);

  if (!isWithin(resolvedBase, resolvedTarget)) {
    return false;
  }

  const realBase = realpathIfExists(resolvedBase);

  if (existsSync(resolvedTarget)) {
    return isPathWithinDirectory(resolvedTarget, resolvedBase);
  }

  let current = dirname(resolvedTarget);
  while (true) {
    if (existsSync(current)) {
      const realCurrent = realpathSync.native(current);
      return isWithin(realBase, realCurrent);
    }
    const parent = dirname(current);
    if (parent === current) {
      return false;
    }
    current = parent;
  }
}
