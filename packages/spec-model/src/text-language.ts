/**
 * LNG-2: which language a text is written in, so that search reads it with that language's word rules ("Rechnung"
 * finds "Rechnungen"), and the web app says it on the element that shows the text. Pure and browser-safe, no network, no
 * model: scripts written without spaces are told by their characters (Japanese by its kana, Chinese, Korean, Thai), and
 * the seven languages PostgreSQL has rules for here by the small words every sentence of them is built from ("der",
 * "und", "les", "avec"). Tables, code and lists of codes hold too few of those words, and the text of any other language
 * does too, so both answer null (not sure).
 *
 * Which of PostgreSQL's text search configurations a passage is then read with is said in platform-api's
 * `text-search/passage.ts`.
 */

/** The languages told apart (ISO 639-1), in the order the web app lists them (`KNOWLEDGE_LANGUAGES` of the API). */
export const TEXT_LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'ja', 'zh', 'ko', 'th'] as const
export type TextLanguage = (typeof TEXT_LANGUAGES)[number]

/** Characters of a text the detection reads: a long file is told by its beginning, its passages each by themselves. */
export const DETECT_MAX_CHARS = 20_000

const words = (list: string): string[] => list.split(' ')

/** Words that make sentences, by language: articles, pronouns, prepositions, conjunctions, auxiliaries. */
const FUNCTION_WORDS: Readonly<Record<'en' | 'de' | 'fr' | 'es' | 'it' | 'nl' | 'pt', readonly string[]>> = {
  en: words(
    'the of and to in is that for it as with be by on not are this from or an at which have has had was were will would can could should must may all any each only their they them he she his her we our you your its but if when where who what how there these those been being than then into out up no do does after before under over between within without about also more most other such per plus one two a i am so me my',
  ),
  de: words(
    'der die das den dem des und ist in zu mit von für auf im nicht ein eine einen einem einer eines als auch es an werden wird wurde sind war aus bei nach oder kann können muss müssen soll sollen darf dürfen hat haben sich durch über unter wenn wie nur noch vor bis zum zur am vom ohne sowie jeder jede jedes alle aller diese dieser dieses sein seine ihr ihre wir sie er man dass aber so um gegen zwischen innerhalb mehr keine kein nach',
  ),
  fr: words(
    'le la les de des du et est en un une à au aux pour par que qui dans sur ne pas ce cette ces sont il elle ils elles se avec ou son sa ses leur leurs nous vous être avoir a été ont plus tout tous toute toutes si mais comme sans sous entre après avant chaque doit doivent peut peuvent lorsque lors dont où cet notre votre aussi même si y',
  ),
  es: words(
    'el la los las de del y en un una que es se por para con no al su sus lo como más o este esta estos estas son ser está están ha han fue pero sin sobre entre cuando cada todo todos toda todas debe deben puede pueden hasta desde también si ya muy nos le les hay donde quien cual cualquier sea será antes después nuestro nuestra según tiene tienen tener otro otra otros otras mismo misma así contra durante mediante ni ello ella ellos ellas les fuera conforme',
  ),
  it: words(
    'il lo la i gli le di del dello della dei degli delle e è in un uno una che a al alla ai alle per con non si da dal dalla su sul sulla nel nella nei nelle sono essere ha hanno come più o anche questo questa questi queste ma se quando ogni tutti tutte tutto deve devono può possono entro prima dopo senza tra fra loro suo sua suoi cui ed ad viene stato stata',
  ),
  nl: words(
    'de het een en van in is dat op te voor met zijn niet aan er om ook als dan maar bij nog uit of door over naar wordt worden werd deze dit die kan kunnen moet moeten mag mogen heeft hebben had was waren ze zij hij hun wij we u uw je tot tussen tegen onder zonder binnen alle elke elk geen meer wel wat wie waar indien na per hem haar ten',
  ),
  pt: words(
    'o a os as de do da dos das e em um uma que é se por para com não no na nos nas ao à aos às pelo pela pelos pelas seu sua seus suas como mais ou este esta estes estas isso são ser está estão foi mas sem sobre entre quando cada todo todos toda todas deve devem pode podem até também já ele ela eles elas lhe há onde após antes nosso nossa ter tem têm outro outra outros outras mesmo mesma assim contra durante qualquer nem isto segundo conforme',
  ),
}

/** Letters and endings one of these languages writes and most of the others do not: each word with one counts as half a word. */
const LETTERS: Readonly<Record<keyof typeof FUNCTION_WORDS, RegExp | null>> = {
  en: null,
  de: /[ßäöü]|ung(?:en)?$|lich(?:e[nrsm]?)?$|keit(?:en)?$|sch|[aeio]hr|cht/,
  fr: /[èêëœùûîï]|^(?:l|d|qu|n|s|j|c)['’]/,
  es: /ñ|ción$|ciones$|[íú]/,
  it: /[ìò]|zione$|zioni$|^(?:l|dell|all|nell|sull|dall|un)['’]/,
  nl: /ij|aa|uu|heid$/,
  pt: /[ãõ]|ção$|ções$|[lnh]h[aeo]/,
}

const LANGUAGE_OF_WORD = (() => {
  const map = new Map<string, Array<keyof typeof FUNCTION_WORDS>>()
  for (const [language, list] of Object.entries(FUNCTION_WORDS) as Array<[keyof typeof FUNCTION_WORDS, readonly string[]]>) {
    for (const w of new Set(list)) map.set(w, [...(map.get(w) ?? []), language])
  }
  return map
})()

/** The share of a text's words that must be such words of one language. Prose has 35 to 55 of 100. */
const MIN_SHARE = 0.2
/** How far the first language must be ahead of the second. */
const MIN_LEAD = 1.25
/** Fewer words than this say nothing. */
const MIN_WORDS = 4
/** So many different words must speak for a language: "a" three times (a word of five of them) says nothing. */
const MIN_DIFFERENT = 2

const KANA = /[\u3041-\u309F\u30A0-\u30FF\uFF66-\uFF9F]/gu
const HAN = /\p{Script=Han}/gu
const HANGUL = /\p{Script=Hangul}/gu
const THAI = /\p{Script=Thai}/gu
const LATIN_WORD = /[\p{Script=Latin}\p{M}]+(?:['’][\p{Script=Latin}\p{M}]+)*/gu
const LETTER = /\p{L}/gu

const count = (text: string, re: RegExp): number => {
  let n = 0
  for (const _ of text.matchAll(re)) n += 1
  return n
}

/**
 * What is not prose: fenced and inline code, links to files, addresses, HTML tags, paths (`shop/src/orders.go`), names of
 * code (`read_all`, `S6a`) and codes such as `RE-2024-17` or `AB1DE-7`.
 */
const NOT_PROSE =
  /```[\s\S]*?(?:```|$)|`[^`\n]*`|#\[\[(?:(?!#\[\[)[^\]\n])*\]\]|\bhttps?:\/\/\S+|<[^>\n]{1,200}>|(?<!\S)[^\s/]*\/[^\s/]*\/\S*|\b\w+_\w*|\b(?<![a-z\d]-*)(?=[a-z\d-]*\d)[a-z\d][a-z\d-]+\b/gi

/** The language of `text`, or null when it is not one of `TEXT_LANGUAGES` or the text does not say. */
export function detectLanguage(text: string): TextLanguage | null {
  const prose = text.slice(0, DETECT_MAX_CHARS).replace(NOT_PROSE, ' ').normalize('NFC')
  const letters = count(prose, LETTER)
  if (letters === 0) return null
  const kana = count(prose, KANA)
  const han = count(prose, HAN)
  const hangul = count(prose, HANGUL)
  const thai = count(prose, THAI)
  // One character of these scripts carries about as much as a third of a Latin word, and technical texts in them quote
  // many English names, so a third of the letters is enough.
  const share = (n: number) => n / letters
  if (share(kana + han) >= 0.33) return kana / (kana + han) >= 0.05 ? 'ja' : 'zh'
  if (share(hangul) >= 0.33) return 'ko'
  if (share(thai) >= 0.33) return 'th'

  const found = prose.toLowerCase().match(LATIN_WORD) ?? []
  if (found.length < MIN_WORDS) return null
  const score = new Map<keyof typeof FUNCTION_WORDS, number>()
  const spoke = new Map<keyof typeof FUNCTION_WORDS, Set<string>>()
  const add = (language: keyof typeof FUNCTION_WORDS, n: number, word: string) => {
    score.set(language, (score.get(language) ?? 0) + n)
    spoke.set(language, (spoke.get(language) ?? new Set()).add(word))
  }
  for (const word of found) {
    const languages = LANGUAGE_OF_WORD.get(word)
    if (languages) for (const language of languages) add(language, 1, word)
    else for (const language of Object.keys(LETTERS) as Array<keyof typeof FUNCTION_WORDS>) if (LETTERS[language]?.test(word)) add(language, 0.5, word)
  }
  const [first, second] = [...score.entries()].sort((a, b) => b[1] - a[1])
  if (!first || first[1] / found.length < MIN_SHARE || first[1] < 2 || spoke.get(first[0])!.size < MIN_DIFFERENT) return null
  if (second && first[1] < second[1] * MIN_LEAD) return null
  return first[0]
}

export const isTextLanguage = (value: unknown): value is TextLanguage => typeof value === 'string' && (TEXT_LANGUAGES as readonly string[]).includes(value)
