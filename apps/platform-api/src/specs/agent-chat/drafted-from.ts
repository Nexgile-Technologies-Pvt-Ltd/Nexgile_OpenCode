/**
 * What the requirements said when the agent drafted a card. A card waits for its person as long as they like, and the text goes on
 * meanwhile: criterion 1.2 may say something else by then, or be gone. The proposal keeps the key of each criterion's words (as the
 * rules of a feature do, RUL-8), so that its button does not join the new thing to words that the agent never read without a word:
 *
 * - One that is gone refuses the card (nothing is made): what it asked for is not wanted any more, or stands somewhere else.
 * - One that was worded anew does not: what is made says so (`applied.reworded`), and a test case is marked to be looked at.
 *
 * The keys stay on the server (`shownProposals` in store.ts takes them out). A card from before they were kept has none, and is
 * applied as it was.
 */
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { criteriaTextOf } from '../../testing/store.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { wordingKey } from '../rule-certainty.ts'
import { textsOfPage } from '../work-items/lines.ts'

/** The key of each named criterion's words when the card was made, by its id. */
export interface DraftedFrom {
  criteriaKeys?: Record<string, string>
}

/** A spec's criteria now, by id. */
export type CriteriaTexts = ReadonlyMap<string, string>

export async function criteriaNow(tx: OrgTx, specId: string): Promise<CriteriaTexts> {
  return (await criteriaTextOf(tx, [specId])).get(specId) ?? new Map<string, string>()
}

/** DPH-7: what the page of a feature asks for now, by id: each rule, each criterion, and each requirement with its criteria. */
export async function featureCriteriaNow(tx: OrgTx, documentId: string, at: Date): Promise<CriteriaTexts> {
  await syncFeatureRules(tx, documentId, at)
  return textsOfPage(tx, documentId)
}

/** The words of `1.2`; of `1`, which a route of an API contract may name, those of all its criteria. Undefined: the spec has no such one. */
function wordsOf(texts: CriteriaTexts, id: string): string | undefined {
  const own = texts.get(id)
  if (own !== undefined || id.includes('.')) return own
  const all = [...texts].filter(([key]) => key.startsWith(`${id}.`)).map(([, text]) => text)
  return all.length > 0 ? all.join('\n') : undefined
}

/** What a new card keeps of the criteria `ids` it names; nothing when it names none. */
export function draftedFrom(texts: CriteriaTexts, ids: Iterable<string>): DraftedFrom {
  const keys: Record<string, string> = {}
  for (const id of ids) {
    const words = wordsOf(texts, id)
    if (words !== undefined) keys[id] = wordingKey(words)
  }
  return Object.keys(keys).length > 0 ? { criteriaKeys: keys } : {}
}

export const draftedKeys = (proposal: object): Readonly<Record<string, string>> => (proposal as DraftedFrom).criteriaKeys ?? {}

/** The criteria that were worded anew since the card was made, in the order of their numbers. */
export function rewordedSince(texts: CriteriaTexts, proposal: object): string[] {
  return Object.entries(draftedKeys(proposal))
    .filter(([id, key]) => {
      const words = wordsOf(texts, id)
      return words !== undefined && wordingKey(words) !== key
    })
    .map(([id]) => id)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
}

/** 409 `conflict` (`criterion_gone`, with its id) for a card that names a criterion which the spec, or the page of the feature, no longer has. */
export function refuseGoneCriteria(texts: CriteriaTexts, proposal: object): void {
  const gone = Object.keys(draftedKeys(proposal)).find((id) => wordsOf(texts, id) === undefined)
  if (gone === undefined) return
  throw new ApiError('conflict', `Criterion ${gone} is not there any more: nothing was created. Ask the agent to draft it again.`, { details: { reason: 'criterion_gone', criterionId: gone } })
}
