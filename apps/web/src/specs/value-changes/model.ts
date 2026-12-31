/**
 * SOU-3: the words of a value that changed, and what a person can do about its places (docs/specs/value-changes.md). No React.
 *
 * - `placeName`: "Approve an invoice, 002.1", "Feature: Approval, Limits", "Test TC-12", "Work item INV-31".
 * - `sentenceParts`: the sentence of a place, cut where it is long, with the old value apart, because it stands there in bold.
 * - `inOrder`: what means the same comes first, what stays as it is last.
 * - `firstTicks`: what is ticked before anybody pressed: the places that mean the same and that this person can do something about. One that
 *   nobody could judge is never ticked.
 */
import type { TFunction } from 'i18next'
import { clockOf } from '@nexgile/file-readers/transcript-text'
import { VALUE_CHANGE_LIMITS, type ValueChange, type ValueChangePlace, type ValueChangeSummary } from '@nexgile/platform-client'
import { formatDateTime, formatDay, formatNumber } from '../../format'
import { withShortReferences } from '../design-docs/code-reference-text'
import { drawingsPath, drawingPath, knowledgeFilePath, ownDocPath, projectSettingsPath, releasePath, specPartPath, specPath, suggestionHref, testCasePath, testDataSetPath, threadHref, workItemPath } from '../paths'

/** Beside every page the address says which change is open, so that the list goes with the person from place to place. */
export const VALUE_PARAM = 'value'
export const PLACE_PARAM = 'at'
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const idOf = (search: string, name: string): string | null => {
  const id = new URLSearchParams(search).get(name)
  return id !== null && ID.test(id) ? id : null
}
export const valueChangeOf = (search: string): string | null => idOf(search, VALUE_PARAM)
export const valuePlaceOf = (search: string): string | null => idOf(search, PLACE_PARAM)
/** A query with the open change, or without one; the rest of it stays. */
export function withValueChange(search: string, changeId: string | null, placeId: string | null = null): string {
  const query = new URLSearchParams(search)
  for (const [name, id] of [[VALUE_PARAM, changeId], [PLACE_PARAM, changeId && placeId]] as const) {
    if (id) query.set(name, id)
    else query.delete(name)
  }
  const text = query.toString()
  return text === '' ? '' : `?${text}`
}

type Named = Pick<ValueChangeSummary, 'kind' | 'was' | 'now'>
/** What a changed rule is about: it is gone, it says something else since it was decided, or it is new and others contradict it. */
export const ruleIs = (c: Named): 'gone' | 'other' | 'new' | null => (c.kind !== 'rule' ? null : c.now === null ? 'gone' : c.now === c.was ? 'new' : 'other')
const RULE_TITLES = { gone: 'specs.valueChange.title.rule', other: 'specs.valueChange.title.ruleOther', new: 'specs.valueChange.title.ruleNew' } as const
export const titleOf = (c: Named, t: TFunction): string =>
  c.kind === 'rule' ? t(RULE_TITLES[ruleIs(c)!]) : t(c.kind === 'name' ? 'specs.valueChange.title.name' : 'specs.valueChange.title.value', { was: c.was, now: c.now })
const CHIP_KEYS = { value: 'specs.valueChange.chip.value', name: 'specs.valueChange.chip.name', rule: 'specs.valueChange.chip.rule' } as const
export const chipOf = (c: Named, t: TFunction): string => t(c.kind === 'rule' && c.now !== null ? 'specs.valueChange.chip.ruleOther' : CHIP_KEYS[c.kind])

/** Who decided it, and when: the place in the meeting, the person, the day. */
export function decidedWords(c: Pick<ValueChangeSummary, 'how' | 'meeting' | 'decidedBy' | 'decidedAt'>, t: TFunction): string {
  if (c.how === 'meeting' && c.meeting) {
    const day = c.meeting.day ? formatDay(c.meeting.day) : null
    const time = c.meeting.second === null ? null : clockOf(c.meeting.second)
    if (day && time) return t('specs.valueChange.decided.meetingDayTime', { day, time })
    if (day) return t('specs.valueChange.decided.meetingDay', { day })
    return time ? t('specs.valueChange.decided.meetingTime', { name: c.meeting.name, time }) : t('specs.valueChange.decided.meeting', { name: c.meeting.name })
  }
  const values = { name: c.decidedBy?.name ?? '', when: formatDateTime(c.decidedAt) }
  if (values.name === '') return t('specs.valueChange.decided.somebody', values)
  return t(c.how === 'typed' ? 'specs.valueChange.decided.typed' : c.how === 'flag' ? 'specs.valueChange.decided.flag' : 'specs.valueChange.decided.suggestion', values)
}

const isText = (p: Pick<ValueChangePlace, 'foundOn'>): boolean => p.foundOn !== 'code' && p.foundOn !== 'file'
export const textPlaces = (c: Pick<ValueChange, 'places'>): ValueChangePlace[] => c.places.filter(isText)
export const codePlaces = (c: Pick<ValueChange, 'places'>): ValueChangePlace[] => c.places.filter((p) => p.foundOn === 'code' && p.means !== 'other')
/** The files of Knowledge that still say it: those that mean the same, or that nobody could judge. */
export const filePlaces = (c: Pick<ValueChange, 'places'>): ValueChangePlace[] => c.places.filter((p) => p.foundOn === 'file' && (p.means === 'same' || p.means === 'unsure'))

/** An agent still reads the sentences. */
export const isAsking = (c: Pick<ValueChange, 'state' | 'meaning'>): boolean => c.state === 'open' && (c.meaning === 'waiting' || c.meaning === 'asked')
export const isBusy = (c: Pick<ValueChange, 'state'>): boolean => c.state === 'changing' || c.state === 'going_back'
/** Something waits for a person there, or is being written: the page has the tab and the chip. */
export const isWaiting = (c: Pick<ValueChangeSummary, 'state' | 'counts'>): boolean => isBusy(c) || (c.state === 'open' && c.counts.open + c.counts.code > 0)
/** For some days after everything was written it can still be taken back from the page, without a chip, also while an agent still looks for more; later from the line of the project's history. */
export const RECENT_MS = VALUE_CHANGE_LIMITS.days * 24 * 3_600_000
export const isRecent = (c: Pick<ValueChangeSummary, 'state' | 'counts' | 'createdAt'>, now: number): boolean =>
  (c.state === 'open' || c.state === 'changed' || c.state === 'flagged') && c.counts.changed + c.counts.suggested + c.counts.flagged > 0 && now - Date.parse(c.createdAt) < RECENT_MS
/** Something is still coming, so it is read again. */
export const isComing = (c: Pick<ValueChange, 'state' | 'meaning' | 'isWhole'>): boolean => isBusy(c) || isAsking(c) || (c.state === 'open' && !c.isWhole)

const SILENT_KEYS: Readonly<Record<string, string>> = {
  agent_not_ready: 'specs.valueChange.silent.notReady',
  cost_limit: 'specs.valueChange.silent.limit',
  jobs_limit: 'specs.valueChange.silent.limit',
}
/** Where it stands, how often it means the same, and why nobody could say it. */
export function countWords(c: ValueChange, t: TFunction): string[] {
  const all = textPlaces(c)
  // an example never had the old value: it is said apart
  const places = all.filter((p) => !p.isExample)
  const n = (count: number) => ({ count, number: formatNumber(count) })
  const examples = all.length > places.length ? [t('specs.valueChange.count.examples', n(all.length - places.length))] : []
  const isDecided = c.kind === 'rule' && c.now !== null
  // written everywhere it should be: what it said stands there no longer, and each place says what became of it
  if (c.state === 'changed' && places.length > 0) return [t(isDecided ? 'specs.valueChange.count.wereRuleOther' : c.kind === 'rule' ? 'specs.valueChange.count.wereRule' : 'specs.valueChange.count.were', n(places.length)), ...examples]
  const out = [places.length === 0 ? t(c.kind === 'rule' ? 'specs.valueChange.count.noneRule' : 'specs.valueChange.count.none') : t(isDecided ? 'specs.valueChange.count.placesRuleOther' : c.kind === 'rule' ? 'specs.valueChange.count.placesRule' : 'specs.valueChange.count.places', n(places.length))]
  if (places.length === 0) return [...out, ...examples]
  if (isAsking(c)) return [...out, t('specs.valueChange.count.asking')]
  const same = places.filter((p) => p.means === 'same').length
  const isJudged = same > 0 || places.some((p) => p.means === 'other')
  // nobody read them: "in none of them" would be an answer
  // of a rule that was decided only what contradicts it is a place
  if (isJudged && !(isDecided && same === places.length)) out.push(same === places.length && same > 1 ? t('specs.valueChange.count.allSame') : t('specs.valueChange.count.same', n(same)))
  out.push(...examples)
  if (c.state === 'open' && all.some((p) => p.means === 'unsure' && p.state === 'open' && p.stays === null)) {
    // where nobody answered and a person has said it of some since, the reason is known by then
    out.push((c.meaning === 'silent' ? !isJudged : c.meaningError !== null) ? t(SILENT_KEYS[c.meaningError ?? ''] ?? (isJudged ? 'specs.valueChange.silent.noAnswer' : 'specs.valueChange.silent.nobody')) : t('specs.valueChange.count.unsure'))
  }
  return out
}

const PAGE_KEYS: Readonly<Record<string, string>> = {
  feature: 'specs.valueChange.on.feature',
  design: 'specs.valueChange.on.design',
  system_design: 'specs.valueChange.on.design',
  tasks: 'specs.valueChange.on.tasks',
  contract: 'specs.valueChange.on.contract',
}
/** What a place is called: its page, or its thing with its number, and where in it. */
export function placeName(p: Pick<ValueChangePlace, 'foundOn' | 'pageKind' | 'name' | 'ref' | 'heading' | 'objectKey' | 'documentId' | 'sentence'>, t: TFunction, changedOn: string | null = null): string {
  const { name } = p
  // the sentence below says it once more
  const isSaid = p.sentence.trim() === name.trim()
  switch (p.foundOn) {
    case 'title':
      return t('specs.valueChange.on.title', { name })
    case 'test':
      return isSaid ? t('specs.valueChange.on.testKey', { key: p.objectKey ?? '' }) : t('specs.valueChange.on.test', { key: p.objectKey ?? '', name })
    case 'data':
      return t('specs.valueChange.on.data', { name })
    case 'item':
      return isSaid ? t('specs.valueChange.on.itemKey', { key: p.objectKey ?? '' }) : t('specs.valueChange.on.item', { key: p.objectKey ?? '', name })
    case 'term':
      return t('specs.valueChange.on.term', { name })
    case 'comment':
      return t('specs.valueChange.on.comment', { name })
    case 'drawing':
      return t('specs.valueChange.on.drawing', { name })
    case 'release':
      return t('specs.valueChange.on.release', { name })
    default: {
      const page = PAGE_KEYS[p.pageKind ?? '']
      const named = page ? t(page, { name }) : name
      const where = p.ref ?? (p.heading !== name ? p.heading : null)
      if (where) return t('specs.valueChange.on.where', { page: named, where })
      // of the page that changed, which has other places, too
      return p.documentId !== null && p.documentId === changedOn ? t('specs.valueChange.on.intro', { page: named }) : named
    }
  }
}

/** So much of a long sentence stands beside the value. */
export const BEFORE_CHARS = 70
export const AFTER_CHARS = 90
export interface SentenceParts {
  before: string
  written: string
  after: string
}
/** The sentence around the value; cut between two words, and never in the middle of a sign. What was changed is shown as it is now. */
export function sentenceParts({ sentence, at, written, state, nowText }: Pick<ValueChangePlace, 'sentence' | 'at' | 'written' | 'state' | 'nowText'>): SentenceParts {
  // code is said by the name of its file, as the page itself does it
  if (!sentence.startsWith(written, at)) return { before: '', written: withShortReferences(sentence), after: '' }
  const shown = withShortReferences(state === 'changed' && nowText !== null ? nowText : written)
  const [ahead, behind] = [sentence.slice(0, at), sentence.slice(at + written.length)]
  let before = withShortReferences(ahead, behind)
  let after = withShortReferences(behind, ahead)
  if (before.length > BEFORE_CHARS) {
    const cut = before.slice(-BEFORE_CHARS).replace(/^[\udc00-\udfff]/, '')
    before = `…${cut.includes(' ') ? cut.slice(cut.indexOf(' ')) : cut}`
  }
  if (after.length > AFTER_CHARS) {
    const cut = after.slice(0, AFTER_CHARS).replace(/[\ud800-\udbff]$/, '')
    after = `${cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ') + 1) : cut}…`
  }
  return { before, written: shown, after }
}

/** The place still waits for a decision of this person. */
export const canTick = (p: ValueChangePlace): boolean => p.way !== null && p.state !== 'changed' && p.state !== 'suggested'
/** It can get a flag: also where the program or the person cannot write the new value. */
export const canFlag = (p: ValueChangePlace): boolean => isText(p) && p.state === 'open' && p.foundOn !== 'release' && (p.stays === null || p.stays === 'approved')
export const firstTicks = (places: readonly ValueChangePlace[]): ReadonlySet<string> => new Set(places.filter((p) => p.state === 'open' && p.means === 'same' && canTick(p)).map((p) => p.id))

/** What gets a flag: the ticked places, and those that mean the same and cannot be ticked, such as on an approved page. */
export const flagIds = (places: readonly ValueChangePlace[], ticked: ReadonlySet<string>): string[] => places.filter((p) => canFlag(p) && (ticked.has(p.id) || (p.means === 'same' && !canTick(p)))).map((p) => p.id)
/** The open places that nobody ticked and nobody said anything about: they can all be set aside at once. */
export const otherIds = (places: readonly ValueChangePlace[], ticked: ReadonlySet<string>): string[] =>
  places.filter((p) => isText(p) && p.state === 'open' && (p.stays === null || p.stays === 'approved') && p.means !== 'other' && !ticked.has(p.id) && (p.means !== 'same' || canTick(p))).map((p) => p.id)

/**
 * What is ticked after the list was read again: the person's own choices stay, and what an agent judged since is ticked as at first.
 * `touched`: the places that the person ticked or cleared themselves.
 */
export function ticksAfter(places: readonly ValueChangePlace[], ticked: ReadonlySet<string>, touched: ReadonlySet<string>): ReadonlySet<string> {
  const first = firstTicks(places)
  return new Set(places.filter((p) => canTick(p) && (touched.has(p.id) ? ticked.has(p.id) : first.has(p.id))).map((p) => p.id))
}

/** The places in the order in which they are read: those that mean the same, those that nobody could judge, other things, and what stays as it is; of each kind the ones on this page first. */
export function inOrder(places: readonly ValueChangePlace[], documentId: string | null = null): ValueChangePlace[] {
  const rank = (p: ValueChangePlace) => (p.stays !== null && p.stays !== 'approved' ? 4 : p.means === 'other' ? 3 : p.stays !== null ? 2 : p.means === 'same' ? 0 : 1)
  return places.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || Number(b.p.documentId === documentId) - Number(a.p.documentId === documentId) || a.i - b.i).map(({ p }) => p)
}

/** What pressing the button does beside changing: how many become suggestions, and how many get a flag for somebody who may. */
export function wayWords(places: readonly ValueChangePlace[], ticked: ReadonlySet<string>, t: TFunction): string | null {
  const of = (way: ValueChangePlace['way']) => places.filter((p) => ticked.has(p.id) && p.way === way).length
  const [suggested, flagged] = [of('suggest'), of('flag')]
  const words = [
    suggested > 0 && t('specs.valueChange.way.suggest', { count: suggested, number: formatNumber(suggested) }),
    flagged > 0 && t('specs.valueChange.way.flag', { count: flagged, number: formatNumber(flagged) }),
  ].filter(Boolean)
  return words.length > 0 ? words.join(' ') : null
}

const STAYS_KEYS = { finished: 'specs.valueChange.stays.finished', approved: 'specs.valueChange.stays.approved', signed: 'specs.valueChange.stays.signed', released: 'specs.valueChange.stays.released', file: 'specs.valueChange.stays.file' } as const
const REASON_KEYS = {
  changed_meanwhile: 'specs.valueChange.reason.changedMeanwhile',
  gone: 'specs.valueChange.reason.gone',
  in_the_way: 'specs.valueChange.reason.inTheWay',
  approved: 'specs.valueChange.reason.approved',
  finished: 'specs.valueChange.reason.finished',
  no_right: 'specs.valueChange.reason.noRight',
  refused: 'specs.valueChange.reason.refused',
  declined: 'specs.valueChange.reason.declined',
} as const
/** What became of a place, why it is left, or why it is no question. The word stands there; the colour only repeats it. */
export function stateOf(p: ValueChangePlace, t: TFunction, { isJudged = true }: { isJudged?: boolean } = {}): { words: string; tone: 'good' | 'wait' | 'quiet' } | null {
  if (p.state === 'changed') return { words: t('specs.valueChange.state.changed'), tone: 'good' }
  if (p.state === 'suggested') return { words: t('specs.valueChange.state.suggested'), tone: 'wait' }
  if (p.state === 'flagged') return { words: t(p.reason === 'no_right' ? 'specs.valueChange.state.flaggedNoRight' : 'specs.valueChange.state.flagged'), tone: 'wait' }
  if (p.stays) return { words: t(STAYS_KEYS[p.stays]), tone: 'quiet' }
  if (p.reason) return { words: t(REASON_KEYS[p.reason]), tone: 'wait' }
  if (p.means !== 'other' && p.state === 'open' && !p.isWritable && isText(p)) return { words: t(p.isExample && p.means === 'same' ? 'specs.valueChange.state.exampleByHand' : 'specs.valueChange.state.byHand'), tone: 'wait' }
  if (p.isExample && p.means === 'same') return { words: p.why ? t('specs.valueChange.state.exampleWhy', { why: p.why }) : t('specs.valueChange.state.example'), tone: 'wait' }
  if (p.means === 'other') return { words: p.why ? t('specs.valueChange.state.otherWhy', { why: p.why }) : t('specs.valueChange.state.other'), tone: 'quiet' }
  // where nobody read any of them, the words above the list say so once
  if (p.means === 'unsure' && (isJudged || p.why)) return { words: p.why ? t('specs.valueChange.state.unsureWhy', { why: p.why }) : t('specs.valueChange.state.unsure'), tone: 'wait' }
  return null
}

/** What is written there, where that is not simply the new value: "9,999.99" for "4,999.99", another example, and the new words of a sentence that tells an old rule. */
export const otherWriting = (p: Pick<ValueChangePlace, 'nowText' | 'isNear' | 'isExample' | 'state'>, kind: ValueChangeSummary['kind']): string | null => ((p.isNear || p.isExample || kind === 'rule') && p.nowText && p.state !== 'changed' ? p.nowText : null)
/** Nothing of the sentence is left: it is taken out. */
export const goesOut = (p: Pick<ValueChangePlace, 'nowText' | 'state'>): boolean => p.nowText === '' && p.state !== 'changed'

/** The code by its files, each with the first line that has the old value. */
export function codeFiles(places: readonly ValueChangePlace[]): ValueChangePlace[] {
  const files = new Map<string, ValueChangePlace>()
  for (const p of places) {
    const key = `${p.name}\n${p.path}`
    if (!files.has(key)) files.set(key, p)
  }
  return [...files.values()]
}

export interface ProjectAt {
  orgSlug: string
  projectKey: string
}
type PageOf = Pick<ValueChangePlace, 'page' | 'documentId'>
/** The page that a place is on; null for one that has none here. */
export function pageHref({ page, documentId }: PageOf, { orgSlug, projectKey }: ProjectAt): string | null {
  if (!page || !documentId) return null
  if (page.specSlug !== null) return specPartPath(orgSlug, projectKey, page.specSlug, { kind: page.kind, documentId }) ?? specPath(orgSlug, projectKey, page.specSlug)
  return page.name === null ? null : ownDocPath(orgSlug, projectKey, { kind: page.kind, name: page.name })
}

/**
 * Where **Look** leads. A page opens at the place with the same list beside it (`?value=…&at=…`), what waits on it (a suggestion, a flag) opens
 * itself, and a test case, a work item or a release has a page of its own.
 */
export function placeHref(p: ValueChangePlace, changeId: string, at: ProjectAt): string | null {
  const { orgSlug, projectKey } = at
  const id = p.objectId
  switch (p.foundOn) {
    case 'test':
      return /^TC-\d+$/.test(p.objectKey ?? '') ? testCasePath(orgSlug, projectKey, Number(p.objectKey!.slice(3))) : null
    case 'data':
      return id && testDataSetPath(orgSlug, projectKey, id)
    case 'item':
      return p.objectKey && workItemPath(orgSlug, projectKey, p.objectKey)
    case 'term':
      return projectSettingsPath(orgSlug, projectKey, 'terms')
    case 'release':
      return id && releasePath(orgSlug, projectKey, id)
    case 'drawing':
      return id ? drawingPath(orgSlug, projectKey, id) : drawingsPath(orgSlug, projectKey)
    case 'code':
      return null
    case 'file':
      return id && knowledgeFilePath(orgSlug, projectKey, id, { passage: p.field })
  }
  const page = pageHref(p, at)
  if (!page) return null
  const href = `${page}${withValueChange('', changeId, p.id)}`
  if (p.foundOn === 'comment') return id ? threadHref(href, id) : href
  if (p.state === 'suggested' && p.suggestionId) return suggestionHref(href, p.suggestionId)
  if (p.state === 'flagged' && p.flagId) return threadHref(href, p.flagId)
  return href
}
