/**
 * The one-page summary of a product, a folder or a spec (PGE-7, docs/specs/one-page-summary.md): its eight parts in their fixed order,
 * how the page is written from them, how its words are counted, and which numbers and dates of a statement no source has. Pure and safe
 * in a browser.
 *
 * - The outline is not the agent's: it gives the statements of each part, and the page is put together here. A part of which nothing is
 *   known says so ("Not decided yet") instead of being left out.
 * - `unfoundFacts` compares each number and date of a statement with the texts of its sources. A number that is written as a word in the
 *   source ("seven weeks") is found as a number, and a date in whichever of the three languages and orders it is written. What is found is
 *   that the source has it, not that it says the same about it: people read that.
 */
import type { SpecLanguage } from './ears-languages.ts'

/** The parts of the page, in its order. */
export const SUMMARY_PARTS = ['what', 'why', 'in', 'out', 'when', 'needs', 'decisions', 'risk'] as const
export type SummaryPart = (typeof SUMMARY_PARTS)[number]

export const SUMMARY_LIMITS = {
  /** Words of the whole page: its title, headings, statements and the names of the sources. */
  words: 350,
  statementChars: 400,
  /** Statements of one part. */
  statements: 5,
  /** Sources of one statement. */
  sources: 5,
  /** What and for whom is two sentences. */
  what: 2,
  /** One risk: the biggest. */
  risk: 1,
} as const

export interface SummaryLink {
  text: string
  href: string
}

export interface SummaryStatement {
  text: string
  /** What is not known: the page says "Not decided yet" before the text. */
  isOpen?: boolean
  /** Who decides it, as a source names them. */
  decides?: string
  links: readonly SummaryLink[]
}

export type SummaryParts = Readonly<Record<SummaryPart, readonly SummaryStatement[]>>

interface Words {
  headings: Record<SummaryPart, string>
  notDecided: string
  decides: string
  /** Nothing is written about the open decisions or the risks. */
  none: Record<'decisions' | 'risk', string>
}

export const SUMMARY_WORDS: Record<SpecLanguage, Words> = {
  en: {
    headings: { what: 'What and for whom', why: 'Why now', in: 'What is in', out: 'What is not in', when: 'When', needs: 'What it costs or needs', decisions: 'Open decisions', risk: 'Biggest risk' },
    notDecided: 'Not decided yet',
    decides: 'decides',
    none: { decisions: 'No page names an open decision.', risk: 'No page names a risk.' },
  },
  de: {
    headings: { what: 'Was und für wen', why: 'Warum jetzt', in: 'Was enthalten ist', out: 'Was nicht enthalten ist', when: 'Wann', needs: 'Was es kostet oder braucht', decisions: 'Offene Entscheidungen', risk: 'Größtes Risiko' },
    notDecided: 'Noch nicht entschieden',
    decides: 'entscheidet',
    none: { decisions: 'Keine Seite nennt eine offene Entscheidung.', risk: 'Keine Seite nennt ein Risiko.' },
  },
  fr: {
    headings: { what: 'Quoi et pour qui', why: 'Pourquoi maintenant', in: 'Ce qui est inclus', out: 'Ce qui n’est pas inclus', when: 'Quand', needs: 'Ce que cela coûte ou demande', decisions: 'Décisions ouvertes', risk: 'Plus grand risque' },
    notDecided: 'Pas encore décidé',
    decides: 'décide',
    none: { decisions: 'Aucune page ne nomme de décision ouverte.', risk: 'Aucune page ne nomme de risque.' },
  },
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
/** Text as it stands in a line of Markdown: nothing in it becomes a link, a heading, a tag or an emphasis. */
const plain = (text: string) => oneLine(text).replace(/[\\`*_[\]<>|~]/g, '\\$&').replace(/^(#{1,6}\s|[-+]\s|\d+[.)]\s|>)/, '\\$1')
const linkOf = ({ text, href }: SummaryLink) => `[${plain(text)}](${/[\s()<>]/.test(href) ? `<${href.replace(/[<>]/g, encodeURIComponent)}>` : href})`

/** The parts that say "Not decided yet" when nothing is known; the other two say that no page names one. */
const isUndecidable = (part: SummaryPart): part is Exclude<SummaryPart, 'decisions' | 'risk'> => part !== 'decisions' && part !== 'risk'

/** The Markdown of the page, its front matter included: only named in a request, never read by an agent as a rule. */
export function summaryMarkdown(of: { title: string; language: SpecLanguage; parts: SummaryParts }): string {
  const words = SUMMARY_WORDS[of.language]
  const lineOf = (s: SummaryStatement) => [s.isOpen ? `**${words.notDecided}.**` : '', plain(s.text), s.decides ? `${plain(s.decides)} ${words.decides}.` : '', ...s.links.map(linkOf)].filter(Boolean).join(' ')
  const body = SUMMARY_PARTS.map((part) => {
    const statements = of.parts[part]
    const empty = isUndecidable(part) ? `**${words.notDecided}.**` : words.none[part]
    const lines = statements.length === 0 ? empty : statements.length === 1 ? lineOf(statements[0]!) : statements.map((s) => `- ${lineOf(s)}`).join('\n')
    return `## ${words.headings[part]}\n\n${lines}`
  })
  return `---\ninclusion: manual\n---\n\n# ${plain(of.title)}\n\n${body.join('\n\n')}\n`
}

/** The words that somebody reads on the page: the titles, the statements and the names of the sources, without marks and addresses. */
export function summaryWords(markdown: string): number {
  const text = markdown
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/\]\((?:<[^<>\n]*>|[^()\s]*)\)/g, '] ')
    .replace(/https?:\/\/\S+/g, ' ')
  return text.match(/[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}'’.,-]*[\p{L}\p{N}])?/gu)?.length ?? 0
}

// ---- numbers and dates ----

const MONTHS: ReadonlyArray<readonly string[]> = [
  ['january', 'jan', 'januar', 'jänner', 'janvier', 'janv'],
  ['february', 'feb', 'februar', 'février', 'févr'],
  ['march', 'mar', 'märz', 'mars'],
  ['april', 'apr', 'avril', 'avr'],
  ['may', 'mai'],
  ['june', 'jun', 'juni', 'juin'],
  ['july', 'jul', 'juli', 'juillet', 'juil'],
  ['august', 'aug', 'août'],
  ['september', 'sep', 'sept', 'septembre'],
  ['october', 'oct', 'oktober', 'okt', 'octobre'],
  ['november', 'nov', 'novembre'],
  ['december', 'dec', 'dezember', 'dez', 'décembre', 'déc'],
]
const MONTH_OF = new Map(MONTHS.flatMap((names, i) => names.map((name): [string, number] => [name, i + 1])))
const MONTH = [...MONTH_OF.keys()].sort((a, b) => b.length - a.length).join('|')

const NUMBER_WORDS: ReadonlyArray<readonly string[]> = [
  ['zero', 'null', 'zéro'],
  ['one', 'eins', 'ein', 'eine', 'un', 'une'],
  ['two', 'zwei', 'deux'],
  ['three', 'drei', 'trois'],
  ['four', 'vier', 'quatre'],
  ['five', 'fünf', 'cinq'],
  ['six', 'sechs'],
  ['seven', 'sieben', 'sept'],
  ['eight', 'acht', 'huit'],
  ['nine', 'neun', 'neuf'],
  ['ten', 'zehn', 'dix'],
  ['eleven', 'elf', 'onze'],
  ['twelve', 'zwölf', 'douze'],
]
const NUMBER_OF = new Map(NUMBER_WORDS.flatMap((names, i) => names.map((name): [string, string] => [name, String(i)])))

interface Day {
  day: number | null
  month: number
  year: number | null
  /** As the text writes it. */
  words: string
}

export interface TextFacts {
  days: Day[]
  numbers: Array<{ value: string; words: string }>
}

const EDGE_BEFORE = String.raw`(?<![\p{L}\p{N}])`
const EDGE_AFTER = String.raw`(?![\p{L}\p{N}])`
const DATE_FORMS: ReadonlyArray<{ form: RegExp; read: (m: RegExpMatchArray) => Omit<Day, 'words'> | null }> = [
  { form: new RegExp(`${EDGE_BEFORE}(\\d{4})-(\\d{2})-(\\d{2})`, 'giu'), read: (m) => dayOf(m[3], Number(m[2]), m[1]) },
  { form: new RegExp(`${EDGE_BEFORE}(\\d{1,2})\\.\\s?(\\d{1,2})\\.\\s?(\\d{4})${EDGE_AFTER}`, 'giu'), read: (m) => dayOf(m[1], Number(m[2]), m[3]) },
  // 16/01/2027 and 01/16/2027 are both written: which one it is shows only when one of the two cannot be a month
  { form: new RegExp(`${EDGE_BEFORE}(\\d{1,2})/(\\d{1,2})/(\\d{4})${EDGE_AFTER}`, 'giu'), read: (m) => (Number(m[2]) > 12 ? dayOf(m[2], Number(m[1]), m[3]) : dayOf(m[1], Number(m[2]), m[3])) },
  { form: new RegExp(`${EDGE_BEFORE}(\\d{1,2})(?:st|nd|rd|th|er|\\.)?\\s(?:of\\s)?(${MONTH})\\.?(?:,?\\s(\\d{4}))?${EDGE_AFTER}`, 'giu'), read: (m) => dayOf(m[1], monthOf(m[2]), m[3]) },
  { form: new RegExp(`${EDGE_BEFORE}(${MONTH})\\.?\\s(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s(\\d{4}))?${EDGE_AFTER}`, 'giu'), read: (m) => dayOf(m[2], monthOf(m[1]), m[3]) },
  { form: new RegExp(`${EDGE_BEFORE}(${MONTH})\\.?\\s(\\d{4})${EDGE_AFTER}`, 'giu'), read: (m) => dayOf(undefined, monthOf(m[1]), m[2]) },
]
/** A month by itself: only the long names with a capital, since "may", "mars" and "sept" are words of their own. */
const LONE_MONTH = new RegExp(`${EDGE_BEFORE}(January|February|March|April|May|June|July|August|September|October|November|December|Januar|Jänner|Februar|März|Mai|Juni|Juli|Oktober|Dezember|janvier|février|avril|juin|juillet|août|septembre|octobre|novembre|décembre)${EDGE_AFTER}`, 'gu')
const NUMBER = new RegExp(`${EDGE_BEFORE}(?:\\d{1,3}(?: \\d{3})+(?![\\d.,]*\\d)|\\d+(?:[.,’'\\u00a0\\u202f]\\d+)*)`, 'gu')

const monthOf = (word: string | undefined) => MONTH_OF.get((word ?? '').toLowerCase()) ?? 0
function dayOf(day: string | undefined, month: number, year: string | undefined): Omit<Day, 'words'> | null {
  const d = day === undefined ? null : Number(day)
  if (month < 1 || month > 12 || (d !== null && (d < 1 || d > 31))) return null
  return { day: d, month, year: year === undefined ? null : Number(year) }
}

/** `1,201`, `1.201` and `1 201` are 1201; `3,5` and `3.5` are 3.5. */
function valueOf(written: string): string {
  const flat = written.replace(/[’'\s\u00a0\u202f]/g, '')
  const thousands = /^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.exec(flat)
  if (thousands) return String(Number(flat.replace(/[.,]/g, '')))
  const mixed = /^(\d{1,3}(?:([.,])\d{3})+)[.,](\d+)$/.exec(flat)
  const plainNumber = mixed && !flat.endsWith(`${mixed[2]}${mixed[3]}`) ? `${mixed[1]!.replace(/[.,]/g, '')}.${mixed[3]}` : flat.replace(',', '.')
  const value = Number(plainNumber)
  return Number.isFinite(value) ? String(value) : flat
}

/** The dates and the numbers of a text. With `isSource`, also the numbers that it writes as words. */
export function factsOf(text: string, isSource = false): TextFacts {
  const days: Day[] = []
  let left = text
  const take = (form: RegExp, read: (m: RegExpMatchArray) => Omit<Day, 'words'> | null) => {
    left = left.replace(form, (...args: unknown[]) => {
      const m = args.slice(0, args.findIndex((a, i) => i > 0 && typeof a === 'number')) as RegExpMatchArray
      const day = read(m)
      if (!day) return m[0]
      days.push({ ...day, words: m[0].trim() })
      return ' '.repeat(m[0].length)
    })
  }
  for (const { form, read } of DATE_FORMS) take(form, read)
  take(LONE_MONTH, (m) => dayOf(undefined, monthOf(m[1]), undefined))
  const numbers = [...left.matchAll(NUMBER)].map((m) => ({ value: valueOf(m[0]), words: m[0] }))
  if (isSource) for (const m of left.matchAll(/\p{L}+/gu)) if (NUMBER_OF.has(m[0].toLowerCase())) numbers.push({ value: NUMBER_OF.get(m[0].toLowerCase())!, words: m[0] })
  return { days, numbers }
}

const sameDay = (said: Day, found: Day) => said.month === found.month && (said.day === null || said.day === found.day) && (said.year === null || found.year === null || said.year === found.year)

/** The numbers and dates of a statement that none of its sources has, as the statement writes them. */
export function unfoundFacts(statement: string, sources: readonly string[]): string[] {
  const said = factsOf(statement)
  if (said.days.length === 0 && said.numbers.length === 0) return []
  const found = sources.map((text) => factsOf(text, true))
  const numbers = new Set(found.flatMap((f) => f.numbers.map((n) => n.value)))
  // a year that a date of the source has is found as a number too
  for (const day of found.flatMap((f) => f.days)) if (day.year !== null) numbers.add(String(day.year))
  const out = [
    ...said.days.filter((day) => !found.some((f) => f.days.some((d) => sameDay(day, d)))).map((day) => day.words),
    ...said.numbers.filter((n) => !numbers.has(n.value)).map((n) => n.words),
  ]
  return [...new Set(out)]
}
