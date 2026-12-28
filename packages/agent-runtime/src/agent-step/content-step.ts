/**
 * What goes to a model is looked at first (SHP-3): the instructions, the tools and every message, by the rules of the area.
 * What the area hides gives way to a sign, and the gateway puts the true value back into the input of an action. The step
 * itself keeps its messages as they are; only the model gets the others.
 */

import { createHash } from 'node:crypto'
import {
  type Actor,
  type ContentAnswer,
  type ContentChecks,
  type ContentAllowed,
  type ContentAbout,
  type ContentRequest,
  type ContentShape,
  type DurableContext,
  type Json,
  type JsonObject,
  type ModelMessage,
  type ModelRequest,
  type Question,
  type Questions,
  questionSignal,
  type RunRecord,
  type RunScope,
} from '../contracts/index.ts'
import { HARM_WORDS } from '../content-checks/harm/held.ts'
import { type ContentNote, noteEvent, saysSomething } from '../content-checks/note.ts'
import type { ShownFile } from './pictures.ts'
import { RECORD_OPTIONS, TOOL_OPTIONS } from './steps.ts'
import type { HearsWaits } from './tool-step.ts'

export interface CheckedRequest {
  request: ModelRequest
  note: ContentNote
  /** Which pages of files it holds as pictures, and the most tokens that one of them counts. */
  shown?: ShownFile[]
  pictureTokens?: number
}

/** Who is asked when the area wants a person to decide, and how long each of them has. */
const ASKED = { role: 'approver', standInRole: 'administrator', hours: 24 }

const WORDS: Readonly<Record<ContentShape, readonly [one: string, several: string]>> = {
  card: ['card number', 'card numbers'],
  iban: ['IBAN', 'IBANs'],
  us_ssn: ['social security number', 'social security numbers'],
  email: ['email address', 'email addresses'],
  phone: ['phone number', 'phone numbers'],
  secret: ['key or password', 'keys or passwords'],
  name: ['name of a person', 'names of people'],
  address: ['postal address', 'postal addresses'],
  birth_date: ['date of birth', 'dates of birth'],
  user_name: ['user name', 'user names'],
  tax_id: ['tax number', 'tax numbers'],
  national_id: ['identity or social insurance number', 'identity or social insurance numbers'],
  health_id: ['health insurance number', 'health insurance numbers'],
  passport: ['passport number', 'passport numbers'],
  driving_licence: ['driving licence number', 'driving licence numbers'],
  number_plate: ['number plate', 'number plates'],
  bank_code: ['bank code', 'bank codes'],
  ip_address: ['IP address', 'IP addresses'],
  mac_address: ['MAC address', 'MAC addresses'],
  location: ['place on the map', 'places on the map'],
}


/** The request as the model may get it. The ids, the names of the tools and what the vendor wants back unchanged stay. */
export async function checkForModel(
  checks: ContentChecks,
  scope: RunScope,
  request: ModelRequest,
  allowed: readonly ContentAllowed[],
  signal: AbortSignal,
  about?: ContentAbout,
): Promise<CheckedRequest> {
  const texts = request.messages.map(({ text }) => withoutDigits(text))
  const { value, ...note } = await checks.check(
    {
      areaId: scope.areaId,
      caseId: scope.caseId,
      place: 'to_model',
      value: {
        instructions: request.instructions,
        tools: request.tools.map(({ description, input }) => ({ description, input })),
        messages: request.messages.map((message, index): JsonObject => ({
          text: texts[index]!,
          ...(message.role === 'assistant' && { inputs: message.toolCalls.map((call) => call.input) }),
        })),
      },
      allowed,
      ...(request.labels && { modelLabels: request.labels }),
      // what the package says to its model, such as "answer kindly to threats", hurts nobody
      notForHarm: ['instructions', 'tools'],
      about,
    },
    signal,
  )
  const checked = value as {
    instructions: string
    tools: Array<{ description: string; input: JsonObject }>
    messages: Array<{ text: string; inputs?: JsonObject[] }>
  }
  return {
    request: {
      ...request,
      instructions: checked.instructions,
      tools: request.tools.map((tool, index) => ({ ...tool, ...checked.tools[index]! })),
      messages: request.messages.map((message, index) => asChecked(message, texts[index]!, checked.messages[index]!)),
    },
    note,
  }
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
  if (holds !== '') return `The ${what} holds what the area does not let out: ${holds}.`
  return `The ${what} could not be checked, and the area lets nothing out without that.`
}

/** Why what comes in does not get in: for the person who sent it. */
export function whyInputHeld(note: ContentNote): string {
  if (note.refusedBy) return `is not let in by the check "${note.refusedBy.name}": ${note.refusedBy.reason}`
  const what = counted(note, 'refuse')
  return `has something in it that the rules of the area do not let in${what === '' ? '' : `: ${what}`}.`
}

export function kindsWith(note: ContentNote, rule: 'ask' | 'refuse'): ContentAllowed[] {
  const kinds = note.found.filter((finding) => finding.rule === rule).map(({ kind, by }): ContentAllowed => (kind === 'own' ? `own:${by!}` : kind))
  return [
    ...kinds,
    ...(note.harms ?? []).filter((finding) => finding.rule === rule).map(({ harm }): ContentAllowed => `harm:${harm}`),
    ...(note.checks ?? []).filter(({ says }) => says === rule).map(({ check }): ContentAllowed => `check:${check}`),
  ]
}

/** "2 card numbers, 1 × "Customer number", 1 sentence with threats (high)", never the values themselves. */
export function counted(note: ContentNote, rule: 'ask' | 'refuse'): string {
  const values = note.found.filter((finding) => finding.rule === rule).map(({ kind, by, count }) => (kind === 'own' ? `${count} × "${by}"` : `${count} ${WORDS[kind][count === 1 ? 0 : 1]}`))
  const harms = (note.harms ?? []).filter((finding) => finding.rule === rule).map(({ harm, level, count }) => `${count} ${count === 1 ? 'sentence' : 'sentences'} with ${HARM_WORDS[harm]} (${level})`)
  const checks = (note.checks ?? []).filter(({ says }) => says === rule).map(({ check, isAway }) => (isAway ? `something that the check "${check}" could not look at` : `something about which the check "${check}" asks`))
  return [...values, ...harms, ...checks].join(', ')
}

/** ` "Export control" says: It goes to Norway.`, for the person who decides. */
export const reasonsOf = (note: Pick<ContentNote, 'checks'>): string => (note.checks ?? []).flatMap(({ check, says, reason }) => (says === 'ask' && reason !== null ? [` "${check}" says: ${reason}`] : [])).join('')

/** An answer as it may get out. `why` not null: it does not, and that says why. */
export interface CheckedAnswer {
  output: Json
  why: string | null
}
/** Whether the rules look at the answers of models that no person reads at this moment. */
export const looksAtAnswers = async ({ content }: { content: ContentChecks }, { areaId, caseId }: RunScope, about: ContentAbout): Promise<boolean> =>
  content.looksAtAnswers !== undefined && (await content.looksAtAnswers({ areaId, caseId, about }))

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
  { scope, key, agentId, note, until, onWait }: { scope: RunScope; key: string; /** Null: the step itself asks the model. */ agentId: string | null; note: ContentNote; until?: Date | null; onWait?: HearsWaits },
): Promise<boolean> {
  const what = counted(note, 'ask')
  const requestKey = `${key}/content`
  const now = ctx.now().getTime()
  const asked = await ctx.step(
    requestKey,
    async (): Promise<Json> => {
      const { questionId } = await questions.ask({
        scope,
        requestKey,
        title: agentId === null ? `May the step "${stepOf(key)}" give a model ${what}?` : `May the agent "${agentId}" give its model ${what}?`,
        text:
          `The step "${agentId === null ? stepOf(key) : key}" is about to send texts to a model, and the area wants a person to decide about ${what} in them. ` +
          'With a yes, all of this goes to the model until the step ends. With a no, the step ends.' + reasonsOf(note),
        form: {
          type: 'object',
          properties: { letThrough: { type: 'boolean' } },
          required: ['letThrough'],
          additionalProperties: false,
        },
        people: {
          role: ASKED.role,
          standInRole: ASKED.standInRole,
          deadline: new Date(now + ASKED.hours * 3_600_000).toISOString(),
          end: new Date(now + 2 * ASKED.hours * 3_600_000).toISOString(),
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
