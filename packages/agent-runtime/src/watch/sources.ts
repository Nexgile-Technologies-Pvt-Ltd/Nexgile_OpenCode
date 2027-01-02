/**
 * The watch over the databases, services and documents that the entries of the business map rest on (ONT-7, docs/agents/map-watch.md).
 *
 * Each source is looked at once a day. What an entry needs of it is compared with what was there when the entry was right: when a part is
 * gone or is of another sort, the entry is `outdated` at once, and the gateway refuses it in all runs. When something else about it has
 * changed, the owner is asked, and the entry stays in use for a time. A source that cannot be read is no change.
 *
 * Several programs of the Runtime share the work through the database: one of them takes a source, and what it found holds for all.
 */
import { changesFor, databaseEvidence, DescribedService, documentEvidence, nameOfChange, sumOf, withNew, type Change, type DatabaseNeed, type DatabaseNow, type DocumentNeed, type Evidence, type EvidenceOrNot, type Facts, type QueryAnswer, type ServiceNeed } from '@nexgile/agent-ontology/evidence'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Clock, Json, JsonObject } from '../contracts/index.ts'
import { dayAfter, dayOf, END_NOTICE_DAYS, endOfDay } from '../ledger/index.ts'
import { tellNotRightAgain } from '../quality/not-right.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addTrouble, claimSourceLook, deleteFinding, deleteSourceLook, endMapTroubles, endSourceLook, getArea, holdEntryStates, hurrySourceLook, listAccounts, listEntryFacts, listFindings, listSourceLooks, putEntryFacts, putFinding, stopFinding,
  touchEntries,
  type AreaTx, type EntryFactsRow, type EntryName, type FindingRow, type SourceName, type Store,
} from '../store/index.ts'
import { DAY, decide, LOOK_AGAIN_AFTER_FAILURE_MS, nextLook, type Decision } from './decide.ts'
import { lookAtDocument, type DocumentLook } from './documents.ts'
import { entriesInUse, keyOf, olderDays, type EntryInUse } from './entries.ts'
import { settleEntry } from './states.ts'
import { listed, tellLastDays, tellOwners, tellUnseen } from './tell.ts'

export type DatabaseAnswer = { ok: true; now: DatabaseNow; queries: ReadonlyMap<string, QueryAnswer> } | { ok: false; code: string; message: string }
export type ServiceAnswer = { ok: true; text: string; path: string } | { ok: false; code: string; message: string }

export interface MapWatchSettings {
  /** Where the documents of the area lie. Null: nobody looks at them. */
  documentsFolder: string | null
  /** So many days an entry stays in use while its owner is asked whether it is still right. */
  confirmWithinDays: number
}

export interface SourceWatchDeps {
  store: Store
  clock: Pick<Clock, 'now'>
  /** The packages that runs of an area use now: the active ones first, then those of runs that are still open. */
  packagesOf(areaId: string): Promise<AgentPackage[]>
  settingsOf(areaId: string): MapWatchSettings
  /** `Connectors.lookAtDatabase` and `Connectors.descriptionOf`. */
  lookAtDatabase(areaId: string, connection: string, questions: { needs: DatabaseNeed[]; queries: Array<{ name: string; operation: JsonObject }> }, signal?: AbortSignal): Promise<DatabaseAnswer>
  descriptionOf(areaId: string, connection: string, signal?: AbortSignal): Promise<ServiceAnswer>
  /** Never gets a text of a source. */
  log: { warn(event: string, details: Record<string, string | number | null>): void }
}

export interface RoundResult {
  /** Sources that were looked at, and those of them that could not be read. */
  looked: number
  failed: number
  /** Entries that are not used any more, that their owner is asked about, and that are used again. */
  stopped: number
  asked: number
  freed: number
  /** Entries of which their owners hear for the first time, or again because more has changed. */
  told: number
}

/** A look that fails with one of these: nobody has said where the source can be looked at. */
const NOT_SET_UP: readonly string[] = ['no_folder_named', 'no_description']
/** Longer than any look takes. After it, another program may try. */
const LEASE_MS = 15 * 60_000
/** The largest database has thousands of entries: between them the program does its other work. */
const PAUSE_EVERY_MS = 20

interface Seen {
  entry: EntryInUse
  found: EvidenceOrNot
}
type Look = { ok: true; seen: Seen[] } | { ok: false; code: string; message: string }

export class SourceWatch {
  constructor(private readonly deps: SourceWatchDeps) {}

  /** One round over an area: once a minute. Each source is looked at when it is due, and a failure of one does not hold up the others. */
  async round(areaId: string, signal?: AbortSignal): Promise<RoundResult> {
    const result: RoundResult = { looked: 0, failed: 0, stopped: 0, asked: 0, freed: 0, told: 0 }
    const packages = await this.deps.packagesOf(areaId)
    const entries = entriesInUse(packages)
    await this.byTheClock(areaId, packages, entries, result)
    for (const { kind, source, all } of sourcesOf(entries)) {
      if (signal?.aborted) break
      const startedAt = this.deps.clock.now()
      const sum = sumOf(JSON.stringify(all.map((entry) => [entry.package, entry.entry, entry.digest])))
      if (!(await this.deps.store.inArea(areaId, (tx) => claimSourceLook(tx, { kind, source, entries: sum, at: startedAt, leaseUntil: new Date(startedAt.getTime() + LEASE_MS) }), 'map.claim'))) continue
      result.looked++
      const look = await this.look(areaId, { kind, source }, all, signal).catch((error: unknown): Look => ({ ok: false, code: 'failed', message: `The look ended with an error (${error instanceof Error ? error.name : 'unknown'}).` }))
      if (signal?.aborted) break
      const failed = look.ok ? await this.note(areaId, { kind, source }, look.seen, startedAt, result).then(() => null, (error: unknown) => ({ code: 'not_written', message: `What the look found could not be written down (${error instanceof Error ? error.name : 'unknown'}).` })) : look
      if (failed) {
        result.failed++
        const { failures } = await this.deps.store.inArea(areaId, async (tx) => {
          const at = this.deps.clock.now()
          const row = await endSourceLook(tx, { kind, source }, { at, nextAt: new Date(at.getTime() + LOOK_AGAIN_AFTER_FAILURE_MS), why: failed.message, isNotSetUp: NOT_SET_UP.includes(failed.code) })
          await tellUnseen(tx, row, all, at)
          return row
        }, 'map.no_look')
        this.deps.log.warn('source_not_looked_at', { area: areaId, kind, source, code: failed.code, times: failures })
      }
    }
    // after all sources, so that a new version of a business system with its database, its service and its documents is one email
    result.told = await this.deps.store.inArea(areaId, async (tx) => {
      const told = await tellOwners(tx, this.deps.clock)
      await tellNotRightAgain(tx, this.deps.clock.now())
      await endMapTroubles(tx)
      return told
    }, 'map.tell')
    return result
  }

  // -------------------------------------------------------------------------------------------------------------------
  // What a source says now

  /**
   * A database or a service is asked with each account that the agents and workflows of a package have for it. An account with fewer rights
   * sees less, so what one of them sees is there. When one of them cannot look, that is no look: only it may see what has changed.
   */
  private async look(areaId: string, about: SourceName, entries: readonly EntryInUse[], signal?: AbortSignal): Promise<Look> {
    if (about.kind === 'document') return this.lookWith(areaId, about, about.source, entries, signal)
    const accounts = await this.accountsOf(areaId, about.source, new Set(entries.map((entry) => entry.package)))
    const best = new Map<EntryInUse, EvidenceOrNot>()
    for (const account of new Set([...accounts.values()].flat())) {
      const look = await this.lookWith(areaId, about, account, entries.filter((entry) => accounts.get(entry.package)!.includes(account)), signal)
      if (!look.ok) return look
      for (const { entry, found } of look.seen) best.set(entry, betterOf(best.get(entry), found))
    }
    return { ok: true, seen: [...best].map(([entry, found]) => ({ entry, found })) }
  }

  /** The connections of the settings that stand for a connection of these packages: the one with its name, unless somebody has an account of their own. */
  private accountsOf(areaId: string, connection: string, packages: ReadonlySet<string>): Promise<Map<string, string[]>> {
    return this.deps.store.inArea(areaId, async (tx) => {
      const found = new Map<string, string[]>()
      for (const name of packages) {
        const own = (await listAccounts(tx, name)).filter((one) => one.connection === connection).map(({ account }) => account)
        found.set(name, own.length > 0 ? own : [connection])
      }
      return found
    }, 'map.accounts')
  }

  private async lookWith(areaId: string, { kind, source }: SourceName, account: string, entries: readonly EntryInUse[], signal?: AbortSignal): Promise<Look> {
    const needOf = (entry: EntryInUse) => entry.needs.find((need) => need.kind === kind && need.ref === source)!
    if (kind === 'database') {
      const queries = entries.filter(({ needs }) => needs.some((need) => need.kind === 'database' && need.ref === source && need.query !== null))
      const answer = await this.deps.lookAtDatabase(areaId, account, { needs: entries.map((entry) => needOf(entry) as DatabaseNeed), queries: queries.map((entry) => ({ name: keyOf(entry), operation: entry.query! })) }, signal)
      if (!answer.ok) return answer
      const { now, queries: answers } = answer
      // another database, or an account whose rights were taken away: that says nothing about one table
      if (now.tables.length === 0 && entries.some((entry) => (needOf(entry) as DatabaseNeed).tables.length > 0)) return { ok: false, code: 'nothing_there', message: `The account of the connection "${account}" sees no table at all.` }
      return { ok: true, seen: await each(entries, (entry) => databaseEvidence(needOf(entry) as DatabaseNeed, now, entry.title, answers.get(keyOf(entry)) ?? null)) }
    }
    if (kind === 'service') {
      const answer = await this.deps.descriptionOf(areaId, account, signal)
      if (!answer.ok) return answer
      const service = DescribedService.read(answer.text, answer.path)
      if (!(service instanceof DescribedService)) return { ok: false, code: 'no_openapi', message: service.why }
      return { ok: true, seen: await each(entries, (entry) => service.evidence(needOf(entry) as ServiceNeed)) }
    }
    const { documentsFolder } = this.deps.settingsOf(areaId)
    const answer: DocumentLook = documentsFolder === null ? { ok: false, code: 'no_folder_named', message: 'The settings of the area name no folder with documents.' } : await lookAtDocument(documentsFolder, source)
    if (!answer.ok) return answer
    return { ok: true, seen: await each(entries, (entry) => ({ ok: true, evidence: documentEvidence(needOf(entry) as DocumentNeed, answer.now) })) }
  }

  // -------------------------------------------------------------------------------------------------------------------
  // What it means

  private async note(areaId: string, about: SourceName, seen: readonly Seen[], startedAt: Date, result: RoundResult): Promise<void> {
    const { store, clock, settingsOf, log } = this.deps
    const askForMs = settingsOf(areaId).confirmWithinDays * DAY
    const counts = { stopped: 0, asked: 0, freed: 0 }
    await store.inArea(areaId, async (tx) => {
      await holdEntryStates(tx)
      const at = clock.now()
      const facts = new Map((await listEntryFacts(tx, about, seen.map(({ entry }) => entry))).map((row) => [keyOf(row), row]))
      const known = new Map((await listFindings(tx, about)).map((row) => [keyOf(row), row]))
      const kept: EntryFactsRow[] = []
      const right: EntryInUse[] = []
      const open: Array<Pick<Decision, 'state' | 'until'>> = []
      const unclear: string[] = []
      const events = new Events()
      for (const { entry, found } of seen) {
        const before = known.get(keyOf(entry)) ?? null
        if (!found.ok) {
          unclear.push(`"${entry.entry}" of the package "${entry.package}": ${found.why}`)
          if (before) open.push(before)
          continue
        }
        const { evidence } = found
        const row = facts.get(keyOf(entry))
        const base = row?.digest === entry.digest ? row : null
        const { changes, accepted } = openChanges(base, evidence)
        const decision = decide(changes, before, { at, digest: entry.digest, askForMs })
        if (decision === null) {
          const facts = base === null ? evidence.facts : withNew(base.facts as unknown as Facts, evidence.facts)
          if (facts !== null) kept.push({ package: entry.package, entry: entry.entry, digest: entry.digest, facts: facts as unknown as Json, accepted })
          right.push(entry)
          if (before && (await this.free(tx, before, entry.digest, at))) events.freed.push(entry)
          continue
        }
        open.push(decision)
        const { isNews, ...state } = decision
        await putFinding(tx, { ...about, ...nameOf(entry), ...state, isNews, changes: changes.map(({ effect, code, place, text }) => ({ effect, code, place, text })), evidence: evidence as unknown as Json, usedBy: entry.usedBy() })
        if (isNews && state.state === 'asked') events.asked.push(entry)
        if (state.state !== 'stopped' && before?.state !== 'stopped') continue
        const became = await settleEntry(tx, entry, at)
        if (became === 'stopped') events.stopped.push(entry)
        if (became === 'free') events.freed.push(entry)
      }
      await putEntryFacts(tx, about, kept, at)
      for (const [name, entries] of Map.groupBy(right, (entry) => entry.package)) await touchEntries(tx, name, entries.map(({ entry }) => entry), at)
      const { isUnclearNew } = await endSourceLook(tx, about, { at, nextAt: nextLook(startedAt, at, open), unclear: unclear.length === 0 ? null : sumOf(unclear.join('\n')) })
      if (isUnclearNew) await addTrouble(tx, { code: 'map.unclear', about: { kind: about.kind, source: about.source }, message: `Nobody can tell whether these entries are still right. ${listed(unclear)}`, at })
      Object.assign(counts, await events.write(tx, clock, about))
    }, 'map.note')
    for (const key of ['stopped', 'asked', 'freed'] as const) result[key] += counts[key]
    if (counts.stopped + counts.asked > 0) log.warn('source_changed', { area: areaId, kind: about.kind, source: about.source, stopped: counts.stopped, asked: counts.asked })
  }

  /** What changes without a look: the last day of an entry comes or is over, the owner did not answer in time, or nobody uses the entry any more. */
  private async byTheClock(areaId: string, packages: readonly AgentPackage[], entries: readonly EntryInUse[], result: RoundResult): Promise<void> {
    await this.deps.store.inArea(areaId, async (tx) => {
      const area = await getArea(tx)
      if (!area) return
      await holdEntryStates(tx)
      const at = this.deps.clock.now()
      const today = dayOf(at, area.timeZone)
      const soon = dayAfter(today, END_NOTICE_DAYS)
      const inUse = new Map(entries.map((entry) => [keyOf(entry), entry]))
      const ending = new Map(entries.filter(({ lastDay }) => lastDay !== null && lastDay <= soon).map((entry) => [keyOf(entry), entry]))
      const known = await listFindings(tx)
      const events = new Events()
      for (const finding of known) {
        const entry = inUse.get(keyOf(finding))
        if (finding.kind === 'dates' ? !ending.has(keyOf(finding)) : !entry?.needs.some((need) => need.kind === finding.kind && need.ref === finding.source)) {
          if (await this.free(tx, finding, entry?.digest, at)) events.freed.push(finding)
        } else if (finding.kind !== 'dates' && finding.state === 'asked' && finding.until! <= at) {
          await stopFinding(tx, finding)
          await hurrySourceLook(tx, { kind: finding.kind, source: finding.source }, at)
          if ((await settleEntry(tx, finding, at)) === 'stopped') events.stopped.push(finding)
        }
      }
      const dated = new Map(known.filter(({ kind }) => kind === 'dates').map((row) => [keyOf(row), row]))
      for (const [key, entry] of ending) {
        const before = dated.get(key)
        const isOver = entry.lastDay! < today
        const text = `Its last day ${isOver ? 'was' : 'is'} ${entry.lastDay}.`
        const seen = sumOf(text)
        if (before?.seen === seen && before.digest === entry.digest) continue
        // the same day in another version of the entry is no news as long as it is still to come
        const isNews = isOver || before?.seen !== seen
        await putFinding(tx, {
          ...nameOf(entry), kind: 'dates', source: '', state: isOver ? 'stopped' : 'asked', until: isOver ? null : endOfDay(entry.lastDay!, area.timeZone), foundAt: isNews ? at : before!.foundAt, isNews, seen,
          changes: [{ effect: isOver ? 'broken' : 'maybe', code: isOver ? 'over' : 'ends', place: 'valid', text }], evidence: null, usedBy: entry.usedBy(),
        })
        if (isNews && !isOver) events.asked.push(entry)
        const became = await settleEntry(tx, entry, at)
        if (became === 'stopped') events.stopped.push(entry)
        if (became === 'free') events.freed.push(entry)
      }
      await tellLastDays(tx, { ending: [...ending.values()].filter(({ lastDay }) => lastDay! >= today), older: olderDays(packages, soon) }, at)
      const watched = new Set(sourcesOf(entries).map(({ kind, source }) => `${kind} ${source}`))
      for (const look of await listSourceLooks(tx)) if (!watched.has(`${look.kind} ${look.source}`)) await deleteSourceLook(tx, look)
      const counts = await events.write(tx, this.deps.clock, null)
      result.stopped += counts.stopped
      result.asked += counts.asked
      result.freed += counts.freed
    }, 'map.clock')
  }

  /** The finding is over. True when the entry is used again. */
  private async free(tx: AreaTx, finding: FindingRow, digest: string | undefined, at: Date): Promise<boolean> {
    await deleteFinding(tx, finding)
    return (await settleEntry(tx, { package: finding.package, entry: finding.entry, digest }, at)) === 'free'
  }
}

/** What the account says that sees the most of what the entry needs. */
function betterOf(one: EvidenceOrNot | undefined, other: EvidenceOrNot): EvidenceOrNot {
  if (!one?.ok) return other.ok || !one ? other : one
  const faults = ({ missing, wrong }: Evidence) => missing.length + wrong.length
  return other.ok && faults(other.evidence) < faults(one.evidence) ? other : one
}

/** What becomes of entries in one transaction, for the record of the area. */
class Events {
  readonly stopped: EntryName[] = []
  readonly asked: EntryName[] = []
  readonly freed: EntryName[] = []

  /** Call it last: it holds the area until the transaction ends. `about` is null for what happens by the clock. */
  async write(tx: AreaTx, clock: Pick<Clock, 'now'>, about: SourceName | null): Promise<Pick<RoundResult, 'stopped' | 'asked' | 'freed'>> {
    for (const [type, all] of [['map.stopped', this.stopped], ['map.asked', this.asked], ['map.freed', this.freed]] as const) {
      for (let from = 0; from < all.length; from += MOST_IN_AN_EVENT) {
        const entries = all.slice(from, from + MOST_IN_AN_EVENT).map(({ package: name, entry }) => ({ package: name, entry }))
        await addAreaEvent(tx, clock, { type, v: 1, actor: { kind: 'system' }, details: { ...(about && { kind: about.kind, source: about.source }), entries } })
      }
    }
    return { stopped: this.stopped.length, asked: this.asked.length, freed: this.freed.length }
  }
}
const MOST_IN_AN_EVENT = 100

const nameOf = ({ package: name, entry, title, owner, digest }: EntryInUse) => ({ package: name, entry, title, owner, digest })

/**
 * The changes since the entry was right, without those that its owner has accepted. An accepted one that is not there any more is
 * forgotten: a column that came back and goes away again is another change.
 */
function openChanges(base: Pick<EntryFactsRow, 'facts' | 'accepted'> | null, evidence: Evidence): { changes: Change[]; accepted: string[] } {
  const all = changesFor((base?.facts ?? null) as unknown as Facts | null, evidence)
  const isAccepted = (change: Change) => base?.accepted.includes(nameOfChange(change)) ?? false
  return { changes: all.filter((change) => !isAccepted(change)), accepted: all.filter(isAccepted).map(nameOfChange) }
}

/** Each source once, with the entries that rest on it. */
export function sourcesOf(entries: readonly EntryInUse[]): Array<SourceName & { all: EntryInUse[] }> {
  const found = new Map<string, SourceName & { all: EntryInUse[] }>()
  for (const entry of entries) {
    for (const { kind, ref } of entry.needs) {
      const one = found.get(`${kind} ${ref}`) ?? { kind, source: ref, all: [] }
      one.all.push(entry)
      found.set(`${kind} ${ref}`, one)
    }
  }
  return [...found.values()]
}

async function each(entries: readonly EntryInUse[], work: (entry: EntryInUse) => EvidenceOrNot): Promise<Seen[]> {
  const seen: Seen[] = []
  let since = performance.now()
  for (const entry of entries) {
    seen.push({ entry, found: work(entry) })
    if (performance.now() - since < PAUSE_EVERY_MS) continue
    await new Promise((resolve) => setImmediate(resolve))
    since = performance.now()
  }
  return seen
}
