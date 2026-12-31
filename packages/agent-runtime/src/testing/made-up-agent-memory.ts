/** What agents remember, without a database (#1773): for the tests of what stands around it. */
import { type AgentMemory, joined, type KnownBefore, type MemoryEntry, type MemoryPlace, type ProposedAs, type ProposeFacts, type Recalled, type Remember, type Remembered } from '../agent-memory/index.ts'

export class MadeUpAgentMemory implements AgentMemory {
  /** By whose memory it is. */
  readonly kept = new Map<string, MemoryEntry[]>()
  private readonly calls = new Map<string, Remembered>()

  static nameOf({ scope: { areaId }, package: name, agent, about }: MemoryPlace): string {
    return [areaId, name, agent, ...(about ? [`${about.field}=${about.value}`] : [])].join('/')
  }

  kindsFor(): null {
    return null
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

  /** By whose memory it is: what waits for a person. */
  readonly waiting = new Map<string, Array<{ id: string; text: string }>>()

  async knownBefore(place: MemoryPlace): Promise<KnownBefore> {
    const name = MadeUpAgentMemory.nameOf(place)
    return { without: null, entries: structuredClone(this.kept.get(name) ?? []), waiting: structuredClone(this.waiting.get(name) ?? []) }
  }

  async propose(place: MemoryPlace, { facts, requestKey }: ProposeFacts): Promise<{ memory: string | null; done: ProposedAs[] }> {
    const memory = MadeUpAgentMemory.nameOf(place)
    const done: ProposedAs[] = []
    for (const [at, fact] of facts.entries()) {
      const [entries, waiting] = [this.kept.get(memory) ?? [], this.waiting.get(memory) ?? []]
      const judged = joined(fact, entries, waiting)
      if ('entry' in judged) done.push({ as: 'known', entry: `${judged.entry.number}.${judged.entry.version}` })
      else if ('proposal' in judged) done.push({ as: 'waited', proposal: judged.proposal })
      else if (fact.asks || judged.against) {
        const id = `proposal-${place.scope.runId}/${requestKey}/${at + 1}`
        this.waiting.set(memory, [...waiting, { id, text: fact.text }])
        done.push({ as: 'waits', proposal: id, against: judged.against && `${judged.against.number}.${judged.against.version}` })
      } else {
        const kept = await this.remember(place, { text: fact.text, replaces: null, keepMs: 1, requestKey: `${requestKey}/${at + 1}`, observationIds: [], personalReads: [] })
        if (kept.kind === 'kept') done.push({ as: 'kept', entry: `${kept.number}.${kept.version}` })
      }
    }
    return { memory, done }
  }
}
