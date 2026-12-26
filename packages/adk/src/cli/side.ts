/** A package that somebody names on the command line: a folder, a project in code, or an archive of `build` or `sign`. */
import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { unpackPackage } from '@nexgile/agent-spec/release'
import type { Surroundings } from './command.ts'
import { checkFiles, findingsOf, MEMORY, type Checked } from './findings.ts'
import { checkFolder, openPackage, type PackageFolder } from './folder.ts'
import { MOST_RELEASE_BYTES, readNamed } from './named-file.ts'

export interface Side extends Checked {
  files: PackageFiles
  show(file: string): string
  project?: PackageFolder['project']
}

export async function readSide(word: string, around: Surroundings): Promise<Side> {
  const stat = statSync(resolve(around.cwd, word), { throwIfNoEntry: false })
  if (!stat?.isFile()) {
    const read = await openPackage(word, around)
    return { ...read, ...checkFolder(read) }
  }
  const { bytes, name } = readNamed(word, around, 'an archive', MOST_RELEASE_BYTES)
  const show = (file: string) => (file === '' ? name : `${name}/${file}`)
  const unpacked = unpackPackage(bytes)
  if (!unpacked.ok) return { package: null, open: null, files: new Map(), findings: findingsOf(unpacked.problems, show), hidden: { errors: 0, warnings: 0 }, show }
  const files = MEMORY.known(unpacked.files)
  return { ...checkFiles(files, show), files, show }
}
