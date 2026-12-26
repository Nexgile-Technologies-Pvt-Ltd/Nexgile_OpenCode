/** TRC-6: a sentence in the pieces of text that pdf.js gives of a page, found as the server finds it in the file's text. */
import type { KnowledgeTextPassage } from '@nexgile/platform-client/schemas/knowledge-text'
import type { PdfMark } from '@nexgile/ui/pdf/inline-preview'
import { SOURCE_QUOTE_MAX_CHARS, quoteIndex } from '@nexgile/spec-model/quote-find'

export function pdfMark(passage: Pick<KnowledgeTextPassage, 'state' | 'quote' | 'page' | 'pageTo'> | null): PdfMark | null {
  if (passage?.state !== 'marked' || passage.quote === null) return null
  const { quote, page, pageTo } = passage
  return {
    from: page,
    to: pageTo,
    find(pieces) {
      // a passage of the search is longer than a quote of a source may be
      const place = quoteIndex(pieces.map((text) => ({ headingPath: [], text })), Math.max(quote.length, SOURCE_QUOTE_MAX_CHARS)).place(quote)
      if (typeof place === 'string') return null
      return { start: { piece: place.start.passage, at: place.start.at }, end: { piece: place.end.passage, at: place.end.at } }
    },
  }
}
