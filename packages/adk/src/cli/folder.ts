/** The files of a package on a disk. */
import { lstatSync, readdirSync, readFileSync, statSync, type Dirent } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { Surroundings } from './command.ts'
import { EXIT, CommandError, fileError } from './exit.ts'
import type { Finding } from './findings.ts'
import { compareText } from './text.ts'

export interface PackageFolder {
  /** The whole path. */
  folder: string
  files: Map<string, Uint8Array>
  /** Files that are there and could not be taken. */
  findings: Finding[]
  /** The path that people see for a path in the package. */
  show(file: string): string
}

/** A path as people see it: from where they stand if it is there or below, else whole. With `/`, which editors on Windows know too. */
export function shown(path: string, cwd: string): string {
  const near = relative(cwd, path)
  return (near === '' ? '.' : near.startsWith('..') ? path : near).split(sep).join('/')
}

/**
 * Reads the folder. Names that begin with a dot are no part of a package, so `.git` may be there. A link is not followed: it could lead
 * out of the folder, and the other end would not be in the release.
 */
export function readFolder(word: string | undefined, { cwd }: Surroundings): PackageFolder {
  const folder = resolve(cwd, word ?? '.')
  const show = (file: string) => shown(file === '' ? folder : join(folder, file), cwd)
  const stat = statSync(folder, { throwIfNoEntry: false })
  if (!stat) throw new CommandError(EXIT.wrongUse, 'no_folder', `There is no folder ${show('')}.`)
  if (!stat.isDirectory()) throw new CommandError(EXIT.wrongUse, 'no_folder', `${show('')} is no folder. Give the folder in which agent-package.yaml stands.`)
  const files = new Map<string, Uint8Array>()
  const findings: Finding[] = []
  const say = (file: string, code: string, message: string) => findings.push({ file: show(file), code, severity: 'error', place: '', message })
  let seen = 0

  const read = (before: string): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(join(folder, before), { withFileTypes: true }).sort((a, b) => compareText(a.name, b.name))
    } catch (err) {
      if (before === '') throw fileError(err, show(''), 'read')
      return void say(before, 'cannot_read', fileError(err, show(before), 'read').message)
    }
    for (const { name } of entries) {
      if (name.startsWith('.')) continue
      // a folder such as node_modules or a whole disk: enough is seen to say that this is no package
      if (++seen > PACKAGE_LIMITS.files) return
      const file = `${before}${name}`
      try {
        const entry = lstatSync(join(folder, file))
        if (entry.isDirectory()) read(`${file}/`)
        else if (!entry.isFile()) say(file, 'not_a_file', entry.isSymbolicLink() ? 'This is a link. Put the file itself here: a link would lead nowhere in the release.' : 'This is no file. A package holds files only.')
        else if (entry.size > PACKAGE_LIMITS.fileBytes) say(file, 'too_large', `A file has at most ${PACKAGE_LIMITS.fileBytes} bytes (1 MB). This one has ${entry.size}.`)
        else files.set(file, new Uint8Array(readFileSync(join(folder, file))))
      } catch (err) {
        say(file, 'cannot_read', fileError(err, show(file), 'read').message)
      }
    }
  }
  read('')
  if (seen > PACKAGE_LIMITS.files) throw new CommandError(EXIT.problem, 'too_large', `${show('')} holds more than ${PACKAGE_LIMITS.files} files and folders, and a package cannot. Is this the folder of the package?`)
  return { folder, files, findings, show }
}
