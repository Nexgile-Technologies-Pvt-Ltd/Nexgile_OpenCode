/**
 * OLD-1: a handbook that lies in Knowledge in no folder. A comparison is always with a folder or a connected source, so the file
 * gets a folder of its own name when it is chosen.
 */
import { createIdempotencyKey, KNOWLEDGE_FOLDER_NAME_MAX_CHARS, type KnowledgeFile } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { ProjectParams } from './useOldSystem'

export type LooseFile = Pick<KnowledgeFile, 'id' | 'name'>

/** The files that can be the handbook: those whose text can be read. What a connected source brought is chosen with its source. */
export const canBeHandbook = (file: Pick<KnowledgeFile, 'kind' | 'status' | 'source' | 'folderId' | 'withdrawn' | 'attachedTo' | 'recording' | 'meeting'>): boolean =>
  file.kind === 'file' && file.status === 'ready' && file.source === null && file.folderId === null && file.withdrawn === null && file.attachedTo === null && !file.recording && !file.meeting

/** The first hundred, by name: whoever has more has put them in order, or finds the others under Knowledge. */
export async function readLooseFiles(client: SpecsClient, params: ProjectParams): Promise<LooseFile[]> {
  const { items } = await client.call('specs.knowledge.project.list', { params, query: { folderId: 'none', kind: 'file', limit: 100 } })
  return items.filter(canBeHandbook).map(({ id, name }) => ({ id, name }))
}

/** "Handbook 2009.pdf" goes in "Handbook 2009"; the second one of that name in "Handbook 2009 (2)". */
export function folderNameOf(fileName: string, nth = 1): string {
  const end = nth > 1 ? ` (${nth})` : ''
  const name = fileName.replace(/(?<=.)\.[^.\s]{1,10}$/, '').trim() || fileName
  const room = KNOWLEDGE_FOLDER_NAME_MAX_CHARS - end.length
  let cut = name.slice(0, room)
  // half of a character is not one
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1)
  return cut.trimEnd() + end
}

const NAMES_TRIED = 9

/** Puts the file in a new folder of its name, and says which. An empty folder is not left behind when the file cannot go there. */
export async function giveFolder(client: SpecsClient, params: ProjectParams, file: LooseFile): Promise<string> {
  for (let nth = 1; ; nth++) {
    let folderId: string
    try {
      folderId = (await client.call('specs.knowledge.project.folders.create', { params, body: { name: folderNameOf(file.name, nth) } }, { idempotencyKey: createIdempotencyKey() })).folder.id
    } catch (error) {
      if (codeOf(error) === 'name_taken' && nth < NAMES_TRIED) continue
      throw error
    }
    try {
      await client.call('specs.knowledge.update', { params: { orgId: params.orgId, fileId: file.id }, body: { folderId } })
      return folderId
    } catch (error) {
      await client.call('specs.knowledge.folders.delete', { params: { orgId: params.orgId, folderId } }).catch(() => undefined)
      throw error
    }
  }
}
