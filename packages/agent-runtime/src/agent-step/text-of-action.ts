/**
 * The text that an agent writes into an action, such as a mail to a customer: "I have refunded you EUR 200" (docs/agents/sources-of-answers.md#in-the-text-of-an-action).
 * It goes out with the action, long before the answer of the agent is looked at, and nobody can take it back. So it is held against what was done before the
 * action is. When nothing shows what it says, nothing happens at first: the agent hears what is wrong and can do it now or say it differently. That costs
 * nobody anything, so it is the same for each `below`. Of a second text that is wrong too, a person decides, or it goes out and the record says so.
 */
import { claimsOf, textsIn } from '@nexgile/agent-spec/claims'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { type Json, type JsonObject, recordedProblem, type Refusal, type RunEvent } from '../contracts/index.ts'
import type { AskModel, Deed } from '../claims/index.ts'
import { inputInShort } from './older-messages.ts'
import type { ReadThing } from './read-here.ts'
import { askAboutSentences, isEnoughOf, linesOfThem, type LookedAt, lookAtSentences, recordSentences, saysAsMuch, type SentencesOf, type StepSources, takeOut, withoutSource } from './sentences-step.ts'
import type { ToolOutcome } from './tool-step.ts'

/** So often the agent hears of it for one tool in one step, before somebody else decides. */
const MOST_HEARD = 1

export interface TextOfAction extends Omit<SentencesOf, 'action' | 'below'> {
  sources: StepSources
  questions: Parameters<typeof askAboutSentences>[0]['questions']
  /** The title of the agent. */
  agent: string
  agentId: string
  forPerson: string | null
  until: Date | null
  things: readonly ReadThing[]
  /** What was done before, and what comes after this step. */
  done: readonly Deed[]
  /** By the name of the tool. */
  heard: Map<string, number>
  /** Asks the model once, by a key that is the same after a restart. */
  ask: (key: string, question: Parameters<AskModel>[1]) => ReturnType<AskModel>
  /** Nobody waits for this action any more. */
  isOver: () => boolean
  write: (key: string, events: RunEvent[]) => Promise<void>
}

export interface ActionWithText {
  key: string
  tool: { id: string; name: string; title: string; input: JsonObject }
  input: JsonObject
  /** Whether this is an input that the tool takes. */
  fits: (input: JsonObject) => boolean
  onWait?: Parameters<typeof askAboutSentences>[0]['onWait']
}

/** What the action is done with, or what the agent hears in its place. `note`: what it has to know behind the answer of the system. */
export type TextHeld = { input: JsonObject; note?: string } | { outcome: Extract<ToolOutcome, { kind: 'told' }> }

export async function holdTextOfAction(step: TextOfAction, { key, tool, input, fits, onWait }: ActionWithText): Promise<TextHeld> {
  const { sources: { below }, things, done, heard } = step
  const schema = withWords(textsOf(tool.input), input)
  const texts = textsIn(input, schema)
  if (!texts.some(({ text }) => claimsOf(text).some((one) => !one.isCourtesy && canSayIt(one.text)))) return { input }
  const itself: Deed = { title: tool.title, tool: `action:${tool.id}`, receipt: null, when: 'now', state: 'with_it', with: inputInShort(without(input, new Set(texts.map(({ field }) => field)))) || null, said: null }
  const looked = await lookAtSentences(step.ctx, {
    output: input, schema, things, done: [...done, itself], sources: { least: '1', deeds: 'only' }, answer: 1,
    askFor: (which) => (nth, question) => step.ask(`${key}/sentences-1/${which}-${nth}`, question),
  })
  if (step.isOver()) return { outcome: told('The step is over. Nothing happened.') }
  const of: SentencesOf = { ...step, below, action: { id: tool.id, title: tool.title, requestKey: key } }
  const refuse = async (became: 'again' | 'stopped', text: string, person: string | null = null): Promise<TextHeld> => {
    await recordSentences(of, looked, became, person)
    await step.write(`${key}/not-true`, refusal(step, key, tool.id, input))
    return { outcome: told('Refused (not_true). Nothing happened.', ` ${text}`) }
  }
  const goesOut = async (became: 'enough' | 'said' | 'let_go', person: string | null = null): Promise<TextHeld> => {
    // of a text that says nothing of the kind, there is nothing to tell
    if (became !== 'enough' || (looked.share.deeds?.said ?? 0) > 0) await recordSentences(of, looked, became, person)
    return { input }
  }
  if (isEnoughOf(looked.share)) return goesOut('enough')
  // without an answer of the model, nobody knows what to write anew
  if (looked.without === null && (heard.get(tool.name) ?? 0) < MOST_HEARD) {
    heard.set(tool.name, (heard.get(tool.name) ?? 0) + 1)
    return refuse('again', tellAgain(looked))
  }
  if (below === 'say_so') return goesOut('said')

  await recordSentences(of, looked, 'asks')
  const all = takeOut(input, schema, looked, withoutSource(looked)).output as JsonObject
  const mayGoWithout = saysAsMuch(looked.output.texts, all, schema) && fits(all)
  const { said, out, person } = await askAboutSentences({ ...of, questions: step.questions, agent: step.agent, until: step.until, ...(onWait && { onWait }) }, looked, mayGoWithout ? all : null)
  if (said === 'go') return goesOut('let_go', person)
  const taken = said === 'without' ? takeOut(input, schema, looked, out) : null
  // some of them can be what the tool needs, although it takes the text without all of them
  if (taken && fits(taken.output as JsonObject)) {
    await recordSentences(of, taken.looked, 'taken_out', person)
    return { input: taken.output as JsonObject, note: `\nA person has read the text first, and has taken these sentences out of it, because nothing shows that they are true:\n${linesOfThem(looked, out)}\nSo nobody was told this.` }
  }
  return refuse('stopped', SAYS_NO[said === 'without' ? 'stop' : said](linesOfThem(looked, withoutSource(looked))), person)
}

const ITS_TEXT = 'The text of this action says that something was done, or that somebody is going to do it, and nothing that was done shows it:'
const SAYS_NO = {
  stop: (lines: string) => `${ITS_TEXT}\n${lines}\nA person has read it and has said no. Do not send it again, also not in other words. Say in your answer that it was not done.`,
  nobody: (lines: string) => `${ITS_TEXT}\n${lines}\nA person was asked whether it may go out, and nobody has decided in time. Say in your answer that it was not done.`,
  overdue: (lines: string) => `${ITS_TEXT}\n${lines}\nThe time of the run was over before a person decided.`,
}

const tellAgain = (looked: LookedAt): string =>
  `${ITS_TEXT}\n${linesOfThem(looked, withoutSource(looked))}\nWhen one of your tools does it, and the rules that you have allow it in this case, do that first, and write the text when it is done. Otherwise write what is really so: what was not done, and who can do it. Promise nothing in the name of others. Then call this tool again.`

/** The sentences that it quotes are the agent's own, and no source for the next text. */
export const told = (text: string, aside?: string): Extract<ToolOutcome, { kind: 'told' }> => ({ kind: 'told', text, ...(aside !== undefined && { aside }), isError: true, receipt: null, ms: 0 })

/** The call never got to the gateway, which writes these two otherwise. */
export const refusal = ({ step, agentId, forPerson }: Pick<TextOfAction, 'step' | 'agentId' | 'forPerson'>, requestKey: string, id: string, input: JsonObject, why: { code: Refusal; message: string } = NOT_TRUE): RunEvent[] => [
  { type: 'action.asked', v: 1, requestKey, step, tool: { kind: 'action', id }, agentId, forPerson, input, undoes: null },
  { type: 'action.refused', v: 2, requestKey, problem: recordedProblem(why), allowedBy: [] },
]
const NOT_TRUE: { code: Refusal; message: string } = { code: 'not_true', message: 'The text of the action says that something was done or will be done, and nothing shows it.' }

/** Languages that write without spaces say a whole sentence in six signs. */
const isInSigns = (text: string): boolean => (text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}]/gu)?.length ?? 0) >= 6
/** "Lamp broken" is a reason. Alone it is worth no question, and beside a letter it is its subject. */
const canSayIt = (text: string): boolean => text.trim().split(/\s+/u).length >= 3 || isInSigns(text)

/**
 * Where the input can have words of the agent, from its JSON Schema, which can be the one of a system. A choice, a day and an address are none. What the
 * schema says in a way that is not known here counts as text: to look at too much costs a question, and to miss a letter costs more.
 */
function textsOf(schema: unknown): DataSchema | undefined {
  if (typeof schema !== 'object' || schema === null) return undefined
  const { type, properties, items, enum: choices, const: only, format } = schema as { type?: unknown; properties?: Record<string, unknown>; items?: unknown; enum?: unknown; const?: unknown; format?: unknown }
  const is = (name: string): boolean => type === name || (Array.isArray(type) && type.includes(name))
  if (choices !== undefined || only !== undefined || (typeof format === 'string' && is('string'))) return NO_TEXT
  if (properties && (type === undefined || is('object'))) return { type: 'object', properties: Object.fromEntries(Object.entries(properties).map(([name, one]) => [name, textsOf(one)])) } as unknown as DataSchema
  if (is('array')) return { type: 'array', items: textsOf(items) } as unknown as DataSchema
  return undefined
}

/** One word is the number of an order or a kind, and nobody reads it as a text. */
function withWords(schema: DataSchema | undefined, value: Json): DataSchema | undefined {
  if (typeof value === 'string') return /\s/u.test(value.trim()) || isInSigns(value) ? schema : NO_TEXT
  if (Array.isArray(value)) return value.some((one) => textsIn(one, schema?.type === 'array' ? schema.items : undefined).some(({ text }) => /\s/u.test(text.trim()) || isInSigns(text))) ? schema : NO_TEXT
  if (value === null || typeof value !== 'object') return schema
  const of = schema?.type === 'object' ? schema.properties : {}
  return { type: 'object', properties: Object.fromEntries(Object.entries(value).map(([name, one]) => [name, withWords(of[name], one as Json)])) } as unknown as DataSchema
}
const NO_TEXT = { type: 'string', enum: ['-'] } as DataSchema

/** The input without these texts, by their fields: the action itself shows nothing of what its own text says. */
function without(value: Json, fields: ReadonlySet<string>, way: readonly string[] = []): Json {
  if (typeof value === 'string') return fields.has(way.join('.')) ? '' : value
  if (Array.isArray(value)) return value.map((one, at) => without(one, fields, [...way, String(at + 1)]))
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, without(one as Json, fields, [...way, name])]))
  return value
}
