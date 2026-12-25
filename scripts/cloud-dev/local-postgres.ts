/**
 * Finding PostgreSQL's programs on a developer's machine: Windows, macOS and Linux. `bun run local:dev --local-db` and
 * `bun run agents:dev` both start a cluster of their own with them, without Docker.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { delimiter, join } from 'node:path'

export const MIN_POSTGRES_MAJOR = 16

/** The name of a program's file: with `.exe` on Windows. */
export const exe = (name: string) => (process.platform === 'win32' ? `${name}.exe` : name)

/** The major version of a `postgres --version` or `pg_ctl --version` line, or null. */
export function postgresMajor(versionLine: string): number | null {
  const m = /\(PostgreSQL\)\s+(\d+)/.exec(versionLine)
  return m ? Number(m[1]) : null
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** Where PostgreSQL's programs usually are, newest first, after the folders of PATH. */
export function postgresBinCandidates(platform: NodeJS.Platform, pathVar: string, list: (dir: string) => string[] = safeList, sep: string = delimiter): string[] {
  const out = pathVar.split(sep).filter(Boolean)
  const versioned = (root: string, bin: (name: string) => string, pick: (name: string) => number | null) => {
    const found = list(root)
      .map(name => ({ name, major: pick(name) }))
      .filter((e): e is { name: string; major: number } => e.major !== null)
    for (const e of found.sort((a, b) => b.major - a.major)) out.push(bin(e.name))
  }
  const digits = (name: string) => (/^\d+$/.test(name) ? Number(name) : null)
  if (platform === 'win32') {
    versioned('C:\\Program Files\\PostgreSQL', name => `C:\\Program Files\\PostgreSQL\\${name}\\bin`, digits)
  } else if (platform === 'darwin') {
    const brew = (name: string) => {
      const m = /^postgresql@(\d+)$/.exec(name)
      return m ? Number(m[1]) : null
    }
    versioned('/opt/homebrew/opt', name => `/opt/homebrew/opt/${name}/bin`, brew)
    versioned('/usr/local/opt', name => `/usr/local/opt/${name}/bin`, brew)
    out.push('/Applications/Postgres.app/Contents/Versions/latest/bin')
  } else {
    versioned('/usr/lib/postgresql', name => `/usr/lib/postgresql/${name}/bin`, digits)
    versioned('/usr/pgsql', name => `/usr/pgsql/${name}/bin`, digits)
  }
  return [...new Set(out)]
}

export type LocatedPostgres = { dir: string; major: number } | { missing: true } | { tooOld: number }

/**
 * The first folder that holds `pg_ctl` and `initdb` of PostgreSQL 16 or later. Otherwise: the newest older version
 * that is there, or that none is. `versionOf` runs `pg_ctl --version` in a folder.
 */
export function locatePostgres(candidates: readonly string[], versionOf: (dir: string) => string | null = pgCtlVersion): LocatedPostgres {
  let tooOld: number | null = null
  for (const dir of candidates) {
    const line = versionOf(dir)
    const major = line === null ? null : postgresMajor(line)
    if (major === null) continue
    if (major >= MIN_POSTGRES_MAJOR) return { dir, major }
    tooOld = Math.max(tooOld ?? 0, major)
  }
  return tooOld === null ? { missing: true } : { tooOld }
}

function pgCtlVersion(dir: string): string | null {
  if (!existsSync(join(dir, exe('pg_ctl'))) || !existsSync(join(dir, exe('initdb')))) return null
  const r = spawnSync(join(dir, exe('pg_ctl')), ['--version'], { encoding: 'utf8', windowsHide: true })
  return r.status === 0 ? r.stdout : null
}
