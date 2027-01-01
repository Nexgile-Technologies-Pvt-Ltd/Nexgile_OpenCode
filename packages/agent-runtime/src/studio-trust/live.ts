/**
 * With whom in Studio this Runtime is connected, and whose signature under a release counts (FIN-6, #2101): the one place where the program asks
 * for the keys that people trust on a page, and where they change. The answer comes from memory. Every copy of the Runtime looks into the database
 * every two seconds, so a key that was taken back counts nowhere within seconds, and a copy that is killed loses nothing.
 *
 * One person asks, and another one agrees. One alone can take a key back. The keys of the settings file stand above all of this: what is said
 * there about a key holds, whatever a page says about the same one.
 */
import { readPublicKey, type TrustedKey } from '@nexgile/agent-spec/release'
import { eachOf } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent, type AreaEventInput, type RuntimeKeys } from '../record/index.ts'
import { addStudioTrust, type AdminTx, type AreaActor, holdStudioTrust, listStudioTrust, lookAtStudioTrust, type Store, takeTrustForRecord, type TrustRow } from '../store/index.ts'
import { checkTrustSeal, sealTrust, type UnsealedTrust } from './seal.ts'
import { isTooOld, type LostLine, type PageKey, stateOf, type TrustRequest, type TrustState } from './state.ts'

export interface StudioTrustOptions {
  store: Pick<Store, 'inArea' | 'asAdministrator'>
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  /** The keys of the settings file ("releases.keys"). */
  inFile: readonly TrustedKey[]
  /** Whether the settings file lets people trust a key on a page ("studio.onPages"). False: what they have trusted before does not count. */
  isOn: boolean
  log: { info(event: string, details: Record<string, string | number | null>): void; warn(event: string, details: Record<string, string | number | null>): void }
}

/** Whoever connects may also be somebody at the server. A key is only ever trusted by two people who are signed in. */
export type ConnectedBy = { kind: 'person'; id: string } | { kind: 'server'; name: string }
const nameOf = (by: ConnectedBy): string => (by.kind === 'person' ? by.id : `server:${by.name}`)

/** `in_file`: the settings file names this key, and it alone says whether it counts. `name_taken`: another key that counts has this name. */
export type AskResult = { kind: 'asked'; request: number } | { kind: 'off' | 'not_a_key' | 'private_key' | 'in_file' | 'trusted' | 'asked_before' | 'name_taken' }
/** `gone`: it was answered, or there is none. `own`: whoever asked cannot agree. */
export type AnswerResult = { kind: 'done' } | { kind: 'off' | 'gone' | 'too_old' | 'own' | 'in_file' | 'name_taken' }

/** Areas whose records are written at the same time. The others who ask the database meanwhile need their connections. */
const RECORDS_AT_ONCE = 4
const NOTHING: TrustState = { keys: new Map(), requests: [] }

export class StudioTrust {
  private state = NOTHING
  /** Of the settings file, by their ids. */
  private inFile: Map<string, TrustedKey> | null = null
  private change = -1
  private readonly told = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private looking: Promise<void> | undefined

  constructor(private readonly options: StudioTrustOptions) {}

  /** The keys of releases of the page. A key that the settings file names is not among them. `revoked`: somebody has taken it back. */
  get trusted(): readonly TrustedKey[] {
    return this.options.isOn ? this.ofPage.map(({ name, publicKey, ended }) => ({ name, public_key: publicKey, state: ended === null ? 'active' : 'revoked' })) : []
  }

  /** The keys that two people have trusted once, whatever became of it, also while the page is off: a release that is here stays readable. */
  get known(): readonly TrustedKey[] {
    return this.ofPage.map(({ name, publicKey }) => ({ name, public_key: publicKey, state: 'active' }))
  }

  private get ofPage(): PageKey[] {
    return [...this.state.keys.values()].filter(({ signingKey }) => !this.inFile?.has(signingKey))
  }

  /** The number of the newest change that this copy of the program has seen. */
  get seen(): number {
    return Math.max(0, this.change)
  }

  get now(): { isOn: boolean; keys: PageKey[]; requests: TrustRequest[]; /** By their ids. */ inFile: ReadonlyMap<string, TrustedKey> } {
    const at = this.options.clock.now()
    return { isOn: this.options.isOn, keys: this.ofPage, requests: this.state.requests.filter((one) => !isTooOld(one, at) && !this.inFile?.has(one.signingKey)), inFile: this.inFile ?? new Map() }
  }

  /** Is told after another change came to this copy of the program. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Looks once whether something has changed. It rejects when the database does not answer: then what held before holds. */
  async look(): Promise<void> {
    // who asks while it looks waits for a new look: that one may have begun before the change
    const before = this.looking
    if (before) await before.catch(() => {})
    this.looking ??= this.lookNow().finally(() => (this.looking = undefined))
    await this.looking
  }

  private async lookNow(): Promise<void> {
    const { store } = this.options
    this.inFile ??= await idsOf(this.options.inFile)
    const { change, behind } = await store.asAdministrator(lookAtStudioTrust, 'studio_trust.look')
    if (change < this.change) {
      this.tellOnce(`before ${change}`, 'studio_trust_lines_missing', { change: change + 1, missing: this.change - change })
      return
    }
    if (change !== this.change) {
      const rows = await store.asAdministrator((tx) => this.ours(tx, change), 'studio_trust.read')
      const isFirst = this.change === -1
      this.state = stateOf(rows)
      this.change = change
      if (!isFirst) for (const listener of this.listeners) listener()
    }
    await this.writeInRecords(behind, change)
  }

  /**
   * The changes up to this one. In place of one that is gone, or that this Runtime has not sealed, stands that it is lost. One that only takes
   * trust away counts all the same, whoever wrote it.
   */
  private async ours(tx: AdminTx, last: number): Promise<Array<TrustRow | LostLine>> {
    const { keys } = this.options
    const rows = new Map((await listStudioTrust(tx)).map((row) => [row.change, row]))
    const gone: number[] = []
    const all = Array.from({ length: last }, (_, at): TrustRow | LostLine => {
      const change = at + 1
      const row = rows.get(change)
      if (!row) {
        gone.push(change)
        return { kind: 'lost', change }
      }
      const seal = checkTrustSeal(keys, row)
      if (seal === 'right') return row
      this.tellOnce(`${change}`, 'studio_trust_not_ours', { change, kind: row.kind, why: seal === 'no_key' ? `it was sealed with the key "${row.keyId}", which the settings do not have` : 'its seal does not fit: somebody has written into the database' })
      return row.kind === 'key_ended' || row.kind === 'key_refused' ? row : { kind: 'lost', change }
    })
    if (gone.length > 0) this.tellOnce(`gone ${gone.join()}`, 'studio_trust_lines_missing', { change: gone[0]!, missing: gone.length })
    return all
  }

  private tellOnce(what: string, event: string, details: Record<string, string | number | null>): void {
    if (this.told.has(what)) return
    this.told.add(what)
    this.options.log.warn(event, details)
  }

  // ── the keys ───────────────────────────────────────────────────────────────

  /** Asks that releases with this key may be installed. Nothing changes before somebody else agrees. */
  async ask(key: { name: string; publicKey: string }, by: string, reason: string): Promise<AskResult> {
    if (/PRIVATE KEY/i.test(key.publicKey)) return { kind: 'private_key' }
    const read = await readPublicKey(key.publicKey)
    if (!read) return { kind: 'not_a_key' }
    const signingKey = read.id
    return this.write<AskResult>((state, change, at) => {
      if (this.inFile!.has(signingKey)) return { kind: 'in_file' }
      if (state.keys.get(signingKey)?.ended === null) return { kind: 'trusted' }
      if (state.requests.some((one) => one.signingKey === signingKey && !isTooOld(one, at))) return { kind: 'asked_before' }
      if (this.isNameTaken(state, key.name, signingKey)) return { kind: 'name_taken' }
      return { result: { kind: 'asked', request: change }, row: { kind: 'key_asked', change, name: key.name, signingKey, publicKey: key.publicKey, by, reason, at } }
    })
  }

  /** The second person agrees, or does not. Whoever asked can only take the request back. */
  answer(request: number, isYes: boolean, by: string, reason: string): Promise<AnswerResult> {
    return this.write<AnswerResult>((state, change, at) => {
      const asked = state.requests.find((one) => one.request === request)
      if (!asked) return { kind: 'gone' }
      const { signingKey, name } = asked
      if (isYes) {
        if (asked.by === by) return { kind: 'own' }
        if (isTooOld(asked, at)) return { kind: 'too_old' }
        // the settings file can have named it since
        if (this.inFile!.has(signingKey)) return { kind: 'in_file' }
        if (this.isNameTaken(state, name, signingKey)) return { kind: 'name_taken' }
      }
      return { result: { kind: 'done' }, row: { kind: isYes ? 'key_trusted' : 'key_refused', change, name, signingKey, answers: request, by, reason, at } }
    })
  }

  /** From now on nothing with this key is installed, and `followKeys` stops what works with it. One person is enough for that. False: it did not count. */
  async end(signingKey: string, by: string, reason: string): Promise<boolean> {
    const { kind } = await this.write<{ kind: 'done' | 'off' | 'gone' }>((state, change, at) => {
      const key = state.keys.get(signingKey)
      if (!key || key.ended !== null) return { kind: 'gone' }
      return { result: { kind: 'done' }, row: { kind: 'key_ended', change, name: key.name, signingKey, by, reason, at } }
    })
    return kind === 'done'
  }

  /** Two keys that count and have the same name could not be told apart in the record. */
  private isNameTaken({ keys }: TrustState, name: string, signingKey: string): boolean {
    const same = (other: string): boolean => asRead(other) === asRead(name)
    return [...keys.values()].some((one) => one.ended === null && one.signingKey !== signingKey && same(one.name)) || [...this.inFile!].some(([id, one]) => id !== signingKey && one.state !== 'revoked' && same(one.name))
  }

  // ── the connection ─────────────────────────────────────────────────────────

  /** The record of every area says with whom this Runtime was connected, and that it left: for the transaction that does it. Then `look`. */
  async noteIn(tx: AdminTx, kind: 'connected' | 'left', { name, organization }: { name: string; organization: string }, by: ConnectedBy, reason = ''): Promise<void> {
    await this.addIn(tx, (_, change, at) => ({ result: { kind: 'done' }, row: { kind, change, name, organization, by: nameOf(by), reason, at } }))
  }

  // ── writing ────────────────────────────────────────────────────────────────

  private async write<Result extends { kind: string }>(decide: Decide<Result>): Promise<Result | { kind: 'off' }> {
    const { store, log, isOn } = this.options
    if (!isOn) return { kind: 'off' }
    const { result, row } = await store.asAdministrator((tx) => this.addIn(tx, decide), 'studio_trust.write')
    if (row) {
      log.info(`studio_trust_${row.kind}`, { change: row.change, name: row.name, ...('signingKey' in row && { key: row.signingKey }) })
      // this copy works with it before anybody gets an answer. When it cannot look now, it does so in two seconds
      await this.look().catch(() => {})
    }
    return result
  }

  private async addIn<Result extends { kind: string }>(tx: AdminTx, decide: Decide<Result>): Promise<{ result: Result; row: UnsealedTrust | null }> {
    const { clock, keys } = this.options
    this.inFile ??= await idsOf(this.options.inFile)
    await holdStudioTrust(tx)
    // a number is never given twice, also when the last lines are gone
    const change = Math.max((await lookAtStudioTrust(tx)).change, this.change)
    const decided = decide(stateOf(await this.ours(tx, change)), change + 1, clock.now())
    if (!('row' in decided)) return { result: decided, row: null }
    await addStudioTrust(tx, sealTrust(keys, decided.row))
    return decided
  }

  // ── the record of each area ────────────────────────────────────────────────

  /** Whichever copy comes first writes what the record of an area lacks, so none is missing after a copy was killed. Whoever decides about a key waits for it. */
  private async writeInRecords(areas: readonly string[], change: number): Promise<void> {
    if (areas.length === 0) return
    const { store, clock, keys } = this.options
    // the record is signed, so nobody who writes a line by hand gets it in there
    const all = (await store.asAdministrator(listStudioTrust, 'studio_trust.record')).filter((row) => checkTrustSeal(keys, row) === 'right')
    await eachOf(areas, RECORDS_AT_ONCE, (areaId) => store.inArea(areaId, async (tx) => {
      const last = await takeTrustForRecord(tx, change)
      if (last === null) return
      for (const row of all.filter((one) => one.change > last && one.change <= change)) await addAreaEvent(tx, clock, { ...eventOf(row), actor: actorOf(row.by) })
    }, 'studio_trust.record'))
  }
}

/** Two spaces, wide letters and large ones look like the usual ones to whoever reads a name in a hurry. */
const asRead = (name: string): string => name.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase()

type Decide<Result> = (state: TrustState, change: number, at: Date) => Result | { result: Result; row: UnsealedTrust }

async function idsOf(keys: readonly TrustedKey[]): Promise<Map<string, TrustedKey>> {
  const found = new Map<string, TrustedKey>()
  for (const one of keys) {
    const key = await readPublicKey(one.public_key)
    // the same key twice, once revoked: it is revoked, as `verifyRelease` has it
    if (key && (one.state === 'revoked' || !found.has(key.id))) found.set(key.id, one)
  }
  return found
}

/** Whoever has done it at the server is no person of this Runtime: their name stands in the details. */
const actorOf = (by: string): AreaActor => (by.startsWith('server:') ? { kind: 'system' } : { kind: 'person', id: by })

function eventOf(row: TrustRow): Pick<AreaEventInput, 'type' | 'v' | 'details'> {
  const { by, reason, name } = row
  if ('organization' in row) return { type: `studio.${row.kind}`, v: 1, details: { name, organization: row.organization, by, reason } }
  return { type: `studio.${row.kind}`, v: 1, details: { name, key: row.signingKey, by, reason, ...('answers' in row && { request: row.answers }), ...(row.kind === 'key_asked' && { request: row.change }) } }
}
