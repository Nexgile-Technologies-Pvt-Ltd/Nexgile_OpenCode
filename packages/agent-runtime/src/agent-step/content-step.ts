/**
 * What goes to a model is looked at first (SHP-3): the instructions, the tools and every message, by the rules of the area.
 * What the area hides gives way to a sign, and the gateway puts the true value back into the input of an action. The step
 * itself keeps its messages as they are; only the model gets the others.
 */

import { createHash } from 'node:crypto'
import { askedAbout, type Counted, countedIn, wordsOfField } from '@nexgile/agent-spec/own-questions'
import {
  type Actor,
  type ContentAnswer,
  type ContentChecks,
  type ContentAllowed,
  type ContentAbout,
  type ContentRequest,
  type DurableContext,
  type Json,
  type JsonObject,
  type ModelAnswer,
  type ModelMessage,
  type ModelRequest,
  type Question,
  type Questions,
  questionSignal,
  type RunRecord,
  type RunScope,
} from '../contracts/index.ts'
import { rulesBehind } from '../content-checks/judged/words.ts'
import { allowedOf, askedRole, type ContentNote, noteEvent, saysSomething } from '../content-checks/note.ts'
import { withSignsOf } from '../content-checks/opened.ts'
import { signsIn } from '../content-checks/signs.ts'
import { foundAgain } from '../interpreter/found-again.ts'
import type { ShownFile } from './pictures.ts'
import type { SentList } from './short-lists.ts'
import { readOrStep, RECORD_OPTIONS, TOOL_OPTIONS } from './steps.ts'
import type { HearsWaits } from './tool-step.ts'

export interface CheckedRequest {
  /** What stands in the record of the call. */
  request: ModelRequest
  /** When the package lets its agents read something that a step has opened (STP-1): the model gets that, and everything that is kept has only the signs. */
  open?: OpenedForModel
  note: ContentNote
  /** Which pages of files it holds as pictures, and the most tokens that one of them counts. */
  shown?: ShownFile[]
  /** Which lists it holds, and how each of them is written there (STP-4). */
  lists?: SentList[]
  pictureTokens?: number
}

export interface OpenedForModel {
  /** Of what it reads there. In its answer they stand in place of the values again. */
  signs: string[]
  /** The words of a value as the model reads them, when the rules of the area hide a part of it: `Write to [email 1 kfzqt] today`. */
  inPart: Array<{ value: string; sign: string }>
  /** The same request with the values, as the rules of the area let them go to a model. */
  read(request: ModelRequest): ModelRequest
}
/** What agents may read of the values that a step has opened. */
const READABLE = ['readable'] as const

/** Who is asked when the area wants a person to decide, and how long each of them has. */
const ASKED = { role: 'approver', standInRole: 'administrator', hours: 24 }

/** The request as the model may get it. The ids, the names of the tools and what the vendor wants back unchanged stay. */
export async function checkForModel(
  checks: ContentChecks,
  scope: RunScope,
  request: ModelRequest,
  allowed: readonly ContentAllowed[],
  signal: AbortSignal,
  about?: ContentAbout,
): Promise<CheckedRequest> {
  const { areaId, caseId } = scope
  const texts = request.messages.map(({ text }) => withoutDigits(text))
  const given: Shown = {
    instructions: request.instructions,
    tools: request.tools.map(({ description, input }) => ({ description, input })),
    messages: request.messages.map((message, index) => ({ text: texts[index]!, ...(message.role === 'assistant' && { inputs: message.toolCalls.map((call) => call.input) }) })),
  }
  const signs = readableIn(given)
  const put = async (value: Json): Promise<Json> => (await checks.reveal({ areaId, caseId, value, kinds: READABLE })).value
  const looked = { areaId, caseId, place: 'to_model' as const, allowed, ...(request.labels && { modelLabels: request.labels }), about }
  const { value, daysAreMoved, ...note } = await checks.check(
    {
      ...looked,
      // the rules of the area look at the values themselves: they can hold what goes to no model
      value: (signs.length === 0 ? given : await put(given as unknown as JsonObject)) as JsonObject,
      // what the package says to its model, such as "answer kindly to threats", hurts nobody
      notForHarm: ['instructions', 'tools'],
    },
    signal,
  )
  const checked = value as unknown as Shown
  const more = daysAreMoved ? `\n\n${dayRule(JSON.stringify(checked))}` : ''
  const withTexts = (of: ModelRequest, { instructions, tools, messages }: Shown): ModelRequest => ({
    ...of,
    instructions: `${instructions}${more}`,
    ...((of.shared !== undefined || more !== '') && { shared: sharedIn(of, instructions) }),
    tools: of.tools.map((tool, index) => ({ ...tool, ...tools[index]! })),
    messages: of.messages.map((message, index) => asChecked(message, texts[index]!, messages[index]!)),
  })
  if (signs.length === 0) return { request: withTexts(request, checked), note }

  // What is kept: where a value was put in, the rules look at the same once more with its sign. What only a server of the company hides is known already
  const lookOnce = async (what: Json[]): Promise<Json[]> => (await checks.check({ ...looked, value: what, isAgain: true }, signal)).value
  const [parts, seen] = [partsOf(given), partsOf(checked)]
  const withSigns = parts.map((part) => readableIn(part).length > 0)
  const kept = await lookOnce(parts.filter((_, index) => withSigns[index]))
  const known = new Set(signsIn(JSON.stringify([given, kept])).map(({ sign }) => sign))
  const hidden = await hiddenByServers(checks, scope, [...new Set(signsIn(JSON.stringify(checked)).map(({ sign }) => sign))].filter((sign) => !known.has(sign)))
  const values = note.found.length === 0 ? [] : hidden(await lookOnce((await put(signs)) as Json[]))
  let next = 0
  return {
    request: withTexts(request, fromParts(given, seen.map((part, index) => (withSigns[index] ? hidden(kept[next++]!) : part)))),
    note,
    open: {
      signs,
      inPart: signs.flatMap((sign, index) => {
        const is = values[index]
        return typeof is === 'string' && signsIn(is).length > 0 && saysSomethingElse(is) ? [{ sign, value: is }] : []
      }),
      // the pictures of a request can have changed since then
      read: (now) => withTexts({ ...now, messages: now.messages.map((message, index) => ({ ...message, text: request.messages[index]!.text })) }, checked),
    },
  }
}

/** What is the same for every question ends at the same place, unless a rule of the area has changed something in it. What stands behind the text is never the same. */
const sharedIn = ({ instructions: given, shared = given.length }: ModelRequest, checked: string): number | undefined => (checked.startsWith(given.slice(0, shared)) ? shared : undefined)

/** Behind the instructions of an agent whose days were moved. `text`: what it reads, for the letters of its signs. */
function dayRule(text: string): string {
  const letters = signsIn(text).find(({ kind }) => kind === 'date')?.sign.slice(-6, -1) ?? '...'
  return (
    `A sign such as "[date 1 ${letters} 12 April 2026]" stands for a day. It is another day than the true one, and all days that you read were moved by the same number of days. ` +
    'So count with them as they are, and speak of none of this. Where a day of the text belongs, write its whole sign. A day that you work out, or one that a tool wants in another form, ' +
    `you write as "[date 0 ${letters} 26 April 2026]", with the number 0 and these letters: the true day takes its place.`
  )
}

/** The parts of a request that are looked at. */
interface Shown {
  instructions: string
  tools: Array<{ description: string; input: JsonObject }>
  messages: Array<{ text: string; inputs?: JsonObject[] }>
}
const partsOf = ({ instructions, tools, messages }: Shown): Json[] => [instructions, ...tools, ...messages] as unknown as Json[]
const fromParts = ({ tools }: Shown, [instructions, ...rest]: readonly Json[]): Shown => ({ instructions, tools: rest.slice(0, tools.length), messages: rest.slice(tools.length) }) as unknown as Shown

/** Whether a model reads something that a step has opened, when it gets this. */
export const holdsReadable = (value: unknown): boolean => readableIn(value).length > 0
const readableIn = (value: unknown): string[] => [...new Set(signsIn(JSON.stringify(value)).filter(({ kind }) => kind === 'readable').map(({ sign }) => sign))]
/** Beside the signs in it. */
const saysSomethingElse = (text: string): boolean => signsIn(text).reduceRight((rest, { start, end }) => rest.slice(0, start) + rest.slice(end), text).trim().length >= 4

const inTexts = (value: Json, change: (text: string, isName?: true) => string): Json => {
  if (typeof value === 'string') return change(value)
  if (Array.isArray(value)) return value.map((one) => inTexts(one, change))
  return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([name, one]) => [change(name, true), inTexts(one, change)])) : value
}

const NOT_KEPT = 'This was not kept: a server of the company hides something in it.'
/** Puts these signs in the place of what they stand for. Of a key, nobody can say what it was, so nothing around it is kept either. */
async function hiddenByServers(checks: ContentChecks, { areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, signs: readonly string[]): Promise<<T extends Json>(value: T) => T> {
  if (signs.length === 0) return (value) => value
  const { value: values, unknown } = await checks.reveal({ areaId, caseId, value: [...signs] as string[] })
  const again = foundAgain(signs.map((sign, index) => ({ sign, value: String(values[index]) })))
  return <T extends Json>(value: T) => inTexts(value, (text, isName) => (unknown.length > 0 && !isName ? NOT_KEPT : again.signed(text))) as T
}

/** What a model wrote, without what the rules of the area keep nowhere: it can make up the number of a card, or read one in a picture. And with the days that it has worked out as signs. `asked`: what it was sent. */
export async function cleanAnswer<Answer extends ModelAnswer>(content: ContentChecks, { areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, answer: Answer, asked: Pick<ModelRequest, 'messages'>, signal: AbortSignal, about?: ContentAbout, opened?: Pick<OpenedForModel, 'signs' | 'inPart'>): Promise<Answer> {
  if (answer.kind !== 'answer' || !(content.withoutNotKept || content.daysInSigns || opened)) return answer
  const { message } = answer
  const of = { areaId, caseId, ...(about && { about }) }
  const written = { text: message.text, inputs: message.toolCalls.map(({ input }) => input) }
  const before = asked.messages.flatMap(({ role, text }) => (role === 'assistant' && text !== '' ? [text] : []))
  const said = { ...((await content.daysInSigns?.({ ...of, value: written, ...(before.length > 0 && { before }) })) ?? written), vendor: message.vendor }
  let cleaned = (await content.withoutNotKept?.({ ...of, value: said }, signal)) ?? said
  if (opened) {
    // a value that says something, that is: a model writes `EUR` and `21` by itself
    const { value: values } = await content.reveal({ areaId, caseId, value: opened.signs, kinds: READABLE })
    const again = foundAgain(opened.inPart)
    const signed = withSignsOf(new Map(opened.signs.map((sign, index) => [sign, JSON.stringify(values[index])])), cleaned as unknown as Json, true)
    cleaned = inTexts(signed, (text) => again.signed(text)) as unknown as typeof cleaned
  }
  const { text, inputs, vendor } = cleaned
  // a signed thought with another word in it is none: then the model goes on without it
  const isSame = JSON.stringify(vendor) === JSON.stringify(message.vendor)
  return { ...answer, message: { ...message, text, vendor: isSame ? message.vendor : null, toolCalls: message.toolCalls.map((call, index) => ({ ...call, input: inputs[index]! })) } }
}

function asChecked(message: ModelMessage, given: string, { text, inputs }: { text: string; inputs?: JsonObject[] }): ModelMessage {
  const said = text === given ? message.text : withNewBorders(message.text, text)
  if (message.role === 'assistant') {
    return { ...message, text: said, toolCalls: message.toolCalls.map((call, index) => ({ ...call, input: inputs![index]! })) }
  }
  return text === given ? message : { ...message, text: said }
}

const BORDER = /(?<=<\/?data-)[0-9a-f]{16}(?=[ >])/g
const LETTERS = 'ghijklmnopqrstuv'
/** The digest `5b2402ed…` in letters that no digest has: `lgiiknu…`. */
const inLetters = (name: string): string => name.replace(/./g, (digit) => LETTERS[Number.parseInt(digit, 16)]!)
/**
 * The names of the borders are digests, and five of their digits in a row can be the number or the postcode that the checks look for. One of
 * the two ends would then have another name than the other. So the checks see each name in letters.
 */
const withoutDigits = (text: string): string => text.replace(BORDER, inLetters)

/**
 * The name of a border is a digest of the text in it (`markAsData`). When a value in the text was hidden, the old name would
 * still tell it to somebody who tries out all card numbers. So the border gets a name from the text without the value.
 */
function withNewBorders(before: string, checked: string): string {
  const old = [...new Set(before.match(BORDER))].map(inLetters)
  // what looks like one in the text itself is none, and stays
  const border = new RegExp(String.raw`(?<=<\/?data-)(?:${old.join('|') || '(?!)'})(?=[ >])`, 'g')
  const digest = createHash('sha256').update(checked.replace(border, '')).digest('hex')
  return checked.replace(border, (name) =>
    createHash('sha256').update(`${digest} ${old.indexOf(name)}`).digest('hex').slice(0, 16),
  )
}

/** What a step says when it fails can reach a model later. The words of a server of the company never do: they stand beside it in the record. */
export const withReason = ({ reason, forPeople }: NonNullable<ContentNote['refusedBy']>): string => (forPeople ? '. Its reason stands in the record of this run.' : `: ${reason}`)

/** Why the request may not go to the model, for the person who looks at the run. */
export function whyHeld(note: ContentNote): string {
  if (note.refusedBy) return `The check "${note.refusedBy.name}" does not let this step go to a model${withReason(note.refusedBy)}`
  const what = counted(note, note.verdict === 'refuse' ? 'refuse' : 'ask')
  if (what !== '') return `The rules of the area do not let this go to a model: ${what}.`
  const failed = note.gaps.find((gap) => gap.kind === 'outside_check_failed' || gap.kind === 'own_check_failed')
  if (failed) return `The check "${failed.by}" could not be asked, and the area lets nothing go to a model without it.`
  return 'A value of this step has too many levels to be checked, so it does not go to a model.'
}

/** Why the text of a file does not get into the step. `file`: which one, as in "the file in "letter"". */
export function whyFileHeld(file: string, note: ContentNote): string {
  if (note.refusedBy) return `The check "${note.refusedBy.name}" does not let ${file} in${withReason(note.refusedBy)}`
  const what = counted(note, 'refuse')
  return `The rules of the area do not let ${file} in${what === '' ? '' : `: ${what}`}.`
}

/** Why an answer of the agent, or a file that it writes, does not get out, for its model, which may write it again, and for the person who looks at the run. Null: it does. */
export function whyAnswerHeld(note: ContentNote, what: 'answer' | 'file' = 'answer'): string | null {
  if (note.verdict === 'pass') return null
  if (note.refusedBy) return note.refusedBy.forPeople ? `The check "${note.refusedBy.name}" does not let this ${what} out.` : `The ${what} does not get out: ${note.refusedBy.reason}`
  const holds = [counted(note, 'refuse'), counted(note, 'ask')].filter((part) => part !== '').join(', ')
  if (holds !== '') return `The ${what} holds what the area does not let out: ${holds}.${rulesBehind(note)}`
  return `The ${what} could not be checked, and the area lets nothing out without that.`
}

/** Why what comes in does not get in: for the person who sent it. */
export function whyInputHeld(note: ContentNote): string {
  if (note.refusedBy) return `is not let in by the check "${note.refusedBy.name}": ${note.refusedBy.reason}`
  const what = counted(note, 'refuse')
  const sentences = (note.checks ?? []).flatMap(({ says, judged }) => (judged && says === 'refuse' ? [`“${judged.sentence}”`] : []))
  return `has something in it that the rules of the area do not let in${what === '' ? '' : `: ${what}`}.${sentences.length === 0 ? '' : ` It is this: ${sentences.join(' ')} Say it in another way, or leave it out.`}`
}

export function kindsWith(note: ContentNote, rule: 'ask' | 'refuse'): ContentAllowed[] {
  const kinds = note.found.filter((finding) => finding.rule === rule).map(({ kind, by }): ContentAllowed => (kind === 'own' ? `own:${by!}` : kind))
  return [
    ...kinds,
    ...(note.harms ?? []).filter((finding) => finding.rule === rule).map(({ harm }): ContentAllowed => `harm:${harm}`),
    ...(note.checks ?? []).filter(({ says }) => says === rule).map(allowedOf),
  ]
}

/** "2 card numbers, 1 × "Customer number", 1 sentence with threats (high)", never the values themselves. */
export const counted = (note: ContentNote, rule: 'ask' | 'refuse'): string =>
  countedIn('en', [
    ...note.found.filter((finding) => finding.rule === rule).map(({ kind, by, count }): Counted => (kind === 'own' ? { kind, name: by!, count } : { kind, count })),
    ...(note.harms ?? []).filter((finding) => finding.rule === rule).map(({ harm, level, count }) => ({ kind: 'harm' as const, harm, level, count })),
    ...(note.checks ?? []).filter(({ says }) => says === rule).map(({ check, isAway, judged }): Counted => (judged ? { kind: 'rule', name: check, severity: judged.severity } : { kind: 'check', name: check, isAway: isAway === true })),
  ])

/** `"Export control" says: It goes to Norway.`, for the person who decides: also the sentence that is against a rule in words, and why. Null: nothing has said anything. */
export const reasonsOf = (note: Pick<ContentNote, 'checks'>): string | null =>
  (note.checks ?? []).flatMap(({ check, says, reason, judged }) => (says !== 'ask' ? [] : judged ? [`"${check}": “${judged.sentence}”${reason === null ? '' : ` ${reason}`}`] : reason === null ? [] : [`"${check}" says: ${reason}`])).join('\n') || null

/** An answer as it may get out. `why` not null: it does not, and that says why. */
export interface CheckedAnswer {
  output: Json
  why: string | null
}
/** Whether the agent hears what day it is (`ContentChecks.tellsDay`). */
export const tellsDay = async ({ ctx, content }: { ctx: DurableContext; content: ContentChecks }, { areaId, caseId }: RunScope, name: string, about: ContentAbout): Promise<boolean> =>
  content.tellsDay === undefined || (await readOrStep(ctx, name, () => content.tellsDay!({ areaId, caseId, about })))

/** Whether the rules look at the answers of models that no person reads at this moment. `name`: of the durable step that would look at this one. */
export const looksAtAnswers = async ({ ctx, content }: { ctx: DurableContext; content: ContentChecks }, { areaId, caseId }: RunScope, name: string, about: ContentAbout): Promise<boolean> =>
  content.looksAtAnswers !== undefined && (await readOrStep(ctx, `${name}/looks`, () => content.looksAtAnswers!({ areaId, caseId, about })))

/** Looks for what the area has written itself, its words, patterns and topics, in what a model has answered. `name`: of the durable step. */
export async function checkAnswer(
  { ctx, content, record }: { ctx: DurableContext; content: ContentChecks; record: Pick<RunRecord, 'append'> },
  { scope, name, actor, output, isForPerson, about, modelLabels }: { scope: RunScope; name: string; actor: Actor; output: Json; isForPerson: boolean; about: ContentAbout } & Pick<ContentRequest, 'modelLabels'>,
): Promise<CheckedAnswer> {
  const checked = await ctx.step(
    name,
    async (_attempt, signal): Promise<Json> => {
      const { value, ...note } = await content.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'to_system', value: output, ...(isForPerson ? { forPerson: true } : { onlyOwn: true }), about, ...(modelLabels && { modelLabels }) }, signal)
      if (saysSomething(note)) await record.append({ scope, actor, ...noteEvent(name, 'to_system', note) })
      const why = whyAnswerHeld(note)
      return { output: why === null ? value : null, why }
    },
    TOOL_OPTIONS,
  )
  return checked as unknown as CheckedAnswer
}

const stepOf = (key: string): string => key.split('/')[0]!

/**
 * Asks a person whether the kinds of `note` may go to the model in this step. Only a clear yes in time is a yes. The person
 * reads how many there are and not the values: these stand in the case.
 */
export async function askPerson(
  { ctx, questions }: { ctx: DurableContext; questions: Questions },
  { scope, key, agent, step = stepOf(key), note, until, onWait }: { scope: RunScope; key: string; /** Its title. Null: the step itself asks the model. */ agent: string | null; /** The title of the step. */ step?: string | undefined; note: ContentNote; until?: Date | null; onWait?: HearsWaits },
): Promise<boolean> {
  const [what, reasons] = [counted(note, 'ask'), reasonsOf(note)]
  const requestKey = `${key}/content`
  const role = askedRole(note) ?? ASKED.role
  const now = ctx.now().getTime()
  const asked = await ctx.step(
    requestKey,
    async (): Promise<Json> => {
      const { questionId } = await questions.ask({
        scope,
        requestKey,
        ...(agent === null ? askedAbout('model_of_step', { step, what, reasons }) : askedAbout('model_of_agent', { agent, step, what, reasons })),
        form: {
          type: 'object',
          properties: { letThrough: { type: 'boolean', title: wordsOfField('model_of_step', 'letThrough').title } },
          required: ['letThrough'],
          additionalProperties: false,
        },
        people: {
          role,
          standInRole: role === ASKED.standInRole ? null : ASKED.standInRole,
          deadline: new Date(now + ASKED.hours * 3_600_000).toISOString(),
          end: new Date(now + 2 * ASKED.hours * 3_600_000).toISOString(),
          ours: true,
        },
      })
      return questionId
    },
    RECORD_OPTIONS,
  )
  await onWait?.('question', asked as string, 'open')
  const signal = await ctx.waitFor(questionSignal(asked as string), until ? { until } : {})
  await onWait?.('question', asked as string, 'over')
  if (signal.kind !== 'signal') return false
  const { state, answer } = signal.value as unknown as Pick<Question, 'state' | 'answer'>
  return state === 'answered' && (answer as { letThrough?: unknown } | null)?.letThrough === true
}
