/**
 * REG-3: what a file says of itself: that it is a draft, or that another document took its place.
 *
 * It is read in four places: the file's own status property (`Document status:`, which the Office converters write at the
 * top), its page headers, footers and watermarks (`Page header:` …), the text of its first page, and its name. The words
 * are the evidence a person is shown, so only the words that say it are kept.
 *
 * It is a proposal. A wrong one costs a person a click, a missing one costs nothing they had before: so a word counts where
 * it stands as a mark (a line, a cell or a part of a header of its own, a title's brackets, the value of a status field) or
 * in a sentence about "this document", and never because it occurs in the text. "Entwurf" is also the German word for a
 * design: as a chapter's heading it says nothing.
 *
 * The words are English and German ones here, and Chinese ones in `chinese.ts`.
 */
import type { KnowledgeStatePlace } from '@nexgile/platform-client'
import * as zh from './chinese.ts'

/** Raised when other words are found: every file is then read again (`read-job.ts`). */
export const STATE_READ_VERSION = 3
/** Characters of the text that count as its first page. */
export const FIRST_PAGE_CHARS = 2_500
/** Characters of the words that are kept. */
export const EVIDENCE_CHARS = 160
/** A longer line is running text: only a sentence about the document itself counts in it. */
const LINE_CHARS = 160

export interface FoundState {
  state: 'draft' | 'replaced'
  words: string
  place: KnowledgeStatePlace
}

const whole = (pattern: string) => new RegExp(`^(?:${pattern})$`, 'iu')
const NUMBER = String.raw`(?:(?:(?:v|ver|version|rev|revision|no|nr|fassung)\.?\s*)?\d[\p{L}\d.\-/]*|${zh.NUMBER})`
/** What may stand behind a mark: "for review", "not for distribution". */
const PURPOSE = String.raw`(?:\s*[-–—,:]?\s*(?:for|zur)\s+(?:internal\s+|public\s+|interne[nr]?\s+)?(?:review|comments?|discussion|approval|consultation|information|internal use(?: only)?|prüfung|abstimmung|kommentierung|freigabe|diskussion)|\s*[-–—,:]?\s*(?:not for|do not|not to be|nicht zur|nicht zum|nicht)\s+.{1,50}|\s*[-–—,:]?\s*(?:strictly )?(?:confidential|vertraulich)|${zh.PURPOSE})`
const DRAFT_WORD = String.raw`(?:(?:(?:first|second|third|final|working|initial|early|current|preliminary|internal|confidential|review|consultation|exposure|rough|\d+(?:st|nd|rd|th))\s+)*draft(?:\s+(?:version|document|copy|only))?|draft\s+(?:version|document|copy)|(?:erster|zweiter|letzter|vorläufiger|interner|aktueller)?\s*(?:arbeits|vor|roh|vertrags|referenten|diskussions)?entwurf|entwurfs(?:fassung|version|stand)|arbeits(?:fassung|version|stand)|vorabfassung|vorabversion|not (?:yet )?approved|unapproved(?: version)?|(?:noch )?nicht freigegeben|noch nicht genehmigt|${zh.DRAFT_WORD})`
const REPLACED_WORD = String.raw`(?:superseded|obsolete|withdrawn|outdated|out of date|no longer (?:valid|in force|in use|current|maintained)|ungültig|veraltet|überholt|nicht mehr (?:gültig|in kraft|aktuell)|außer kraft(?: gesetzt)?|aufgehoben)(?: (?:since|as of|seit|ab|zum) .{1,40})?|(?:superseded|replaced|ersetzt|abgelöst)(?: (?:by|with|durch|von)(?:\s*:)? .{1,140}| (?:by|durch)\s*:\s*.{1,140})|${zh.REPLACED_WORD}`

/** A line, a cell or a part of a header that says nothing else. */
const DRAFT_MARK = whole(String.raw`(?:${NUMBER}\s*[-–—,:]?\s*)?${DRAFT_WORD}(?:\s*[-–—,:#]?\s*${NUMBER})?(?:\s*[-–—,:]?\s*(?:stand|dated|as of|of|vom)\s*:?\s*\d.{0,30})?${PURPOSE}{0,2}`)
const REPLACED_MARK = whole(REPLACED_WORD)

const STATUS_FIELD = whole(String.raw`(?:(?:document|doc\.?|file|policy|page|approval|review|release|publication|dokument(?:en)?|bearbeitungs|freigabe|current|aktueller)[\s-]*)?(?:status|state|zustand)|${zh.STATUS_FIELD}`)
/** What the value of a status field can say besides the marks. */
const DRAFT_VALUE = whole(String.raw`(?:rough |working |first )?draft|wip|(?:work )?in progress|preliminary|provisional|(?:in|under|for|ready for) review|(?:pending|awaiting|waiting for)(?: (?:approval|review))?|vorläufig|in (?:arbeit|bearbeitung|abstimmung|prüfung)|zur (?:prüfung|abstimmung|freigabe)|${zh.DRAFT_VALUE}`)
const REPLACED_VALUE = whole(String.raw`replaced|deprecated|retired|archived|expired|invalid|ersetzt|abgelöst|zurückgezogen|archiviert|abgelaufen|${zh.REPLACED_VALUE}`)
const VALID_VALUE = whole(String.raw`(?:approved|final|released|valid|in force|effective|published|signed|freigegeben|genehmigt|gültig|in kraft|verabschiedet|veröffentlicht|unterschrieben|endgültig)(?: .{1,40})?|${zh.VALID_VALUE}`)

const DOCUMENT = String.raw`(?:document|version|policy|page|file|specification|guideline|procedure|contract|agreement|report|manual|edition|standard|article|revision|copy)`
const DOKUMENT = String.raw`(?:dokument|version|fassung|richtlinie|seite|datei|anweisung|vorschrift|vertrag|spezifikation|norm|handbuch|ausgabe|konzept|leitlinie)`
const REPLACED_SENTENCE = [
  new RegExp(String.raw`\b(?:this|the present)\s+(?:[\p{L}-]+\s+){0,2}?${DOCUMENT}\s+(?:has been|is|was)\s+(?:now\s+)?(?:superseded|replaced by|withdrawn|obsolete|outdated|deprecated|out of date|no longer (?:valid|in force|in use|current|maintained))\b[^.!?\n]*`, 'iu'),
  new RegExp(String.raw`(?<!\p{L})(?:dieses|diese|dieser)\s+(?:[\p{L}-]+\s+)?${DOKUMENT}\s+(?:ist|wurde)\s+(?:(?!nicht(?! mehr)|kein)[^.!?\n]){0,120}?(?:ersetzt|abgelöst|ungültig|veraltet|überholt|nicht mehr gültig|außer kraft(?: gesetzt)?|aufgehoben|zurückgezogen)(?!\p{L})`, 'iu'),
  zh.REPLACED_SENTENCE,
]
const DRAFT_SENTENCE = [
  new RegExp(String.raw`\b(?:this|the present)\s+(?:[\p{L}-]+\s+){0,2}?${DOCUMENT}\s+is\s+(?:(?:still|only|currently|just)\s+)?(?:(?:a|an|in)\s+)?(?:(?:working|first|early|preliminary|internal|initial)\s+)*draft\b|\bthis is\s+(?:(?:still|only|just)\s+)?an?\s+(?:(?:working|first|early|preliminary|internal|initial)\s+)*draft\b`, 'iu'),
  new RegExp(String.raw`(?<!\p{L})(?:dieses|diese|dieser)\s+(?:[\p{L}-]+\s+)?${DOKUMENT}\s+ist\s+(?:(?:noch|nur|derzeit|lediglich)\s+)*(?:ein\s+(?:\p{L}+\s+)?(?:arbeits|vor|roh)?entwurf|eine\s+(?:arbeits|vorab|entwurfs)(?:fassung|version)|nicht freigegeben)(?!\p{L})`, 'iu'),
  zh.DRAFT_SENTENCE,
]

/** What a title that begins with the word is about: "Draft policy on refunds", not "Draft beer". */
const DOCUMENT_NAME = String.raw`(?:policy|policies|specification|spec|contract|agreement|report|proposal|plan|standard|guidelines?|requirements|document|procedure|manual|regulation|strategy|concept|minutes|statement|terms|richtlinie|vertrag|konzept|bericht|gesetz|verordnung|vereinbarung|anweisung|lastenheft|pflichtenheft|spezifikation|satzung|leitlinie|protokoll|angebot|betriebsvereinbarung)`
const DRAFT_TITLE = new RegExp(String.raw`^(?:draft|entwurf)(?=\s)(?:\s+[\p{L}\d-]+){0,6}?\s+${DOCUMENT_NAME}(?!\p{L})`, 'iu')
const CAPITALS = /(?<!\p{L})(?:DRAFT|ENTWURF)(?!\p{L})/u
const NOT_BEFORE = /(?<!\p{L})(?:not|no|never|without|nor|kein|keine|keinen|nicht|ohne)(?!\p{L})/iu

const oneLine = (text: string) => text.replace(/\s+/gu, ' ').trim()
const withoutMarkup = (text: string) => oneLine(text.replace(/[*`~]+|(?<![\p{L}\d])_+|_+(?![\p{L}\d])/gu, '').replace(/\\([|\\[\]()#])/g, '$1'))
/** A mark without the brackets, dots and signs around it. */
const bare = (text: string) => text.replace(/^[\s"'“”„«»()[\]{}<>#=*•·.:;!–—（）【】「」。：；！-]+|(?<![\s"'“”„«»()[\]{}<>#=*•·.:;!–—（）【】「」。：；！-])[\s"'“”„«»()[\]{}<>#=*•·.:;!–—（）【】「」。：；！-]+$/gu, '')
const cut = (text: string) => (Array.from(text).length > EVIDENCE_CHARS ? `${Array.from(text).slice(0, EVIDENCE_CHARS - 1).join('')}…` : text)

type Said = Pick<FoundState, 'state' | 'words'>
const said = (state: FoundState['state'], words: string): Said => ({ state, words: cut(oneLine(words)) })

function markIn(part: string): Said | null {
  const text = bare(part)
  if (text === '' || text.length > 2 * EVIDENCE_CHARS) return null
  if (REPLACED_MARK.test(text)) return said('replaced', text)
  return DRAFT_MARK.test(text) ? said('draft', text) : null
}

/** What the value of a status field says; `valid` for one that rules a draft out. */
function valueOf(field: string, value: string): Said | 'valid' | null {
  const text = bare(value)
  const mark = markIn(text) ?? (REPLACED_VALUE.test(text) ? said('replaced', text) : DRAFT_VALUE.test(text) ? said('draft', text) : null)
  if (mark) return { ...mark, words: cut(`${bare(field)}: ${mark.words}`) }
  return VALID_VALUE.test(text) ? 'valid' : null
}

/** `Status: Draft`, `Dokumentstatus – Entwurf`; the name of the field and what follows. */
function fieldIn(line: string): { field: string; value: string } | null {
  const [, field, value] = /^([^:：–—|]{2,40}?)\s*(?:[:：]|\s[–—-]\s)\s*(?!\s)(.+)$/u.exec(line) ?? []
  return field !== undefined && value !== undefined && STATUS_FIELD.test(bare(field)) ? { field, value } : null
}

/** The parts a line is made of: "Refund policy | DRAFT | Page 1". */
const partsOf = (line: string) => line.split(/\s*[|•·;]\s*|\s+[-–—/]+\s+|\t|\s{3,}/u)
/** The same in a line with Chinese words, where one space can stand between them: "退货规则 草稿". */
const apart = (line: string) => line.split(zh.APART)
const bracketsIn = (line: string) => [...line.matchAll(/[([{（【［〔]([^()[\]{}（）【】［］〔〕]{2,80})[)\]}）】］〕]/gu)].map((m) => m[1]!)

const first = <T, R>(list: Iterable<T>, of: (item: T) => R | null): R | null => {
  for (const item of list) {
    const found = of(item)
    if (found) return found
  }
  return null
}

function inHeader(text: string): Said | null {
  const parts = partsOf(text).flatMap((p) => [p, ...bracketsIn(p), ...p.split(/[,，]/u).map((part) => part.trim()), ...apart(p)])
  const marks = parts.flatMap((p) => markIn(p) ?? [])
  const field = fieldIn(text)
  const value = field && valueOf(field.field, field.value)
  if (value && value !== 'valid') marks.push(value)
  if (marks.length > 0) return marks.find((m) => m.state === 'replaced') ?? marks[0]!
  return loud(text)
}

/** "DRAFT" in capitals in a short line that is not all in capitals; Chinese has none. */
function loud(line: string): Said | null {
  const [word] = CAPITALS.exec(line) ?? []
  if (!word || NOT_BEFORE.test(line) || (line === line.toUpperCase() && /\p{Lu}/u.test(line.replace(word, '')))) return null
  return said('draft', word)
}

const inSentence = (text: string): Said | null =>
  first(REPLACED_SENTENCE, (p) => (p.exec(text) ? said('replaced', p.exec(text)![0]) : null)) ?? first(DRAFT_SENTENCE, (p) => (p.exec(text) ? said('draft', p.exec(text)![0]) : null))

const cellsOf = (line: string) => line.replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => withoutMarkup(c))
const RULE = /^\|?\s*:?-{2,}/

interface Reading {
  marks: FoundState[]
  /** A status field that says the document is valid. */
  valid: boolean
}

/** One table: a field and its value beside each other, or a column `Status` over a single row (a table with more is a list of things). */
function readTable(rows: readonly string[][], out: Reading): void {
  const take = (field: string, value: string) => {
    const now = valueOf(field, value)
    if (now === 'valid') out.valid = true
    else if (now) out.marks.push({ ...now, place: 'first_page' })
  }
  for (const cells of rows) {
    const at = cells.findIndex((c) => STATUS_FIELD.test(bare(c)))
    if (at !== -1 && cells[at + 1] !== undefined) take(cells[at]!, cells[at + 1]!)
  }
  const [head, only, more] = rows
  const column = head?.findIndex((c) => STATUS_FIELD.test(bare(c))) ?? -1
  if (only && !more && column !== -1 && only[column]) take(head![column]!, only[column]!)
  // a cell of its own across the table
  for (const cells of rows) {
    const filled = cells.filter(Boolean)
    const mark = filled.length === 1 ? markIn(filled[0]!) : null
    if (mark) out.marks.push({ ...mark, place: 'first_page' })
  }
}

function readText(text: string): Reading {
  const out: Reading = { marks: [], valid: false }
  const lines = text.split(/\r?\n/)
  let table: string[][] = []
  const endTable = () => {
    if (table.length > 0) readTable(table, out)
    table = []
  }
  for (const raw of lines) {
    if (/^\s*\|/.test(raw)) {
      if (!RULE.test(raw.trim())) table.push(cellsOf(raw.trim()))
      continue
    }
    endTable()
    const page = /^Page (?:header|footer|watermark): (.+)$/.exec(raw)
    if (page) {
      const mark = inHeader(withoutMarkup(page[1]!))
      if (mark) out.marks.push({ ...mark, place: 'header' })
      continue
    }
    const own = /^Document status: (.+)$/.exec(raw)
    if (own) {
      const now = valueOf('status', own[1]!)
      if (now === 'valid') out.valid = true
      else if (now) out.marks.push({ state: now.state, words: cut(bare(own[1]!)), place: 'properties' })
      continue
    }
    const level = /^\s{0,3}(#{1,6})\s/.exec(raw)?.[1]!.length ?? 0
    const line = withoutMarkup(raw.replace(/^\s{0,3}(?:#{1,6}|[-*+]|\d+[.)]|>)\s+/, ''))
    if (line === '') continue
    const field = fieldIn(line)
    const value = field && line.length <= LINE_CHARS ? valueOf(field.field, field.value) : null
    if (value === 'valid') out.valid = true
    const mark = value && value !== 'valid' ? value : line.length <= LINE_CHARS && level < 2 ? inLine(line) : line.length <= LINE_CHARS ? first(bracketsIn(line), markIn) : null
    const found = mark ?? inSentence(line)
    if (found) out.marks.push({ ...found, place: 'first_page' })
  }
  endTable()
  return out
}

function inLine(line: string): Said | null {
  return markIn(line) ?? first(bracketsIn(line), markIn) ?? first(partsOf(line), markIn) ?? first([/^([^:：]{2,40})[:：]/u.exec(line)?.[1] ?? ''], markIn) ?? (apart(line).length === 2 ? first(apart(line), markIn) : null) ?? (DRAFT_TITLE.test(line) ? said('draft', line) : null) ?? loud(line)
}

// ---- the name ----

const NAME_DRAFT = whole(String.raw`draft\d*|entwurf\d*|(?:arbeits|vertrags|roh|vor)entwurf|wip|(?:arbeits|vorab|entwurfs)(?:fassung|version)|${zh.NAME_DRAFT}`)
const NAME_REPLACED = whole(String.raw`superseded|obsolete|outdated|deprecated|withdrawn|veraltet|ungültig|ungueltig|überholt|ueberholt|ersetzt|${zh.NAME_REPLACED}`)
const NAME_NUMBER = whole(String.raw`(?:v|ver|version|rev|r|nr|no)?\.?\d[\d.]*[a-z]?|v|version|rev|final|copy|kopie|\d{1,4}`)
/** Words before "draft" or "Entwurf" that make it something else: a bank draft, a technical design. */
const OTHER_BEFORE = whole(String.raw`bank|bankers|beer|nba|nfl|technische[rs]?|fachliche[rs]?|grob|fein|system|software|architektur|datenbank|logische[rs]?|physische[rs]?`)
const OTHER_AFTER = whole(String.raw`beer|pick|picks|board|horse|animals?|excluder|resistant|und|muster|and`)

/** Words of a name that stand close enough before its last one to take it back. */
const TAKEN_BACK_WITHIN = 3

/**
 * A name's last word after "not", "no" or "kein": `This is not a draft.docx`, `Richtlinie kein Entwurf.docx`. "No" before
 * a number is the number of a version (`Refunds no 3 draft.pdf`).
 */
function isTakenBack(tokens: readonly string[], last: string | undefined): boolean {
  const at = last === undefined ? -1 : tokens.lastIndexOf(last)
  return tokens.slice(Math.max(0, at - TAKEN_BACK_WITHIN), Math.max(0, at)).some((token, i, before) => whole(NOT_BEFORE.source).test(token) && !/^\d/.test(before[i + 1] ?? ''))
}

/** A name says it with its first or last word, or in brackets: `DRAFT_refunds.docx`, `Refunds v0.3 draft.pdf`, `Refunds (Entwurf).docx`. */
export function stateInName(name: string): Said | null {
  const stem = name.normalize('NFC').replace(/\.[\p{L}\d]{1,8}$/u, '')
  const tokens = stem.split(/[\s_\-–—.,()[\]{}+#（）【】［］〔〕「」《》，、·]+/u).filter(Boolean)
  const core = tokens.filter((t) => !NAME_NUMBER.test(t))
  const kind = (token: string | undefined) => (token === undefined ? null : NAME_REPLACED.test(token) ? ('replaced' as const) : NAME_DRAFT.test(token) ? ('draft' as const) : null)
  const inside = first(bracketsIn(stem), markIn)
  if (inside) return inside
  const ends = [
    { token: core[0], isOther: core[1] !== undefined && OTHER_AFTER.test(core[1]) },
    { token: core.at(-1), isOther: (core.length > 1 && OTHER_BEFORE.test(core.at(-2)!)) || isTakenBack(tokens, core.at(-1)) },
  ]
  for (const wanted of ['replaced', 'draft'] as const) for (const { token, isOther } of ends) if (!isOther && kind(token) === wanted) return said(wanted, token!)
  if (zh.NAME_OTHER.test(stem)) return null
  const last = core.at(-1) ?? ''
  if (zh.NAME_REPLACED_END.test(last)) return said('replaced', zh.NAME_REPLACED_END.exec(last)![0])
  return zh.NAME_DRAFT_END.test(last) ? said('draft', zh.NAME_DRAFT_END.exec(last)![0]) : null
}

/** What a file's name and the start of its text say of it, or null. */
export function findState(name: string, start: string): FoundState | null {
  const { marks, valid } = readText(start)
  const sure = marks.filter((m) => m.place !== 'first_page')
  const counted = valid ? [...sure, ...marks.filter((m) => m.place === 'first_page' && m.state === 'replaced')] : [...sure, ...marks.filter((m) => m.place === 'first_page')]
  const inText = counted.find((m) => m.state === 'replaced') ?? counted[0]
  if (inText) return inText
  const named = stateInName(name)
  return named && !(valid && named.state === 'draft') ? { ...named, place: 'name' } : null
}

/** The start of a text from its first passages (knowledge_chunks), with the headings above them as lines. */
export function startOf(passages: ReadonlyArray<{ headingPath: readonly string[]; text: string }>): string {
  const lines: string[] = []
  let above: readonly string[] = []
  let chars = 0
  for (const { headingPath, text } of passages) {
    const same = headingPath.findIndex((h, i) => h !== above[i])
    if (same !== -1) for (let i = same; i < headingPath.length; i++) lines.push(`${'#'.repeat(Math.min(i + 1, 6))} ${headingPath[i]!}`)
    above = headingPath
    const left = FIRST_PAGE_CHARS - chars
    lines.push(text.slice(0, left))
    chars += text.length
    if (chars >= FIRST_PAGE_CHARS) break
  }
  return lines.join('\n')
}
