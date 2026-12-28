/**
 * A step whose answer never came (SAF-1). These routes take no key for a repeated press: the answer is the whole page with its secret words, and the
 * service would have to store it. Nothing happens twice all the same, because each step names the draft as the person saw it. So the page is asked
 * whether the step is done, and only when it is not does the person hear of a failure.
 */
import type { StudioContentRulesPage } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import type { StudioClient } from '../home-store'
import { isPassing } from '../studio-errors'

export async function sure(client: StudioClient, orgId: string, send: () => Promise<StudioContentRulesPage>, isDone: (page: StudioContentRulesPage) => boolean): Promise<StudioContentRulesPage> {
  try {
    return await send()
  } catch (error) {
    // the second press after a lost answer hears that the draft is another one by now
    if (!isPassing(error) && codeOf(error) !== 'conflict') throw error
    const page = await client.call('studio.contentRules.page', { params: { orgId } }).catch(() => null)
    if (page && isDone(page)) return page
    throw error
  }
}

const same = (a: string | undefined, b: string): boolean => a !== undefined && a.trim() === b.trim()
/** What each step leaves behind. `id`: of the draft that it was about. */
export const DONE = {
  ask: (id: string, words: string) => ({ draft }: StudioContentRulesPage): boolean => draft?.version.id === id && draft.version.state !== 'draft' && same(draft.version.asked?.words, words),
  withdraw: (id: string) => ({ draft }: StudioContentRulesPage): boolean => draft?.version.id === id && draft.version.state === 'draft',
  discard: (id: string) => ({ draft, newest }: StudioContentRulesPage): boolean => draft?.version.id !== id && newest?.version.id !== id,
  approve: (id: string, words: string) => ({ draft, newest }: StudioContentRulesPage): boolean => [draft, newest].some((at) => at?.version.id === id && same(at.version.approved?.words, words)),
  refuse: (id: string, words: string) => ({ draft }: StudioContentRulesPage): boolean => draft?.version.id === id && draft.version.state === 'draft' && same(draft.version.refused?.words, words),
  sign: (id: string) => ({ newest }: StudioContentRulesPage): boolean => newest?.version.id === id,
  goBack: (to: number) => ({ draft }: StudioContentRulesPage): boolean => draft?.version.backTo === to && draft.version.state === 'draft' && draft.version.revision === 1,
} as const
