/**
 * The example package `credit` with a made-up business system: the agent `lead` asks `payments`, `orders` and `letters`, which only read, and
 * then lets the `clerk` write a note. Each test changes what it wants to break.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, KeptEvent, ModelRequest, RunEvent } from '../../contracts/index.ts'
import type { Reply, ScriptedAnswer } from '../../testing/index.ts'
import { known, type MadeUpAction, type MadeUpRead, ScriptedModel, type ScriptedModelOptions } from '../../testing/index.ts'

const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/credit')

/** `change` gets each file of the package with its path, and gives its new text. */
export function creditPackage(change: (path: string, text: string) => string = (_path, text) => text, more: Record<string, string> = {}): AgentPackage {
  const paths = readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(FOLDER, path)).isFile())
  const texts = [...paths.map((path) => [path.replaceAll('\\', '/'), readFileSync(join(FOLDER, path), 'utf8')] as const).map(([path, text]) => [path, change(path, text)] as const), ...Object.entries(more)]
  const read = readPackage(new Map(texts.map(([path, text]) => [path, new TextEncoder().encode(text)])))
  if (!read.ok) throw new Error(read.problems.map(({ file, line, message }) => `${file}:${line} ${message}`).join('\n'))
  return read.package.model
}

/** Replaces text in one file, and fails when it is not there. */
export const inFile = (file: string, from: string, to: string) => (path: string, text: string): string => {
  if (path !== file) return text
  if (!text.includes(from)) throw new Error(`${file} does not have ${JSON.stringify(from)}`)
  return text.replaceAll(from, to)
}
export const allOf = (...changes: Array<ReturnType<typeof inFile>>) => (path: string, text: string): string => changes.reduce((now, change) => change(path, now), text)

export const CUSTOMER = { customerId: 'C-1' }
export const INPUT = { requestId: 'L-1', customerId: 'C-1', limit: '800.00' }

/** What the business system holds, and what was written into it. */
export class MadeUpShop {
  note = ''
  readonly notes: string[] = []
  /** At this moment, how many reads are at work, and the most there ever were. */
  atOnce = 0
  mostAtOnce = 0

  /** Before a read answers. */
  constructor(private readonly before: (read: string) => Promise<void> = async () => {}) {}

  private read(id: string, answer: () => Json): MadeUpRead {
    return {
      run: async () => {
        this.mostAtOnce = Math.max(this.mostAtOnce, ++this.atOnce)
        try {
          await this.before(id)
          return answer()
        } finally {
          this.atOnce--
        }
      },
    }
  }

  readonly reads: Record<string, MadeUpRead> = {
    'find-payments': this.read('find-payments', () => [{ number: 'P-1', late: false }]),
    'find-orders': this.read('find-orders', () => [{ number: 'O-1', state: 'open' }]),
    'find-letters': this.read('find-letters', () => [{ number: 'B-1', text: 'Thank you.' }]),
    'get-customer': this.read('get-customer', () => ({ ...CUSTOMER, name: 'Ada Lind', note: this.note })),
  }
  readonly actions: Record<string, MadeUpAction> = {
    'write-note': {
      key: ['customerId'],
      run: ({ note }) => {
        this.note = note as string
        this.notes.push(this.note)
        return { ...CUSTOMER, note: this.note }
      },
    },
  }
}

export type Scripts = Record<string, Reply>
/** One call of a tool, by its name. */
export const asks = (...calls: Array<[name: string, input: JsonObject]>): ScriptedAnswer => ({ calls: calls.map(([name, input]) => ({ name, input })) })
export const says = (answer: Json): ScriptedAnswer => JSON.stringify(answer)
export const inOrder = (...answers: Array<ScriptedAnswer | Reply>): Reply => (request, place, signal) => {
  const next = answers[place]
  if (next === undefined) throw new Error(`Nobody wrote answer ${place + 1}`)
  return typeof next === 'function' ? next(request, place, signal) : next
}

/** The input that a helper was given, as its model reads it. */
export const givenTo = ({ messages }: ModelRequest): JsonObject => JSON.parse(/\{[^]*\}/.exec((messages[0] as { text: string }).text)![0]) as JsonObject

export const TEXT = 'Paid in time, one open order, no complaint.'
/** What each agent says when all goes well. */
export const GOOD: Scripts = {
  lead: inOrder(asks(['payments', CUSTOMER], ['orders', CUSTOMER], ['letters', CUSTOMER]), asks(['clerk', { ...CUSTOMER, note: TEXT }]), says({ reliable: 'good', why: TEXT })),
  payments: inOrder(asks(['find-payments', CUSTOMER]), says({ late: 0, summary: 'All in time.' })),
  orders: inOrder(asks(['find-orders', CUSTOMER]), says({ open: 1, summary: 'One is open.' })),
  letters: inOrder(asks(['find-letters', CUSTOMER]), says({ complaints: 0, summary: 'A thank you.' })),
  clerk: inOrder(asks(['get-customer', CUSTOMER]), (request) => asks(['write-note', { ...CUSTOMER, note: givenTo(request).note! }]), says({ written: true })),
}

/** Which agent of the package sends this request. */
export function agentOf(pkg: AgentPackage, { instructions }: ModelRequest): string {
  const found = Object.values(pkg.agents).filter((agent) => instructions.includes(agent.instructions.trim()))
  if (found.length !== 1) throw new Error(`${found.length} agents have these instructions`)
  return found[0]!.id
}

/** One made-up model for all agents of a package, each with its own script. */
export function modelOf(pkg: AgentPackage, scripts: Scripts, options?: ScriptedModelOptions): ScriptedModel {
  return new ScriptedModel((request, place, signal) => {
    const id = agentOf(pkg, request)
    if (!scripts[id]) throw new Error(`Nobody wrote a script for ${id}`)
    return scripts[id](request, place, signal)
  }, options)
}

/** Everything that happened, without the order: agents that work side by side come in any. What was read has the name of its request. */
export function happened(kept: readonly KeptEvent[]): string[] {
  const names = new Map(kept.flatMap(({ event }) => (event.type === 'action.done' ? [[event.receipt, event.requestKey] as const] : [])))
  const named = (event: RunEvent) => ('observationIds' in event ? { ...event, observationIds: event.observationIds.map((id) => names.get(id)!).sort() } : 'receipt' in event ? { ...event, receipt: '' } : event)
  return kept.map(({ actor, event }) => JSON.stringify([actor, named(known(event))])).sort()
}
