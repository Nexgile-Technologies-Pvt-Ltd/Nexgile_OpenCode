/**
 * What `dev` keeps for one folder, in `.nexgile/dev`: its keys, its port, the settings and the log of the Runtime. The names begin with a
 * dot, so nothing of it is in a package, and git does not see it. Whoever deletes it begins anew.
 */
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateKeys } from '@nexgile/agent-spec/release'
import type { Surroundings } from '../command.ts'
import { fileError } from '../exit.ts'
import { shown } from '../folder.ts'
import { writeWhole } from '../whole-file.ts'

/** They open nothing but the Runtime and the database of this folder, on this machine. */
export interface Keys {
  /** Names the database, the containers and the lock. */
  id: string
  /** The folder for which they were made. */
  folder: string
  /** Lets a browser in as one of the made-up people. */
  development: string
  encryption: string
  database: string
  signing: { private_key: string; public_key: string }
}

/** What may be lost. */
export interface State {
  port?: number
  /** The files that became the active release, by their digest, and with which release that is. */
  active?: { digest: string; release: string; version: string }
  /** The knowledge bases that `dev` has made, and what it has put into them. */
  bases?: Record<string, { digest: string; documents: string[] }>
  /** What one answer has cost with each judge the last time, in US dollars: so much it will cost again. */
  judging?: Record<string, number>
}

export interface Place {
  /** The folder of the package. */
  folder: string
  /** `.nexgile/dev` in it, or `replay` or `test` in place of `dev`. */
  root: string
  keys: Keys
  state: State
  path(name: string): string
  show(name: string): string
  keep(state: State): void
}

const isKeys = (value: unknown): value is Keys => {
  const keys = value as Keys | null
  return typeof keys?.id === 'string' && /^[0-9a-f]{12}$/.test(keys.id) && [keys.folder, keys.development, keys.encryption, keys.database, keys.signing?.private_key, keys.signing?.public_key].every((one) => typeof one === 'string' && one !== '')
}

function read<T>(path: string, is: (value: unknown) => value is T): T | null {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return is(value) ? value : null
  } catch {
    // not there, or cut off by a full disk: a new one is as good
    return null
  }
}

const random = (bytes: number): string => randomBytes(bytes).toString('base64url')

/** `replay` and `test` have a database and runs of their own, so that they begin anew each time and change nothing of the others. */
export const PLACES = ['dev', 'replay', 'test'] as const
export type PlaceName = (typeof PLACES)[number]
const rootIn = (folder: string, name: PlaceName): string => join(folder, '.nexgile', name)
export const hasPlace = (folder: string, name: PlaceName = 'dev'): boolean => existsSync(join(rootIn(folder, name), 'keys.json'))

export async function openPlace(given: string, { cwd }: Surroundings, name: PlaceName = 'dev'): Promise<Place> {
  const folder = realpathSync(given)
  const root = rootIn(folder, name)
  const path = (name: string) => join(root, name)
  const show = (name: string) => shown(path(name), cwd)
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    if (!existsSync(path('.gitignore'))) writeFileSync(path('.gitignore'), '*\n')
  } catch (err) {
    throw fileError(err, shown(root, cwd), 'write')
  }
  let keys = read(path('keys.json'), isKeys)
  // of a folder that was copied, both would work with one database. One that was moved keeps what it has
  const isCopy = keys !== null && keys.folder !== folder && hasPlace(keys.folder, name)
  if (keys === null || isCopy || keys.folder !== folder) {
    keys = keys === null || isCopy
      ? { id: randomBytes(6).toString('hex'), folder, development: random(32), encryption: randomBytes(32).toString('base64'), database: random(24), signing: await generateKeys() }
      : { ...keys, folder }
    await writeWhole([{ path: path('keys.json'), bytes: new TextEncoder().encode(`${JSON.stringify(keys, null, 2)}\n`), secret: true }], 'replace', () => show('keys.json'))
  }
  const place: Place = {
    folder, root, keys, path, show,
    state: isCopy ? {} : (read(path('state.json'), (value): value is State => typeof value === 'object' && value !== null) ?? {}),
    keep(state) {
      place.state = state
      try {
        writeFileSync(path('state.json'), `${JSON.stringify(state)}\n`)
      } catch {
        // it only saves work at the next start
      }
    },
  }
  return place
}

/** A short name of a text, for what needs one that is the same each time. */
export const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex')
