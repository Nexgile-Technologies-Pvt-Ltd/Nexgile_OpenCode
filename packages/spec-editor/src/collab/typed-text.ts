/**
 * What becomes of words that were typed without a connection (#1116). Yjs merges them with what others did meanwhile,
 * with one exception that nobody sees: a block that somebody else took away takes the words typed in it along. A
 * restore, an import and a paragraph made into a heading all take blocks away and put others there. The provider asks
 * here which blocks hold words of this person that the server has not had yet, before it applies the server's changes,
 * and afterwards whether those words are still in the document.
 */
import * as Y from 'yjs'

/** For each Yjs client of this person: its first edit that the server has not had yet. */
export type UnsentFrom = Map<number, number>

interface TypedBlock {
  /** The block's words as the person saw them. */
  text: string
  typed: { client: number; clock: number }[]
}

/** Adds what a local update holds to `from`; whether that is news. */
export function noteUnsent(from: UnsentFrom, update: Uint8Array): boolean {
  let news = false
  for (const [client, clock] of Y.parseUpdateMeta(update).from) {
    const known = from.get(client)
    if (known !== undefined && known <= clock) continue
    from.set(client, clock)
    news = true
  }
  return news
}

/** The words of a text, without what only marks them. */
function plainText(text: Y.Text): string {
  return (text.toDelta() as { insert?: unknown }[]).map((part) => (typeof part.insert === 'string' ? part.insert : '')).join('')
}

/** The blocks that hold words typed since `from`, as they read now. */
export function typedBlocks(doc: Y.Doc, from: UnsentFrom): TypedBlock[] {
  const blocks = new Map<Y.Text, TypedBlock>()
  for (const [client, clock] of from) {
    const structs = doc.store.clients.get(client)
    if (!structs || clock >= Y.getState(doc.store, client)) continue
    for (let i = Y.findIndexSS(structs, clock); i < structs.length; i++) {
      const item = structs[i]!
      if (!(item instanceof Y.Item) || item.deleted || !(item.content instanceof Y.ContentString)) continue
      const start = Math.max(clock, item.id.clock)
      if (item.content.str.slice(start - item.id.clock).trim() === '' || !(item.parent instanceof Y.Text)) continue
      const block = blocks.get(item.parent) ?? { text: plainText(item.parent), typed: [] }
      block.typed.push({ client, clock: start })
      blocks.set(item.parent, block)
    }
  }
  return [...blocks.values()]
}

/** The words of those blocks that are not in the document any more, a blank line between two blocks; null when all are. */
export function removedText(doc: Y.Doc, blocks: readonly TypedBlock[]): string | null {
  const gone = blocks.filter((block) =>
    block.typed.some(({ client, clock }) => {
      const structs = doc.store.clients.get(client)!
      return structs[Y.findIndexSS(structs, clock)]!.deleted
    }),
  )
  return gone.length === 0 ? null : gone.map((block) => block.text).join('\n\n')
}
