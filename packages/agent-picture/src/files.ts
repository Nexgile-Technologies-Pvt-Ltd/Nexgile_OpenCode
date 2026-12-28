/** The workflows of a package that lies there as files. It is a part of its own (`@nexgile/agent-picture/files`), because it brings everything along that reads YAML. */
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { isFields, textOf } from './picture.ts'

/** The titles of the files that were read. A file that changes is another array (`PackageMemory`), so only that one is read again. */
const TITLES = new WeakMap<Uint8Array, string>()
const WORKFLOW_FILE = /^workflows\/([^/]+)\.yaml$/
export interface WorkflowOfPackage {
  id: string
  path: string
  title: string
}
/** The workflows of a package with their titles, those too whose file cannot be read. */
export function workflowsOf(files: PackageFiles): WorkflowOfPackage[] {
  return [...files.keys()].sort().flatMap((path) => {
    const id = WORKFLOW_FILE.exec(path)?.[1]
    if (!id) return []
    const bytes = files.get(path)!
    if (!TITLES.has(bytes)) {
      const value = lookAt(files, path)?.value
      TITLES.set(bytes, isFields(value) ? textOf(value.title) : '')
    }
    return [{ id, path, title: TITLES.get(bytes) || id }]
  })
}
