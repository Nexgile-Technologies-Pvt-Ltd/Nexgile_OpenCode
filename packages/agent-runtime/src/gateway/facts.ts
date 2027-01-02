/** The facts of `GatewayFacts`, from the database of the Runtime. Each is read again for every request: an answer of a second ago is no permission. */
import { chatAgentOf } from '@nexgile/agent-spec/chats'
import { withChosen } from '../connection-choices/choose.ts'
import type { ActionRequest, RunScope, SeenThrough, Time } from '../contracts/index.ts'
import { baseOfAccount, groupOfAccount } from '../connectors/knowledge/account.ts'
import { Eyes, talkersOf } from '../observations/index.ts'
import { personIn } from '../people/testers.ts'
import { type AreaTx, basesOfGroup, beginningOf, BY_ITS_DAYS, FINAL_RUN_STATES, getArea, getBase, getConnection, getObservations, getRecovery, getRelease, getRun, hasIdentity, isRunMarked, listAccounts, listChangedBehind, listConnections, listEntryStates, listPiles, listRunsAround, listStarters, listTalkers, makersOfDoorRun, makerOfStart, ownChanges, type RunRow, type RunState, type Store } from '../store/index.ts'
import { reasonOfTool } from '../watch/words.ts'
import type { Accounts, DocumentReads, GatewayFacts, NamedEntry, PersonFacts, RunFacts } from './parts.ts'

export class StoredFacts implements GatewayFacts {
  constructor(
    private readonly store: Store,
    private readonly settings: { /** An area for trying things out, as the settings say it. */ isForTests(areaId: string): boolean; /** It replays recorded runs, and nothing else. */ isReplay?: boolean } = { isForTests: () => false },
  ) {}

  run(areaId: string, runId: string): Promise<RunFacts | null> {
    return this.store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      if (!run) return null
      const [area, release, starters, isMarked, afterRestore, first, around, piles] = await Promise.all([getArea(tx), getRelease(tx, run.releaseId), startedOf(tx, runId), isRunMarked(tx, runId), getRecovery(tx), run.repeats && getRun(tx, run.repeats.origin.runId), run.parentRunId === null ? [] : listRunsAround(tx, runId), listPiles(tx, runId)])
      if (!area || !release) return null
      return {
        workflowId: run.workflow,
        startedAt: beganAt(run),
        ...(run.repeats && { origin: { runId: run.repeats.origin.runId, startedAt: first ? beganAt(first) : run.repeats.origin.at.toISOString() } }),
        timeZone: area.timeZone,
        startedBy: starters.people,
        isWanted: starters.isByPerson,
        release: { digest: release.digest },
        isTry: run.isTry,
        ...(this.settings.isReplay && { replays: release.digest }),
        isTalk: [run, ...around].some(({ workflow }) => chatAgentOf(workflow) !== null),
        isCall: release.isCall,
        isMarked,
        piles,
        isOver: (FINAL_RUN_STATES as readonly RunState[]).includes(run.state),
        passOn: run.passOn,
        connections: run.connections,
        afterRestore,
      }
    }, 'gateway.run')
  }

  async person(areaId: string, personId: string): Promise<PersonFacts | null> {
    const person = await this.store.inArea(areaId, (tx) => personIn(tx, personId), 'gateway.person')
    return person && { isHere: person.active && person.roles.length > 0, roles: person.roles, name: person.name, email: person.email }
  }

  /** With which connections of the area a run works, where several stand under one name. */
  connectionsOf(areaId: string, runId: string): Promise<RunFacts['connections']> {
    return this.store.inArea(areaId, async (tx) => (await getRun(tx, runId))?.connections ?? null, 'gateway.connections')
  }

  async beginningOf(areaId: string, runId: string): Promise<{ since: Time; forPerson: string | null } | null> {
    const began = await this.store.inArea(areaId, (tx) => beginningOf(tx, runId), 'gateway.beginning')
    return began && { ...began, since: began.since.toISOString() }
  }

  talkers(areaId: string, runIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return this.store.inArea(areaId, (tx) => listTalkers(tx, runIds), 'gateway.talkers')
  }

  /** `chosen`: the run works with these in place of the ones that the identities name. */
  async accounts(areaId: string, packageName: string, who: { kind: 'agent' | 'workflow'; id: string }, chosen: RunFacts['connections']): Promise<{ own: Accounts; others: Accounts; isFree: boolean }> {
    const [own, others] = [new Map<string, string>(), new Map<string, string>()]
    const isForTests = this.settings.isForTests(areaId)
    const [accounts, open, isKnown] = await this.store.inArea(areaId, (tx) => Promise.all([
      listAccounts(tx, packageName),
      isForTests ? listConnections(tx) : [],
      isForTests && hasIdentity(tx, { ...who, package: packageName }),
    ]), 'gateway.accounts')
    for (const { kind, id, connection, account } of accounts) {
      if (kind === who.kind && id === who.id) own.set(connection, account)
      else if (!others.has(connection)) others.set(connection, account)
    }
    // where things are tried, nobody has to give an agent its identity first. One that has an identity has nothing beside it
    for (const { name } of open) {
      if (!isKnown) own.set(name, name)
      if (!others.has(name)) others.set(name, name)
    }
    const isOpen = new Set(open.map(({ name }) => name))
    for (const [name, { connection }] of Object.entries(chosen ?? {})) {
      if (!isOpen.has(connection)) continue
      if (!isKnown) own.set(name, connection)
      if (!others.has(name)) others.set(name, connection)
    }
    return { own: withChosen(own, chosen), others: withChosen(others, chosen), isFree: isForTests && !isKnown }
  }

  async isForTests(areaId: string, connection: string): Promise<boolean> {
    return this.store.inArea(areaId, async (tx) => {
      const [base, group] = [baseOfAccount(connection), groupOfAccount(connection)]
      // a try would search in all of them
      const several = group && (await basesOfGroup(tx, group))
      if (several) return several.length > 0 && several.every(({ forTests }) => forTests)
      return (base === null ? await getConnection(tx, connection) : await getBase(tx, base))?.forTests === true
    }, 'gateway.connection')
  }

  /**
   * `outdated` holds for every version of an entry, because its source changed. Another state speaks about one content alone: while a
   * new version of an entry is a draft, the approved one of the release stays in use. A tool that has changed behind one of several choices
   * (`chosen`) holds up the runs with this choice, and no other one.
   */
  async notUsable(areaId: string, packageName: string, entries: readonly NamedEntry[], chosen: RunFacts['connections'] = null): Promise<Array<{ entry: string; state: string; reason: string | null }>> {
    const [rows, changed] = await this.store.inArea(areaId, async (tx) => [
      await listEntryStates(tx, packageName, entries.flatMap(({ entry }) => [entry, idOf(entry)])),
      chosen === null ? [] : await listChangedBehind(tx, packageName, entries.map(({ entry }) => entry), Object.entries(chosen).map(([connection, { connection: account }]) => ({ connection, account }))),
    ] as const, 'gateway.entries')
    return entries.flatMap(({ entry, digest }) => [
      ...rows
        .filter((row) => (row.entry === entry || row.entry === idOf(entry)) && row.state !== 'approved' && row.changedBy !== BY_ITS_DAYS && (row.state === 'outdated' || row.digest === digest))
        .map(({ state, reason }) => ({ entry, state, reason })),
      ...changed.filter((one) => one.entry === entry).map(({ kind, tool, account }) => ({ entry, state: 'outdated', reason: reasonOfTool({ kind, tool, connection: account }) })),
    ])
  }

  async digestsOf({ areaId, runId }: RunScope, ids: readonly string[]): Promise<Array<string | null>> {
    if (ids.length === 0) return []
    const seen = await this.store.inArea(areaId, (tx) => getObservations(tx, runId, ids), 'gateway.observations')
    const digests = new Map(seen.map(({ id, digest }) => [id, digest]))
    return ids.map((id) => digests.get(id) ?? null)
  }

  async documentReadsOf({ areaId, runId }: RunScope, ids: readonly string[], seenBy: ActionRequest['seenBy'], namesPerson?: (tool: SeenThrough) => boolean): Promise<DocumentReads> {
    const { rows, talkers, own } = await this.store.inArea(areaId, async (tx) => {
      const rows = await getObservations(tx, runId, ids)
      return { rows, talkers: await talkersOf(tx, rows, namesPerson), own: seenBy ? await ownChanges(tx, runId) : [] }
    }, 'gateway.documents')
    const reads = rows.flatMap((row) => {
      const { id, at, tool, input, forPerson, documents, decidedIn } = row
      return documents && tool.kind !== 'code' ? [{ observationId: id, at: at.toISOString(), tool, input, forPerson, ...talkers(row), pages: documents, isDecided: decidedIn !== null }] : []
    })
    return { reads, eyes: new Eyes(seenBy, own), isCalculated: rows.some(({ tool }) => tool.kind === 'code') }
  }
}

const beganAt = ({ startedAt, createdAt }: RunRow): string => (startedAt ?? createdAt).toISOString()

const idOf = (entry: string): string => entry.slice(entry.indexOf('/') + 1)

/**
 * The people at the beginning: a run that another run started was started by whoever started that one, a run that repeats another one also by
 * whoever started that, and what an access key started by whoever made the key.
 */
export const startersOf = async (tx: AreaTx, runId: string): Promise<string[]> => (await startedOf(tx, runId)).people

/** `isByPerson`: somebody has started it, and not a schedule, an event or a program. */
async function startedOf(tx: AreaTx, runId: string): Promise<{ people: string[]; isByPerson: boolean }> {
  const people = new Set<string>()
  let isByPerson = false
  for (const { runId: at, kind, id } of await listStarters(tx, runId)) {
    if (kind === 'person') {
      people.add(id)
      isByPerson = true
    }
    if (kind !== 'api' && kind !== 'event') continue
    const maker = await makerOfStart(tx, at)
    if (maker !== null) people.add(maker)
    // an outside agent has no start: its keys were made by somebody, and it may have asked with more than one
    else for (const person of await makersOfDoorRun(tx, at)) people.add(person)
  }
  return { people: [...people], isByPerson }
}
