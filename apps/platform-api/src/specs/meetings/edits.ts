/**
 * KNW-4: how a decision of a meeting gets onto a page: the statements of a page as the agent and the person read them, where one of them
 * stands now, and the suggestion that words it anew, adds one or takes one out. Pure: the live document's transaction is the caller's.
 *
 * - A statement is found again by its number and its words. Where it reads differently since the meeting was read, nothing is written:
 *   the decision was about other words (`changed`).
 * - Only the words that differ are marked, so that a new number is one word to accept (`rewordLine`).
 * - A new statement goes below the requirement it belongs to, with the next free number: the one that is named, or the one that has a
 *   criterion for the same occasion. A page without a fitting one gets a requirement of its own for it. A feature whose rules are lines gets one more line in the section
 *   where its others are; one in full depth gets a criterion or a requirement as every page does (`placeOfNew`).
 * - SOU-4: a requirement that is made for a decision comes with every criterion the decision needs (`more`), so that nobody accepts half
 *   of it. What a page is not about is a line of its list of that, and no rule.
 */
import { proposeSuggestion, type CollabDocAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { parseEarsStatement } from '@nexgile/spec-model/ears'
import { criterionLanguage, EARS_LANGUAGES, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { isOutsideHeading } from '@nexgile/spec-model/feature-template'
import { featureRuleSectionOf, plainRuleText, ruleNames, statementsOf as statementsOfRules, type FeatureRuleSection } from '@nexgile/spec-model/feature-rules'
import { wordsOfRule } from '@nexgile/spec-model/decided-rules'
import { countedCriteria } from '@nexgile/spec-model/requirement-form'
import { criterionIdFor, requirementHeadingText, writtenCriterionId, type RequirementIdStyle } from '@nexgile/spec-model/requirement-ids'
import { rulesWithValues } from '@nexgile/spec-model/rule-values'
import { sameAnchorWords, sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { likeness } from '@nexgile/spec-model/value-places'
import { placeOfNewRule } from '../feature-rechecks/findings.ts'
import { wordingKey } from '../rule-certainty.ts'
import { correctRule, lineAt, onLine, rewordLine, rightWords, takeRuleOut, type LiveWriter } from '../rule-checks/correction.ts'
import { textBlocks, type LiveDoc } from '../rule-ids.ts'
import { newRequirementAt, sectionOf } from '../shared-requirements/change.ts'
import { blocksWriter, offerWriter, type SuggestionWriter } from '../suggestions.ts'

export interface Statement {
  /** `1.2`, `AC-BSK-001.2`; a feature's rule by its id, or `#3` for its third rule without one; `#prices` for a heading. */
  id: string
  text: string
  /** A requirement's title or another heading: something new can go below it, and it is no statement itself. */
  isHeading: boolean
  /** The line it begins on, from 0. */
  line: number
}

const statementOf = (a: SourceAnchor): Statement => ({ id: a.id, text: a.text, isHeading: a.kind !== 'criterion', line: a.line - 1 })

/** What a page says, in its order. */
export function statementsOf(markdown: string, kind: string): Statement[] {
  const anchors = sourceAnchorsOf(markdown, kind)
  if (kind !== 'feature') return anchors.map(statementOf)
  // its rules are lines of their own, with an id or without one
  const rules = rulesWithValues(markdown)
  const names = ruleNames(rules)
  // of a requirement in full depth its criteria are what it says
  const says = new Set(statementsOfRules(rules))
  const ruleLines = new Set(rules.map((r) => r.line + 1))
  return [...anchors.filter((a) => a.kind === 'heading' && !ruleLines.has(a.line)).map(statementOf), ...rules.map((r, i) => ({ id: names[i]!, text: r.text, isHeading: !says.has(r), line: r.line }))].sort((a, b) => a.line - b.line)
}

/** The statement with this number and these words, or the only one with these words: a list is numbered anew when one is added above. */
export function standing(statements: readonly Statement[], at: string | null, was: string | null): Statement | null {
  if (was === null) return null
  const same = statements.filter((s) => !s.isHeading && sameAnchorWords(s.text, was))
  return same.find((s) => s.id === at) ?? (same.length === 1 ? same[0]! : null)
}

/** Whether the page says it already. */
export const saysIt = (statements: readonly Statement[], text: string): boolean => statements.some((s) => !s.isHeading && sameAnchorWords(s.text, text))

export interface PageChange {
  kind: 'change' | 'against' | 'add' | 'remove'
  at: string | null
  was: string | null
  text: string
  /** The name of a requirement that is made for a new statement. */
  title: string
  /** Further criteria, which come with it when a list is made for it; an item of a list that is there comes alone. */
  more?: readonly string[]
}

export interface PageStyle {
  requirementIds: RequirementIdStyle
  language: SpecLanguage
  /** The id of a new rule of a feature. */
  ruleId: string | null
}

/** Why nothing is written: the statement reads differently by now, or the page says it already. */
export type NotWritten = 'changed' | 'there'

export interface PageEdit {
  write: SuggestionWriter
  /** The place that the words of the meeting are the source of; null when none is left. */
  source: Place | null
  /** The place of each of `more` that came with it; null for one that the page says already. Absent: they did not come with it. */
  more?: Array<Place | null>
}

interface Place {
  anchor: string
  text: string
}

/** One line of plain words: what an agent wrote becomes no heading, link or list of its own. */
export const asStatement = (text: string): string => rightWords(text, null).replace(/^(?:#{1,6}|[-*+>]|\d{1,4}[.)])\s+/, '')

/** Where these words stand among the letters of a line, whatever its spaces and line breaks are. */
function wordsAt(text: string, words: string): { start: number; end: number } | null {
  const parts = words.split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const found = parts.length === 0 ? null : new RegExp(parts.join('[\\s\\ufffc]+'), 'u').exec(text)
  return found && { start: found.index, end: found.index + found[0].length }
}

const lettersOf = (line: { letters: ReadonlyArray<{ char: string }> }) => line.letters.map((l) => l.char).join('')

/** The range of a statement in the live document, for a comment on it; null when it is not there in one piece. */
export function rangeOfStatement(live: LiveDoc, adapter: CollabDocAdapter, kind: SpecDocumentKind, at: string | null, was: string | null): { from: number; to: number } | null {
  const { markdown, of } = textBlocks(live, adapter, kind)
  const statement = standing(statementsOf(markdown, kind), at, was)
  const block = statement && of(statement.line)
  const line = block && !block.leaving ? lineAt(adapter.read(live, kind), block.pos) : null
  const place = line && wordsAt(lettersOf(line), plainRuleText(statement!.text))
  return place ? { from: line!.letters[place.start]!.pos, to: line!.letters[place.end - 1]!.pos + 1 } : null
}

/** The change of a page as it stands in the live document now. */
export function pageEdit(live: LiveDoc, adapter: CollabDocAdapter, kind: SpecDocumentKind, change: PageChange, style: PageStyle): PageEdit | NotWritten {
  const markdown = adapter.toMarkdown(live, kind)
  const statements = statementsOf(markdown, kind)
  const text = asStatement(change.text)
  if (change.kind !== 'remove' && saysIt(statements, text)) return 'there'
  const outside = change.kind === 'add' ? outsideHeading(statements, change.at) : undefined
  if (outside) return outsideLine(live, adapter, kind, markdown, outside, text)
  if (change.kind === 'add') return kind === 'feature' && placeOfNew(markdown, change.at, text) === 'line' ? newRule(markdown, statements, change.at, text, style) : newStatement(live, adapter, kind, markdown, statements, { ...change, text }, style)
  const statement = standing(statements, change.at, change.was)
  // one that is gone needs no taking out
  if (!statement) return change.kind === 'remove' && change.was !== null && !saysIt(statements, change.was) ? 'there' : 'changed'
  const on = (write: LiveWriter) => write(live, adapter, kind)
  if (kind === 'feature') {
    const key = wordingKey(statement.text)
    const ref = rulesWithValues(markdown).find((r) => r.line === statement.line)?.ref ?? null
    const rule = { ref, key, nth: rulesWithValues(markdown).filter((r) => r.ref === ref && r.line < statement.line && wordingKey(r.text) === key).length }
    return change.kind === 'remove' ? { write: on(takeRuleOut(rule, 'decided in a meeting')), source: null } : { write: on(correctRule(rule, text)), source: { anchor: statement.id, text } }
  }
  const words = plainRuleText(statement.text)
  return {
    write: on(
      onLine(
        () => statement.line,
        (tr, id, line) => {
          const place = wordsAt(lettersOf(line), words)
          if (!place) return false
          if (change.kind !== 'remove') return rewordLine(tr, id, line, place, text)
          // the whole line with its id, so that no empty one is left
          if (line.inserted.length > 0 || line.letters.some((l) => l.fixed && l.char !== '\ufffc')) return false
          proposeSuggestion(tr, { id, kind: 'delete', from: line.start, to: line.letters.at(-1)!.pos + 1 })
          return true
        },
      ),
    ),
    source: change.kind === 'remove' ? null : { anchor: statement.id, text },
  }
}

/** Whether a line, counted from 1, belongs to this requirement. */
const holds = (r: SourceAnchor, line: number): boolean => r.line <= line && line <= r.endLine
/** The requirements in full depth: in a feature a rule of one line is none. */
const requirementsOf = (anchors: readonly SourceAnchor[]): SourceAnchor[] => anchors.filter((a) => a.kind === 'requirement' && !a.isLine)
/** In a feature a criterion may have the id of the rule it was. */
const criteriaOf = (anchors: readonly SourceAnchor[]): SourceAnchor[] => anchors.filter((a) => a.kind === 'criterion' || a.of !== undefined)

/** So much of its words two occasions share that are the same one. */
const SAME_OCCASION = 0.7
/** When a statement holds, by its words: of "WHEN a change is saved after the first approval THEN …" what stands before THEN. */
function occasionOf(text: string): string[] {
  const said = parseEarsStatement(text, criterionLanguage(text) ?? 'en')
  return said ? wordsOfRule([said.feature, said.state, said.trigger, said.condition].filter(Boolean).join(' ')) : []
}
/** The requirement that has a criterion for the same occasion as a new statement; undefined when none has. */
function speaksOfIt(anchors: readonly SourceAnchor[], among: readonly SourceAnchor[], text: string): SourceAnchor | undefined {
  const when = occasionOf(text)
  // "WHEN a customer pays" is every second one
  if (when.length < 3) return undefined
  const shares = criteriaOf(anchors).map((c) => ({ of: among.find((r) => holds(r, c.line)), share: likeness(when, occasionOf(c.text)) }))
  return shares.reduce<{ of: SourceAnchor | undefined; share: number }>((best, one) => (one.of && one.share >= SAME_OCCASION && one.share > best.share ? one : best), { of: undefined, share: 0 }).of
}

/** The requirement that a new statement goes below: the one it names, the one of the statement it names, the one below the heading it names. Of several, and without a place, the one that speaks of the same occasion. */
function requirementFor(anchors: readonly SourceAnchor[], at: string | null, text: string): SourceAnchor | undefined {
  const requirements = requirementsOf(anchors)
  const named = at === null ? undefined : anchors.find((a) => a.id === at)
  if (!named) return requirements.length === 1 ? requirements[0] : speaksOfIt(anchors, requirements, text)
  const own = requirements.find((r) => holds(r, named.line))
  if (own || named.kind !== 'heading') return own
  // the headings of a requirement are its own
  const next = anchors.find((a) => a.kind === 'heading' && a.line > named.line && !requirements.some((r) => holds(r, a.line)))?.line ?? Infinity
  const below = requirements.filter((r) => r.line > named.line && r.line < next)
  return below.length === 1 ? below[0] : speaksOfIt(anchors, below, text)
}

/** What a new statement becomes in a feature: one more line where its rules are lines, a criterion of a requirement in full depth, or a requirement of its own. */
export function placeOfNew(markdown: string, at: string | null, text: string): 'line' | 'criterion' | 'requirement' {
  const anchors = sourceAnchorsOf(markdown, 'feature')
  if (requirementsOf(anchors).length === 0) return 'line'
  const requirement = requirementFor(anchors, at, text)
  if (requirement) return 'criterion'
  const lines = statementsOf(markdown, 'feature').filter((s) => !s.isHeading && !requirementsOf(anchors).some((r) => holds(r, s.line + 1)))
  const named = at === null ? undefined : statementsOf(markdown, 'feature').find((s) => s.id === at)
  if (!named) return 'requirement'
  if (!named.isHeading) return 'line'
  const next = anchors.find((a) => a.kind === 'heading' && a.line > named.line + 1)?.line ?? Infinity
  return lines.some((s) => s.line > named.line && s.line + 1 < next) ? 'line' : 'requirement'
}

const sectionOfRule = (markdown: string, statements: readonly Statement[], at: string | null): FeatureRuleSection => {
  const rules = rulesWithValues(markdown)
  const named = statements.find((s) => s.id === at)
  const heading = named?.isHeading ? featureRuleSectionOf(markdown.split(/\r?\n/)[named.line]!) : null
  return heading ?? rules.find((r) => r.line === named?.line)?.section ?? rules.at(-1)?.section ?? 'behaviour'
}

function newRule(markdown: string, statements: readonly Statement[], at: string | null, text: string, { ruleId }: PageStyle): PageEdit | NotWritten {
  const place = placeOfNewRule(markdown, sectionOfRule(markdown, statements, at), `${ruleId ? `${ruleId}: ` : ''}${text}`)
  return place ? { write: blocksWriter(place), source: ruleId ? { anchor: ruleId, text } : null } : 'changed'
}

/** The heading above what a page is not about, when that is the place. */
export const outsideHeading = (statements: readonly Statement[], at: string | null): Statement | undefined => statements.find((s) => s.id === at && s.isHeading && isOutsideHeading(s.text))

/** A line in the list of what a page is not about. */
function outsideLine(live: LiveDoc, adapter: CollabDocAdapter, kind: SpecDocumentKind, markdown: string, heading: Statement, text: string): PageEdit | NotWritten {
  const lines = markdown.split(/\r?\n/)
  const end = lines.findIndex((l, i) => i > heading.line && /^\s{0,3}#{1,6}\s/.test(l))
  const items = lines.flatMap((l, i) => { const item = i > heading.line && (end === -1 || i < end) ? /^[-*+]\s+(.*)$/.exec(l) : null; return item ? [{ line: i, mark: l[0]!, text: item[1]! }] : [] })
  if (items.some((i) => sameAnchorWords(i.text, text))) return 'there'
  const last = items.at(-1)
  const doc = adapter.read(live, kind)
  const block = textBlocks(live, adapter, kind).of(last?.line ?? heading.line)
  if (!block) return 'changed'
  if (!last) {
    const at = doc.resolve(block.pos + 1).after(1)
    return { write: blocksWriter(() => ({ from: at, to: at, markdown: `- ${text}\n` })), source: null }
  }
  const line = lineAt(doc, block.pos)
  return line && line.letters.length > 0 ? { write: offerWriter({ change: 'insert', text: `\n${last.mark} ${text}` }, { from: line.start, to: line.letters.at(-1)!.pos + 1 }), source: null } : 'changed'
}

/** The first letter as the start of a name. */
const asTitle = (text: string): string => text.replace(/^\p{Ll}/u, (c) => c.toUpperCase()).replace(/(?<![.:])[.:]+$/, '')

function newStatement(live: LiveDoc, adapter: CollabDocAdapter, kind: SpecDocumentKind, markdown: string, statements: readonly Statement[], change: PageChange, { requirementIds, language, ruleId }: PageStyle): PageEdit | NotWritten {
  const { text } = change
  const anchors = sourceAnchorsOf(markdown, kind)
  const criteria = criteriaOf(anchors)
  const named = change.at === null ? undefined : anchors.find((a) => a.id === change.at)
  const requirement = requirementFor(anchors, change.at, text)
  const beside = kind !== 'bugfix' ? criteria.filter((c) => requirement && holds(requirement, c.line)) : named?.kind === 'criterion' ? [named] : criteria
  const last = beside.at(-1)
  const doc = adapter.read(live, kind)
  if (last) {
    const block = textBlocks(live, adapter, kind).of(last.line - 1)
    const line = block && lineAt(doc, block.pos)
    if (!line || line.letters.length === 0) return 'changed'
    const [lines, counted] = [markdown, countedCriteria(markdown)].map((text) => text.split(/\r?\n/)) as [string[], string[]]
    const written = lines[last.line - 1]!
    const bullet = /^\s*([-*+])\s/.exec(written)?.[1]
    const numberOf = (c: SourceAnchor) => Number((c.of === undefined ? /(?<!\d)(\d+)(?:~\d+)?$/.exec(c.id) : /^\s*(\d+)[.)]/.exec(counted[c.line - 1]!))?.[1] ?? 0)
    const item = Math.max(0, ...beside.map(numberOf)) + 1
    const id = requirement ? criterionIdFor(requirement.id, item) : `${/^\D*/.exec(last.id)![0]}${item}`
    // a page that writes the id of each statement gets one here too, in the same signs
    const own = writtenCriterionId(written.replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+/, ''))
    const lead = own ? own.replace(/AC-[\w.-]*\d/i, id) : ''
    return { write: offerWriter({ change: 'insert', text: `\n${bullet ?? `${item}.`} ${lead}${text}` }, { from: line.start, to: line.letters.at(-1)!.pos + 1 }), source: { anchor: id, text } }
  }
  if (kind !== 'requirements' && kind !== 'feature' && !requirement) return { write: blocksWriter((now) => ({ from: now.content.size, to: now.content.size, markdown: `- ${text}\n` })), source: null }
  const heading = (level: number) => `${'#'.repeat(level)} ${EARS_LANGUAGES[language].headings.criteria.text}`
  // the first criteria of a requirement: all that it needs
  const fresh = [text, ...(change.more ?? []).map(asStatement)].map((words, i, all) => (i > 0 && (words === '' || saysIt(statements, words) || all.findIndex((o) => sameAnchorWords(o, words)) < i) ? null : words))
  const kept = fresh.filter((words) => words !== null)
  const list = kept.map((words, i) => `${i + 1}. ${words}\n`).join('')
  const placesIn = (requirementId: string): Pick<PageEdit, 'source' | 'more'> => {
    const [source, ...more] = fresh.map((words) => (words === null ? null : { anchor: criterionIdFor(requirementId, kept.indexOf(words) + 1), text: words }))
    return { source: source!, more }
  }
  if (requirement) {
    const section = sectionOf(doc, requirement.id)
    if (!section) return 'changed'
    const at = section.at(-1)!.to
    const level = Math.min(6, (/^\s*(#+)/.exec(markdown.split(/\r?\n/)[requirement.line - 1]!)?.[1]!.length ?? 3) + 1)
    return { write: blocksWriter(() => ({ from: at, to: at, markdown: `${heading(level)}\n\n${list}` })), ...placesIn(requirement.id) }
  }
  const place = newRequirementAt(doc, requirementIds, language)
  // the number of a feature's requirement is given once, also when an earlier one is gone
  const next = kind === 'feature' && ruleId !== null ? { ...place, id: ruleId } : place
  return {
    write: blocksWriter(() => ({ from: next.at, to: next.at, markdown: `${'#'.repeat(next.level)} ${requirementHeadingText(next.id, asTitle(change.title), language)}\n\n${heading(next.level + 1)}\n\n${list}` })),
    ...placesIn(next.id),
  }
}
