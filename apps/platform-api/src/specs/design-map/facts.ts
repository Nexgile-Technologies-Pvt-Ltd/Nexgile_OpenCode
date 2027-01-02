/**
 * MAP-1: what the text of a design document says for the map, read from its Markdown:
 *
 * - its one line: the first sentence of its first text that is no template hint (a paragraph in italics alone);
 * - what it depends on and who uses it: the links in the sections that say so (`Depends on`, `Outside systems`, `Data stores`,
 *   `Used by`; the headings of the templates in every language), each with the few words after it. A link anywhere else is no
 *   arrow: "see also" is not "calls";
 * - the parts that an overview names in the table of its `Services` section, which have no document of their own yet.
 *
 * Pure, and nothing in it is refused: what a text does not say is not on the map.
 */
import { CODE_REFERENCE_PATTERN, codeReferenceTarget } from '@nexgile/spec-model/code-reference'
import { plainHeading } from '@nexgile/spec-model/plain-heading'
import { designTemplateSections } from '@nexgile/spec-model/project-docs'

/** Characters of the one line of a box; the block that says one may hold much more. */
export const LINE_CHARS = 160
/** An arrow's words are a few: longer text after a link explains it, and stays in the document. */
export const WORD_CHARS = 40
/** Characters of a document that are read: a design of more says these things further up. */
const TEXT_CHARS = 200_000
/** Links and rows of one document that count. */
const ENTRIES = 200

export interface TextRelation {
  href: string
  /** `uses`: this one depends on what the link names. `usedBy`: the other way round. */
  way: 'uses' | 'usedBy'
  word: string | null
}

export interface NamedPart {
  name: string
  /** The document the row links to, by its link as written. */
  href: string | null
  line: string | null
  technology: string | null
}

export interface DesignFacts {
  line: string | null
  relations: TextRelation[]
  parts: NamedPart[]
}

const LANGUAGES = ['en', 'de', 'fr'] as const
const section = (scope: 'overview' | 'service' | 'module', at: number): string[] => LANGUAGES.map((l) => designTemplateSections(scope, l)[at]!.toLowerCase())
const USES = new Set([...section('service', 2), ...section('service', 3), ...section('overview', 2), ...section('overview', 3), 'dependencies', 'uses', 'calls'])
const USED_BY = new Set([...section('module', 3), 'called by', 'callers'])
const PARTS = new Set([...section('overview', 1), 'parts', 'parts that run'])

const HEADING = /^ {0,3}(#{1,6})\s+(?!\s)(|.*?(?!##|\s).)\s*(?:#+\s*)?$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/
const LINK = /(?<!\\)\[((?:\\.|[^[\]\\])*)\]\(<?([^)\s>]{1,2000})>?(?:\s+"[^"]*")?\)/g
/** A line that is all in italics: a template's hint. */
const isHint = (text: string): boolean => /^_[^_].*_$/s.test(text) || /^\*[^*].*[^*]\*$/s.test(text)

/** Words that say nothing without the place in the code behind them: "the rules are in cancel-order.ts". */
const NEEDS_PLACE = new Set('in at by from of with see to is are and or through via im am an aus von mit durch siehe ist sind und oder dans de par avec voir est sont et ou à file folder module function datei ordner modul funktion fichier dossier fonction'.split(' '))
const HAS_LINES = /#L\d+(?:-L\d+)?\]\]$/
const LAST_WORD = /([\p{L}\p{N}]+)["'”»`*_)]*[ \t]+$/u
/** What may stand between two places that prove the same words, and behind the last one. */
const BETWEEN = /^(?:,|;|[ \t]+and)?[ \t]*$/
const ENDS = /^(?:[.,;:!?)|\r\n]|[ \t]*(?:$|[\r\n|])|[ \t]+(?:and|or|und|oder|et|ou)[ \t])/

/** The text without the lines of code that prove a sentence, which stand behind its last word: `keeps the order #[[file:src/order.ts#L4]].` */
function withoutProof(text: string): string {
  const places = [...text.matchAll(CODE_REFERENCE_PATTERN)].map((m) => ({ from: m.index, to: m.index + m[0].length, hasLines: HAS_LINES.test(m[0]) }))
  let out = ''
  let at = 0
  for (let i = 0; i < places.length; i++) {
    const first = i
    while (i + 1 < places.length && BETWEEN.test(text.slice(places[i]!.to, places[i + 1]!.from))) i += 1
    const { from } = places[first]!
    const { to } = places[i]!
    const word = LAST_WORD.exec(text.slice(Math.max(at, from - 80), from))?.[1]
    if (word === undefined || NEEDS_PLACE.has(word.toLowerCase()) || !places.slice(first, i + 1).every((p) => p.hasLines) || !ENDS.test(text.slice(to, to + 80))) continue
    out += text.slice(at, from).trimEnd()
    at = to
  }
  return out + text.slice(at)
}

/** A place in the code as a word of the text: `#[[folder:acme/shop//services/ordering-api]]` is `ordering-api`. */
const withNamedCode = (text: string): string =>
  withoutProof(text).replace(CODE_REFERENCE_PATTERN, (whole, _kind: string, target: string) => {
    const { repository, path } = codeReferenceTarget(target)
    return (path || (repository ?? '')).split('/').filter(Boolean).at(-1) ?? whole
  })

/** `text` at most `max` characters, cut after a word. */
export function shortened(text: string, max: number): string {
  const chars = [...text]
  if (chars.length <= max) return text
  const cut = chars.slice(0, max - 1).join('')
  return `${cut.replace(/(?<!\s)\s+\S*$/, '') || cut}…`
}

/** How many characters of a text its first sentence has, its full stop left out. */
export function sentenceLength(text: string): number {
  const end = /[.!?。؟](?=\s|$)/u.exec(text)
  // `e.g. a queue`: a sentence has more than a word or two before its end
  const length = end && end.index >= 12 ? end.index + 1 : text.length
  return text[length - 1] === '.' ? length - 1 : length
}

/** The first sentence of a text. */
function sentence(text: string): string {
  const plain = plainHeading(text)
  return shortened(plain.slice(0, sentenceLength(plain)), LINE_CHARS)
}

/** The few words after a link, as an arrow says them: `: takes the money.` is `takes the money`. */
function wordAfter(rest: string): string | null {
  const text = plainHeading(rest.replace(/^[\s:,–—-]+/u, '').split(/[.;,](?=\s|$)/)[0] ?? '')
  return text === '' || [...text].length > WORD_CHARS || !/[\p{L}\p{N}]/u.test(text) ? null : text
}

/** The cells of a table's row, or null for a line that is none. */
function cells(line: string): string[] | null {
  const text = line.trim()
  if (!text.startsWith('|')) return null
  return text.replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))
}

export function designFactsOf(markdown: string): DesignFacts {
  const text = withNamedCode(markdown.slice(0, TEXT_CHARS))
  const lines = text.split(/\r?\n/)
  let start = 0
  if (lines[0]?.replace(/^\uFEFF/, '') === '---') {
    const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l))
    if (end > 0) start = end + 1
  }
  const relations: TextRelation[] = []
  const parts: NamedPart[] = []
  let line: string | null = null
  let paragraph: string[] = []
  let fence: string | null = null
  let way: TextRelation['way'] | null = null
  let table: 'no' | 'head' | 'rows' = 'no'
  let inParts = false
  const paragraphEnds = () => {
    const said = paragraph.join(' ').trim()
    paragraph = []
    if (line === null && said !== '' && !isHint(said)) line = sentence(said) || null
  }
  for (let i = start; i < lines.length; i++) {
    const raw = lines[i]!
    const f = FENCE.exec(raw)
    if (f) {
      paragraphEnds()
      if (fence === null) fence = f[1]!
      else if (f[1]![0] === fence[0] && f[1]!.length >= fence.length) fence = null
      continue
    }
    if (fence !== null) continue
    const h = HEADING.exec(raw)
    if (h) {
      paragraphEnds()
      table = 'no'
      // the title of the document is no section, and a heading below a section belongs to it
      if (h[1]!.length <= 2) {
        const name = plainHeading(h[2]!).toLowerCase()
        way = USES.has(name) ? 'uses' : USED_BY.has(name) ? 'usedBy' : null
        inParts = PARTS.has(name)
      }
      continue
    }
    const said = raw.trim()
    const row = cells(raw)
    if (row === null) table = 'no'
    if (said === '' || row !== null || said.startsWith('<!--') || /^([-*+]|\d+[.)])\s/.test(said) || said.startsWith('>')) paragraphEnds()
    else paragraph.push(said)

    if (inParts && row !== null) {
      if (table === 'no') table = 'head'
      else if (table === 'head') table = row.every((c) => /^:?-+:?$/.test(c)) ? 'rows' : 'no'
      else if (parts.length < ENTRIES) {
        const link = new RegExp(LINK.source).exec(row[0] ?? '')
        const name = plainHeading(row[0] ?? '')
        const of = (at: number) => (row[at] && !isHint(row[at]) ? sentence(row[at]) || null : null)
        if (name !== '' && !isHint(row[0]!)) parts.push({ name: shortened(name, 80), href: link?.[2] ?? null, line: of(1), technology: of(2) })
      }
      continue
    }
    if (way === null) continue
    const found = [...raw.matchAll(LINK)]
    for (const [at, m] of found.entries()) {
      if (relations.length >= ENTRIES) break
      // only the last link of a line has the words after it: the others are said together
      const rest = raw.slice(m.index + m[0].length, found[at + 1]?.index)
      relations.push({ href: m[2]!, way, word: found.length === 1 ? wordAfter(row === null ? rest : (row[row.findIndex((c) => c.includes(m[0])) + 1] ?? '')) : null })
    }
  }
  paragraphEnds()
  return { line, relations, parts }
}
