/** The files of a package as the code editor lists them: by their kind, in the order of the package format. */
import { PACKAGE_PARTS, partOfPath, PART_NAMES, type PartName } from '@nexgile/agent-spec/schema'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { Changes } from './code-store'

export type FileMark = 'new' | 'changed' | 'deleted'
export interface ListedFile {
  path: string
  /** The id of the thing in the file, or the path when the file is the only one of its kind. */
  name: string
  mark: FileMark | null
}
/** `package`: the files that exist once. `other`: files that this version of the app does not know. */
export type FileGroupName = PartName | 'package' | 'other'
export interface FileGroup {
  name: FileGroupName
  files: ListedFile[]
}

const SINGLE = new Set<PartName>(PART_NAMES.filter((part) => PACKAGE_PARTS[part].after === undefined))
const ORDER: readonly FileGroupName[] = ['package', ...PART_NAMES.filter((part) => !SINGLE.has(part) && part !== 'skillFiles'), 'other']

/** `files` are the files of the version. A deleted one is still listed, so that the person can take it back. */
export function groupsOf(files: PackageFiles, changes: Changes): FileGroup[] {
  const groups = new Map<FileGroupName, ListedFile[]>()
  for (const path of [...new Set([...files.keys(), ...changes.keys()])].sort()) {
    const { part, id } = partOfPath(path) ?? {}
    // the files of a skill stand below its text: `letters`, `letters/references/tone.md`
    const group = part === undefined ? 'other' : SINGLE.has(part) ? 'package' : part === 'skillFiles' ? 'skills' : part
    const change = changes.get(path)
    const mark: FileMark | null = change === undefined ? null : change === null ? 'deleted' : files.has(path) ? 'changed' : 'new'
    const listed: ListedFile = { path, name: id ?? path, mark }
    const others = groups.get(group)
    if (others) others.push(listed)
    else groups.set(group, [listed])
  }
  return ORDER.flatMap((name) => (groups.has(name) ? [{ name, files: groups.get(name)! }] : []))
}
