/**
 * What is remembered about one customer or person, brought to another number (docs/agents/memory.md#two-records-that-became-one): a system has made two records of
 * one customer into one, and the new number of the one that is left has another memory, or none. Everything that any agent and any program remembers about the old
 * one goes at once. Nothing is written anew: each entry keeps its text, its history, its age and its weight.
 */
import type { Sealer } from '../content-checks/seal.ts'
import { addAreaEvent } from '../record/index.ts'
import { indexWords } from '../search/index.ts'
import {
  type AreaActor, addMemoryWords, countEntriesOf, getMemory, holdMemories, holdMemory, holdProgramMemories, listMemoryEntries, type MemoryRow, moveMemory, objectedAmong, ownerField,
} from '../store/index.ts'
import { callerOf, noteCalls } from './calls.ts'
import { type AgentMemoryOptions, MOST_ENTRIES, newMemoryId, subjectOutside, subjectsOf } from './memory.ts'
import { spelledFor } from './owners.ts'
import { isOwnerRight } from './programs.ts'
import { memoriesLike, programOwner } from './same-subject.ts'

export interface Moved {
  /** Where the entries of the memory stand now that somebody looked at. */
  memory: string
  /** Of how many agents, or programs, something went. */
  memories: number
  entries: number
  /** How many proposals went too, which nobody has answered. */
  proposals: number
}

/**
 * Why nothing was brought, and then nothing at all was: `held`, something has to stay for a legal case. `full`, together they are more than one memory can have.
 * `objected`, whoever it is now has said that nothing may be remembered about them. `no_owner`, it is about a case, or about nobody. `wrong`, nobody can have this value.
 */
export type NotMoved = 'gone' | 'held' | 'same' | 'full' | 'objected' | 'no_owner' | 'wrong'

export async function moveSubject(
  options: AgentMemoryOptions, sealer: Sealer, areaId: string, id: string, { to, reason }: { to: string; reason: string }, actor: AreaActor & { id: string },
): Promise<Moved | NotMoved> {
  const { store, clock, rulesOf } = options
  const rules = rulesOf?.(areaId) ?? null
  const subject = await subjectOutside(options, areaId, to)
  const subjectsIn = (field: string): string[] => subjectsOf(sealer, areaId, field, { ...subject, value: spelledFor(field, subject.value) })
  const found = await store.inArea(areaId, async (tx): Promise<{ asked: MemoryRow; all: MemoryRow[] } | NotMoved> => {
    const asked = await getMemory(tx, id)
    if (!asked) return 'gone'
    if (asked.field === null || asked.field === ownerField('area') || asked.field === ownerField('case')) return 'no_owner'
    const all = await memoriesLike(tx, asked, rules)
    if (!isOwnerRight({ kind: all.some(({ field }) => field === ownerField('person')) ? 'person' : 'customer', value: to })) return 'wrong'
    if (all.some((one) => subjectsIn(one.field!).includes(one.subject))) return 'same'
    return (await objectedAmong(tx, all.map(({ field }) => ({ field: field!, subjects: subjectsIn(field!) })))).size > 0 ? 'objected' : { asked, all }
  }, 'memory.same_subject')
  if (typeof found === 'string') return found
  const { asked, all } = found
  // each by itself, and all of them are held only later and in one order: two people can bring two numbers to each other. One that stays empty goes at night
  const pairs: Array<{ from: MemoryRow; to: string }> = []
  for (const from of all) {
    const { package: name, agent, field } = from
    pairs.push({ from, to: await store.inArea(areaId, async (tx) => field!.startsWith('@')
      ? (await holdProgramMemories(tx, [programOwner(rules!, field!.slice(1), subject.isHidden, subjectsIn)], newMemoryId, clock.now()))[0]!.id
      : (await holdMemory(tx, { package: name, agent, field, subjects: subjectsIn(field!), tryCase: null }, newMemoryId()))!.id, 'memory.move_to') })
  }
  return store.inArea(areaId, async (tx): Promise<Moved | NotMoved> => {
    const now = clock.now()
    // until the end no agent and no program writes into one of them
    await holdMemories(tx, pairs.flatMap((one) => [one.from.id, one.to]))
    if ((await countEntriesOf(tx, all.map((one) => one.id), now)).some(({ held }) => held > 0)) return 'held'
    const moved: Moved = { memory: id, memories: 0, entries: 0, proposals: 0 }
    const brought: Array<{ from: string; to: string }> = []
    for (const { from, to: target } of pairs) {
      const done = await moveMemory(tx, from.id, target, now)
      if (!done || done.moved.length + done.proposals === 0) continue
      const entries = done.moved.map(({ number, version }) => ({ memory: target, number, version }))
      // thrown, so that what went before goes back
      if ((await listMemoryEntries(tx, target, now)).length > MOST_ENTRIES) throw new TooMany()
      await addMemoryWords(tx, done.moved.map(({ number, version, text }) => ({ memory: target, number, version, words: indexWords(text) })))
      await noteCalls(options, tx, [{ ...callerOf(actor), package: from.package, agent: from.agent, memory: target, did: 'changed', why: 'moved', count: entries.length, entries }])
      brought.push({ from: from.id, to: target })
      if (from.id === id) moved.memory = target
      moved.memories += 1
      moved.entries += entries.length
      moved.proposals += done.proposals
    }
    if (brought.length === 0) return 'gone'
    const { entries, proposals } = moved
    await addAreaEvent(tx, clock, { type: 'memory.brought_over', v: 1, actor, details: { memory: id, package: asked.package, agent: asked.agent, entries, ...(proposals > 0 && { proposals }), brought, reason } })
    return moved
  }, 'memory.move').catch((error: unknown) => {
    if (error instanceof TooMany) return 'full'
    throw error
  })
}

class TooMany extends Error {}
