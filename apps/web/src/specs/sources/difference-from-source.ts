/**
 * QAL-2: lines of code that do not do what a place says any more (**No longer right**): they are written down as a difference, and on its page
 * somebody says which side is right. Said of the same change of the lines, or of the words of now, as **Still right** is.
 */
import type { RequirementSource } from '@nexgile/platform-client'
import { stillRightOf } from './model'
import type { SourcesClient } from './store'

export const DIFFERENCES_FLAG = 'specs.drift_differences'

/** Whether somebody may say it of this source: of lines of code that wait to be looked at, while no difference is known. */
export const mayBeWrong = (source: RequirementSource): boolean => source.code !== null && source.readable && !source.difference && stillRightOf(source) !== null

/** The number of the difference: a new one, or the one that is known. */
export async function differenceFromSource(client: SourcesClient, orgId: string, documentId: string, source: RequirementSource): Promise<number> {
  const said = stillRightOf(source)!
  const { number } = await client.call('specs.differences.fromSource', { params: { orgId, documentId, sourceId: source.id }, body: said.words === undefined ? { changedAt: said.changedAt! } : { words: said.words } })
  return number
}
