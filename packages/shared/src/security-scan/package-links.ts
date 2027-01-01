/**
 * Links in a plugin, a skill or a marketplace that somebody else made. Each of them is read before anybody looked at it, by a program that may read more
 * than its maker should, so no file of it is read over a link that leads out.
 */
import { lstatSync, readdirSync, readlinkSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

/** As `SKIPPED_PLUGIN_ENTRIES`: never read and never copied. */
const SKIPPED = new Set(['.git', 'node_modules', '.DS_Store']);
const IS_WINDOWS = sep === '\\';

/**
 * Where a link of a package leads, step by step as the system goes there: through each other link on its way, and up from where that one leads. Null: out of
 * the package, or nobody can say. `dir` is the real folder that the link lies in.
 */
export function placeInPackage(root: string, dir: string, target: string, left = 40): string | null {
  if (left === 0 || isAbsolute(target) || (IS_WINDOWS && /^[a-z]:/i.test(target))) return null;
  let at = dir;
  for (const part of target.split(IS_WINDOWS ? /[\\/]/ : '/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (at === root) return null;
      at = dirname(at);
      continue;
    }
    const next = join(at, part);
    let onward: string | null = null;
    try {
      onward = lstatSync(next).isSymbolicLink() ? readlinkSync(next) : null;
    } catch {
      // there is nothing: a link to it leads nowhere yet
    }
    const place = onward === null ? next : placeInPackage(root, at, onward, left - 1);
    if (place === null) return null;
    at = place;
  }
  return at;
}

/** The links of a package that lead out of it, by their paths in it: the first `most`. */
export function linksOut(root: string, most = 5): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (found.length >= most) return;
      if (SKIPPED.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isSymbolicLink() && placeInPackage(root, dir, readlinkSync(path)) === null) found.push(relative(root, path).split(sep).join('/'));
    }
  };
  walk(root);
  return found;
}

/** Whether there is a plain file at `rel` of a package, in the package itself. */
export function isFileInPackage(root: string, rel: string): boolean {
  const place = placeInPackage(root, root, rel);
  try {
    return place !== null && statSync(place).isFile();
  } catch {
    return false;
  }
}
