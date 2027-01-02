/** What the page "Try the rules" says, without React (SAF-2). */
import type { TFunction } from 'i18next'
import type { ContentPlace } from '@nexgile/agent-spec/content'
import { CONTENT_PLACES, HARM_LEVELS } from '@nexgile/agent-spec/content'
import { startOf } from '@nexgile/agent-spec/cut'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_RULE_TRY_LIMITS as L, type StudioContentRulesPage, type StudioRuleExampleFault, type StudioRuleExampleText, type StudioSeverity, type StudioTriedFind, type StudioTriedText, type StudioWhichRules } from '@nexgile/platform-client'
import { formatBytes, formatList, formatNumber } from '../../format'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import type { StudioProblem } from '../studio-errors'
import { asksForModel } from './fit-words'
import { checkName, kindWord, partName, placesWord, rulesProblem, titleOf } from './words'

/** Where a person writes a text to try. */
export const TEXT_FIELD = 'max-h-[60vh] w-full min-w-0 resize-y rounded-md border border-[color:var(--border-control)] bg-background px-3 py-2 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent aria-[invalid]:border-destructive'

export type Tone = 'good' | 'quiet' | 'attention' | 'stop'

/** What money or a door hangs on stands out more than a name. */
const HOT_KINDS: ReadonlySet<string> = new Set(['card', 'iban', 'us_ssn', 'secret', 'passport', 'national_id', 'health_id', 'tax_id', 'driving_licence', 'bank_code'])
export const toneOfKind = (kind: string): Tone => (HOT_KINDS.has(kind) ? 'stop' : 'attention')

/** "person 1", or for a date what a model reads of it: "21 April 2026". The word of a kind that only a newer Runtime knows is its own name. */
export const signWords = (t: TFunction, { kind, number, shown }: { kind: string; number: string; shown?: string | undefined }): string => shown || t(`studio.contentRules.signs.${kind}`, { number, defaultValue: `${kind} ${number}` })

const isPlace = (place: string): place is ContentPlace => CONTENT_PLACES.some((one) => one === place)
/** What stands above the second box: only what goes out is kept, and not read by a model. */
export const readsTitle = (t: TFunction, place: ContentPlace): string => t(place === 'to_system' ? 'studio.contentRules.try.reads.record' : 'studio.contentRules.try.reads.model')

// ── what was found ───────────────────────────────────────────────────────────

export interface FoundLine {
  key: string
  rule: string
  /** As it stands in the text. Null: nobody can see it. */
  words: string | null
  more: string[]
  /** How bad it is, where the rules say it (GRD-4). */
  severity: StudioSeverity | null
  result: string
  tone: Tone
}
/** Whoever reads "check digits are right" knows that it is no accident. */
const WITH_CHECK_DIGITS: ReadonlySet<string> = new Set(['iban', 'card'])
const HOW: Readonly<Record<string, Tone>> = { let_through: 'quiet', note: 'quiet', hide: 'attention', ask: 'attention', approval: 'attention', wait: 'attention', refuse: 'stop' }
const levelWord = (t: TFunction, level: string): string => (HARM_LEVELS.some((one) => one === level) ? t(`studio.contentRules.harm.level.${level}`) : level)

function ruleOf(t: TFunction, find: StudioTriedFind): string {
  switch (find.what) {
    case 'value': return find.rule === null ? kindWord(t, find.kind) : t(find.server ? 'studio.contentRules.try.found.byServer' : 'studio.contentRules.try.found.own', { name: find.server ? checkName(t, find.rule) : written(find.rule) })
    case 'mark': return t(`studio.contentRules.marks.${find.mark}`, { defaultValue: find.mark })
    case 'harm': return t('studio.contentRules.try.found.harm', { harm: t(`studio.contentRules.harm.${find.harm}`, { defaultValue: find.harm }), level: levelWord(t, find.level) })
    case 'topic': return t('studio.contentRules.try.found.topic', { name: written(find.name) })
    case 'server': return checkName(t, find.name)
  }
}
function resultOf(t: TFunction, find: StudioTriedFind): { result: string; tone: Tone } {
  // the text goes on as with a note, and somebody is told of it
  if ('follows' in find && find.follows === 'warn') return { result: t('studio.contentRules.judged.follow.warn'), tone: 'attention' }
  switch (find.what) {
    case 'value': return { result: find.then === 'let_through' ? t('studio.contentRules.try.found.nothing') : t(`studio.unit.contentRule.${find.then}`), tone: find.then === 'hide' ? toneOfKind(find.kind) : HOW[find.then]! }
    // a hidden order is the thing on this page that somebody must not overlook
    case 'mark': return { result: t(`studio.contentRules.marks.then.${find.then}`), tone: find.then === 'approval' ? 'stop' : 'quiet' }
    case 'harm': return { result: t(`studio.contentRules.harm.rule.${find.then}`), tone: HOW[find.then]! }
    case 'topic': return { result: t(`studio.contentRules.topics.then.${find.then}`), tone: HOW[find.then]! }
    case 'server': return { result: t(`studio.contentRules.try.says.${find.says}`), tone: HOW[find.says]! }
  }
}
/** The table of finds. `place`: where the person said that the text stands. */
export const foundLines = (t: TFunction, { found }: StudioTriedText, place: ContentPlace): FoundLine[] =>
  found.map((find, at) => {
    const known = find.places.filter(isPlace)
    const more = [
      ...(find.what === 'value' && find.rule === null && WITH_CHECK_DIGITS.has(find.kind) ? [t('studio.contentRules.try.found.digits')] : []),
      ...(find.what === 'mark' && find.words === null ? [t('studio.contentRules.try.found.unseen')] : []),
      ...(find.what === 'server' ? [find.isAway ? t('studio.contentRules.try.found.away') : find.reason ? written(find.reason) : ''].filter(Boolean) : []),
      ...('count' in find && find.count > 1 ? [t('studio.contentRules.try.found.times', { count: find.count, number: formatNumber(find.count) })] : []),
      // a rule can hold only for what goes on to a model
      ...(known.length > 0 && !known.includes(place) ? [placesWord(t, known)] : []),
    ]
    return { key: `${at}`, rule: ruleOf(t, find), words: 'words' in find ? find.words : null, more, severity: ('severity' in find && find.severity) || null, ...resultOf(t, find) }
  })

/** What becomes of the whole text, as sentences. None: it goes on. */
export function endWords(t: TFunction, { verdict, raises, found }: StudioTriedText, place: ContentPlace): Array<{ key: string; text: string; tone: Tone }> {
  const lines: Array<{ key: string; text: string; tone: Tone }> = []
  if (verdict === 'refuse') lines.push({ key: 'refuse', text: t(place === 'to_system' ? 'studio.contentRules.try.end.refuseOut' : 'studio.contentRules.try.end.refuse'), tone: 'stop' })
  if (verdict === 'ask') lines.push({ key: 'ask', text: t('studio.contentRules.try.end.ask'), tone: 'attention' })
  if (verdict === 'wait') {
    const names = found.flatMap((find) => (find.what === 'server' && find.says === 'wait' ? [checkName(t, find.name)] : []))
    lines.push({ key: 'wait', text: t('studio.contentRules.try.end.wait', { names: formatList(names) }), tone: 'attention' })
  }
  if (raises && verdict !== 'refuse') lines.push({ key: 'raises', text: t('studio.contentRules.try.end.raises'), tone: 'attention' })
  return lines
}

export interface GapLine { key: string; text: string }
/** What nobody looked for, one line for each reason. */
export function gapLines(t: TFunction, { gaps }: Pick<StudioTriedText, 'gaps'>): GapLine[] {
  return [...Map.groupBy(gaps, ({ gap, why }) => `${gap} ${why ?? ''}`)].map(([key, same]) => {
    const { gap, why } = same[0]!
    const names = formatList([...new Set(same.flatMap(({ name }) => (name === undefined ? [] : [gap === 'server' ? checkName(t, name) : t('studio.contentRules.try.gap.name', { name: partName(t, name) })])))])
    const isLeft = (gap === 'topic' || gap === 'server') && why === 'not_here'
    if (gap === 'judged') return { key, text: t('studio.contentRules.try.gap.judged') }
    if (gap === 'rule' && why === 'no_part') return { key, text: t('studio.contentRules.try.gap.ruleNoPart', { names }) }
    return { key, text: t(isLeft ? `studio.contentRules.try.gap.${gap}NotHere` : `studio.contentRules.try.gap.${gap}`, { names }) }
  })
}
/**
 * Whether a Runtime could look for more than Studio did, and in which card that is said. `sentences`: only its model can say what the sentences mean (SAF-5).
 * `fit`: its model says more exactly to which topics a text belongs (GRD-5).
 */
export const asksForRuntime = ({ gaps, sentences, fit }: Pick<StudioTriedText, 'gaps' | 'sentences' | 'fit'>): 'found' | 'sentences' | 'fit' | null =>
  gaps.some(({ gap, why }) => (gap === 'topic' || gap === 'server' || gap === 'judged') && why === 'not_here') ? 'found' : sentences?.without === 'not_here' ? 'sentences' : fit && asksForModel(fit) ? 'fit' : null

// ── with which rules ─────────────────────────────────────────────────────────

/** Another word for each change of this version. */
export const revisionOf = ({ draft, newest }: Pick<StudioContentRulesPage, 'draft' | 'newest'>, which: StudioWhichRules): string =>
  which === 'draft' ? `${draft?.version.id} ${draft?.version.revision}` : which === 'newest' ? `${newest?.version.number ?? 0}` : `${which}`

/** The word of a version in the address and in the list: `draft`, `newest`, or a number. */
export const whichOf = (word: string | null, { draft, newest }: Pick<StudioContentRulesPage, 'draft' | 'newest'>): StudioWhichRules => {
  if (word !== null && /^[1-9]\d{0,8}$/.test(word)) {
    const number = Number(word)
    // the same version has one name, whoever wrote the address
    return number === newest?.version.number ? 'newest' : newest && number < newest.version.number ? number : draft ? 'draft' : 'newest'
  }
  if (word === 'newest') return 'newest'
  return draft ? 'draft' : 'newest'
}
export function versionWords(t: TFunction, which: StudioWhichRules, { draft, newest }: Pick<StudioContentRulesPage, 'draft' | 'newest'>): string {
  if (which === 'draft') return !draft ? '' : draft.version.state === 'draft' ? t('studio.contentRules.try.rules.draft', { number: draft.version.number }) : titleOf(t, draft.version)
  if (which === 'newest') return newest ? t('studio.contentRules.try.rules.newest', { number: newest.version.number }) : t('studio.contentRules.try.rules.none')
  return t('studio.contentRules.versions.name', { number: which })
}

// ── examples ─────────────────────────────────────────────────────────────────

const SHORT = 90
/** The first words of a text, for a sentence about it. */
export function shortText(text: string, most = SHORT): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= most) return line
  const cut = startOf(line, most)
  const at = cut.lastIndexOf(' ')
  return `${(at > most / 2 ? cut.slice(0, at) : cut)}…`
}
const endWord = (t: TFunction, end: StudioRuleExampleText['then']): string => t(`studio.contentRules.example.then.${end}`)

/** "“4 May” is hidden, and should not be". */
export function faultWords(t: TFunction, fault: StudioRuleExampleFault, example: StudioRuleExampleText | null): string {
  switch (fault.what) {
    case 'hidden': case 'readable': return t(`studio.contentRules.example.fault.${fault.what}`, { words: shortText(fault.words) })
    case 'then': return example ? t('studio.contentRules.example.fault.then', { is: endWord(t, fault.is), wanted: endWord(t, example.then) }) : endWord(t, fault.is)
    case 'waits': return t(fault.is ? 'studio.contentRules.example.fault.waits' : 'studio.contentRules.example.fault.goesOn')
    case 'agent': return example?.agent === undefined ? t(`studio.contentRules.example.agent.${fault.is}`) : t('studio.contentRules.example.fault.agent', { is: t(`studio.contentRules.example.agent.${fault.is}`), wanted: t(`studio.contentRules.example.agent.${example.agent}`) })
  }
}
/** "No longer than 5,000", and the like: what is wrong with an example that somebody writes. Each field has at most one. */
export interface ExampleProblems { text?: string; hidden?: string }
const inOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
export const hiddenLines = (lines: string): string[] => [...new Set(lines.split('\n').map(inOneLine).filter((line) => line !== ''))]
export function exampleProblems(t: TFunction, text: string, hidden: readonly string[]): ExampleProblems {
  const line = inOneLine(text)
  const words = hidden.find((one) => one.length < 2 || one.length > L.words || !line.includes(one))
  return {
    ...(line === '' ? { text: t('studio.contentRules.try.text.missing') } : text.length > L.exampleChars ? { text: t('studio.contentRules.example.long', { max: formatNumber(L.exampleChars), number: formatNumber(text.length) }) } : {}),
    ...(hidden.length > L.hidden
      ? { hidden: t('studio.contentRules.example.hidden.tooMany', { max: formatNumber(L.hidden) }) }
      : words === undefined ? {} : { hidden: t(words.length < 2 ? 'studio.contentRules.example.hidden.short' : words.length > L.words ? 'studio.contentRules.example.hidden.long' : 'studio.contentRules.example.hidden.notThere', { words: shortText(words), max: formatNumber(L.words) }) }),
  }
}

// ── what was refused ─────────────────────────────────────────────────────────

const REFUSED: Readonly<Record<string, string>> = {
  package_rules: 'studio.contentRules.try.refused.packageRules', changed: 'studio.contentRules.try.refused.versionGone', texts_waiting: 'studio.contentRules.try.refused.waiting', too_slow: 'studio.contentRules.try.refused.tooSlow',
  not_answered: 'studio.contentRules.try.refused.notAnswered', runtime_not_connected: 'studio.try.refused.notConnected', runtime_silent: 'studio.try.refused.silent', runtime_too_old: 'studio.contentRules.try.refused.tooOld',
  order_not_taken: 'studio.judges.refused.notTaken', area_unknown: 'studio.try.failure.areaUnknown', area_not_for_tests: 'studio.try.failure.areaNotForTests', too_many_orders: 'studio.try.refused.tooMany',
}
/** A file that Studio cannot read, `details.reason`. Every other reason has one sentence. */
const UNREADABLE: Readonly<Record<string, string>> = { no_text: 'studio.contentRules.try.refused.noText', needs_password: 'studio.contentRules.try.refused.password' }
const LIMITS: Readonly<Record<string, readonly [key: string, max: number]>> = {
  studio_rule_try_chars: ['studio.contentRules.try.text.long', L.chars], studio_rule_examples: ['studio.contentRules.example.most', L.examples], studio_rule_examples_chars: ['studio.contentRules.example.mostChars', L.examplesChars],
}

export function tryProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  const reason = reasonOf(error) ?? ''
  const code = codeOf(error)
  if (code === 'document_unreadable') return { text: t(UNREADABLE[reason] ?? 'studio.contentRules.try.refused.unreadable') }
  if (code === 'payload_too_large') return { text: t('studio.contentRules.try.refused.fileTooLarge', { max: formatBytes(L.fileBytes) }) }
  const limit = code === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  if (limit) return { text: t(limit[0], { max: formatNumber(limit[1]) }) }
  const refused = REFUSED[reason]
  return refused ? { text: t(refused) } : rulesProblem(t, error)
}
