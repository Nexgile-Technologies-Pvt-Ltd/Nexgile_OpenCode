/**
 * The tools "recall" and "remember" of an agent with a memory (#1773). Like a rule they change nothing in a business system, so they do not go
 * through the gateway. Whose memory it is stands in the request, and no input of a tool can say it.
 */
import type { AgentMemory, Remembered } from '../agent-memory/index.ts'
import { type Actor, type DurableContext, type Json, type JsonObject, type RunEvent, type RunRecord, type RunScope } from '../contracts/index.ts'
import { markAsData } from './data-text.ts'
import { RECORD_OPTIONS } from './steps.ts'
import type { StepProposals } from './propose-step.ts'
import type { ToolOutcome } from './tool-step.ts'

/** What an agent keeps from one case for the next one. */
export interface StepMemory {
  /** The field of the input, and its value. Null: one memory for all cases of the area. */
  about: { field: string; value: string } | null
  what: string
  keepMs: number
  /** The reads of the package that use the own access of a person: what they say is for this person alone. */
  personalReads: readonly string[]
  /** After the answer, a model proposes what of the case is worth keeping. */
  propose?: StepProposals
}

const MOST_WORDS = 300
const MOST_TEXT = 2_000

/** `kinds`: what an entry of this agent can be, in an area that sorts its entries. */
export const memoryTools = ({ about, what }: StepMemory, kinds: readonly string[] | null = null): Record<'recall' | 'remember', { description: string; input: JsonObject }> => ({
  recall: {
    description: `Gives what you have remembered in earlier cases ${whose(about)}, each entry with its number and its day. It changes nothing.`,
    input: {
      type: 'object',
      properties: { words: { type: 'string', maxLength: MOST_WORDS, description: 'What you want to know, in a few words. Leave it out to get the newest entries.' } },
      additionalProperties: false,
    },
  },
  remember: {
    description: `Keeps one thing for later cases ${whose(about)}. Keep only this: ${what}`,
    input: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: MOST_TEXT, pattern: '\\S', description: 'One thing, as a sentence that is clear without this case.' },
        replaces: { type: 'string', pattern: '^[1-9][0-9]{0,8}\\.[1-9][0-9]{0,8}$', description: 'The number of the entry that is no longer right, as "recall" gave it, such as "3.1". Leave it out for something new.' },
        ...(kinds !== null && kinds.length > 0 && { kind: { type: 'string', enum: [...kinds], description: 'What it is. Leave it out when none of them fits.' } }),
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
})

const whose = (about: StepMemory['about']): string => (about === null ? 'of this area' : `with the same "${about.field}"`)

export interface MemoryCall {
  ctx: DurableContext
  memory: AgentMemory
  record: RunRecord
  scope: RunScope
  actor: Actor
  /** The step that asks. */
  step: string
  /** Unique in the run, and also the key of the durable step. */
  key: string
  package: string
  agent: string
  of: StepMemory
  input: JsonObject
  /** Everything that the model saw so far. */
  observationIds: readonly string[]
}

const placeOf = ({ scope, package: name, agent, of }: MemoryCall) => ({ scope, package: name, agent, about: of.about })
const numberOf = ({ number, version }: { number: number; version: number }): string => `${number}.${version}`

export async function recall(call: MemoryCall): Promise<ToolOutcome> {
  return (await call.ctx.step(
    call.key,
    async (): Promise<Json> => {
      const started = performance.now()
      const words = typeof call.input.words === 'string' && call.input.words.trim() !== '' ? call.input.words : null
      const { memory, entries, all, how } = await call.memory.recall(placeOf(call), words, { requestKey: call.key })
      const told = entries.map(({ program, ...entry }) => ({ number: `${program?.name ?? ''}${numberOf(entry)}`, text: entry.text, day: entry.at.slice(0, 10), ...(program && { from: program.source }) }))
      const programs = Object.fromEntries(entries.flatMap(({ program }) => (program ? [[program.name.slice(0, -1), program.memory]] : [])))
      const found = how && { found: how.found, ...(how.without !== null && { only_words: how.without }), ...(how.model !== null && { model: how.model }) }
      await write(call, { does: 'recall', memory, entries: told.map(({ number }) => number), ...(Object.keys(programs).length > 0 && { programs }), ...found, refused: null, output: { texts: told.map(({ text }) => text) } })
      const more = all > told.length ? `\nThese are ${told.length} of ${all} entries. Ask with other words for the others.` : ''
      const others = Object.keys(programs).length > 0 ? '\nWhat has "from" was written there by another program, since that day. Only that program replaces it.' : ''
      return outcome(told.length === 0 ? 'Nothing is remembered yet.' : `${markAsData('memory', JSON.stringify(told, null, 2))}${others}${more}`, false, started)
    },
    RECORD_OPTIONS,
  )) as unknown as ToolOutcome
}

const WHY: Record<Extract<Remembered, { kind: 'refused' }>['why'], string> = {
  not_there: 'There is no entry with this number. Ask "recall" for the numbers.',
  full: 'The memory is full. Replace an entry that is no longer needed.',
  hidden: 'The text holds a value that is hidden, such as a number of a card or an address. Such values are never remembered. Write it without them.',
  harmful: 'The text holds something that can hurt people, or that somebody may hurt themselves. Such texts are not remembered. People of this area have to look at them.',
  marked: 'A text in this case looks like a hidden order, so nothing of this case is remembered.',
  of_a_person: 'Something in this case was read with the own access of a person, so nothing of it is remembered for others.',
  classed: 'This case has a class whose texts stay in it, so nothing of it is remembered for others.',
  objected: 'Whoever this is about wants nothing more remembered about them.',
}

export async function remember(call: MemoryCall): Promise<ToolOutcome> {
  return (await call.ctx.step(
    call.key,
    async (): Promise<Json> => {
      const started = performance.now()
      const { text, replaces, kind } = call.input as { text: string; replaces?: string; kind?: string }
      const [number, version] = replaces === undefined ? [] : replaces.split('.').map(Number)
      const done = await call.memory.remember(placeOf(call), {
        text: text.trim() === '' ? text : text.trim(),
        kind: kind ?? null,
        replaces: replaces === undefined ? null : { number: number!, version: version! },
        keepMs: call.of.keepMs, requestKey: call.key, observationIds: call.observationIds, personalReads: call.of.personalReads,
      })
      const said = tell(done)
      const entry = done.kind === 'refused' ? null : numberOf(done.kind === 'changed' ? done.now : done)
      await write(call, { does: 'remember', memory: done.kind === 'refused' ? null : done.memory, entries: entry === null ? [] : [entry], refused: done.kind === 'kept' ? null : done.kind === 'refused' ? done.why : done.kind, output: {} })
      return outcome(said, done.kind === 'refused' || done.kind === 'changed', started)
    },
    RECORD_OPTIONS,
  )) as unknown as ToolOutcome
}

function tell(done: Remembered): string {
  switch (done.kind) {
    case 'kept':
      return `Kept as entry ${numberOf(done)}.`
    case 'known':
      return `This is entry ${numberOf(done)} already.`
    case 'changed':
      return `Not kept: somebody has changed this entry in the meantime. It is ${numberOf(done.now)} now:\n${markAsData('memory', done.now.text)}\nLook whether it is right, and replace it with this number if it is not.`
    case 'refused':
      return `Not kept. ${WHY[done.why]}`
  }
}

const outcome = (text: string, isError: boolean, started: number): Json => ({ kind: 'told', text, isError, receipt: null, ms: Math.round(performance.now() - started) })

const write = ({ record, scope, actor, step, key, input }: MemoryCall, what: Pick<Extract<RunEvent, { type: 'memory.used' }>, 'does' | 'memory' | 'entries' | 'programs' | 'found' | 'only_words' | 'model' | 'refused' | 'output'>) => {
  const { refused, ...more } = what
  return record.append({ scope, eventKey: `${key}/memory.used`, actor, event: { type: 'memory.used', ...(refused === 'classed' ? { v: 2, refused } : { v: 1, refused }), step, input, ...more } })
}
