/** New entries get the ids that a map has free, and everything that came with them follows (GRF-2). */
import { withNewNames } from '@nexgile/agent-spec/changes'
import type { Json } from '@nexgile/agent-spec/schema'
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
  // its formula can name other numbers and tables too, and an amount the table that says its currency
  if (kind === 'number' || kind === 'object') return withNewNames(`${kind}s`, content as Json, (part, id) => ids.get(`${part.slice(0, -1)}/${id}`)) as Content
  const followed = followIds(kind as EntryKind, content as Omit<EntryContent, 'id'>, idOf)
  if (kind !== 'read') return followed
  const call = groupOf(followed.call)
  const lists = (['question', 'things'] as const).flatMap((field) => {
    const [names, kindOf] = [call[field], field === 'question' ? 'object' : 'thing']
    return Array.isArray(names) && names.some((id) => ids.has(`${kindOf}/${textOf(id)}`)) ? [[field, names.map((id) => ids.get(`${kindOf}/${textOf(id)}`) ?? id)] as const] : []
  })
  return lists.length === 0 ? followed : { ...followed, call: { ...call, ...Object.fromEntries(lists) } }
}
