/**
 * A version of a project as one file that a person can keep, send and take in again (FLW-8, docs/agents/package-as-file.md), with its notes. Pure: it
 * runs in a process of its own (`../reading`), because a large package takes seconds to be packed.
 */
import { packAsFile, type PackageFileKind } from '@nexgile/agent-spec/as-file'
import { valueOfFile } from '@nexgile/agent-spec/files'
import { filePath, idProblem, VersionSchema } from '@nexgile/agent-spec/schema'
import { secretPlaces } from '@nexgile/agent-spec/secrets'

export interface SaveAsFileTask {
  files: Array<[path: string, content: string]>
  as: PackageFileKind
}
export type SavedAsFile =
  /** `name` and `version` as the head of the package says them; null for what it does not say. */
  | { ok: true; file: Uint8Array; name: string | null; version: string | null }
  /** Each file with something that looks like a key, a token or a password, and the line of the first one in it. */
  | { ok: false; why: 'secret'; places: Array<{ path: string; line: number }> }
  | { ok: false; why: 'cannot_pack'; message: string }

const encoder = new TextEncoder()

export function saveAsFile({ files, as }: SaveAsFileTask): SavedAsFile {
  // such a file goes to other people, and nobody can take it back
  const places = files.flatMap(([path, text]) => secretPlaces(text).map(([start]) => start).sort((a, b) => a - b).slice(0, 1).map((start) => ({ path, line: text.slice(0, start).split('\n').length })))
  if (places.length > 0) return { ok: false, why: 'secret', places }
  const bytes = new Map(files.map(([path, content]) => [path, encoder.encode(content)]))
  const packed = packAsFile(bytes, as)
  if (!packed.ok) return { ok: false, why: 'cannot_pack', message: packed.problems[0]!.message }
  const head = bytes.get(filePath('manifest'))
  const said = (head && valueOfFile(filePath('manifest'), head)) as { name?: unknown; version?: unknown } | undefined
  const [name, version] = [said?.name, said?.version]
  return { ok: true, file: packed.file, name: typeof name === 'string' && idProblem(name) === null ? name : null, version: VersionSchema.safeParse(version).data ?? null }
}
