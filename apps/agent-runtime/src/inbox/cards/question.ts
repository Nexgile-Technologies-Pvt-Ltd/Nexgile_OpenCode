/** A question on a card in a chat program (CHN-5), with its form as fields: up to ten of them, and none for a file. Longer ones lead to the Console. */
import type { AskCard, AskedHere, AskNow, AskTaken, CardField } from '@nexgile/agent-runtime/channels'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { inboxLink } from '@nexgile/agent-runtime/people'
import { getQuestion } from '@nexgile/agent-runtime/store'
import { answerOf, fieldsOf, type FormField, wordsOf, type Written } from '@nexgile/agent-spec/answers'
import { isCheckedNumber } from '@nexgile/agent-spec/checked-numbers'
import { momentOf, parseDay } from '@nexgile/agent-spec/expr'
import { fieldsIn, type Language, ownQuestion, titleIn } from '@nexgile/agent-spec/own-questions'
import { written } from '@nexgile/agent-spec/signs'
import type { Runtime } from '../../runtime.ts'
import { withNamesOfFiles } from '../given-file.ts'
import { type QuestionView, questionView } from '../question-view.ts'
import { hiddenSign } from '../true-values.ts'
import type { AnswersThere } from './settings.ts'
import { aboutNews, cameOnCard } from './came.ts'
import { aboutWanted, wantedOnCard } from './wanted.ts'
import { type CardWriter, caseOnCard, fitted, neverOnCard, sawOn } from './values.ts'
import { type CardWord, refusedOnCard, roleOnCard } from './words.ts'

const MOST_FIELDS = 10
/** Slack takes no more in one list, and shows no more of a choice. Nobody shall choose what they cannot read. */
const MOST_OPTIONS = 100
const LONGEST_OPTION = 75
/** Of all fields together: Teams takes no message of more than 100 KB. */
const LONGEST_FORM = 20_000
/** Slack takes no longer text in a field. */
const LONGEST_TEXT = 3000
/** A moment has two fields, and these stand behind the name of the one in the form. */
const [DAY, TIME] = ['@day', '@time']

/** The question in the language of the card. The Runtime writes its own ones in English; those of others stay as they are. */
function wordsOnCard(language: Language, { title, text, form, details, about, computer }: QuestionView): { title: string; text: string; fields: FormField[] } {
  const own = ownQuestion(language, { title, text })
  return {
    title: own?.title ?? titleIn(language, title),
    text: own ? [own.said, ...(own.theirs ? [`${own.theirs.from}:\n${own.theirs.text}`] : [])].join('\n\n') : text,
    fields: fieldsIn(language, own?.kind ?? computer ?? (about === null ? null : 'asked_back'), fieldsOf(form, details)),
  }
}

export async function lookAtQuestion(runtime: Runtime, { areaId, personId, id }: AskedHere, writer: CardWriter, there: AnswersThere): Promise<AskNow> {
  const view = await questionView(runtime, areaId, personId, id, { keepsSigns: true })
  if (view === null || view.values !== 'shown') return { kind: 'none' }
  const link = inboxLink(`${runtime.settings.address.origin}${runtime.settings.address.path}`, areaId, id)
  const say = writer.say.bind(writer)
  const words = wordsOnCard(writer.language, view)
  const rows = [caseOnCard(view.run, writer), ...(view.about ? [{ name: say('about'), value: written(view.about.title) }] : [])]
  if (view.state !== 'open') {
    const who = view.state === 'answered' ? await runtime.store.inArea(areaId, async (tx) => (await getQuestion(tx, { id }))?.answeredBy?.id ?? null, 'inbox.question') : null
    const text = view.state === 'answered' ? say('over_answered', { who: written(view.answeredBy ?? '') || say('somebody'), at: view.endedAt ? writer.time(view.endedAt) : '' }) : say(view.state === 'over' ? 'over_nobody' : 'over_not_needed')
    return { kind: 'over', card: fitted({ title: writer.titled(written(words.title)), asked: writer.where, text, rows, notes: [], fields: [] }).card, said: text, isOwn: who === personId, link }
  }
  if (!view.you.may) return { kind: 'none' }
  if (!there.questions) return { kind: 'none', link }

  const { fields } = words
  const inputs = fields.flatMap((field) => fieldsOnCard(field, writer))
  const isTooLong = fields.length > MOST_FIELDS || inputs.some((one) => 'options' in one && (one.options.length > MOST_OPTIONS || one.options.some(({ label }) => label.length > LONGEST_OPTION))) || JSON.stringify(inputs).length > LONGEST_FORM
  const needsConsole: CardWord | null = fields.some(({ kind }) => kind === 'file') ? 'needs_files' : view.connects !== null || isTooLong ? 'needs_console' : null
  const text = await withNamesOfFiles(runtime, areaId, personId, words.text)
  const came = cameOnCard(view.cameAgain, writer)
  const { card, fits } = fitted({
    title: writer.titled(written(words.title)), asked: writer.asked(view), text: writer.text(text),
    rows: [...rows, ...came.rows, ...wantedOnCard(view.wanted, writer), { name: say('until'), value: writer.moment(view.until) }], fields: [],
    notes: [...came.notes, ...(view.system === null ? [] : [say('from_system', { name: written(view.system) })]), ...neverOnCard(view.neverBy, writer), ...(view.you.asStandIn && view.role !== null ? [say('stand_in', { role: roleOnCard(writer.language, view.role) })] : []), ...(view.run.isTest ? [say('test')] : [])],
  })
  const hidden = hiddenSign(runtime, areaId, [view.title, text, view.about?.title, view.run.caseKey, view.run.subject, view.form, view.details, view.cameAgain?.last.differs])
  const why = needsConsole ? say(needsConsole) : hidden !== null ? say('hidden', { sign: hidden }) : fits ? null : say('too_much')
  const whole: AskCard = { ...card, notes: [...card.notes, why ?? say('for_good')], fields: why === null ? inputs : [] }
  return {
    kind: 'open', card: whole, link, answers: why === null ? [{ answer: 'answer', label: say('send'), isMain: true }] : [],
    about: JSON.stringify([view.title, view.text, view.form, view.details, view.about, view.run.caseKey, view.run.subject, view.system, needsConsole, ...aboutNews(view.cameAgain), ...aboutWanted(view.wanted)]),
    saw: [sawOn(whole), ...whole.fields.map(({ label, hint }) => (hint === undefined ? label : `${label} (${hint})`))].join('\n'),
  }
}

export async function answerQuestion(runtime: Runtime, { areaId, channel, personId, id }: AskedHere, writer: CardWriter, { fields: typed, saw }: { fields: Readonly<Record<string, string>>; saw: string }): Promise<AskTaken> {
  const view = await questionView(runtime, areaId, personId, id, { keepsSigns: true })
  if (view?.values !== 'shown') return { kind: 'refused', problem: refusedOnCard(writer.language, { code: 'not_asked' }), keeps: false }
  if (view.state !== 'open') return { kind: 'late' }
  const { fields } = wordsOnCard(writer.language, view)
  const problems = new Map<string, string>()
  const all: Written = {}
  for (const field of fields) {
    const given = givenIn(field, typed, writer.timeZone)
    if (given === 'no_such_time') problems.set(field.name, writer.say('field_no_such_time'))
    else if (given !== null) all[field.name] = given
  }
  const { answer, unclear } = answerOf(fields, all)
  for (const name of unclear) problems.set(name, writer.say('field_unclear'))
  if (problems.size === 0) {
    const result = await runtime.questions.answer({ areaId, questionId: id, person: personId, answer: answer as Json, here: { channel, saw } })
    if (result.kind !== 'refused') return { kind: result.kind }
    const { code, details } = result.problem
    if (code !== 'answer_refused') return { kind: 'refused', problem: refusedOnCard(writer.language, result.problem), keeps: code !== 'content_refused' }
    for (const { field, code: what, message } of (details as { problems: Array<{ field: string; code: string; message: string }> }).problems) problems.set(field, sayProblem(writer, fields.find(({ name }) => name === field), what, message))
  }
  return { kind: 'refused', problem: [...problems].map(([name, problem]) => `${written(fields.find((field) => field.name === name)?.title ?? name)}: ${problem}`).join('\n'), keeps: true }
}

/** `says`: the sentence of the Runtime. Of a text that a program has to read only this one names the line, the place and what belongs there. */
function sayProblem(writer: CardWriter, field: FormField | undefined, code: string, says: string): string {
  if (code === 'not_possible' && field?.kind === 'text') return writer.say('field_not_readable', { says: written(says) })
  const limit = (value: string | null): string => (value === null ? '' : field?.kind === 'date' ? writer.day(value) : value)
  const word: CardWord = field?.kind === 'date' && code === 'too_small' ? 'field_from' : field?.kind === 'date' && code === 'too_large' ? 'field_until' : code === 'unknown_field' || code === 'file_unknown' ? 'field_not_possible' : (`field_${code}` as CardWord)
  return writer.say(word, { least: limit(field?.least ?? null), most: limit(field?.most ?? '20000') })
}

/** What stands on the card for a field of the form. */
function fieldsOnCard(field: FormField, writer: CardWriter): CardField[] {
  const { name, kind, title, description, isRequired, options, currency, least, most } = field
  const say = writer.say.bind(writer)
  const label = `${written(title)}${currency === null ? '' : ` (${currency})`}${isRequired ? '' : ` (${say('not_needed')})`}`
  const days = kind === 'date' && (least !== null || most !== null) ? say(least === null ? 'field_until' : most === null ? 'field_from' : 'field_between', { least: least === null ? '' : writer.day(least), most: most === null ? '' : writer.day(most) }) : null
  const hint = [description === null ? null : written(description), days, kind === 'decimal' ? say('field_decimal') : null, isCheckedNumber(kind) ? say('field_number') : null, kind === 'date-time' ? say('field_zone', { zone: writer.timeZone }) : null].filter((part) => part !== null).join('. ')
  const about = { name, label, isRequired, ...(hint !== '' && { hint }) }
  switch (kind) {
    case 'yes_no': return [{ ...about, kind: 'choice', options: [{ value: 'yes', label: say('yes_value') }, { value: 'no', label: say('no_value') }] }]
    // the number of a choice, because the choice itself can have any sign in it
    case 'choice': case 'many': return [{ ...about, kind: kind === 'many' ? 'choices' : 'choice', options: options.map((option, i) => ({ value: String(i), label: written(wordsOf(field, option)) })) }]
    case 'date': case 'time': return [{ ...about, kind }]
    case 'date-time': return [{ ...about, name: `${name}${DAY}`, label: say('day', { title: label }), kind: 'date' }, { name: `${name}${TIME}`, label: say('time', { title: label }), isRequired, kind: 'time' }]
    default: return [{ ...about, kind: 'text', longest: kind === 'text' ? Math.min(Number(most ?? LONGEST_TEXT), LONGEST_TEXT) : LONGEST_TEXT, isLong: kind === 'text' && Number(most ?? LONGEST_TEXT) > 200 }]
  }
}

/** What somebody has given for a field of the form. Null: nothing. */
function givenIn({ name, kind, options }: FormField, typed: Readonly<Record<string, string>>, timeZone: string): string | readonly string[] | 'no_such_time' | null {
  const at = (field: string): string => (Object.hasOwn(typed, field) ? typed[field]! : '')
  const text = at(name)
  if (kind === 'choice') return text === '' ? null : (options[Number(text)] ?? text)
  if (kind === 'many') return text === '' ? null : text.split(',').map((one) => options[Number(one)] ?? one)
  if (kind !== 'date-time') return text === '' ? null : text
  const [day, time] = [at(`${name}${DAY}`), at(`${name}${TIME}`)]
  if (day === '' && time === '') return null
  const [parsed, clock] = [parseDay(day), /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time)]
  if (parsed === null || clock === null) return `${day} ${time}`.trim()
  const { moment, isThere } = momentOf({ day: parsed, time: (BigInt(clock[1]!) * 60n + BigInt(clock[2]!)) * 60_000_000_000n }, timeZone)
  return isThere ? new Date(Number(moment / 1_000_000n)).toISOString() : 'no_such_time'
}
