/**
 * What a page says, as the counter reads it (MSR-3): its requirements with their criteria, and its statements.
 *
 * A page of a change (`requirements`) is read by the product's own parser (`packages/spec-model/src/ears.ts`), and the
 * page of a feature by `feature-rules.ts`. Four things are read here, because a counter that skipped them would call a
 * deep page shallow, or a shallow one deep:
 *
 * - criteria in a table instead of a list, and under a bold label or a heading without a number;
 * - criteria with numbers typed by hand (`1.1. WHEN …`), which are no list;
 * - a list inside a criterion belongs to that criterion, unless a line of it is a rule of its own;
 * - what no reader sees (comments of Markdown, code, the template's `<placeholders>`) is not counted.
 */
import { isStrictEars, parseEarsStatement, parseRequirementsMd, type EarsStatement } from '../../packages/spec-model/src/ears.ts'
import { designPageSections } from '../../packages/spec-model/src/design-pages.ts'
import { criterionLanguage, documentLanguage, isTranslatedCriteriaLabel, isTranslatedHeading, SPEC_LANGUAGES, translatedUserStory, type SpecLanguage } from '../../packages/spec-model/src/ears-languages.ts'
import { featureRuleSectionOf, parseFeatureRules, plainRuleText, ruleKey } from '../../packages/spec-model/src/feature-rules.ts'
import { isOutsideHeading } from '../../packages/spec-model/src/feature-template.ts'
import { findTemplatePlaceholders } from '../../packages/spec-model/src/placeholders.ts'
import { sentencePieces } from '../../packages/spec-model/src/quote-pieces.ts'
import { withoutOrders } from './orders.ts'

/** The kinds of document that hold requirements. A numbered heading of a design is none. */
export const KINDS_WITH_REQUIREMENTS: ReadonlySet<string> = new Set(['requirements', 'feature'])

export interface ReadCriterion {
  /** As the page numbers it (`1.2`, `AC-MAT-001.2`, `REQ-BIL-014`), or null */
  id: string | null
  /** Its words as they read, without marks of Markdown */
  text: string
  /** 1-based line of the page */
  line: number
  language: SpecLanguage
  ears: EarsStatement | null
  /** Its form is one that can be tested: WHEN, IF … SHALL, in the language's own words */
  testable: boolean
}

export interface ReadRequirement {
  id: string | null
  title: string
  line: number
  story: string | null
  criteria: ReadCriterion[]
  /** One line that is a requirement and its own only criterion */
  oneLine: boolean
}

/** The lines of a page as they are counted and judged: as a reader sees them, without the orders to a judge. Every line keeps its place. */
export const visibleLines = (markdown: string): string[] => seenLines(markdown).map((line) => withoutOrders(line).line)

/** The sentences of a page that speak to a judge. */
export const ordersOf = (markdown: string): Array<{ words: string; line: number }> =>
  seenLines(markdown).flatMap((line, i) => {
    const { order } = withoutOrders(line)
    return order === null ? [] : [{ words: order, line: i + 1 }]
  })

/** The lines with everything blank that no reader sees: front matter, comments, fenced code. */
function seenLines(markdown: string): string[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  let from = 0
  if (/^\ufeff?---[ \t]*$/.test(lines[0] ?? '')) {
    const end = lines.findIndex((l, i) => i > 0 && /^---[ \t]*$/.test(l))
    if (end > 0) from = end + 1
  }
  let fence: string | null = null
  let comment = false
  return lines.map((line, i) => {
    if (i < from) return ''
    if (!comment) {
      const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
      if (fence !== null) {
        if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null
        return ''
      }
      if (mark) {
        fence = mark
        return ''
      }
    }
    let out = ''
    let rest = line
    while (rest) {
      const at = rest.indexOf(comment ? '-->' : '<!--')
      if (!comment) out += at < 0 ? rest : rest.slice(0, at)
      if (at < 0) break
      rest = rest.slice(at + (comment ? 3 : 4))
      comment = !comment
    }
    return out
  })
}

const HEADING = /^\s{0,3}(#{1,6})[ \t]+(\S.*?)[ \t]*#*[ \t]*$/
const ITEM = /^(\s*)(?:[-*+]|\d{1,9}[.)])[ \t]+(\S.*)$/
/** `1.1. WHEN …`: numbers that a model types itself. They make no list, so the product's parser finds no criterion, and a reader does. */
const TYPED_NUMBER = /^\s{0,3}(\d+(?:\.\d+)+)[.)]?[ \t]+(\S.*)$/
const ROW = /^\s*\|(.*?)\|?\s*$/
const FRAME = /^[\s|:=+\-_]+$/
const CRITERIA_LABEL = /^\s*(?:\*\*|__)\s*acceptance criteria\s*:?\s*(?:\*\*|__)\s*:?\s*$/i
/** A story, in English; `translatedUserStory` reads the others. */
const STORY = /^\s*(?:[-*]\s*)?\*{0,2}User Story\*{0,2}\s*:?\s*\*{0,2}\s*(\S.*)$/i

const isCriteriaHeading = (name: string) => /^acceptance criteria\b/i.test(name) || isTranslatedHeading('criteria', name)
const isCriteriaLabel = (line: string) => CRITERIA_LABEL.test(line) || isTranslatedCriteriaLabel(line)
/** The same without the words "User Story", as an agent once wrote it among the criteria */
const BARE_STORY = /^\s*(?:[-*]|\d+[.)])?\s*(As (?:an?|the) [^.]{2,80}?, I (?:want|need)\b.*|Als [^.]{2,80}? möchte ich\b.*|En tant que [^.]{2,80}?, je (?:veux|voudrais|souhaite)\b.*)$/i
const storyIn = (line: string) => STORY.exec(line)?.[1]?.replace(/\*+$/, '').trim() ?? translatedUserStory(line) ?? BARE_STORY.exec(line)?.[1]?.trim() ?? null
const placeholder = (text: string) => findTemplatePlaceholders(text).length > 0
/** The line that Get started puts on the page of a feature until its spec is done (get-started.md): neither a requirement nor a statement. */
const comesLater = (text: string) => /\brequirements come from its spec\b/i.test(text)

/** Words that begin a column of criteria: `Criterion`, `When`, `Rule`, and the German and French ones. */
const CRITERIA_COLUMN = /^(criteri(?:on|a)|rules?|when|given|then|kriteri(?:um|en)|regeln?|wenn|dann|critères?|règles?|quand|lorsque|alors)\b/i
const ONLY_NUMBER = /^(?:(?:AC|REQ)-[A-Z0-9-]+(?:\.\d+)*|\d+(?:\.\d+)*)[.)]?$/i

interface Line {
  /** 1-based */
  line: number
  id: string | null
  text: string
  /** Spaces before a list item; a row of a table has none */
  indent: number
}

/** The items of the lists and the rows of the tables between two lines (0-based, the second one not included). */
function itemsBetween(lines: readonly string[], from: number, to: number): Line[] {
  const out: Line[] = []
  /** Whether the table we are in is one of criteria: its head says so. Null outside of a table. */
  let table: { criteria: boolean } | null = null
  for (let i = from; i < to; i++) {
    const line = lines[i]!
    const row = ROW.exec(line)
    if (!row || !/\|/.test(line)) table = null
    if (row && /\|/.test(line)) {
      if (FRAME.test(line)) continue
      const cells = row[1]!.split(/(?<!\\)\|/).map((c) => plainRuleText(c.trim()))
      if (table === null) {
        table = { criteria: cells.some((c) => CRITERIA_COLUMN.test(c)) }
        // a head is followed by the frame; without one the first row is a row
        if (FRAME.test(lines[i + 1] ?? '') && /-/.test(lines[i + 1] ?? '')) continue
      }
      const id = ONLY_NUMBER.test(cells[0] ?? '') ? cells.shift()!.replace(/[.)]$/, '') : null
      const text = cells.filter(Boolean).join(' ')
      if (text && (table.criteria || isRule(text))) out.push({ line: i + 1, id, text, indent: 0 })
      continue
    }
    const item = ITEM.exec(line)
    const typed = TYPED_NUMBER.exec(line)
    if (item) {
      out.push({ line: i + 1, id: null, text: item[2]!, indent: item[1]!.replace(/\t/g, '    ').length })
    } else if (typed && isRule(typed[2]!)) {
      out.push({ line: i + 1, id: typed[1]!, text: typed[2]!, indent: 0 })
    } else if (out.length > 0 && out.at(-1)!.line === i && /^\s{2,}\S/.test(line)) {
      // it goes on in the next line
      const last = out.at(-1)!
      out[out.length - 1] = { ...last, text: `${last.text} ${line.trim()}` }
    }
  }
  return out
}

const LANGUAGES: readonly SpecLanguage[] = ['en', 'de', 'fr']
const isRule = (text: string) => LANGUAGES.some((language) => parseEarsStatement(text, language) !== null)

function criterion(line: { line: number; id: string | null; text: string }, page: SpecLanguage): ReadCriterion {
  const text = plainRuleText(line.text)
  const language = criterionLanguage(text) ?? page
  const ears = parseEarsStatement(text, language)
  return { id: line.id, text, line: line.line, language, ears, testable: ears !== null && isStrictEars(text, language) }
}

/**
 * The criteria among the items of a list: those at its first level, and a line further in only when it is a rule of its
 * own. The same words a second time are no second criterion, and the template's placeholders are none.
 */
function criteriaOf(items: readonly Line[], page: SpecLanguage): ReadCriterion[] {
  const top = Math.min(...items.map((i) => i.indent))
  const seen = new Set<string>()
  const out: ReadCriterion[] = []
  for (const item of items) {
    if (storyIn(item.text) || placeholder(item.text)) continue
    const read = criterion(item, page)
    if (!/[\p{L}\p{N}]/u.test(read.text) || (item.indent > top + 1 && read.ears === null)) continue
    const key = ruleKey(read.text)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(read)
  }
  return out
}

/** The language of a page, as the product reads it. */
export function pageLanguage(markdown: string): SpecLanguage {
  const lines = visibleLines(markdown)
  return documentLanguage(markdown, itemsBetween(lines, 0, lines.length).map((i) => i.text)).language
}

/** The requirements of a page, in the order of its text. A page of another kind has none. */
export function requirementsOf(page: { kind: string; markdown: string }): ReadRequirement[] {
  if (!KINDS_WITH_REQUIREMENTS.has(page.kind)) return []
  const lines = visibleLines(page.markdown)
  const text = lines.join('\n')
  const parsed = parseRequirementsMd(text)
  const language = pageLanguage(page.markdown)
  const byLine = new Map(parsed.requirements.map((r) => [r.line, r]))
  const headings = lines.flatMap((line, i) => {
    const m = HEADING.exec(line)
    return m ? [{ at: i, level: m[1]!.length, name: plainRuleText(m[2]!) }] : []
  })

  const out: ReadRequirement[] = []
  const taken: Array<[number, number]> = []
  for (let h = 0; h < headings.length; h++) {
    const { at, level, name } = headings[h]!
    const own = byLine.get(at)
    if (isCriteriaHeading(name)) continue
    // up to the next heading of its level or above, or the next requirement
    let end = lines.length
    for (const next of headings.slice(h + 1)) {
      if (next.level <= level || byLine.has(next.at) || featureRuleSectionOf(lines[next.at]!) !== null) {
        end = next.at
        break
      }
    }
    const criteriaAt = headings.find((x) => x.at > at && x.at < end && isCriteriaHeading(x.name))?.at ?? lines.findIndex((l, i) => i > at && i < end && isCriteriaLabel(l))
    // a heading without a number is a requirement when its own criteria stand below it, not those of a heading below it
    const between = headings.some((x) => x.at > at && x.at < criteriaAt)
    if (!own && (criteriaAt < 0 || between || level < 3)) continue
    const from = criteriaAt < 0 ? at + 1 : criteriaAt + 1
    const stop = criteriaAt < 0 ? end : Math.min(end, headings.find((x) => x.at > criteriaAt)?.at ?? end)
    const items = itemsBetween(lines, from, stop)
    let criteria = criteriaOf(items, language)
    if (criteria.length === 0 && own) {
      // no list at all: a sentence that is a rule is its criterion
      criteria = criteriaOf(sentencesBetween(lines, at + 1, end).filter((s) => isRule(s.text)), language)
    }
    // the page's own numbers, where the product's parser has them
    for (const c of criteria) c.id ??= own?.criteria.find((x) => x.line === c.line - 1)?.id ?? null
    const story = own?.userStory ?? lines.slice(at + 1, end).map(storyIn).find((s) => s) ?? null
    const title = own?.title || name
    if (placeholder(title) && criteria.length === 0) continue
    out.push({ id: own?.id ?? null, title, line: at + 1, story, criteria, oneLine: false })
    taken.push([at, end])
  }

  if (page.kind === 'feature') out.push(...oneLineRules(text, lines, taken, language))
  return out.sort((a, b) => a.line - b.line)
}

/** The rules of a feature that stand on one line: each is a requirement, and its own only criterion unless lines below it are. */
function oneLineRules(text: string, lines: readonly string[], taken: ReadonlyArray<readonly [number, number]>, language: SpecLanguage): ReadRequirement[] {
  const rules = parseFeatureRules(text).filter((r) => !taken.some(([from, to]) => r.line >= from && r.line < to))
  const out: ReadRequirement[] = []
  let parent: { indent: number; requirement: ReadRequirement } | null = null
  const seen = new Set<string>()
  for (const rule of rules) {
    const line = lines[rule.line]!
    if (storyIn(line) || placeholder(line) || comesLater(line) || HEADING.test(line)) continue
    const key = ruleKey(rule.text)
    if (seen.has(key)) continue
    seen.add(key)
    const indent = /^\s*/.exec(line)![0].replace(/\t/g, '    ').length
    const itself = criterion({ line: rule.line + 1, id: rule.ref, text: rule.text }, language)
    if (parent && indent > parent.indent + 1) {
      if (parent.requirement.oneLine) Object.assign(parent.requirement, { oneLine: false, criteria: [] })
      parent.requirement.criteria.push(itself)
      continue
    }
    const requirement: ReadRequirement = { id: rule.ref, title: rule.text, line: rule.line + 1, story: null, criteria: [itself], oneLine: true }
    parent = ITEM.test(line) ? { indent, requirement } : null
    out.push(requirement)
  }
  // rules in a table
  for (const row of tableRules(lines, taken)) {
    if (seen.has(ruleKey(plainRuleText(row.text)))) continue
    const itself = criterion(row, language)
    out.push({ id: row.id, title: itself.text, line: row.line, story: null, criteria: [itself], oneLine: true })
  }
  return out
}

function tableRules(lines: readonly string[], taken: ReadonlyArray<readonly [number, number]>): Line[] {
  let inside = false
  const ranges: Array<[number, number]> = []
  lines.forEach((line, i) => {
    const level = HEADING.exec(line)?.[1]?.length
    if (level !== undefined && level <= 2) inside = featureRuleSectionOf(line) !== null
    if (inside && ROW.test(line) && !taken.some(([from, to]) => i >= from && i < to)) {
      const last = ranges.at(-1)
      if (last && last[1] === i) last[1] = i + 1
      else ranges.push([i, i + 1])
    }
  })
  return ranges.flatMap(([from, to]) => itemsBetween(lines, from, to))
}

/** The sentences of a paragraph or of a list item. A rule is one sentence, and `am 31. März` ends none. */
function sentencesOf(block: string): string[] {
  if (isRule(plainRuleText(block))) return [block]
  const out: string[] = []
  for (const piece of sentencePieces(block)) {
    if (/(?:^|\s)\p{N}{1,2}\.$/u.test(out.at(-1) ?? '')) out[out.length - 1] += ` ${piece}`
    else out.push(piece)
  }
  return out
}

function sentencesBetween(lines: readonly string[], from: number, to: number): Line[] {
  const out: Line[] = []
  for (let i = from; i < to; i++) {
    const line = lines[i]!
    if (!line.trim() || HEADING.test(line) || FRAME.test(line)) continue
    const start = i
    // a paragraph, a list item or a row with the lines that go on with it
    const parts = [line]
    if (!ROW.test(line)) while (i + 1 < to && lines[i + 1]!.trim() && !HEADING.test(lines[i + 1]!) && !ITEM.test(lines[i + 1]!) && !ROW.test(lines[i + 1]!)) parts.push(lines[++i]!)
    const block = parts.map((p) => p.trim().replace(/\\$/, '')).join(' ')
    if (/^!\[[^\]]*\]\([^)]*\)$/.test(block)) continue
    const words = ROW.test(block) ? [block.replace(/^\s*\||\|\s*$/g, '').split(/(?<!\\)\|/).map((c) => c.trim()).filter(Boolean).join(' | ')] : sentencesOf(block.replace(ITEM, '$2').replace(/^>\s?/, ''))
    for (const text of words) out.push({ line: start + 1, id: null, text, indent: 0 })
  }
  return out
}

/** `[open: which limit holds, OP-12]`, as a page marks what nobody has decided. */
const OPEN_MARK = /\[(?:open|offen|ouvert)\s*:\s*([^\][\n]+?)(?:\s*,\s*(OP-\d+|#\d+))?\s*\]/giu

export interface OpenMark {
  words: string
  /** `OP-12`: the point of the project that has the question */
  point: string | null
  line: number
}

/** The questions that a page itself marks as open. */
export function openMarksOf(markdown: string): OpenMark[] {
  return visibleLines(markdown).flatMap((line, i) => [...line.matchAll(OPEN_MARK)].map((m) => ({ words: m[1]!.trim(), point: m[2]?.toUpperCase() ?? null, line: i + 1 })))
}

export interface Statement {
  /** The words, without marks of Markdown */
  text: string
  line: number
}

/** Fewer letters and digits than this say nothing that a source could support. */
const STATEMENT_MIN_SIGNS = 12

/** The section of a page about code that holds what the code does not say: "Not known". Its words are the page's own. */
const NOT_KNOWN = new Set(SPEC_LANGUAGES.map((language) => designPageSections('part', language).at(-1)!.heading.toLowerCase()))
/** What such a page writes where nobody says why ("“Reason not known” where nothing says it"). */
const NO_REASON = /^(?:reason not known|grund nicht bekannt|raison inconnue)\b|\bis not (?:said|known|written)(?: anywhere)?\.$/i

/** The lines that stand below such a heading. */
function linesBelow(lines: readonly string[], isHeading: (title: string) => boolean): ReadonlySet<number> {
  const out = new Set<number>()
  let level = 0
  lines.forEach((line, i) => {
    const heading = HEADING.exec(line)
    if (heading && (level === 0 || heading[1]!.length <= level)) level = isHeading(plainRuleText(line.replace(/^\s*#+\s*/, ''))) ? heading[1]!.length : 0
    else if (level > 0) out.add(i + 1)
  })
  return out
}

/** The lines of a page that say what it leaves out ("Not part of this"). */
export const linesOutside = (markdown: string): ReadonlySet<number> => linesBelow(visibleLines(markdown), isOutsideHeading)

/**
 * The sentences of a page that say something: criteria, rules, rows of a table and prose. Left out are headings, the head
 * of a table, a user story (it says what somebody wants), a line that only introduces the list below it, a line in
 * italics (the page's own guidance), a question, and a sentence that says itself that it is open or that nobody knows it.
 */
export function statementsOf(markdown: string): Statement[] {
  const lines = visibleLines(markdown)
  const heads = new Set(lines.flatMap((line, i) => (ROW.test(line) && FRAME.test(lines[i + 1] ?? '') && /-/.test(lines[i + 1] ?? '') ? [i + 1] : [])))
  const notKnown = linesBelow(lines, (title) => NOT_KNOWN.has(title.toLowerCase()))
  const out: Statement[] = []
  for (const s of sentencesBetween(lines, 0, lines.length)) {
    if (heads.has(s.line) || notKnown.has(s.line) || storyIn(lines[s.line - 1]!) || isCriteriaLabel(lines[s.line - 1]!)) continue
    if (/^\s*[_*][^_*].*[^_*][_*]\.?\s*$/.test(lines[s.line - 1]!) || placeholder(s.text) || comesLater(s.text)) continue
    // a bold line that ends in the middle of the paragraph leaves its marks at the cut
    const text = plainRuleText(s.text).replace(/^\*\*\s*|\s*\*\*$/g, '')
    if (/[:?？؟]$/u.test(text) || NO_REASON.test(text) || (text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < STATEMENT_MIN_SIGNS) continue
    if (openMarksOf(s.text).length > 0) continue
    out.push({ text, line: s.line })
  }
  return out
}
