/** New entries get the ids that a map has free, and everything that came with them follows (GRF-2). */
import { type IdOf, followIds } from '../entry/references.ts'
import type { EntryContent } from '../entry/entry.ts'
import type { EntryKind } from '../kinds.ts'
import { type Content, groupOf, type MapKind, textOf } from './types.ts'

const WORD_OF_QUERY = /'(?:[^']|'')*'|[A-Za-z_]\w*/g
const inQuery = (id: string): string => id.replaceAll('-', '_')

/** The content with the ids that the map gave. `ids`: from `object/order` to `order-2`. The same content when it names none of them. */
export function withIds({ kind, content }: { kind: MapKind; content: Content }, ids: ReadonlyMap<string, string>): Content {
  if (ids.size === 0) return content
  const idOf: IdOf = (to: EntryKind, id) => ids.get(`${to}/${id}`)
  if (kind === 'example') {
    const names = new Map([...ids].flatMap(([key, id]) => (/^(?:object|thing|number)\//.test(key) ? [[inQuery(key.slice(key.indexOf('/') + 1)), inQuery(id)] as const] : [])))
    const query = textOf(content.query).replace(WORD_OF_QUERY, (word) => names.get(word) ?? word)
    return query === textOf(content.query) ? content : { ...content, query }
  }
  const followed = followIds(kind as EntryKind, content as Omit<EntryContent, 'id'>, idOf)
  if (kind !== 'read') return followed
  const call = groupOf(followed.call)
  if (!Array.isArray(call.question) || !call.question.some((id) => ids.has(`object/${textOf(id)}`))) return followed
  return { ...followed, call: { ...call, question: call.question.map((id) => ids.get(`object/${textOf(id)}`) ?? id) } }
}
