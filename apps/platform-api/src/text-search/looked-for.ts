/**
 * How names and short texts of a list are compared with what somebody types: as `lookedFor` does it everywhere, and without apostrophes, so that "oconnor" finds
 * "O’Connor", "gross" finds "Groß" and "soren" finds "Søren". In the database a page is looked for in this form too. A test compares the two for each sign.
 */
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { OrgTx, SqlFragment } from '@nexgile/db'

export const folded = (text: string): string => lookedFor(text).replaceAll("'", '')

/** Marks, signs that nobody sees, and what people and keyboards write for an apostrophe. */
const LEFT_OUT = '[\\u0300-\\u036F\\u00AD\\u061C\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u206F\\uFEFF\'’‘‚‛ʼʹʻ`′]'
/** `quote`: what stands there for a quotation mark of any kind. Inside of a JSON text that is `\\"`. */
export const foldedIn = (tx: OrgTx, text: SqlFragment, quote: '"' | '\\"' = '"'): SqlFragment => tx.fragment`
  replace(regexp_replace(translate(lower(regexp_replace(normalize(replace(${text}, ${'´'}::text, ''), NFKD), ${LEFT_OUT}::text, '', 'g')),
    ${'øđłıς‐‒–—―−'}::text, ${'odliσ------'}::text), ${'[“”„‟]'}::text, ${quote.replace('\\', '\\\\')}::text, 'g'), ${'ß'}::text, 'ss')`
