/**
 * Make one folder a copy of another by changing it in place.
 *
 * Deleting a folder and copying a new one in its place fails on Windows while anything has the
 * folder open, such as a watcher (Claude Code sync watches every skill and plugin folder) or an
 * Explorer window: the deleted folder stays behind, pending deletion, until that handle closes, and
 * making a folder of the same name meanwhile is refused with EPERM. Here a folder both sides have
 * is kept and only what differs inside it is written or removed.
 */

import { copyFileSync, cpSync, lstatSync, mkdirSync, readdirSync, readlinkSync, rmSync, type Stats } from 'fs';
import { join } from 'path';
import { placeInPackage } from '../security-scan/package-links.ts';

export interface MirrorFolderOptions {
  /** Names (at any depth) that are neither copied nor kept in `dest` */
  skip?: ReadonlySet<string>;
}

/**
 * Make `dest` hold what `src` holds (minus skipped names): files are written over, folders
 * both have are kept, anything only `dest` has is removed. A link inside `src` is copied as a link:
 * one to a file of `src` leads to the same file of `dest`, any other to where it led.
 */
export function mirrorFolder(src: string, dest: string, options: MirrorFolderOptions = {}): void {
  mirror(src, dest, options, src);
}

function mirror(src: string, dest: string, options: MirrorFolderOptions, root: string): void {
  const at = lstatOrUndefined(dest);
  if (!at?.isDirectory()) {
    // A file or a link (never followed: it could lead back into `src`) gives way to a folder
    if (at) rmSync(dest, { recursive: true, force: true });
    mkdirSync(dest, { recursive: true });
  }
  const names = readdirSync(src).filter(name => !options.skip?.has(name));
  const wanted = new Set(names);
  for (const name of readdirSync(dest)) {
    if (!wanted.has(name)) rmSync(join(dest, name), { recursive: true, force: true });
  }
  for (const name of names) {
    const from = join(src, name);
    const to = join(dest, name);
    const stat = lstatSync(from);
    if (stat.isDirectory()) {
      mirror(from, to, options, root);
      continue;
    }
    const there = lstatOrUndefined(to);
    if (stat.isFile() && there?.isFile()) {
      // Written over, mode included (Node and Bun both copy it)
      copyFileSync(from, to);
      continue;
    }
    if (there) rmSync(to, { recursive: true, force: true });
    cpSync(from, to, { verbatimSymlinks: stat.isSymbolicLink() && placeInPackage(root, src, readlinkSync(from)) !== null });
  }
}

function lstatOrUndefined(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}
