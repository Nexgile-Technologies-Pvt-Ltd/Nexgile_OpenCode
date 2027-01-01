/**
 * What a person typed on the first page, on its way to the product they start in. It stays in the memory of the tab: the
 * words of a person belong into no address, where the browser's history and a proxy's log would keep them.
 *
 * `take` answers once: the product's page starts with the words, and a later visit of the same page starts empty.
 */
import type { ChatRepository } from '../cloud/agents/repository-search'
import type { HomeProduct } from './suggest-product'

/** Chat prompts share the agent message limit, including edits after a failed start. */
export const START_TEXT_MAX = 10_000

export interface HomeDraft {
  text: string
  files?: readonly File[]
  /** The code it is about. */
  repository?: ChatRepository | null
  /** The words are about code, and nobody said which: the page asks before it starts. */
  isWhereAsked?: boolean
}

/** `map`: a question for Ask of the company map (USE-10). */
type Taker = HomeProduct | 'map'

let waiting: { product: Taker; orgSlug: string; draft: HomeDraft } | null = null

export function handOver(product: Taker, orgSlug: string, draft: HomeDraft): void {
  const isEmpty = draft.text.trim() === '' && !draft.files?.length && !draft.repository
  waiting = isEmpty ? null : { product, orgSlug, draft }
}

/** The draft for this product in this organisation, if one is on its way. */
export function takeDraft(product: Taker, orgSlug: string): HomeDraft | null {
  if (waiting === null || waiting.product !== product || waiting.orgSlug !== orgSlug) return null
  const { draft } = waiting
  waiting = null
  return draft
}

/** A sign-out, and a test, forget it. */
export function forgetDraft(): void {
  waiting = null
}
