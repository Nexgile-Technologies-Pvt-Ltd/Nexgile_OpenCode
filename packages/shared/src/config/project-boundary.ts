/**
 * Which files of this machine a file of the workspace may put into the agent's context by naming them: a steering
 * file's `#[[file:…]]`, an agent's `resources`. Such a file comes with the repository, so whoever wrote it chooses what
 * it names, and `~/.ssh/id_rsa` would reach the model without a question. It may name places inside the project, or
 * inside the checkout the project is a folder of; the person's own files may name any place.
 */
import { existsSync, realpathSync } from 'fs';
import { homedir } from 'os';
import { dirname, join, resolve } from 'path';
import { isPathInside } from './trusted-folders.ts';

/** The place itself, with every link on the way followed; the path as written when it cannot be told. */
function realPlace(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

/** The checkout the project is in, or the project itself, as the place it really is. A home folder that is a checkout, and one around it, do not count. */
export function checkoutOf(projectRoot: string): string {
  const root = realPlace(projectRoot);
  const home = realPlace(homedir());
  for (let dir = root; !isPathInside(dir, home); dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir;
    if (dirname(dir) === dir) break;
  }
  return root;
}

/** Tells of a path whether it leads out of what a file of the workspace may name, links followed. */
export function placeOutsideProject(projectRoot: string): (path: string) => boolean {
  let root: string | undefined;
  return (path) => !isPathInside((root ??= checkoutOf(projectRoot)), realPlace(path));
}
