/**
 * MCH-5 (#2330): the system folders of a cloud workspace (`/usr`, `/etc`, `/var` and `/opt` as its commands see them), so
 * that `apt-get install` works and what it installed stays.
 *
 * They lie on the workspace's disk and are made and changed by `infra/runner/system/system.sh`, which says how. The cloud
 * runner prepares them at its start and then writes `ready`; without that file every sandbox has the image's folders, as
 * before. A command gets them in place of the image's, read-only, and writable at their own place on the disk: there only
 * `sudo`, `apt-get` and `dpkg` write, in a sandbox of their own inside the command's. The image's folders are beside them,
 * since the workspace's hold links into them.
 */
import { type Dirent, existsSync, readdirSync, readlinkSync, realpathSync } from 'fs';
import { join, posix } from 'path';

/** The folder on the disk, set by the cloud runner in an image that has the programs. */
export const SANDBOX_SYSTEM_ENV = 'NEXGILE_SANDBOX_SYSTEM';
/** For the `bwrap` that the Claude CLI starts: these commands belong to a session that is kept apart from the workspace. */
export const SANDBOX_APART_ENV = 'NEXGILE_SANDBOX_APART';
/** In the folder, while it can be used. */
export const SYSTEM_READY_FILE = 'ready';
/** Where a command finds the image's own folders; the image has the mount points. */
export const IMAGE_SYSTEM_FOLDER = '/opt/nexgile/image';
/** The container's own files in /etc, which change while it runs. */
const LIVE_FILES = ['/etc/resolv.conf', '/etc/hosts', '/etc/hostname'] as const;

export interface SystemTree {
  folder: string;
  /** The folders of the image in /opt; what is installed there comes beside them. */
  opt: readonly string[];
  /** Files of the container that stand in place of the copies. */
  live: readonly string[];
  /** Links of the image in /run, such as the one to the socket of Docker. */
  run: readonly { path: string; target: string }[];
}

/** The system folders of the workspace, as a sandbox that starts now gets them; null: the image's. */
export function systemTree(folder: string | null | undefined): SystemTree | null {
  return folder && existsSync(join(folder, SYSTEM_READY_FILE)) ? describeSystemTree(folder) : null;
}

export function describeSystemTree(folder: string): SystemTree {
  return {
    folder,
    opt: entriesOf('/opt').filter(entry => entry.isDirectory()).map(entry => `/opt/${entry.name}`),
    live: LIVE_FILES.filter(file => existsSync(file) && isItself(file)),
    run: entriesOf('/run').filter(entry => entry.isSymbolicLink()).map(entry => ({ path: `/run/${entry.name}`, target: readlinkSync(`/run/${entry.name}`) })),
  };
}

function entriesOf(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  } catch {
    return [];
  }
}

/** A link in place of one of these files leads elsewhere already. */
function isItself(file: string): boolean {
  try {
    return realpathSync(file) === file;
  } catch {
    return false;
  }
}

/** Bubblewrap's arguments for it, right after the image is bound at `/`. */
export function systemTreeArgs({ folder, opt, live, run }: SystemTree): string[] {
  const at = (name: string) => posix.join(folder, name);
  return [
    ...['usr', 'etc', 'var', 'opt'].flatMap(name => ['--ro-bind', at(name), `/${name}`, '--bind', at(name), at(name)]),
    ...opt.flatMap(path => ['--ro-bind', path, path]),
    ...['usr', 'etc', 'var'].flatMap(name => ['--ro-bind', `/${name}`, `${IMAGE_SYSTEM_FOLDER}/${name}`]),
    ...live.flatMap(file => ['--ro-bind', file, file]),
    // Services keep their sockets and numbers there
    '--tmpfs', '/run', '--dir', '/run/lock',
    ...run.flatMap(({ path, target }) => ['--symlink', target, path]),
  ];
}
