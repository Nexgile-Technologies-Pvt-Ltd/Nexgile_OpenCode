/**
 * What a model has found worth keeping waits here for a person (#2081): Keep, Keep in place of what stands there, or Not. The record of the area
 * says who said what to which proposal, and never the text.
 */
import { addAreaEvent } from '../record/index.ts'
import {
  type AreaActor, countMemoryProposals, decideMemoryProposal, getMemory, getMemoryProposal, type HeldProposal, listMemoryEntries, listMemoryProposals, listProposingAgents, type MemoryDecision, type MemoryProposalRow, noteSent, type ProposalsOf, readSent,
} from '../store/index.ts'
import { noteCalls } from './calls.ts'
import { shownMemory, type ShownMemory } from './desk.ts'
import { kindsHiddenFrom, NOBODY, type Viewer } from './kinds.ts'
import { type AgentMemoryOptions, hasObjected, MOST_ENTRIES, writeEntry } from './memory.ts'

export interface ShownProposal extends Omit<MemoryProposalRow, 'memory'> {
  memory: ShownMemory
}

/** `keep`: as an entry of its own. `replace`: as the next version of the entry that it speaks against, of which the person has seen `version`. */
export type ProposalAnswer = { does: 'keep' } | { does: 'replace'; version: number } | { does: 'refuse' }

/**
 * `decided`: somebody was faster. `changed`: the entry that it speaks against is another one by now, or is gone. `full`: nothing more fits into this
 * memory. `held`: it has to stay for a legal case. `gone`: there is no such proposal, or its time is over.
 */
export type ProposalDeed = { is: 'kept'; memory: string; number: number; version: number } | { is: 'refused' } | { is: 'gone' | 'changed' | 'full' | 'held' } | { is: 'decided'; decision: MemoryDecision; by: string }

export class ProposalDesk {
  /** `rulesOf` is no choice here: without it, everybody would see what waits of every kind. */
  constructor(private readonly options: AgentMemoryOptions & Required<Pick<AgentMemoryOptions, 'rulesOf'>>) {}

  private hiddenFrom(areaId: string, viewer: Viewer): string[] {
    return kindsHiddenFrom(this.options.rulesOf?.(areaId) ?? null, viewer)
  }

  /** What waits, the newest first. One more than `limit` when there are more. */
  async list(areaId: string, of: ProposalsOf, { after, limit }: { after: { at: Date; id: string } | null; limit: number }, viewer: Viewer = NOBODY): Promise<{ proposals: ShownProposal[]; count: number; agents: Array<{ package: string; agent: string }> }> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const now = clock.now()
      const without = this.hiddenFrom(areaId, viewer)
      const rows = await listMemoryProposals(tx, { ...of, without }, { now, after, limit: limit + 1 })
      return { proposals: rows.map(({ memory, ...row }) => ({ ...row, memory: shownMemory(memory) })), count: await countMemoryProposals(tx, { ...of, without }, now), agents: await listProposingAgents(tx, now) }
    }, 'memory.proposals')
  }

  /** How many wait in all of the area. */
  count(areaId: string, viewer: Viewer = NOBODY): Promise<number> {
    const { store, clock } = this.options
    return store.inArea(areaId, (tx) => countMemoryProposals(tx, { package: null, agent: null, memories: null, without: this.hiddenFrom(areaId, viewer) }, clock.now()), 'memory.count_proposals')
  }

  /** `memories`: the only ones in which this person may answer. Null: in all of the area. `own`: it is about the person themselves. */
  async answer(areaId: string, id: string, said: ProposalAnswer, actor: AreaActor & { id: string }, { memories = null, own = false, viewer = NOBODY }: { memories?: readonly string[] | null; own?: boolean; viewer?: Viewer } = {}): Promise<ProposalDeed> {
    const { store, clock } = this.options
    const deed = await store.inArea(areaId, async (tx): Promise<ProposalDeed> => {
      const seen = await getMemoryProposal(tx, id)
      // its memory is held until the end, so no agent writes in between and nobody else answers
      const memory = seen && (memories === null || memories.includes(seen.memory)) ? await getMemory(tx, seen.memory) : null
      const waits = memory && (await getMemoryProposal(tx, id))
      const now = clock.now()
      if (!waits) return { is: 'gone' }
      const kind = waits.program ? waits.program.kind : waits.entryKind
      if (kind !== null && this.hiddenFrom(areaId, own ? 'self' : viewer).includes(kind)) return { is: 'gone' }
      if (waits.decision !== null) return own ? { is: 'gone' } : { is: 'decided', decision: waits.decision, by: waits.decidedBy! }
      if (waits.expiresAt <= now) return { is: 'gone' }
      if (said.does === 'refuse' && waits.isHeld) return { is: 'held' }
      // it came in the same moment in which this person said that they want nothing remembered
      if (said.does !== 'refuse' && memory.field !== null && (await hasObjected(tx, { field: memory.field, subjects: [memory.subject] }))) return { is: 'gone' }
      const done = said.does === 'refuse' ? { is: 'refused' as const } : await this.write(tx, memory.id, waits, said, actor.id, now)
      if (done.is !== 'kept' && done.is !== 'refused') return done
      await decideMemoryProposal(tx, id, { decision: done.is === 'refused' ? 'refused' : said.does === 'replace' ? 'replaced' : 'kept', person: actor.id, at: now })
      await addAreaEvent(tx, clock, {
        type: done.is === 'refused' ? 'memory.proposal_refused' : 'memory.proposal_kept', v: 1, actor,
        details: { proposal: id, memory: memory.id, package: memory.package, agent: memory.agent, ...(waits.runId !== null ? { run: waits.runId } : { source: waits.program!.source }), ...(done.is === 'kept' && { entry: `${done.number}.${done.version}` }), ...(own && { own }) },
      })
      await noteCalls(this.options, tx, [{
        by: 'person', who: actor.id, package: memory.package, agent: memory.agent, memory: memory.id, count: 1,
        ...(done.is === 'refused' ? { did: 'refused', why: 'said_no' } : { did: done.version > 1 ? 'changed' : 'kept', why: 'said_yes', entries: [{ memory: memory.id, number: done.number, version: done.version }] }),
      }])
      return done
    }, 'memory.answer_proposal')
    if (deed.is === 'kept') this.options.onWritten?.(areaId)
    return deed
  }

  private async write(tx: Parameters<typeof writeEntry>[0], memory: string, waits: HeldProposal, said: Exclude<ProposalAnswer, { does: 'refuse' }>, person: string, now: Date): Promise<ProposalDeed> {
    const rows = await listMemoryEntries(tx, memory, now)
    const old = said.does === 'replace' ? rows.find(({ number }) => number === waits.against?.number) : undefined
    if (said.does === 'replace' && (!old || old.version !== said.version)) return { is: 'changed' }
    if (!old && rows.length >= MOST_ENTRIES) return { is: 'full' }
    const longest = new Date(now.getTime() + waits.keepMs)
    if (waits.program) return this.writeSent(tx, memory, waits, waits.program, old ?? null, person, now, waits.overAt !== null && waits.overAt < longest ? waits.overAt : longest)
    const place = await writeEntry(tx, memory, {
      text: waits.text!, ...(waits.entryKind !== null && { kind: waits.entryKind, isByRule: waits.isByRule }), by: { runId: waits.runId!, requestKey: waits.requestKey, agreedBy: person }, at: now, until: waits.overAt !== null && waits.overAt < longest ? waits.overAt : longest,
    }, old ?? null)
    return { is: 'kept', memory, ...place }
  }

  /** What a program has sent keeps the key that the program has for it, so the next one that it sends changes this entry. */
  private async writeSent(
    tx: Parameters<typeof writeEntry>[0], memory: string, waits: HeldProposal, { accessKey, source, saidAt, kind, digest }: NonNullable<HeldProposal['program']>, old: { number: number; version: number } | null, person: string, now: Date, until: Date,
  ): Promise<ProposalDeed> {
    // meanwhile somebody can have deleted the entry that it changes, or a program has one under this key
    const stands = old === null ? ((await readSent(tx, [digest])).get(digest)?.entry ?? null) : null
    if (stands && stands.memory === memory && stands.until > now) return { is: 'changed' }
    const place = await writeEntry(tx, memory, { text: waits.text!, by: { accessKey, agreedBy: person }, source, saidAt, ...(kind !== null && { kind }), at: now, until }, old)
    await noteSent(tx, [{ memory, number: place.number, digest, source, key: waits.requestKey, said: waits.said, until }])
    return { is: 'kept', memory, ...place }
  }
}
