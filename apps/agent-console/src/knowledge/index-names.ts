/** What the pages call the stores of a company and an index in one of them (KBS-7). The form has its own words (`index-form.ts`), and comes only when somebody opens it. */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'

export type IndexNow = Answer<'knowledge_bases.index'>
export type Store = IndexNow['stores'][number]

const AT: Readonly<Partial<Record<Store['store'], TextKey>>> = {
  'vertex-ai-search': 'bases.index.at.google', 'rag-engine': 'bases.index.at.google', 'azure-ai-search': 'bases.index.at.azure', neptune: 'bases.index.at.aws', 'neptune-analytics': 'bases.index.at.aws', pinecone: 'bases.index.at.hosted', 'mongodb-atlas': 'bases.index.at.hosted',
}
/** Who runs it, below its name. */
export const atText = ({ t }: Pick<Texts, 't'>, store: Store['store']): string => t(AT[store] ?? 'bases.index.at.own')

/** Those that a company asks for first. The others stand behind one card, so that nobody reads through all of them. */
const FIRST: readonly Store['store'][] = ['vertex-ai-search', 'rag-engine']
const SHOWN = 6
export function firstStores(stores: readonly Store[]): { first: Store[]; more: Store[] } {
  const rank = ({ store }: Store): number => (FIRST.includes(store) ? FIRST.indexOf(store) : FIRST.length)
  const all = stores.toSorted((a, b) => rank(a) - rank(b))
  // a card for one alone would take as much room as that one
  return all.length <= SHOWN + 1 ? { first: all, more: [] } : { first: all.slice(0, SHOWN), more: all.slice(SHOWN) }
}
