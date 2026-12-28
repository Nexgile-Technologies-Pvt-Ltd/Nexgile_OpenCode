/** What a project needs before one of its tables can be asked (DAT-4): its connection by name, and a head when nobody has begun the package yet. */
import { edit, idFrom } from '@nexgile/agent-spec/edit'
import { bytesOfDraft, type PackageFiles } from '@nexgile/agent-spec/files'
import type { StudioFileInput } from '@nexgile/platform-client'
import { idsOf } from '../../edit/new-things'

const HEAD = 'agent-package.yaml'

export interface ProjectWords {
  connection: string
  title: string
  about: string
  /** Who is responsible for the drafts. Without anybody the head has to wait: it names a person or a role. */
  owner: string | undefined
}

/** The files to write, none when all of it is there. A file with connections that cannot be read stays as it is, and the check names it. */
export function filesToAdd(files: PackageFiles, { connection, title, about, owner }: ProjectWords): StudioFileInput[] {
  const decoder = new TextDecoder()
  const added: StudioFileInput[] = []
  if (!files.has(HEAD) && owner !== undefined) {
    const head = { format: 'nexgile.agents/v1', name: idFrom(title, 'questions', new Set()), version: '0.1.0', title, description: about, owner }
    added.push({ path: HEAD, content: decoder.decode(bytesOfDraft(HEAD, head)) })
  }
  if (idsOf(files, 'connections').includes(connection)) return added
  const done = edit(files, { do: 'addThing', part: 'connections', id: connection, value: { kind: 'sql', access: 'itself' } })
  if (done.ok) added.push(...[...done.change].flatMap(([path, { after }]) => (after === null ? [] : [{ path, content: after }])))
  return added
}
