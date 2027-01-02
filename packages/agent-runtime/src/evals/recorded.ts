/**
 * A test that holds what the business systems answered in a real case (QUA-3, docs/agents/tests.md#from-a-real-case). No system is reached: each
 * read and each action of the package leads here, through the same gateway as always, and gets the answer that stands in the test.
 *
 * What a run asks can be another thing than what was asked in the real case, because the release is another one. So an answer is looked for by
 * what was asked and by when, and what nobody recorded is said in the result of the test.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { example } from '@nexgile/agent-spec/make-tests'
import { madeUpRows } from '@nexgile/agent-spec/own-tables'
import { type Action, type AgentPackage, answeringConnectionsOf, type DataSchema, durationMs, fitAnswer, HELD_KINDS, type ObjectData, type PackageTest, type Read, type Recorded, sentData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, ToolOutcome } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { NO_ANSWER_THERE } from './no-answer.ts'
import { asksTables } from './rows.ts'

/** The kind of connection that stands in place of each of them: the simplest one, because no call is ever sent. */
export const RECORDED_AS = 'http' as const

/**
 * The connections of a package whose systems this test answers for: all of them when it holds recorded answers. A database for whose tables it has rows of
 * its own (`rows.ts`) is there for nothing else either.
 */
export function recordedConnections(pkg: AgentPackage, test: Pick<PackageTest, 'recorded' | 'start'>): string[] {
  const made = madeUpRows(pkg, test)
  return Object.entries(pkg.connections?.connections ?? {}).flatMap(([name, { kind }]) => (!HELD_KINDS.has(kind) && (test.recorded || made.has(name)) ? [name] : []))
}

/** The field of an `operation` that names the tool whose answer is wanted. */
const TOOL = 'recorded_tool'
/** The end of the name of the read that says of each action that it happened. */
const DONE = '-is-recorded'
const LONGEST_ID = 64

/**
 * The package as such a test runs it. Every connection to a system leads to one simple kind of system, and every call says which read or
 * action it is. An action that the test lets happen has happened: there is no system that could show something else.
 */
export function withRecordedSystems(pkg: AgentPackage, test: Pick<PackageTest, 'recorded' | 'start'>): AgentPackage {
  const here = new Set(recordedConnections(pkg, test))
  if (here.size === 0) return pkg
  const connections = Object.fromEntries(Object.entries(pkg.connections?.connections ?? {}).map(([name, one]) => [name, here.has(name) ? { ...one, kind: RECORDED_AS, app: undefined } : one]))
  const named = <T extends Read | Action>(kind: 'read' | 'action', one: T): T => ({ ...one, call: { ...one.call, [TOOL]: `${kind}:${one.id}` } })
  // a question over several sources has one answer, and the test has recorded it whole
  const reads: Record<string, Read> = Object.fromEntries(Object.entries(pkg.reads).map(([id, one]) => [id, answeringConnectionsOf(one).some((name) => here.has(name)) ? named('read', one) : one]))
  const actions: Record<string, Action> = {}
  for (const [id, one] of Object.entries(pkg.actions)) {
    if (!here.has(one.connection)) {
      actions[id] = one
      continue
    }
    let done = `${id.slice(0, LONGEST_ID - DONE.length)}${DONE}`
    while (Object.hasOwn(reads, done)) done = `x${done}`.slice(0, LONGEST_ID)
    // it is as approved and as valid as the read that shows the action, so nothing else about the action changes
    reads[done] = { ...pkg.reads[one.check.read]!, id: done, connection: one.connection, use: undefined, call: { [TOOL]: 'done' } as unknown as Read['call'], input: { type: 'object', properties: {} }, output: { type: 'object', properties: { is_done: { type: 'boolean' } }, required: ['is_done'] } }
    actions[id] = named('action', { ...one, check: { read: done, expect: '${output.is_done}' } })
  }
  return { ...pkg, reads, actions, ...(pkg.connections && { connections: { ...pkg.connections, connections } }) }
}

interface Entry {
  one: Recorded
  /** Compared with what is asked, by the names of the fields. */
  with: ReadonlyMap<string, string>
  afterMs: number
  /** The actions of the same system that were done before it, each as often as it was done. */
  before: ReadonlyMap<string, number>
  /** The same for all answers of one moment. */
  moment: string
}

type Kind = 'read' | 'action' | 'function'
export type FunctionAnswer = { kind: 'done'; output: Json } | { kind: 'failed'; code: string; message: string }

const NOTHING_HERE = { code: 'not_recorded', message: NO_ANSWER_THERE } as const
const LONGEST_NOTE = 200

/** The answers of one test, while it runs. */
export class RecordedSystems {
  private readonly entries = new Map<string, Entry[]>()
  private readonly done = new Map<string, number>()
  /** How often the same was asked in one moment. */
  private readonly turns = new Map<string, number>()
  private readonly said = new Set<string>()
  private readonly answersFor: ReadonlySet<string>
  /** The connections whose tables hold rows of the test. */
  private readonly hasRows: ReadonlySet<string>
  private startedAt: number | null = null
  /** Whether the test answers for every system. Else only for the databases of whose tables it makes up the rows. */
  readonly isForAll: boolean

  constructor(
    private readonly pkg: AgentPackage,
    test: Pick<PackageTest, 'recorded' | 'start'>,
    private readonly now: () => Date,
  ) {
    const { recorded = [] } = test
    this.isForAll = test.recorded !== undefined
    this.answersFor = new Set(recordedConnections(pkg, test))
    this.hasRows = new Set(madeUpRows(pkg, test).keys())
    /** By the names of the systems. */
    const done = new Map<string, ReadonlyMap<string, number>>()
    for (const one of recorded) {
      const [kind, id] = askedIn(one)
      const tool = kind === 'read' ? pkg.reads[id] : kind === 'action' ? pkg.actions[id] : undefined
      const system = tool?.connection ?? ''
      const before = done.get(system) ?? new Map<string, number>()
      const afterMs = one.after === undefined ? 0 : durationMs(one.after)!
      const key = `${kind}:${id}`
      const entry = { one, with: new Map(Object.entries(one.with ?? {}).map(([name, value]) => [name, comparable(tool?.input, name, value as Json)])), afterMs, before, moment: canonicalJson([afterMs, ...[...before].map(([action, times]) => `${action} ${times}`).sort()]) }
      this.entries.set(key, [...(this.entries.get(key) ?? []), entry])
      if (kind === 'action' && !one.refused) done.set(system, new Map(before).set(id, (before.get(id) ?? 0) + 1))
    }
  }

  /** What nobody recorded, for the result of the test. */
  get notes(): string[] {
    return [...this.said]
  }

  /** From now on the time counts. */
  begin(): void {
    this.startedAt = this.now().getTime()
  }

  /** Whether this is a call of a test with recorded answers. */
  static isOne(operation: JsonObject): boolean {
    return Object.hasOwn(operation, TOOL)
  }

  /** The answer to a call of the gateway. */
  call(operation: JsonObject, input: JsonObject): ToolOutcome {
    const tool = String(operation[TOOL])
    const answer = (output: Json): ToolOutcome => ({ kind: 'done', output, at: this.now().toISOString(), version: null, more: false, notes: [] })
    if (tool === 'done') return answer({ is_done: true })
    const [kind, id] = [tool.slice(0, tool.indexOf(':')), tool.slice(tool.indexOf(':') + 1)] as [Kind, string]
    return kind === 'read' ? this.read(id, input, answer) : this.act(id, input, answer)
  }

  /** What a read shows to the test itself. Null: its documents or its rows stand in the test, and are asked. */
  look(id: string, input: JsonObject): Extract<ToolOutcome, { kind: 'done' | 'refused' }> | null {
    const read = this.pkg.reads[id]!
    const asked = answeringConnectionsOf(read)
    if (!asked.some((name) => this.answersFor.has(name)) || (asksTables(read) && asked.some((name) => this.hasRows.has(name)))) return null
    const sent = sentData(read.input, input)
    const seen = this.call({ [TOOL]: `read:${id}` }, (sent.ok ? sent.value : input) as JsonObject) as Extract<ToolOutcome, { kind: 'done' | 'refused' }>
    if (seen.kind !== 'done') return seen
    const fits = fitAnswer(read.output, seen.output)
    return fits.ok ? { ...seen, output: fits.value } : seen
  }

  /** The answer of a function that a step calls. */
  function(name: string, input: JsonObject): FunctionAnswer {
    const one = this.find('function', name, input)
    if (!one) {
      this.missing('function', name, input)
      return { kind: 'failed', ...NOTHING_HERE }
    }
    return one.refused ? { kind: 'failed', ...one.refused } : { kind: 'done', output: one.gave as Json }
  }

  private read(id: string, input: JsonObject, answer: (output: Json) => ToolOutcome): ToolOutcome {
    const one = this.find('read', id, input)
    if (one) return one.refused ? { kind: 'refused', ...one.refused } : answer(one.gave as Json)
    this.missing('read', id, input)
    return { kind: 'refused', ...NOTHING_HERE }
  }

  private act(id: string, input: JsonObject, answer: (output: Json) => ToolOutcome): ToolOutcome {
    const one = this.find('action', id, input)
    if (one?.refused) return { kind: 'refused', ...one.refused }
    this.done.set(id, (this.done.get(id) ?? 0) + 1)
    if (one) return answer((one.gave as Json | undefined) ?? null)
    // the same action with another input is another decision of the release that is tested: what it gives back looks as it did
    const other = (this.entries.get(`action:${id}`) ?? []).find((entry) => !entry.one.refused)
    const { output } = this.pkg.actions[id] ?? {}
    if (other) return answer(likeBefore(other.one, input))
    this.say(`The action "${id}" was done with ${short(input)}, and nothing is recorded of it. What it gave back is made up.`)
    return answer(output ? example(output, this.now().toISOString()) : null)
  }

  private missing(kind: 'read' | 'function', id: string, input: JsonObject): void {
    this.say(`The ${kind} "${id}" was asked with ${short(input)}, and no answer to it is recorded. Add it to "recorded", or leave out what does not matter in "with" of an answer that is there.`)
  }

  private say(note: string): void {
    this.said.add(note)
  }

  /** Null: nothing is recorded for this. */
  private find(kind: Kind, id: string, input: JsonObject): Recorded | null {
    const asked = (this.entries.get(`${kind}:${id}`) ?? []).filter((entry) => [...entry.with].every(([name, value]) => canonicalJson(input[name] ?? null) === value))
    // the one that says most about what was asked
    const most = Math.max(...asked.map((entry) => entry.with.size))
    const fitting = asked.filter((entry) => entry.with.size === most)
    if (fitting.length === 0) return null
    const waited = this.startedAt === null ? 0 : this.now().getTime() - this.startedAt
    const reached = fitting.filter((entry) => entry.afterMs <= waited && [...entry.before].every(([action, times]) => (this.done.get(action) ?? 0) >= times))
    // when the release does in another order what was done then, the first answer is the nearest one
    const moment = (reached.at(-1) ?? fitting[0]!).moment
    const now = fitting.filter((entry) => entry.moment === moment)
    // whoever asks the same again and again saw it change
    const turn = canonicalJson([kind, id, moment, [...now[0]!.with].sort()])
    const nth = this.turns.get(turn) ?? 0
    this.turns.set(turn, nth + 1)
    return now[Math.min(nth, now.length - 1)]!.one
  }
}

const askedIn = ({ read, action, function: name }: Recorded): [Kind, string] => (read !== undefined ? ['read', read] : action !== undefined ? ['action', action] : ['function', name!])

/** A value as the system gets it: an amount can go out as a number. */
function comparable(input: ObjectData | undefined, name: string, value: Json): string {
  const schema: DataSchema | undefined = input && Object.hasOwn(input.properties, name) ? input.properties[name] : undefined
  const sent = schema && sentData(schema, value)
  return canonicalJson(sent?.ok ? sent.value : value)
}

/** What the action gave then, with the values of now where it only said again what it had been given. */
function likeBefore({ with: asked = {}, gave = null }: Recorded, input: JsonObject): Json {
  if (gave === null || typeof gave !== 'object' || Array.isArray(gave)) return gave as Json
  return Object.fromEntries(Object.entries(gave as JsonObject).map(([name, value]) => [name, Object.hasOwn(asked, name) && Object.hasOwn(input, name) && canonicalJson(asked[name] as Json) === canonicalJson(value) ? input[name]! : value]))
}

const short = (input: JsonObject): string => {
  const text = JSON.stringify(input)
  return text.length > LONGEST_NOTE ? `${startOf(text, LONGEST_NOTE)}…` : text
}
