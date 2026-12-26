/** What agents remember, without a database (#1773): for the tests of what stands around it. */
import type { AgentMemory, MemoryEntry, MemoryPlace, Recalled, Remember, Remembered } from '../agent-memory/index.ts'

export class MadeUpAgentMemory implements AgentMemory {
  /** By whose memory it is. */
  readonly kept = new Map<string, MemoryEntry[]>()
  private readonly calls = new Map<string, Remembered>()

  static nameOf({ scope: { areaId }, package: name, agent, about }: MemoryPlace): string {
    return [areaId, name, agent, ...(about ? [`${about.field}=${about.value}`] : [])].join('/')
  }

  async recall(place: MemoryPlace): Promise<Recalled> {
    const name = MadeUpAgentMemory.nameOf(place)
    const entries = this.kept.get(name) ?? []
    return { memory: entries.length > 0 ? name : null, entries: structuredClone(entries), all: entries.length }
  }

  async remember(place: MemoryPlace, { text, replaces, requestKey }: Remember): Promise<Remembered> {
    const memory = MadeUpAgentMemory.nameOf(place)
    const call = `${place.scope.runId}/${requestKey}`
    const before = this.calls.get(call)
    if (before) return before
    const entries = this.kept.get(memory) ?? []
    const old = replaces === null ? undefined : entries.find(({ number }) => number === replaces.number)
    if (replaces !== null && !old) return { kind: 'refused', why: 'not_there' }
    if (old && old.version !== replaces!.version) return { kind: 'changed', memory, now: { ...old } }
    const entry = { number: old?.number ?? entries.length + 1, version: (old?.version ?? 0) + 1, text, at: '2026-12-26T12:00:00.000Z' }
    this.kept.set(memory, [...entries.filter((one) => one !== old), entry])
    const done: Remembered = { kind: 'kept', memory, number: entry.number, version: entry.version }
    this.calls.set(call, done)
    return done
  }
}
