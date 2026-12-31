/**
 * What a person sees before words of a document go away or become others: the words themselves, because a mark says nothing to them. The yes is for
 * exactly these words, so somebody who writes into them in the meantime does not lose what they have written.
 */
import { ChangedThere } from '../../../calls/fill.ts'
import type { FunctionParts } from '../../index.ts'
import type { Show, ShownPart, ShowParts } from '../../shown.ts'
import { documentIn, readDocument, Seen } from './engine.ts'
import { blockShown, shownOf } from './markdown.ts'
import type { Paragraph, Tab } from './model.ts'

/** `goes` works on a document of its own. It says what would go away, or what is wrong with the input. */
export const showing = (goes: (seen: Seen, parts: ShowParts) => ShownPart[]): Show => async (parts) => {
  // begun already: it may be gone
  if (parts.known !== null) return { parts: [] }
  const doc = await readDocument(parts, documentIn(parts.input))
  return { parts: goes(new Seen(doc, parts.input), parts), facts: [{ kind: 'stands_in', value: doc.title }] }
}
export function holdTo({ agreed, isAgreed }: Pick<FunctionParts, 'agreed' | 'isAgreed'>, goes: readonly ShownPart[]): void {
  if (isAgreed && agreed && agreed.parts.length > 0 && JSON.stringify(agreed.parts) !== JSON.stringify(goes)) throw new ChangedThere('Somebody has written into it in the meantime, so it stays. Read the document once more.')
}

/** So many paragraphs somebody reads word for word, and so many letters of them. Of the others stands how each begins. */
const [MOST_WHOLE, MOST_SIGNS] = [200, 500_000]
/** The words of paragraphs before a change. Whoever asks afterwards gets both. */
export class Compared {
  private readonly all = new Map<Paragraph, { tab: Tab; before: string }>()
  add(paragraph: Paragraph, tab: Tab): void {
    if (!this.all.has(paragraph)) this.all.set(paragraph, { tab, before: blockShown(paragraph, tab) })
  }
  parts(): ShownPart[] {
    let signs = 0
    return [...this.all].map(([paragraph, { tab, before }], nth) => {
      const text = blockShown(paragraph, tab)
      signs += text.length + before.length
      return nth < MOST_WHOLE && signs <= MOST_SIGNS ? { before, text } : { title: shownOf(paragraph, 100) }
    })
  }
}
