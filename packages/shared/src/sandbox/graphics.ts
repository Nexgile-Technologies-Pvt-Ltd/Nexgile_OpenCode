/**
 * The graphics card of a cloud workspace (MCH-10, #2335), as its commands get it.
 *
 * Its container has the card's devices in `/dev` and the libraries of its driver among the files of `/usr`, both put there by
 * the machine. A sandboxed command has a `/dev` of its own, and with system packages (`system-tree.ts`) also a `/usr` of its
 * own. So the runner says at its start which devices there are and links the libraries in a folder (its `graphics.ts`), and
 * each command gets the devices, that folder and what makes programs look in it.
 */
import { type Dirent, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** What every container has, and the processor's virtualisation, which only a phone gets (MCH-8). */
const USUAL = ['null', 'zero', 'full', 'random', 'urandom', 'tty', 'console', 'ptmx', 'kvm'] as const;
/** Folders in which no device of a card is. */
const NOT_IN = ['pts', 'shm', 'mqueue', 'hugepages', 'fd'] as const;

/** For `sh` in a container that has no program of ours: one path for each device that `devicesOfCard` finds. */
export const FIND_DEVICES = `find /dev \\( ${NOT_IN.map((name) => `-path /dev/${name}`).join(' -o ')} \\) -prune -o -type c ${USUAL.map((name) => `! -path /dev/${name}`).join(' ')} -print`;

/**
 * The devices that a container has beyond what every container has, sorted. It gets only what its machine gives it, so that is
 * the card, whoever made it: `/dev/nvidia0` and its companions, `/dev/kfd`, `/dev/dri/renderD128`.
 */
export function devicesOfCard(root = '/dev'): string[] {
  const found: string[] = [];
  const look = (folder: string, isTop: boolean): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!isTop || !(NOT_IN as readonly string[]).includes(entry.name)) look(path, false);
      } else if (entry.isCharacterDevice() && !(isTop && (USUAL as readonly string[]).includes(entry.name)) && !path.includes(':')) found.push(path);
    }
  };
  look(root, true);
  return found.sort();
}

/** The devices, separated by colons; set by the cloud runner in a workspace with a card. */
export const SANDBOX_CARD_ENV = 'NEXGILE_SANDBOX_CARD';
/** Where the runner links the libraries and programs of the card's driver. `infra/runner/etc/commands.sh` names it too. */
export const CARD_FOLDER = '/tmp/.nexgile-graphics';
/**
 * In that folder, each with `lib` and `bin`: links to the files where a command finds them that has the workspace's own system
 * folders, and that has the image's. In the other case a link leads nowhere, and the loader takes the next.
 */
export const CARD_LINKS = ['workspace', 'image'] as const;
/** More than the driver, such as the libraries of CUDA: the machine mounts them there when its administrator named an image with them. */
export const GRAPHICS_LIBRARIES_FOLDER = '/opt/graphics';

/** The devices of this workspace's card. Only below `/dev`: they are bound into the sandbox as they are. */
export function cardDevices(value: string | undefined): string[] {
  return (value ?? '').split(':').filter(path => /^\/dev\/[\w.,/-]+$/.test(path) && !path.split('/').includes('..'));
}

/** What a program needs to find the libraries (`infra/runner/etc/commands.sh` adds the folders with programs to the PATH). */
export function cardCommandEnv(inherited = process.env.LD_LIBRARY_PATH, libraries = GRAPHICS_LIBRARIES_FOLDER): Record<string, string> {
  const has = (path: string) => existsSync(join(libraries, path));
  const folders = [...CARD_LINKS.map(name => `${CARD_FOLDER}/${name}/lib`), ...['lib64', 'lib'].filter(has).map(name => `${libraries}/${name}`)];
  return {
    LD_LIBRARY_PATH: [...(inherited ? [inherited] : []), ...folders].join(':'),
    // The compiler of CUDA, for programs that build an extension of their own
    ...(has('bin/nvcc') ? { CUDA_HOME: libraries, CUDA_PATH: libraries } : {}),
  };
}
