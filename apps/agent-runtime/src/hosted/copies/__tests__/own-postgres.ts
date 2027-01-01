/** A PostgreSQL of its own for a test, as the machine of a hosted Runtime has one. PostgreSQL refuses to run as root, so there its programs run as the user `postgres`. */
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Where this machine has the programs of a PostgreSQL. Which version it is differs from machine to machine. */
export const REAL = ['/usr/lib/postgresql/18/bin', '/usr/lib/postgresql/17/bin', '/usr/lib/postgresql/16/bin'].find((one) => existsSync(join(one, 'initdb')))
export const HAS_POSTGRES = REAL !== undefined

/** A folder for a volume, and the folder with the programs. */
export async function ownPostgres(): Promise<{ folder: string; bin: string; remove(): Promise<void> }> {
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-own-pg-'))
  const remove = () => rm(folder, { recursive: true, force: true })
  if (process.getuid?.() !== 0) return { folder, bin: REAL!, remove }
  const bin = join(folder, 'bin')
  await mkdir(bin)
  /** The volume belongs to root: before something is written there for the first time, the other user may. Its log goes out through a folder that both use. */
  const opens = 'd=$(dirname "$one"); mkdir -p "$d/log.out"; chmod 777 "$d" "$d/log.out"'
  const before: Readonly<Record<string, string>> = {
    initdb: `for one in "$@"; do case "$one" in --pwfile=*) chown postgres "\${one#--pwfile=}";; /*) ${opens};; esac; done\n`,
    // the script stands before the folders into which it unpacks
    sh: `one="$4"; case "$one" in /*) ${opens};; esac\n`,
  }
  for (const name of ['initdb', 'postgres', 'pg_dump', 'pg_restore', 'pg_basebackup', 'sh']) {
    await writeFile(join(bin, name), `#!/bin/sh\n${before[name] ?? ''}exec setpriv --reuid=postgres --regid=postgres --clear-groups ${name === 'sh' ? '/bin/sh' : join(REAL!, name)} "$@"\n`, { mode: 0o755 })
  }
  await chmod(folder, 0o777)
  return { folder, bin, remove }
}
