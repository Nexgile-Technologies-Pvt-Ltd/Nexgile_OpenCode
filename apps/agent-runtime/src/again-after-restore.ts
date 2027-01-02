/**
 * What people had taken away since the copy of a restore is taken away once more, before anything of the area acts (#2215, docs/agents/restore.md). What is to be done stands in
 * `changes_since`, read from the notes that lie beside the database (`@nexgile/agent-runtime/recovery`, `ChangesSince`). Each deed can come twice: the second one finds it done.
 */
import type { Json, Stop } from '@nexgile/agent-runtime/contracts'
import { tellBaseOwners } from '@nexgile/agent-runtime/knowledge-bases'
import { endedRole } from '@nexgile/agent-runtime/people'
import { type ChangesSince, DONE_AGAIN, personOf } from '@nexgile/agent-runtime/recovery'
import { addAreaEvent, CaseIsHeld, CaseIsOpen, deletePersonalData } from '@nexgile/agent-runtime/record'
import { SaidNoRefused, type WrittenMark } from '@nexgile/agent-runtime/said-no'
import { readName, setStopIn } from '@nexgile/agent-runtime/stops'
import {
  type AreaActor, type AreaTx, areasWithChangesToDo, changeOffer, type ChangeSinceRow, type ChangeState, deleteApprovedPage, deleteMailFront, deleteMemoryEntry, deleteMemoryProposals, getBase, getLegalHold, getMemory, getOffer,
  getServed, getTraceContent, getVersion, getWebhook, holdConversationOfCase, type LegalHold, listApprovedPages, listMemoriesAbout, listMemoryEntries, listOfferCallers, listOpenRunsOfCase, lockOffers, type MemoryAbout, putChangeSince, putLegalHold, putObjection,
  removeWebhook, revokeAccessKey, type SaidNoTo, setOfferCallers, setServed, setTraceContent, switchWebhook, takeCaseToHold, takeChangesToDo, takeRoleOf, withdrawApproval,
} from '@nexgile/agent-runtime/store'
import { startOf } from '@nexgile/agent-spec/cut'
import { errorWords } from './log.ts'
import type { Runtime } from './runtime.ts'

const SYSTEM = { kind: 'system' } as const
/** Whoever takes something has so long to do it. Then another round tries it. */
const TRIES_AGAIN_AFTER_MS = 30_000
const LONGEST_REASON = 1_000
const SO_BEFORE = 'The database came back from a backup, and this was so before.'

/** `to_do`: not yet, and the next round tries again. `look`: a person has to do it. `why`: a word of `restore.change.why` in the Console. */
type Outcome = { state: 'done' | 'nothing' } | { state: 'to_do'; why: 'run_open' } | { state: 'look'; why: 'held' | 'last_administrator' | 'not_known' | 'refused' | 'others_may_ask' }
const DONE: Outcome = { state: 'done' }
/** The copy does not have it, or has it as it is to be. */
const NOTHING: Outcome = { state: 'nothing' }
const doneIf = (isDone: boolean): Outcome => (isDone ? DONE : NOTHING)

interface Again {
  runtime: Runtime
  changes: ChangesSince
  area: string
  change: ChangeSinceRow
  now: Date
  /** In the words of whoever did it, for the record. */
  reason: string
  /** Who did it, as the tables name whoever did something. */
  by: string
  text(name: string): string
  inArea<T>(work: (tx: AreaTx) => Promise<T>): Promise<T>
  /** In the record it stands as an event of the Runtime. What people did, and when, stands in `changes_since`. */
  note(tx: AreaTx, details: { [name: string]: Json }): Promise<void>
}
type Deed = (again: Again) => Promise<Outcome>

const nameOf = (actor: AreaActor): string => (actor.kind === 'person' ? actor.id : actor.kind === 'access_key' ? `key:${actor.id}` : 'system')
const entriesOf = (details: ChangeSinceRow['details']): Array<{ memory: string; number: number }> =>
  (Array.isArray(details.entries) ? details.entries : []).flatMap((one) => {
    const [, memory, number] = /^(\S+) (\d+)\./.exec(String(one)) ?? []
    return memory === undefined ? [] : [{ memory, number: Number(number) }]
  })

/** One entry of a memory. What was written after somebody deleted this one is another entry with the same number. */
async function deleteEntry({ change, now, inArea, note }: Again, memory: string, number: number, details: (of: { package: string; agent: string }) => { [name: string]: Json }): Promise<Outcome> {
  return await inArea(async (tx) => {
    const of = await getMemory(tx, memory)
    const entry = of && (await listMemoryEntries(tx, memory, now)).find((one) => one.number === number)
    if (!entry || entry.at > change.at) return NOTHING
    if (!(await deleteMemoryEntry(tx, memory, number))) return { state: 'look', why: 'held' }
    await note(tx, details(of!))
    return DONE
  })
}

async function deleteMemory({ runtime, area, reason }: Again, memory: string): Promise<Outcome> {
  const is = await runtime.memory.deleteAll(area, memory, reason, SYSTEM)
  return is === 'held' ? { state: 'look', why: 'held' } : doneIf(is === 'done')
}
/** Of several outcomes the one that somebody has to hear of. */
const worstOf = (all: readonly Outcome[]): Outcome => all.find(({ state }) => state === 'look') ?? all.find(({ state }) => state === 'to_do') ?? doneIf(all.some(({ state }) => state === 'done'))

const DEEDS: Readonly<Record<string, Deed>> = {
  'key.revoked': ({ inArea, text, by, now, note }) => inArea(async (tx) => {
    const ended = await revokeAccessKey(tx, text('id'), { by, at: now })
    if (ended) await note(tx, { id: ended.id })
    return doneIf(ended !== null)
  }),
  'role.taken': ({ inArea, text, note, change }) => inArea(async (tx) => {
    const ended = await takeRoleOf(tx, { personId: text('person'), role: text('role'), source: text('source') })
    if (ended === 'last') return { state: 'look', why: 'last_administrator' }
    if (ended === 'not_there') return NOTHING
    await note(tx, { person: text('person'), ...endedRole(ended), ...(change.details.hasLeft === true && { hasLeft: true }) })
    return DONE
  }),
  'channel.unlinked': async ({ runtime, area, text }) => doneIf((await runtime.channels?.links.undoAgain(area, text('link'), text('person'))) ?? false),
  'public_agent.closed': async ({ runtime, area, text, reason }) => doneIf((await runtime.publicAgents.desk.close(area, text('public_agent'), { reason, actor: SYSTEM })).kind === 'done'),
  'asked.changed': ({ inArea, text, change, now, by, note }) => inArea(async (tx) => {
    await lockOffers(tx)
    const offer = { kind: text('kind') as 'workflow' | 'agent', package: text('package'), name: text('name') }
    const row = await getOffer(tx, offer, { hold: true })
    const callers = new Set(Array.isArray(change.details.callers) ? change.details.callers.map(String) : [])
    const before = row ? (await listOfferCallers(tx, now)).filter(({ address }) => address === row.address).map(({ key }) => key) : []
    const stay = before.filter((key) => callers.has(key))
    const isOn = (row?.isOn ?? false) && change.details.on === true
    const isNarrower = row !== null && (isOn !== row.isOn || stay.length < before.length)
    if (isNarrower) {
      await changeOffer(tx, row.address, { isOn, by, at: now })
      await setOfferCallers(tx, row.address, stay)
      await note(tx, { address: row.address, ...offer, on: isOn, callers: stay, before: { on: row.isOn, callers: before } })
    }
    // what somebody may do since then, a person allows once more
    if (change.details.on === true && (!isOn || stay.length < callers.size)) return { state: 'look', why: 'others_may_ask' }
    return doneIf(isNarrower)
  }),
  'asked.switched_off': ({ inArea, by, now, note }) => inArea(async (tx) => {
    const { isOn, version } = await getServed(tx)
    if (!isOn || !(await setServed(tx, { isOn: false, seen: version, by, at: now }))) return NOTHING
    await note(tx, {})
    return DONE
  }),
  'identity.removed': async ({ runtime, area, text }) => doneIf(await runtime.identities.remove(area, { kind: text('kind') as 'agent' | 'workflow', package: text('package'), id: text('id') }, SYSTEM)),
  'connection.account_taken_back': async ({ runtime, area, text, change }) => doneIf(await runtime.areaAccess.takeBack(area, text('connection'), personOf(change), SYSTEM)),
  'access.taken_back': async ({ runtime, area, text, change }) => doneIf(await runtime.personAccess.takeBack(area, text('connection'), personOf(change), SYSTEM)),
  'mail_front.forbidden': ({ inArea, text, note }) => inArea(async (tx) => {
    if (!(await deleteMailFront(tx, text('address')))) return NOTHING
    await note(tx, { address: text('address') })
    return DONE
  }),
  'telemetry.content_off': ({ inArea, text, change, now, note }) => inArea(async (tx) => {
    const content = await getTraceContent(tx)
    if (!content || content.until <= now) return NOTHING
    // what happened until then has gone out as it was allowed. After a second restore the change is the one of the Runtime, which names the time of the first
    const until = new Date(text('until') || change.at)
    await setTraceContent(tx, content.from < until ? { from: content.from, until } : null)
    await note(tx, { until: until.toISOString() })
    return DONE
  }),
  'outside.domain_forbidden': async ({ runtime, area, text, reason }) => doneIf((await runtime.outside.rules.forbidDomain(area, { domain: text('domain'), reason, actor: SYSTEM })) === 'done'),
  'stop.set': async ({ runtime, area, text, change: { details, actor }, now, inArea, note }) => {
    const until = text('until') === '' ? null : new Date(text('until'))
    if (until !== null && until <= now) return NOTHING
    const form = text('form') as Stop['form']
    // a person, `key:` of a program, or the name of whoever did it on the server
    const by = actor.kind === 'system' ? `server:${text('by').replace(/^server:/, '')}` : nameOf(actor)
    if (details.covers === 'runtime') {
      const isNew = await runtime.switches.setForAllAgain({ stopId: text('stopId'), form, reason: text('reason'), by, until })
      await inArea((tx) => note(tx, { stopId: text('stopId'), covers: 'runtime', id: null, form, by, ...(until && { until: until.toISOString() }) }))
      return doneIf(isNew)
    }
    const stop = { covers: details.covers as Exclude<Stop['covers'], 'runtime'>, id: typeof details.id === 'string' ? details.id : null, form, reason: text('reason'), until, ...(details.allowsReserve === true && { allowsReserve: true }) }
    const set = await inArea((tx) => setStopIn(tx, runtime.clock, stop, readName(by), { isAgain: true }))
    return doneIf(set.kind === 'set' && set.isNew)
  },
  'release.retired': async ({ runtime, area, text, reason }) => {
    const { kind } = await runtime.releases.retire({ areaId: area, releaseId: text('releaseId'), isConfirmed: true, reason, actor: SYSTEM })
    return doneIf(kind === 'retired')
  },
  'webhook.removed': ({ inArea, text, now, note }) => inArea(async (tx) => {
    const row = await getWebhook(tx, { id: text('webhook') }, { hold: true })
    if (!row) return NOTHING
    await removeWebhook(tx, row.id, now)
    await note(tx, { webhook: row.id, kind: row.kind, address: row.address })
    return DONE
  }),
  'webhook.switched_off': ({ inArea, text, now, note }) => inArea(async (tx) => {
    const row = await getWebhook(tx, { id: text('webhook') }, { hold: true })
    if (!row || row.offAt !== null) return NOTHING
    await switchWebhook(tx, row.id, { at: now, why: 'person' })
    await note(tx, { webhook: row.id, address: row.address })
    return DONE
  }),
  'page.withdrawn': ({ inArea, text, note }) => inArea(async (tx) => {
    const name = { connection: text('connection'), page: text('page') }
    const [row] = await listApprovedPages(tx, name)
    if (!row || !(await deleteApprovedPage(tx, name))) return NOTHING
    await note(tx, { ...name, version: row.version, owner: row.owner })
    return DONE
  }),
  'base.approval_withdrawn': ({ inArea, text, by, now, note }) => inArea(async (tx) => {
    const base = await getBase(tx, text('base'), { holds: true })
    const version = base && (await getVersion(tx, base.id, base.inUse))
    if (!version || version.approvedUntil === null) return NOTHING
    await withdrawApproval(tx, base.id, base.inUse, { by, at: now, note: null })
    await tellBaseOwners(tx, now)
    await note(tx, { base: base.id, version: base.inUse })
    return DONE
  }),
  'hold.put': ({ inArea, text, change, by, now, note }) => inArea(async (tx) => {
    const [kind, target] = typeof change.details.case === 'string' ? (['case', change.details.case] as const) : (['memory', text('memory')] as const)
    if (kind === 'case') await holdConversationOfCase(tx, target)
    const of = kind === 'case' ? await takeCaseToHold(tx, target) : await getMemory(tx, target)
    if (!of || (await getLegalHold(tx, { kind, target }))) return NOTHING
    const hold: LegalHold = { id: text('hold'), kind, target, reason: text('reason'), person: by, at: now }
    if (!(await putLegalHold(tx, hold))) return NOTHING
    await note(tx, { hold: hold.id, [kind]: target, package: of.package, ...('agent' in of && { agent: of.agent }) })
    return DONE
  }),
  'no.said': async ({ runtime, changes, area, change, text }) => {
    const marks = (await changes.moreOf(area, change)) as WrittenMark[] | null
    if (marks === null) return { state: 'look', why: 'not_known' }
    const { actor, details } = change
    const by = actor.kind === 'system' ? { kind: 'person' as const, id: text('by') || 'system' } : actor
    try {
      return doneIf((await runtime.saidNo.addAgain(area, { what: details.what as SaidNoTo, marks, request: typeof details.request === 'number' ? details.request : null }, { by, again: text('again') })).isNew)
    } catch (error) {
      if (error instanceof SaidNoRefused) return { state: 'look', why: 'refused' }
      throw error
    }
  },
  'case.forgotten': async ({ runtime: { store, clock, settings, engine, workflows }, area, text, reason, inArea }) => {
    const caseId = text('case')
    // in the copy a run of it may work still, or wait for somebody
    for (const { runId, parentRunId } of await inArea((tx) => listOpenRunsOfCase(tx, caseId))) if (parentRunId === null) await workflows.cancel({ areaId: area, runId, parentRunId, reason })
    try {
      const runs = await deletePersonalData({ store, clock, keys: settings.encryptionKeys, engine }, area, caseId, { actor: SYSTEM, reason, documents: text('documents') === 'erase' ? 'erase' : 'keep' })
      return doneIf(runs !== null)
    } catch (error) {
      if (error instanceof CaseIsOpen) return { state: 'to_do', why: 'run_open' }
      if (error instanceof CaseIsHeld) return { state: 'look', why: 'held' }
      throw error
    }
  },
  'conversation.deleted': async ({ runtime, area, text, reason }) => {
    const is = await runtime.conversations.removeAgain(area, text('conversation'), reason)
    return is === 'held' ? { state: 'look', why: 'held' } : doneIf(is === 'done')
  },
  'memory.deleted': (again) => deleteMemory(again, again.text('memory')),
  // its number, and the version that the person had before them
  'memory.entry_deleted': (again) => deleteEntry(again, again.text('memory'), Number.parseInt(again.text('entry'), 10), (of) => ({ memory: again.text('memory'), package: of.package, agent: of.agent, entry: again.text('entry') })),
  'memory.deleted_together': async (again) => {
    const { memories } = again.change.details
    // what nobody had used for a year is found again by whoever looks for it
    if (!Array.isArray(memories)) return { state: 'look', why: 'not_known' }
    const all: Outcome[] = []
    for (const memory of memories) all.push(await deleteMemory(again, String(memory)))
    return worstOf(all)
  },
  'memory.program_deleted': async (again) => {
    const all: Outcome[] = []
    for (const { memory, number } of entriesOf(again.change.details)) all.push(await deleteEntry(again, memory, number, (of) => ({ memory, package: of.package, agent: of.agent, entry: String(number) })))
    return worstOf(all)
  },
  'memory.objected': async ({ changes, area, change, inArea, now, note }) => {
    const about = (await changes.moreOf(area, change)) as unknown as MemoryAbout[] | null
    if (about === null) return { state: 'look', why: 'not_known' }
    return await inArea(async (tx) => {
      if ((await putObjection(tx, personOf(change), about, now)) === 0) return NOTHING
      await deleteMemoryProposals(tx, (await listMemoriesAbout(tx, about)).map(({ id }) => id))
      await note(tx, { person: personOf(change), own: true })
      return DONE
    })
  },
}

/** What writes a name for the event of a deed that is another one than that of the change: the entries of programs go one by one. */
const EVENT_OF: Readonly<Record<string, string>> = { 'memory.program_deleted': 'memory.entry_deleted' }
/** These end work or ask the engine, which is there only when the program has started. The others are done before anything else of it begins. */
const WITH_THE_ENGINE: ReadonlySet<string> = new Set(['case.forgotten', 'conversation.deleted', 'public_agent.closed', 'release.retired'])
const AT_START = DONE_AGAIN.filter((type) => !WITH_THE_ENGINE.has(type))

/**
 * Does again what there is to do. What goes wrong is tried again in a later round, and does not hold up the others. `isStart`: the program has not begun its other parts yet.
 * Gives how many were done.
 */
export async function doAgain(runtime: Runtime, { isStart = false }: { isStart?: boolean } = {}): Promise<number> {
  const { store, clock, log, changesSince: changes } = runtime
  let count = 0
  for (const area of await store.asAdministrator((tx) => areasWithChangesToDo(tx), 'again.areas')) {
    for (;;) {
      const now = clock.now()
      const some = await store.inArea(area, (tx) => takeChangesToDo(tx, { types: isStart ? AT_START : DONE_AGAIN, now, before: new Date(now.getTime() - TRIES_AGAIN_AFTER_MS) }), 'again.take')
      if (some.length === 0) break
      for (const change of some) {
        const outcome = await again(runtime, changes, area, change).catch((err: unknown): null => {
          log.warn('not_done_again', { area, type: change.type, ...errorWords(err) })
          return null
        })
        if (outcome === null) continue
        const { state, why }: { state: ChangeState; why: string | null } = 'why' in outcome ? outcome : { ...outcome, why: null }
        if (state === 'done') {
          log.info('done_again_after_restore', { area, type: change.type })
          count++
        }
        await store.inArea(area, (tx) => putChangeSince(tx, change, { state, why }), 'again.done')
      }
    }
  }
  return count
}

async function again(runtime: Runtime, changes: ChangesSince, area: string, change: ChangeSinceRow): Promise<Outcome> {
  const text = (name: string): string => {
    const value = change.details[name]
    return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  }
  const words = text('reason') || text('why')
  // after a second restore the reason has it already
  const reason = startOf(words.startsWith(SO_BEFORE) ? words : `${SO_BEFORE} ${words}`.trimEnd(), LONGEST_REASON)
  return await DEEDS[change.type]!({
    runtime, changes, area, change, text, reason, now: runtime.clock.now(), by: nameOf(change.actor),
    inArea: (work) => runtime.store.inArea(area, work, 'again.deed'),
    note: async (tx, details) => void (await addAreaEvent(tx, runtime.clock, { type: EVENT_OF[change.type] ?? change.type, v: 1, actor: SYSTEM, details: { ...details, reason } })),
  })
}
