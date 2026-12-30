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

/** Those that stand on the page at once. The others stand behind one card, so that nobody reads through all of them. */
const FIRST: readonly Store['store'][] = ['vertex-ai-search', 'rag-engine', 'neo4j', 'singlestore', 'yugabytedb', 'arangodb']
const SHOWN = 6
function firstStores(stores: readonly Store[]): { first: Store[]; more: Store[] } {
  const rank = ({ store }: Store): number => (FIRST.includes(store) ? FIRST.indexOf(store) : FIRST.length)
  const all = stores.toSorted((a, b) => rank(a) - rank(b))
  // a card for one alone would take as much room as that one
  return all.length <= SHOWN + 1 ? { first: all, more: [] } : { first: all.slice(0, SHOWN), more: all.slice(SHOWN) }
}
/** What the page shows of them: the first ones, and all as soon as somebody wants to see them or has chosen one of the others. */
export function storesShown(stores: readonly Store[], chosen: Store | null, isOpen: boolean): { shown: Store[]; left: Store[] } {
  const { first, more } = firstStores(stores)
  return isOpen || (chosen !== null && more.includes(chosen)) ? { shown: [...first, ...more], left: [] } : { shown: first, left: more }
}
/** Whose rows stand in the table of what each store does: the first ones, and the one that is chosen. All of them are a long way on a phone. */
export function storesCompared(stores: readonly Store[], chosen: Store | null, isOpen: boolean): Store[] {
  const { first, more } = firstStores(stores)
  return [...first, ...more.filter((one) => isOpen || one === chosen)]
}

/** An index that is there already, or one that the Runtime makes. */
export type Use = 'read' | 'write'
export type Doing = Store['does']['read']
