/** The sentences of an answer as a person reads them, one below the other: the words, whether a source says them, and which one. */

/** What was found out about an answer, as the record of a run keeps it. `quote` is null where the reader has to open the source itself. */
export interface CheckedTexts {
  texts: ReadonlyArray<{ field: string; text: string }>
  sentences: ReadonlyArray<{ field: string; start: number; end: number; is: 'held' | 'none' | 'nothing' | 'unknown'; missing: readonly string[]; by: readonly number[]; says?: string | undefined; deed?: 'did' | 'will' | undefined }>
  passages: ReadonlyArray<{ source: number; place: string; quote: string | null }>
  sources: ReadonlyArray<{ kind: string; title: string; tool: string | null; receipt: string | null; document?: { page: string; version: string; address: string } | undefined; state?: string | undefined }>
  /** What whoever wrote has asked for. Left out: nobody has looked at that. */
  asked?: ReadonlyArray<{ quote: string | null; says: string; is: AskIs; by: readonly number[] }> | undefined
}

/** `answered`: the answer gives it, or says that it is not possible. `put_off`: it says that somebody comes back to it. `left_out`: it says nothing about it. */
export type AskIs = 'answered' | 'put_off' | 'left_out'

export interface AskLine {
  /** The words of whoever asked. Null: this reader does not read them. */
  quote: string | null
  /** What is meant, in the words of a model. */
  says: string
  is: AskIs
  /** The sentences of the answer that answer it. */
  by: string[]
}

export interface SentenceLine {
  field: string
  /** Without the marks of a list or of bold words. */
  text: string
  is: 'held' | 'none' | 'nothing' | 'unknown'
  /** What of it no source says. */
  missing: string[]
  /** What the sources say instead. Empty: nothing is known. */
  says: string
  /** It says that something was done, or that somebody is going to do it. Null: it does not, or nobody has looked. */
  deed: 'did' | 'will' | null
  /** The passages that say it. With `none`: those that say something else about it. */
  by: Array<{ kind: string; title: string; tool: string | null; receipt: string | null; place: string; quote: string | null; document: { page: string; version: string; address: string } | null; /** Of an action or a step: how it stood when the answer was written, such as `done` or `open`. */ state: string | null }>
}

const HEAD = /^\s*(?:#{1,6}\s+|>\s*|[-*•]\s+|\d{1,3}[.)]\s+)+/u
const plain = (words: string): string => words.replace(HEAD, '').replace(/\*\*|__|~~|`/gu, '').replace(/\s+/gu, ' ').trim()

/** What was asked, and what of the answer answers it, for whoever reads one below the other. */
export function askLinesOf({ texts, sentences, asked = [] }: Pick<CheckedTexts, 'texts' | 'sentences' | 'asked'>): AskLine[] {
  const textOf = new Map(texts.map(({ field, text }) => [field, text]))
  return asked.map(({ quote, says, is, by }) => ({
    quote: quote === null ? null : plain(quote), says, is,
    by: by.flatMap((at) => {
      const one = sentences[at]
      return one ? [plain((textOf.get(one.field) ?? '').slice(one.start, one.end))] : []
    }),
  }))
}

/** The numbers of an array that is not from here can point to nothing: then this passage is left out. */
export function linesOf({ texts, sentences, passages, sources }: CheckedTexts): SentenceLine[] {
  const textOf = new Map(texts.map(({ field, text }) => [field, text]))
  return sentences.map(({ field, start, end, is, missing, by, says = '', deed = null }) => ({
    field, is, missing: [...missing], says, deed,
    text: plain((textOf.get(field) ?? '').slice(start, end)),
    by: by.flatMap((number) => {
      const passage = passages[number]
      const source = passage && sources[passage.source]
      if (!passage || !source) return []
      const { kind, title, tool, receipt, document = null, state = null } = source
      return [{ kind, title, tool, receipt, place: passage.place, quote: passage.quote, document, state }]
    }),
  }))
}
