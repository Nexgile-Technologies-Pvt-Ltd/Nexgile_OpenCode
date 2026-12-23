/**
 * Running a test's child process as an unprivileged user. The runner refuses `platform` mode as root
 * (RUN-01 step 4), and CI containers often run as root: there the child runs as uid 65534 through
 * `setpriv`, with a copy of this Bun that user can execute (root's home is not readable by others).
 * As any other user the child just runs as that user.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

export const NOBODY = 65534

export const isRoot = (): boolean => process.getuid?.() === 0

/** Whether a root test run can drop to uid 65534 (`setpriv` from util-linux). */
export function canDropRoot(): boolean {
  return spawnSync('setpriv', ['--version']).status === 0
}

/** A copy of this Bun that uid 65534 can execute. For root it is outside /tmp: a sandboxed command has a /tmp of its own. */
export function unprivilegedBun(): string {
  const dir = join(isRoot() ? '/var/tmp' : tmpdir(), 'nexgile-test-bun')
  const target = join(dir, 'bun')
  mkdirSync(dir, { recursive: true, mode: 0o755 })
  chmodSync(dir, 0o755)
  const source = process.execPath
  if (!existsSync(target) || statSync(target).size !== statSync(source).size) {
    copyFileSync(source, `${target}.tmp`)
    chmodSync(`${target}.tmp`, 0o755)
    spawnSync('mv', ['-f', `${target}.tmp`, target])
  }
  return target
}

/**
 * This process's PATH for the child. The runner's user cannot open anything under root's home, such as a git wrapper that a
 * developer's shell puts first.
 */
export function unprivilegedPath(): string {
  const path = process.env.PATH ?? ''
  return isRoot() ? path.split(delimiter).filter(p => p !== homedir() && !p.startsWith(`${homedir()}/`)).join(delimiter) : path
}

/**
 * The command that runs `bun <args>` without root: `[bun, ...args]` for a normal user, or
 * `setpriv --reuid=65534 ... <bun copy> ...args` for root. Null when root cannot drop privileges.
 */
export function unprivilegedBunCommand(args: string[]): string[] | null {
  if (!isRoot()) return [process.execPath, ...args]
  if (!canDropRoot()) return null
  return ['setpriv', `--reuid=${NOBODY}`, `--regid=${NOBODY}`, '--clear-groups', unprivilegedBun(), ...args]
}

/** Gives a folder (and what is in it) to the user the child runs as. */
export function giveToChild(path: string): void {
  if (isRoot()) spawnSync('chown', ['-R', `${NOBODY}:${NOBODY}`, path])
}
