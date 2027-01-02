/** What code reads in a sentence by itself: words that leave open what holds, on which side of a limit the limit itself is, and days. */
import { isRealDate } from '@nexgile/agent-spec/schema'
import type { WrittenAmount } from './amounts.ts'

// ---------------------------------------------------------------- unclear words

const UNCLEAR = [
  /\b(?:usually|normally|generally|typically|ordinarily|in general|as a rule|in most cases|most of the time|in principle)\b/iu,
  /\b(?:as (?:agreed|needed|required|appropriate|necessary)|by (?:agreement|arrangement)|(?:if|where|when|whenever) (?:possible|necessary|needed|appropriate|required|applicable))\b/iu,
  /\b(?:at (?:the|his|her|their|its) discretion|(?:within )?(?:an? )?(?:reasonable|appropriate|adequate|suitable) (?:time|period|amount|limit|number)|in a timely manner|promptly|as soon as possible|in good time)\b/iu,
  /(?<!\p{L})(?:in der Regel|im Regelfall|grundsätzlich|normalerweise|üblicherweise|im Allgemeinen|in den meisten Fällen|meistens|möglichst|im Normalfall)(?!\p{L})/iu,
  /(?<!\p{L})(?:nach (?:Absprache|Vereinbarung|Ermessen|Möglichkeit|Bedarf)|bei Bedarf|wie (?:vereinbart|besprochen|üblich)|gegebenenfalls|ggf\.?|falls (?:nötig|möglich|erforderlich)|wenn (?:nötig|möglich)|zeitnah|umgehend wie möglich|so bald wie möglich|baldmöglichst|angemessene[rnms]?)(?!\p{L})/iu,
  // "about 500 euros", but not "decides about 500 cases"
  /(?<!\p{L})(?:approximately|approx\.|roughly|circa|ca\.|etwa|ungefähr|rund|(?<!(?:decid|ask|talk|inform|tell|told|speak|complain|question|know|report)\p{L}* )about)\s+(?=\d|[€$£]|EUR)/iu,
]

/** The first words of a sentence that keep it from being a rule: "usually", "as agreed", "about 500 euros". */
export function unclearIn(sentence: string): string | null {
  const found = UNCLEAR.flatMap((words) => { const match = words.exec(sentence); return match ? [match] : [] }).sort((a, b) => a.index - b.index)[0]
  return found ? found[0].trim() : null
}

// ---------------------------------------------------------------- limits

/**
 * On which side of a limit the limit itself is. "More than 500" and "at most 500" cut above 500, and so does "not more than 500"; "less
 * than 500" and "at least 500" cut below it. `open`: the words do not say it, as in "between 100 and 500".
 */
export type Cut = 'above' | 'below' | 'open'

const BEFORE: readonly (readonly [Cut, RegExp])[] = [
  ['open', /(?:between|zwischen)[^.;]{0,40}$/iu],
  ['above', /(?:more than|above|over|exceed(?:s|ing)?|beyond|higher than|larger than|greater than|longer than|older than|later than|up to(?: and including)?|at most|no more than|a maximum of|maximum|max\.?|within|not? (?:older|later|longer|higher) than|until|at the latest(?: after)?|for (?:a time of )?no more than)$/iu],
  ['above', /(?:mehr als|über|größer als|höher als|länger als|älter als|später als|bis(?: zu| einschließlich)?|höchstens|maximal|max\.?|nicht (?:mehr|älter|länger|höher|später) als|innerhalb(?: von)?|binnen|spätestens(?: nach)?|übersteigt|um höchstens)$/iu],
  ['below', /(?:less than|below|under|fewer than|younger than|lower than|smaller than|shorter than|at least|a minimum of|minimum|min\.?|no less than|not less than|from|starting (?:at|from)|as of)$/iu],
  ['below', /(?:weniger als|unter|kleiner als|jünger als|kürzer als|niedriger als|mindestens|wenigstens|min\.?|ab|von mindestens|nicht weniger als)$/iu],
]
const AFTER: readonly (readonly [Cut, RegExp])[] = [
  ['below', /^\s*(?:or (?:more|above|over)|and (?:more|above|over|up)|oder (?:mehr|darüber)|und (?:mehr|darüber)|aufwärts|\+)/iu],
  ['above', /^\s*(?:or (?:less|below|under|fewer)|at (?:the )?most|oder weniger|und weniger|at the latest)/iu],
]

/** What the words around an amount say about the limit itself, or null when they say nothing. */
export function cutAt(sentence: string, amount: Pick<WrittenAmount, 'from' | 'to'>): Cut | null {
  for (const [cut, words] of AFTER) if (words.test(sentence.slice(amount.to))) return cut
  // "above the amount of 500"
  const before = sentence.slice(Math.max(0, amount.from - 60), amount.from).replace(/(?<![\s:|])[\s:|]+$/, '').replace(/\s+/g, ' ')
  const stripped = before.replace(/(?:^| )(?:the|a|an|den|dem|die|der|einem|einer|eine[nms]?|full|volle[nr]?|amounts? of|Betr[aä]ge?n? von)$/iu, '')
  for (const [cut, words] of BEFORE) if (new RegExp(`(?<!\\p{L})${words.source}`, 'iu').test(before) || new RegExp(`(?<!\\p{L})${words.source}`, 'iu').test(stripped)) return cut
  return null
}

/** The side of a comparison as a rule writes it. */
export const cutOf = (is: 'more' | 'at_least' | 'less' | 'at_most'): 'above' | 'below' => (is === 'more' || is === 'at_most' ? 'above' : 'below')

// ---------------------------------------------------------------- days

/** English and German, then French, Spanish, Italian and Portuguese. */
const MONTHS: readonly (readonly string[])[] = [
  ['january', 'januar', 'jan', 'jänner', 'janvier', 'enero', 'gennaio', 'janeiro'], ['february', 'februar', 'feb', 'février', 'febrero', 'febbraio', 'fevereiro'], ['march', 'märz', 'mar', 'mär', 'mars', 'marzo', 'março'],
  ['april', 'apr', 'avril', 'abril', 'aprile'], ['may', 'mai', 'mayo', 'maggio', 'maio'], ['june', 'juni', 'jun', 'juin', 'junio', 'giugno', 'junho'],
  ['july', 'juli', 'jul', 'juillet', 'julio', 'luglio', 'julho'], ['august', 'aug', 'août', 'agosto'], ['september', 'sept', 'sep', 'septembre', 'septiembre', 'settembre', 'setembro'],
  ['october', 'oktober', 'oct', 'okt', 'octobre', 'octubre', 'ottobre', 'outubro'], ['november', 'nov', 'novembre', 'noviembre', 'novembro'], ['december', 'dezember', 'dec', 'dez', 'décembre', 'diciembre', 'dicembre', 'dezembro'],
]
const MONTH = MONTHS.flat().sort((a, b) => b.length - a.length).join('|')
const monthOf = (word: string): number => MONTHS.findIndex((names) => names.includes(word.toLowerCase())) + 1
const DAYS = [
  { form: /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/gu, read: (m: RegExpExecArray) => [m[1]!, m[2]!, m[3]!] },
  { form: /(?<!\d)(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})(?!\d)/gu, read: (m: RegExpExecArray) => [m[3]!, m[2]!, m[1]!] },
  { form: /(?<!\d)(\d{4})\s?[年년]\s?(\d{1,2})\s?[月월]\s?(\d{1,2})\s?[日号일]/gu, read: (m: RegExpExecArray) => [m[1]!, m[2]!, m[3]!] },
  { form: new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th|er|\\.|[º°])?\\s+(?:of\\s+|de\\s+)?(${MONTH})\\.?,?\\s+(?:de\\s+)?(\\d{4})(?!\\d)`, 'giu'), read: (m: RegExpExecArray) => [m[3]!, String(monthOf(m[2]!)), m[1]!] },
  { form: new RegExp(`(?<!\\p{L})(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})(?!\\d)`, 'giu'), read: (m: RegExpExecArray) => [m[3]!, String(monthOf(m[1]!)), m[2]!] },
]

/** The days that a text names, as `2026-03-01`. A day such as 03/04/2026 is left out: it is another one in another country. */
export function daysIn(text: string): Set<string> {
  const days = new Set<string>()
  for (const { form, read } of DAYS) for (const match of text.matchAll(form)) {
    const [year, month, day] = read(match as RegExpExecArray)
    const written = `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`
    if (isRealDate(written)) days.add(written)
  }
  return days
}
