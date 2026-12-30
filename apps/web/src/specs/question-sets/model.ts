/**
 * Questions for people (SCP-6), apart from React and requests: the words of kinds, states and gaps, the form of a set
 * that is not sent yet, an answer as somebody gives it, and what a refused change says.
 */
import {
  ANSWER_PLACE,
  AskedInput,
  QUESTION_KINDS,
  QUESTION_SET_LIMITS,
  openQuestionKey,
  type AnswerQuestionBody,
  type AnswerVerdict,
  type AskedState,
  type FlagKey,
  type GivenAnswer,
  type MergedQuestion,
  type MyQuestion,
  type MyQuestionSet,
  type PersonsAnswer,
  type QuestionInput,
  type QuestionKind,
  type QuestionOutcomeKind,
  type QuestionSet,
  type QuestionSetBody,
  type QuestionSetGap,
  type QuestionSetState,
  type QuestionSetSummary,
} from '@nexgile/platform-client'
import { codeOf, detailsOf, invalidFields, invalidPaths, reasonOf } from '../../shell/errors'
import { datesApart } from '../by-name'
import { guestsProblem } from '../guests/model'
import { typedNumber } from '../../format'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const QUESTION_SETS_FLAG = 'specs.question_sets' satisfies FlagKey
/** `QUESTIONS_FOR_ROLES_SOURCE` of `@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app. */
export const QUESTIONS_SKILL_SOURCE = 'builtin/questions-for-roles'

const L = QUESTION_SET_LIMITS

export const KIND_WORDS: Readonly<Record<QuestionKind, string>> = {
  choice: 'specs.questionSets.kinds.choice',
  choices: 'specs.questionSets.kinds.choices',
  text: 'specs.questionSets.kinds.text',
  number: 'specs.questionSets.kinds.number',
}
export const KINDS: readonly QuestionKind[] = QUESTION_KINDS

export const SET_STATE_WORDS: Readonly<Record<QuestionSetState, string>> = {
  proposed: 'specs.questionSets.states.proposed',
  draft: 'specs.questionSets.states.draft',
  open: 'specs.questionSets.states.open',
  closed: 'specs.questionSets.states.closed',
}
export const GAP_WORDS: Readonly<Record<QuestionSetGap, string>> = {
  no_questions: 'specs.questionSets.gaps.noQuestions',
  no_people: 'specs.questionSets.gaps.noPeople',
  person_left: 'specs.questionSets.gaps.personLeft',
  no_date: 'specs.questionSets.gaps.noDate',
  date_over: 'specs.questionSets.gaps.dateOver',
}
export const ASKED_WORDS: Readonly<Record<AskedState, string>> = {
  not_asked: 'specs.questionSets.asked.notAsked',
  invited: 'specs.questionSets.asked.invited',
  waiting: 'specs.questionSets.asked.waiting',
  started: 'specs.questionSets.asked.started',
  done: 'specs.questionSets.asked.done',
  gone: 'specs.questionSets.asked.gone',
}
export const VERDICT_WORDS: Readonly<Record<AnswerVerdict, string>> = {
  waiting: 'specs.questionSets.verdicts.waiting',
  same: 'specs.questionSets.verdicts.same',
  differ: 'specs.questionSets.verdicts.differ',
  compare: 'specs.questionSets.verdicts.compare',
  nobody: 'specs.questionSets.verdicts.nobody',
}

/** The titles of sets, two of one title told apart by the day somebody last changed them. */
export const setsApart = (sets: ReadonlyArray<Pick<QuestionSetSummary, 'id' | 'title' | 'updatedAt'>>): ReadonlyMap<string, string> =>
  datesApart(sets, (s) => s.title, 'changed', (s) => s.updatedAt)

export const isSent = (state: QuestionSetState): boolean => state === 'open' || state === 'closed'
/** What of a set is missing beside its last day, which can be given with sending. */
export const gapsBesideDate = (gaps: readonly QuestionSetGap[]): QuestionSetGap[] => gaps.filter((g) => g !== 'no_date' && g !== 'date_over')
export const lacksDate = (gaps: readonly QuestionSetGap[]): boolean => gaps.some((g) => g === 'no_date' || g === 'date_over')

/** The list in its three parts, each in the server's order: what is not sent, what is being answered, what is over. */
export function partsOf(items: readonly QuestionSetSummary[]): { unsent: QuestionSetSummary[]; open: QuestionSetSummary[]; closed: QuestionSetSummary[] } {
  return { unsent: items.filter((s) => !isSent(s.state)), open: items.filter((s) => s.state === 'open'), closed: items.filter((s) => s.state === 'closed') }
}

// ---- days ----

const DAY_MS = 86_400_000
/** A day of UTC, as the server counts the last day of an answer. */
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10)
/** The days a last day can be: today, the usual one in two weeks, and at most a year from now. */
export const daysToAnswer = (now: number): { min: string; usual: string; max: string } => ({ min: dayOf(now), usual: dayOf(now + 14 * DAY_MS), max: dayOf(now + L.daysMax * DAY_MS) })

// ---- the form of a set that is not sent ----

export interface QuestionForm {
  /** Of this form only: a question that is moved keeps its fields. */
  key: string
  kind: QuestionKind
  text: string
  help: string
  /** One on each line. */
  options: string
  unit: string
  becomes: string
  documentId: string
  openPoint: number | null
}
export type FormPerson = { kind: 'member'; userId: string; name: string | null } | { kind: 'outside'; email: string }
export interface SetForm {
  title: string
  forRole: string
  intro: string
  dueOn: string
  questions: QuestionForm[]
  people: FormPerson[]
}

let made = 0
export const newQuestion = (over: Partial<QuestionForm> = {}): QuestionForm => ({ key: `q${++made}`, kind: 'choice', text: '', help: '', options: '', unit: '', becomes: '', documentId: '', openPoint: null, ...over })
export const emptyForm = (over: Partial<SetForm> = {}): SetForm => ({ title: '', forRole: '', intro: '', dueOn: '', questions: [newQuestion()], people: [], ...over })

const questionForm = (q: QuestionSet['items'][number]): QuestionForm =>
  newQuestion({ kind: q.kind, text: q.text, help: q.help ?? '', options: q.options.join('\n'), unit: q.unit ?? '', becomes: q.becomes ?? '', documentId: q.document?.id ?? '', openPoint: q.openPoint })

export function formOf(set: QuestionSet): SetForm {
  return {
    title: set.title,
    forRole: set.forRole ?? '',
    intro: set.intro ?? '',
    dueOn: set.dueOn ?? '',
    questions: set.items.map(questionForm),
    // somebody whose account is gone is nobody to ask
    people: set.asks.flatMap((p): FormPerson[] => (p.email !== null ? [{ kind: 'outside', email: p.email }] : p.userId !== null ? [{ kind: 'member', userId: p.userId, name: p.name }] : [])),
  }
}

/** The same questions for somebody else: no people, no role and no last day. */
export const copyOf = (set: QuestionSet): SetForm => ({ ...formOf(set), forRole: '', dueOn: '', people: [] })

export const personKey = (p: FormPerson): string => (p.kind === 'member' ? p.userId : p.email.trim().toLowerCase())

export const optionLines = (text: string): string[] => text.split(/\r?\n/).map((o) => o.replace(/\s+/g, ' ').trim()).filter(Boolean)
const isEmpty = (q: QuestionForm): boolean => [q.text, q.help, q.options, q.unit, q.becomes].every((x) => x.trim() === '') && q.openPoint === null
export const charsOf = (text: string): number => Array.from(text).length
const alike = (text: string): string => text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()

export interface Fault {
  key: string
  values?: Record<string, string | number>
}
export type QuestionField = 'text' | 'options' | 'unit' | 'help' | 'becomes'
export interface FormFaults {
  title?: Fault
  forRole?: Fault
  intro?: Fault
  dueOn?: Fault
  /** By the key of the question. */
  questions: ReadonlyMap<string, Partial<Record<QuestionField, Fault>>>
}

const tooLong = (text: string, max: number): Fault | undefined => (charsOf(text.trim()) > max ? { key: 'specs.questionSets.form.tooLong', values: { max } } : undefined)

/** What keeps the form from being stored. A question with nothing in it is left out, so it has no faults. */
export function faultsOf(form: SetForm, now: number): FormFaults {
  const days = daysToAnswer(now)
  const questions = new Map<string, Partial<Record<QuestionField, Fault>>>()
  const seen = new Set<string>()
  for (const q of form.questions) {
    if (isEmpty(q)) continue
    const own: Partial<Record<QuestionField, Fault>> = {}
    const put = (field: QuestionField, fault: Fault | undefined) => {
      if (fault && !own[field]) own[field] = fault
    }
    if (q.text.trim() === '') put('text', { key: 'specs.questionSets.form.textMissing' })
    put('text', tooLong(q.text, L.questionChars))
    put('help', tooLong(q.help, L.helpChars))
    if (q.kind === 'choice' || q.kind === 'choices') {
      const options = optionLines(q.options)
      if (options.length < L.optionsMin) put('options', { key: 'specs.questionSets.form.optionsFew' })
      if (options.length > L.optionsMax) put('options', { key: 'specs.questionSets.form.optionsMany', values: { max: L.optionsMax } })
      if (options.some((o) => charsOf(o) > L.optionChars)) put('options', { key: 'specs.questionSets.form.optionLong', values: { max: L.optionChars } })
      if (new Set(options.map(alike)).size !== options.length) put('options', { key: 'specs.questionSets.form.optionTwice' })
    }
    if (q.kind === 'number') put('unit', tooLong(q.unit, L.unitChars))
    put('becomes', tooLong(q.becomes, L.becomesChars))
    if (q.becomes.trim() !== '' && !q.becomes.includes(ANSWER_PLACE)) put('becomes', { key: 'specs.questionSets.form.becomesPlace', values: { place: ANSWER_PLACE } })
    const same = JSON.stringify([q.kind, openQuestionKey(q.text), q.kind === 'choice' || q.kind === 'choices' ? optionLines(q.options).map(openQuestionKey) : [], q.kind === 'number' ? openQuestionKey(q.unit) : ''])
    if (q.text.trim() !== '' && seen.has(same)) put('text', { key: 'specs.questionSets.form.askedTwice' })
    seen.add(same)
    if (Object.keys(own).length > 0) questions.set(q.key, own)
  }
  const dueOn: Fault | undefined = form.dueOn !== '' && (form.dueOn < days.min || form.dueOn > days.max) ? { key: form.dueOn < days.min ? 'specs.questionSets.form.dayOver' : 'specs.questionSets.form.dayFar' } : undefined
  const title = form.title.trim() === '' ? { key: 'specs.questionSets.form.titleMissing' } : tooLong(form.title, L.titleChars)
  const forRole = tooLong(form.forRole, L.roleChars)
  const intro = tooLong(form.intro, L.introChars)
  return { ...(title ? { title } : {}), ...(forRole ? { forRole } : {}), ...(intro ? { intro } : {}), ...(dueOn ? { dueOn } : {}), questions }
}
export const hasFaults = (f: FormFaults): boolean => Boolean(f.title ?? f.forRole ?? f.intro ?? f.dueOn) || f.questions.size > 0

export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

export function bodyOf(form: SetForm): QuestionSetBody {
  return {
    title: oneLine(form.title),
    forRole: oneLine(form.forRole) || null,
    intro: form.intro.trim() || null,
    dueOn: form.dueOn || null,
    questions: form.questions.filter((q) => !isEmpty(q)).map((q): QuestionInput => {
      const choose = q.kind === 'choice' || q.kind === 'choices'
      return {
        kind: q.kind,
        text: oneLine(q.text),
        ...(q.help.trim() ? { help: q.help.trim() } : {}),
        ...(choose ? { options: optionLines(q.options) } : {}),
        ...(q.kind === 'number' && q.unit.trim() ? { unit: oneLine(q.unit) } : {}),
        ...(q.becomes.trim() ? { becomes: oneLine(q.becomes) } : {}),
        ...(q.documentId ? { documentId: q.documentId } : {}),
        ...(q.openPoint !== null ? { openPoint: q.openPoint } : {}),
      }
    }),
    people: form.people.map((p) => (p.kind === 'member' ? { userId: p.userId } : { email: p.email.trim() })),
  }
}

/** Whether the form says something else than what is stored. */
export const isChanged = (form: SetForm, stored: SetForm): boolean => JSON.stringify(bodyOf(form)) !== JSON.stringify(bodyOf(stored))

/** What the platform takes as an address, so that a form says at once what the whole set would be refused for. */
export const looksLikeEmail = (text: string): boolean => AskedInput.safeParse({ email: text.trim() }).success

// ---- giving an answer ----

export interface AnswerForm {
  chosen: number[]
  /** "Something else" is chosen. */
  isOther: boolean
  other: string
  number: string
  words: string
  note: string
}
export const answerForm = (q: Pick<MyQuestion, 'given' | 'note'>): AnswerForm => ({
  chosen: [...(q.given?.chosen ?? [])],
  isOther: q.given?.other != null,
  other: q.given?.other ?? '',
  number: q.given?.number == null ? '' : String(q.given.number),
  words: q.given?.words ?? '',
  note: q.note ?? '',
})

/**
 * A number as a person types it, in any language: "1,5" is 1.5, "1 000" is a thousand. Null when it could be read in two
 * ways ("1.000" is a thousand in one language and one in another) or is no number.
 */
export function numberOf(typed: string): number | null {
  const text = typedNumber(typed).replace(/[\s\u00a0\u202f'’]/g, '')
  if (!/^[+-]?(\d+([.,]\d+)?|[.,]\d+)$/.test(text)) return null
  // one to three digits, a sign and three digits: a thousand and more in some language
  if (/^[+-]?[1-9]\d{0,2}[.,]\d{3}$/.test(text)) return null
  const value = Number(text.replace(',', '.'))
  return Number.isFinite(value) ? value : null
}

/** The answer of the form, or what is missing in it. */
export function answerOf(q: Pick<MyQuestion, 'kind'>, form: AnswerForm): { body: AnswerQuestionBody } | { fault: Fault; field: 'chosen' | 'other' | 'number' | 'words' | 'note' } {
  const note = form.note.trim()
  if (charsOf(note) > L.noteChars) return { fault: { key: 'specs.questionSets.form.tooLong', values: { max: L.noteChars } }, field: 'note' }
  const more = note ? { note } : {}
  if (q.kind === 'number') {
    if (form.number.trim() === '') return { fault: { key: 'specs.questionSets.answer.numberMissing' }, field: 'number' }
    const number = numberOf(form.number)
    if (number === null) return { fault: { key: 'specs.questionSets.answer.noNumber' }, field: 'number' }
    if (/[.,]\d{7,}$/.test(typedNumber(form.number))) return { fault: { key: 'specs.questionSets.answer.numberExact' }, field: 'number' }
    if (Math.abs(number) > L.numberMax) return { fault: { key: 'specs.questionSets.answer.numberBig' }, field: 'number' }
    return { body: { answer: 'given', number, ...more } }
  }
  if (q.kind === 'text') {
    const words = form.words.trim()
    if (words === '') return { fault: { key: 'specs.questionSets.answer.wordsMissing' }, field: 'words' }
    if (charsOf(words) > L.wordsChars) return { fault: { key: 'specs.questionSets.form.tooLong', values: { max: L.wordsChars } }, field: 'words' }
    return { body: { answer: 'given', words, ...more } }
  }
  const other = form.isOther ? oneLine(form.other) : ''
  if (form.isOther && other === '') return { fault: { key: 'specs.questionSets.answer.otherMissing' }, field: 'other' }
  if (charsOf(other) > L.otherChars) return { fault: { key: 'specs.questionSets.form.tooLong', values: { max: L.otherChars } }, field: 'other' }
  if (form.chosen.length === 0 && other === '') return { fault: { key: q.kind === 'choice' ? 'specs.questionSets.answer.choose' : 'specs.questionSets.answer.chooseSome' }, field: 'chosen' }
  return { body: { answer: 'given', ...(form.chosen.length > 0 ? { chosen: [...form.chosen].sort((a, b) => a - b) } : {}), ...(other ? { other } : {}), ...more } }
}

/** Whether something is typed or chosen that is not stored. */
export const isTyped = (q: Pick<MyQuestion, 'given' | 'note'>, form: AnswerForm): boolean => JSON.stringify(answerForm(q)) !== JSON.stringify(form)

/** The first question that waits after `from`, else the first before it; null when none waits. */
export function nextWaiting(items: ReadonlyArray<Pick<MyQuestion, 'state'>>, from = -1): number | null {
  const at = items.findIndex((q, i) => i > from && q.state === 'waiting')
  if (at >= 0) return at
  const before = items.findIndex((q) => q.state === 'waiting')
  return before >= 0 ? before : null
}

// ---- answers in words ----

export type NumberWords = (value: number) => string

/** "Until it is sent", "Mon, Tue and something else", "24 hours". Null for no answer. */
export function givenWords(q: Pick<MergedQuestion, 'options' | 'unit'>, given: GivenAnswer | null, number: NumberWords, list: (items: string[]) => string): string | null {
  if (!given) return null
  if (given.number !== null) return q.unit ? `${number(given.number)} ${q.unit}` : number(given.number)
  if (given.words !== null) return given.words
  return list([...given.chosen.flatMap((n) => (q.options[n] === undefined ? [] : [q.options[n]])), ...(given.other === null ? [] : [given.other])])
}

/** What the answers say together. One answer alone agrees with nobody. */
export const verdictWords = (q: Pick<MergedQuestion, 'verdict' | 'answers'>): string =>
  q.verdict === 'same' && countingAnswers(q.answers).length === 1 ? 'specs.questionSets.verdicts.one' : VERDICT_WORDS[q.verdict]

/** The answers that count: of somebody who was asked twice, only the newest. */
export const countingAnswers = (answers: readonly PersonsAnswer[]): PersonsAnswer[] => answers.filter((a) => a.group !== null)

/** What people had said before they were asked again and said something newer. It counts no longer. */
export const earlierAnswers = (answers: readonly PersonsAnswer[]): PersonsAnswer[] => answers.filter((a) => a.state === 'answered' && a.group === null)

/** The people's answers, those that say the same beside each other, and who gave none last. */
export function answerGroups(answers: readonly PersonsAnswer[]): Array<{ group: number | null; answers: PersonsAnswer[] }> {
  const groups = new Map<number | null, PersonsAnswer[]>()
  for (const a of answers) groups.set(a.group, [...(groups.get(a.group) ?? []), a])
  return [...groups].sort(([a], [b]) => (a ?? Number.MAX_SAFE_INTEGER) - (b ?? Number.MAX_SAFE_INTEGER)).map(([group, items]) => ({ group, answers: items }))
}

/** The requirement that the one answer that was given makes, or what the question itself offers. */
export function requirementText(q: Pick<MergedQuestion, 'becomes' | 'answers' | 'unit'>, words: (given: GivenAnswer) => string): string {
  if (!q.becomes) return ''
  const groups = answerGroups(countingAnswers(q.answers))
  // also while somebody is still to answer, as long as nobody said something else
  const said = groups.length === 1 ? groups[0]!.answers[0]!.given : null
  const answer = said ? words(said) : null
  if (answer === null) return q.becomes
  const [start = '', ...rest] = q.becomes.split(ANSWER_PLACE)
  return rest.reduce((text, after) => text + answer + withoutUnit(after, answer, q.unit), start)
}

/** The words after an answer, without its unit when the answer says it already: "within {answer} minutes" says it once. */
function withoutUnit(after: string, answer: string, unit: string | null): string {
  if (!unit || !answer.endsWith(unit)) return after
  const words = after.trimStart()
  const repeats = words.toLowerCase().startsWith(unit.toLowerCase()) && !/^[\p{L}\p{N}]/u.test(words.slice(unit.length))
  return repeats ? words.slice(unit.length) : after
}

export type SettleAction = QuestionOutcomeKind
/**
 * What a person can make of the answers now, what fits best first. Nothing where the last outcome still stands for them.
 * While somebody is still to answer it can be decided early, once there is something to decide about.
 */
export function settleActions(q: Pick<MergedQuestion, 'verdict' | 'toSettle' | 'outcome' | 'answers'>, points: boolean): SettleAction[] {
  const groups = answerGroups(countingAnswers(q.answers)).length
  const isEarly = q.verdict === 'waiting' && groups > 0 && (q.outcome === null || q.outcome.changedSince)
  if (!q.toSettle && !isEarly) return []
  const differs = groups > 1 || q.verdict === 'nobody'
  const point: SettleAction[] = points && differs ? ['open_point'] : []
  const requirement: SettleAction[] = groups > 0 ? ['requirement'] : []
  return [...(differs ? [...point, ...requirement] : requirement), 'settled']
}

export const ANSWER_FILTERS = ['to_settle', 'all'] as const
export type AnswerFilter = (typeof ANSWER_FILTERS)[number]

/** Which answers the page shows, as its address says it. */
export interface AnswersPlace {
  show: AnswerFilter
  setId: string | null
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function answersPlaceOf(search: string): AnswersPlace {
  const params = new URLSearchParams(search)
  const setId = params.get('set')
  return { show: params.get('show') === 'to_settle' ? 'to_settle' : 'all', setId: setId && UUID.test(setId) ? setId.toLowerCase() : null }
}
export function answersSearch(place: AnswersPlace): string {
  const params = new URLSearchParams()
  if (place.setId) params.set('set', place.setId)
  if (place.show !== 'all') params.set('show', place.show)
  const query = params.toString()
  return query ? `?${query}` : ''
}

// ---- refusals ----

export interface QuestionSetsProblem extends SpecsProblem {
  /** The page shows something older than what is stored. */
  stale?: boolean
}

const REASON_KEYS: Readonly<Record<string, string>> = {
  already_sent: 'specs.questionSets.errors.alreadySent',
  not_sent: 'specs.questionSets.errors.notSent',
  closed: 'specs.questionSets.errors.closed',
  reminded_today: 'specs.questionSets.errors.remindedToday',
  nothing_waits: 'specs.questionSets.errors.nothingWaits',
  not_ready: 'specs.questionSets.errors.notReady',
  nothing_said: 'specs.questionSets.errors.newAnswers',
  nothing_differs: 'specs.questionSets.errors.newAnswers',
  being_written: 'specs.questionSets.errors.beingWritten',
  not_written: 'specs.questionSets.errors.notWritten',
}

/** `people`: whom the refused form names, in its order, so that the sentence can say which of them. */
export function questionSetsProblem(error: unknown, people: readonly FormPerson[] = []): QuestionSetsProblem {
  const code = codeOf(error)
  if (code === 'feature_disabled') {
    const { flag } = detailsOf(error)
    if (flag === 'specs.guests') return { key: 'specs.questionSets.people.off' }
    return flag === undefined || flag === 'specs.question_sets' ? { key: 'specs.questionSets.errors.off' } : specsProblem(error)
  }
  if (code === 'forbidden' && reasonOf(error) === 'outside') return { key: 'specs.questionSets.people.notYou' }
  if (code === 'version_conflict') return { key: 'specs.questionSets.errors.changed', stale: true }
  if (code === 'stale_revision') return { key: 'specs.questionSets.errors.newAnswers', stale: true }
  // somebody outside the organisation cannot be asked: its rules for guests, or how many it may have
  if (code === 'guest_not_allowed' || code === 'quota_exceeded') return guestsProblem(error)
  if (code === 'conflict') {
    const key = REASON_KEYS[reasonOf(error) ?? '']
    if (key) return { key, stale: true }
  }
  if (code === 'limit_reached') {
    const { limit, max } = detailsOf(error)
    if (typeof max === 'number' && typeof limit === 'string' && limit.startsWith('question_set')) return { key: 'specs.questionSets.errors.limit', values: { max } }
  }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    const refused = people[Number(invalidPaths(error).find((f) => /^people\.\d+/.test(f))?.split('.')[1])]
    const name = refused && (refused.kind === 'member' ? refused.name : refused.email)
    if (name) return { key: 'specs.questionSets.errors.personNamed', values: { name } }
    if (fields.some((f) => f === 'people' || f === 'userId' || f === 'email' || f === 'to')) return { key: 'specs.questionSets.errors.person' }
    if (fields.some((f) => f === 'dueOn')) return { key: 'specs.questionSets.form.dayOver' }
  }
  return specsProblem(error)
}

/** What the person who is asked reads of the last day (a UTC day): nothing when somebody closed the set before it. */
export function lastDayKey(set: Pick<MyQuestionSet, 'open' | 'dueOn'>, now: Date): string | null {
  if (set.open) return 'specs.questionSets.mine.until'
  return set.dueOn < now.toISOString().slice(0, 10) ? 'specs.questionSets.wasUntil' : null
}
