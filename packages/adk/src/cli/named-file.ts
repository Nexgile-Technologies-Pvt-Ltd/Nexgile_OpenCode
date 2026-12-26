/** Files that somebody names on the command line: archives and keys. */
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { RELEASE_LIMITS } from '@nexgile/agent-spec/release'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { Surroundings } from './command.ts'
import { CommandError, EXIT, fileError } from './exit.ts'
import { shown } from './folder.ts'

/** A release cannot have more bytes: the package, the report and the statement as they are, and the heads between the files. */
export const MOST_RELEASE_BYTES = PACKAGE_LIMITS.packageBytes + RELEASE_LIMITS.reportBytes + RELEASE_LIMITS.statementBytes + (PACKAGE_LIMITS.files + 4) * 2048

export interface NamedFile {
  bytes: Uint8Array
  /** The path as people see it. */
  name: string
  /** Others on this machine may read it. Always false on Windows, which knows other rights. */
  openToOthers: boolean
}

/** `most`: more bytes than this are refused before they are read. */
export function readNamed(word: string, { cwd, windows }: Pick<Surroundings, 'cwd' | 'windows'>, what: string, most: number): NamedFile {
  const path = resolve(cwd, word)
  const name = shown(path, cwd)
  const stat = statSync(path, { throwIfNoEntry: false })
  if (!stat) throw new CommandError(EXIT.wrongUse, 'no_file', `There is no file ${name}. Give ${what}.`)
  if (!stat.isFile()) throw new CommandError(EXIT.wrongUse, 'no_file', `${name} is no file. Give ${what}.`)
  if (stat.size > most) throw new CommandError(EXIT.problem, 'too_large', `${name} has ${stat.size} bytes, and that is too much for ${what}.`)
  try {
    return { bytes: new Uint8Array(readFileSync(path)), name, openToOthers: !windows && (stat.mode & 0o077) !== 0 }
  } catch (err) {
    throw fileError(err, name, 'read')
  }
}
