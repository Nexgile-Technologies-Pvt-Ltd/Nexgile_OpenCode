/**
 * How names and short texts of a list are compared with what somebody types: as the lists of a page do it (`wordForm`), so that "oconnor" finds
 * "O’Connor", "gross" finds "Groß" and "soren" finds "Søren". In the database a page is looked for in this form too. A test compares the two for each sign.
 */
import { wordForm } from '@nexgile/agent-spec/signs'
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { likeWords, textArray, typedWords } from './like-words.ts'
import { patternOf } from './word-pattern.ts'

export const folded = wordForm

/** Marks, the vowels of Arabic and Hebrew, signs that nobody sees, and what people and keyboards write for an apostrophe. */
const LEFT_OUT = '[\\u0300-\\u036F\\u0591-\\u05BD\\u05BF\\u05C1\\u05C2\\u05C4\\u05C5\\u05C7\\u0610-\\u061A\\u064B-\\u065F\\u0670\\u00AD\\u061C\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u206F\\uFEFF\'’‘‚‛ʼʹʻ`′]'
/** `quote`: what stands there for a quotation mark of any kind. Inside of a JSON text that is `\\"`. */
export const foldedIn = (tx: OrgTx, text: SqlFragment, quote: '"' | '\\"' = '"'): SqlFragment => tx.fragment`
  replace(regexp_replace(translate(lower(regexp_replace(normalize(replace(${text}, ${'´'}::text, ''), NFKD), ${LEFT_OUT}::text, '', 'g')),
    ${'øđłıς‐‒–—―−'}::text, ${'odliσ------'}::text), ${'[“”„‟]'}::text, ${quote.replace('\\', '\\\\')}::text, 'g'), ${'ß'}::text, 'ss')`

/**
 * Whether every word of `q` stands somewhere in the text, in any order: how each list and each picker looks for what somebody types, and `holdsWords` of the web app
 * does it for the lists that it has in full. The marks around a word do not count, so a name typed as a page shows it ("Checkout: Tasks", "Returns (feature)") finds
 * it. Nothing typed finds everything. A text of plain letters loses its apostrophes only, and one that has the words as they are is not changed at all: that is four times as fast. `offset 0`: so
 * that the text, which can be a question of its own, is worked out once.
 */
export function holdsWords(tx: OrgTx, text: SqlFragment, q: string | null | undefined): SqlFragment {
  const words = folded((q ?? '').replaceAll('\0', '')).trim()
  // also an apostrophe alone, with which a name may begin
  if (words === '') return tx.fragment`true`
  const like = likeWords(words)
  const inForm = tx.fragment`${foldedIn(tx, tx.fragment`one.text`)} like all(${like}::text[])`
  const patterns = typedWords(words).map(patternOf)
  // as it was written first. Only for a text with a sign of which the expressions know nothing, both are brought into one form
  const asWritten = patterns.every((one) => one !== null)
    ? tx.fragment`(one.text ~ all(${textArray(patterns.map(({ finds }) => finds))}::text[]) or (one.text ~ ${patterns.map(({ unsure }) => unsure).join('|')}::text and ${inForm}))`
    : inForm
  return tx.fragment`(select one.text ilike all(${like}::text[]) or case when octet_length(one.text) > length(one.text) then ${asWritten}
    else one.text ~ ${"['`]"}::text and translate(one.text, ${"'`"}::text, '') ilike all(${like}::text[]) end from (select ${text} as text offset 0) one)`
}

/** The same for texts that are in this process. */
export function wordsStandIn(q: string | null | undefined, ...texts: readonly string[]): boolean {
  const all = folded(texts.join('\n'))
  return typedWords(folded(q ?? '').trim()).every((word) => all.includes(word))
}

/**
 * Whether the text begins with what was typed, for a list that shows those first. Nothing typed: no text does more than another. A list asks it of everything that it found, so
 * most texts are answered without bringing them into the form that is compared: one of plain letters loses its apostrophes only, and another must begin with the first word.
 */
export function beginsWith(tx: OrgTx, text: SqlFragment, q: string | null | undefined): SqlFragment {
  const begin = folded((q ?? '').replaceAll('\0', '')).trim()
  // written as a cast, because PostgreSQL takes no bare word to order by
  if (begin === '') return tx.fragment`false::boolean`
  const first = patternOf(begin.split(/\s/)[0]!)
  const mayBegin = first ? tx.fragment`one.text ~ ${`^${first.between}(?:${first.finds})`}::text or one.text ~ ${first.unsure}::text` : tx.fragment`true`
  return tx.fragment`(select case when octet_length(one.text) = length(one.text) then starts_with(lower(translate(one.text, ${"'`"}::text, '')), ${begin}::text)
    when ${mayBegin} then starts_with(${foldedIn(tx, tx.fragment`one.text`)}, ${begin}::text) else false end from (select coalesce(${text}, '') as text offset 0) one)`
}

/** How many of the words stand in the text, for a list that shows first what has the most of them. */
export const wordsIn = (tx: OrgTx, text: SqlFragment, words: readonly string[]): SqlFragment => tx.fragment`(
  select count(*) from jsonb_array_elements_text((${{ v: words.map(folded).filter(Boolean) }}::jsonb) -> 'v') as w (word) where strpos(${foldedIn(tx, text)}, w.word) > 0)`
