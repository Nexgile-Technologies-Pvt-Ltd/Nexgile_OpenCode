/**
 * The rules of the whole organisation in this Runtime (SAF-1, #2033): the one place where the program asks for them, and where a new version comes in,
 * from Studio or by hand. The answer comes from memory. Every copy of the Runtime looks into the database every two seconds, so a version holds
 * everywhere within seconds, also for a run that waits, and a copy that is killed loses nothing.
 *
 * What was taken holds until a newer version comes: also when Studio is away for weeks, when the Runtime leaves Studio, and when the key that has
 * signed it is not trusted any more. Only `end`, a command on the server, takes it away.
 */
import { readRulesFile, type RulesRefusal, verifyRules } from '@nexgile/agent-spec/content-rules'
import { howToTurnOn } from '@nexgile/agent-spec/parts'
import type { TrustedKey } from '@nexgile/agent-spec/release'
import { eachOf } from '../clock/index.ts'
import type { AreaChecks } from '../company-checks/index.ts'
import { chosenLines, type ContentPolicy } from '../content-checks/index.ts'
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent, type AreaEventInput, type RuntimeKeys } from '../record/index.ts'
import {
  addOrganizationRules, type AdminTx, type AreaActor, holdOrganizationRules, listOrganizationRules, listRulesForRecord, lookAtOrganizationRules, type RulesChoiceRow, type RulesEndRow, type RulesRow, type RulesVersionRow, settleTroubles, type Store,
  takeRulesForRecord,
} from '../store/index.ts'
import type { StudioTrust } from '../studio-trust/index.ts'
import { type HeldRules, holdRules, type NotHeld, partOfRule, type ServerHere, withChecks, withRules } from './held.ts'
import { checkRulesSeal, sealRules } from './seal.ts'

export interface OrganizationRulesOptions {
  store: Pick<Store, 'inArea' | 'asAdministrator'>
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  /** The keys of the settings that releases are signed with too. */
  trusted: readonly TrustedKey[]
  /** Those that people trust on a page (FIN-6). They can be others with each call. */
  pageKeys?: Pick<StudioTrust, 'trusted' | 'known'>
  /** The servers of the company that the settings name. */
  servers: readonly ServerHere[]
  /** What the settings file says about versions from Studio. Null: an administrator decides on the page. */
  fileTakes: boolean | null
  /** Whether the area has a model that says what a text is about. */
  hasJudge(areaId: string, role?: string | null): boolean
  /** Whether it has this one, or one for the search by meaning. Either of them sorts by the topics that agents may speak about. */
  sortsTopics(areaId: string): boolean
  /** Whether the area holds the sentences of an answer against what was read (`answer_sources`). */
  holdsSentences(areaId: string): boolean
  /** Whether it looks what a text is about, and whether it has sense, before an agent is asked (`organization_rules`). */
  holdsTopics(areaId: string): boolean
  log: { info(event: string, details: Record<string, string | number | null>): void; warn(event: string, details: Record<string, string | number | null>): void }
}

/** Who has done it, as the record of each area says it. */
export type RulesActor = { kind: 'studio' } | { kind: 'person'; id: string } | { kind: 'server'; name: string }
const nameOf = (by: RulesActor): string => (by.kind === 'studio' ? 'studio' : by.kind === 'person' ? by.id : `server:${by.name}`)

export type TakeResult = { kind: 'taken' | 'there_already'; number: number } | { kind: 'refused'; reason: RulesRefusal; message: string }

export interface RulesNow {
  held: HeldRules | null
  /** How the version came here. */
  taken: { by: string; at: Date } | null
  /** Whether versions come in from Studio by themselves. Null: nobody has decided. */
  takes: boolean | null
  /** The settings file says so, and no page can change it. */
  isLocked: boolean
  choice: { by: string; at: Date; reason: string } | null
  /** The newest version of which Studio has told, when it does not hold here, and why. */
  offered: OfferedRules | null
}

export interface OfferedRules {
  number: number
  /** `undecided`: nobody has said whether versions of Studio come in. `not_wanted`: they do not. `away`, `not_found`: the file did not come. Else a `RulesRefusal`. */
  problem: string
}

export const RULES_TROUBLE = 'rules.not_held'
export const RULES_NOT_TAKEN = 'rules.not_taken'
const WHY_NOT_TAKEN: Record<string, string> = {
  undecided: 'Nobody has decided yet whether this Runtime takes the versions of Studio. An administrator of every area does it on the page "Overview", or the settings file does ("studio.contentRules").',
  away: 'Its file did not arrive. The Runtime tries again every minute.',
  not_found: 'Studio does not have its file any more. The Runtime takes the next version.',
  unknown_key: 'It is signed with a key that this Runtime does not trust. When it is the right one, put it into the settings ("releases.keys"), or trust it on the page "Studio", where the settings allow that.',
  key_revoked: 'Its signature is of a key that the settings call revoked.',
  key_expired: 'Its signature is of a key whose time is over.',
  bad_signature: 'Its signature does not fit: somebody has changed the file.',
  format_too_new: 'It is written for a newer version of this program. Install that.',
  other_organization: 'It is of another organization than the rules that hold here. When that is right, end those first at the server: rules end.',
}
const WHY: Record<Exclude<NotHeld['why'], 'no_part'>, string> = {
  not_known: 'This version of the Runtime does not know it. Install a newer one.',
  no_server: 'The settings file has no server with this id or of this kind under "checks".',
  no_places: 'The version does not say which texts go to this service of a cloud. Name the places in Studio.',
  not_allowed: 'The same rules let no text go to this service of a cloud ("clouds"), so it is not asked. Take one of the two out in Studio.',
  no_judge: 'This area has no model for it ("models.judge", or the role that the rules name).',
}
const partOff = (part: string): string => `The part "${part}" is off in this area. ${howToTurnOn([part])}`

/** Areas whose records are written at the same time. The others who ask the database meanwhile need their connections. */
const RECORDS_AT_ONCE = 4
const NOTHING: Omit<RulesNow, 'takes' | 'isLocked' | 'offered'> = { held: null, taken: null, choice: null }

export class OrganizationRules {
  private state = NOTHING
  private choice: boolean | null = null
  private offered: OfferedRules | null = null
  private change = -1
  private readonly told = new Set<number>()
  private readonly listeners = new Set<() => void>()
  private looking: Promise<void> | undefined

  constructor(private readonly options: OrganizationRulesOptions) {}

  /** The version that holds now. It comes from memory and never waits. */
  get held(): HeldRules | null {
    return this.state.held
  }

  get now(): RulesNow {
    const { fileTakes } = this.options
    return { ...this.state, takes: fileTakes ?? this.choice, isLocked: fileTakes !== null, offered: this.offered }
  }

  /** The value of a setting of an area with the rules of the organisation above it. `name`: `content`, `checks`, or another one, of which they say nothing. */
  above(name: string, value: unknown): unknown {
    const { held } = this.state
    if (held === null || (name !== 'content' && name !== 'checks')) return value
    const known = this.joined.get(value as object)
    if (known) return known
    const joined = name === 'content' ? withRules(held, value as ContentPolicy) : withChecks(held, value as AreaChecks)
    this.joined.set(value as object, joined)
    return joined
  }
  /** By the value of the area: a text is looked at every few milliseconds, and a version comes once a month. */
  private joined = new WeakMap<object, object>()

  /** What of the version does not hold: everywhere, and in this area. */
  notHeldIn(areaId: string): NotHeld[] {
    const { held } = this.state
    if (!held) return []
    const { hasJudge, sortsTopics, holdsSentences, holdsTopics } = this.options
    const { content } = held
    const lacks: Array<[what: string, why: NotHeld['why']]> = []
    if (content?.topics.length && !hasJudge(areaId)) lacks.push(['content.topics', 'no_judge'])
    if (content?.sources && !holdsSentences(areaId)) lacks.push(['content.sources', 'no_part'])
    if (content?.whatWasDone && !holdsSentences(areaId)) lacks.push(['content.whatWasDone', 'no_part'])
    if (content?.everyQuestion && !holdsSentences(areaId)) lacks.push(['content.everyQuestion', 'no_part'])
    if (content?.messagesToOne && !holdsTopics(areaId)) lacks.push(['content.messagesToOne', 'no_part'])
    if (content?.belowEmails && !holdsTopics(areaId)) lacks.push(['content.belowEmails', 'no_part'])
    if (content?.onlyTopics.length && !(holdsTopics(areaId) && sortsTopics(areaId))) lacks.push(['content.onlyTopics', holdsTopics(areaId) ? 'no_judge' : 'no_part'])
    if (content?.sense && !holdsTopics(areaId)) lacks.push(['content.sense', 'no_part'])
    if (content && !holdsTopics(areaId)) for (const line of chosenLines(content)) lacks.push([line, 'no_part'])
    if (content?.judged && !(holdsTopics(areaId) && hasJudge(areaId, content.judged.model))) lacks.push(['content.judged', holdsTopics(areaId) ? 'no_judge' : 'no_part'])
    return [...held.notHeld, ...lacks.map(([what, why]) => ({ what, why, area: areaId }))]
  }

  /** Is told after another version or another choice came to this copy of the program. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Looks once whether something has changed. It rejects when the database does not answer: then what held before holds. */
  async look(): Promise<void> {
    const before = this.looking
    if (before) await before.catch(() => {})
    this.looking ??= this.lookNow().finally(() => (this.looking = undefined))
    await this.looking
  }

  private async lookNow(): Promise<void> {
    const { store } = this.options
    const { change, behind } = await store.asAdministrator(lookAtOrganizationRules, 'rules.look')
    if (change !== this.change) {
      const { version, choice } = await store.asAdministrator((tx) => this.newest(tx), 'rules.read')
      const read = version && (await readRulesFile(version.file))
      const held = version && read ? holdRules({ ...read, signed_by: [] }, this.options.servers) : null
      this.state = { held, taken: version && { by: version.by, at: version.at }, choice: choice && { by: choice.by, at: choice.at, reason: choice.reason } }
      this.choice = choice?.takes ?? null
      this.joined = new WeakMap()
      const isFirst = this.change === -1
      this.change = change
      if (!isFirst) for (const listener of this.listeners) listener()
    }
    await this.writeInRecords(behind, change)
  }

  /** The newest version and the newest choice that this Runtime has sealed. */
  private async newest(tx: AdminTx): Promise<{ version: RulesVersionRow | null; choice: RulesChoiceRow | null; last: number }> {
    const last = (await lookAtOrganizationRules(tx)).change
    if (last === 0) return { version: null, choice: null, last }
    const end = (await this.newestOf(tx, 'end')) as RulesEndRow | null
    const version = (await this.newestOf(tx, 'version')) as RulesVersionRow | null
    return { version: version && version.change > (end?.change ?? 0) ? version : null, choice: (await this.newestOf(tx, 'choice')) as RulesChoiceRow | null, last }
  }

  private async newestOf(tx: AdminTx, kind: RulesRow['kind']): Promise<RulesRow | null> {
    let before: number | undefined
    for (;;) {
      const [row] = await listOrganizationRules(tx, kind, before === undefined ? {} : { before })
      if (!row || (await this.isOurs(row))) return row ?? null
      before = row.change
    }
  }

  private async isOurs(row: RulesRow): Promise<boolean> {
    const seal = checkRulesSeal(this.options.keys, row)
    if (seal === 'right') return true
    // a key of the settings is gone, and the signature of the version still says whose words these are
    if (seal === 'no_key' && row.kind === 'version') {
      const keys = [...this.options.trusted, ...(this.options.pageKeys?.known ?? [])].map(({ name, public_key }) => ({ name, public_key, state: 'active' as const }))
      if ((await verifyRules(row.file, { keys, has: null })).ok) return true
    }
    if (!this.told.has(row.change)) {
      this.told.add(row.change)
      this.options.log.warn('organization_rules_not_ours', { change: row.change, kind: row.kind, why: seal === 'no_key' ? `it was sealed with the key "${row.keyId}", which the settings do not have` : 'its seal does not fit: somebody has written into the database' })
    }
    return false
  }

  /** The link says which version of Studio does not hold here. Null: none, or there is no Studio. */
  offer(offered: OfferedRules | null): void {
    if (offered?.number === this.offered?.number && offered?.problem === this.offered?.problem) return
    this.offered = offered
    for (const listener of this.offers) listener()
  }
  private readonly offers = new Set<() => void>()
  /** Is told when `now.offered` is another one. */
  onOffer(listener: () => void): () => void {
    this.offers.add(listener)
    return () => void this.offers.delete(listener)
  }

  // ── what comes in ──────────────────────────────────────────────────────────

  /** Takes a version, when its signature, its organisation and its number are right. */
  async take(file: Uint8Array, by: RulesActor): Promise<TakeResult> {
    const { store, clock, keys, pageKeys, log } = this.options
    const trusted = [...this.options.trusted, ...(pageKeys?.trusted ?? [])]
    const result = await store.asAdministrator(async (tx): Promise<TakeResult> => {
      await holdOrganizationRules(tx)
      const { version: before, last } = await this.newest(tx)
      const known = before && (await readRulesFile(before.file))
      const read = await verifyRules(file, { keys: trusted, now: clock.now(), has: null })
      if (!read.ok) return { kind: 'refused', reason: read.reason, message: read.message }
      const { number, digest, organization } = read.version
      if (before?.digest === digest) return { kind: 'there_already', number }
      const again = await verifyRules(file, { keys: trusted, now: clock.now(), has: before && { organization: known?.organization ?? { id: before.organization, name: before.organization }, number: before.number } })
      if (!again.ok) return { kind: 'refused', reason: again.reason, message: again.message }
      await addOrganizationRules(tx, sealRules(keys, { kind: 'version', change: last + 1, number, organization: organization.id, digest, file, by: nameOf(by), reason: read.version.reason, at: clock.now() }))
      return { kind: 'taken', number }
    }, 'rules.take')
    if (result.kind === 'taken') {
      log.info('organization_rules_taken', { number: result.number, by: nameOf(by) })
      await this.hear()
    }
    return result
  }

  /** Whether versions come in from Studio by themselves from now on. False: the settings file says it, and nobody else. */
  async choose(takes: boolean, by: RulesActor, reason: string): Promise<boolean> {
    if (this.options.fileTakes !== null) return false
    await this.add({ kind: 'choice', takes }, by, reason)
    return true
  }

  /** The version holds no more, and the Runtime may take that of another organisation. False: there was none. */
  async end(by: RulesActor, reason: string): Promise<boolean> {
    const isThere = await this.options.store.asAdministrator(async (tx) => (await this.newest(tx)).version !== null, 'rules.read')
    if (isThere) await this.add({ kind: 'end' }, by, reason)
    return isThere
  }

  private async add(what: { kind: 'choice'; takes: boolean } | { kind: 'end' }, by: RulesActor, reason: string): Promise<void> {
    const { store, clock, keys } = this.options
    await store.asAdministrator(async (tx) => {
      await holdOrganizationRules(tx)
      const { change } = await lookAtOrganizationRules(tx)
      await addOrganizationRules(tx, sealRules(keys, { ...what, change: change + 1, by: nameOf(by), reason, at: clock.now() }))
    }, `rules.${what.kind}`)
    await this.hear()
  }

  /** This copy of the program works with it before anybody gets an answer. When it cannot look now, it does so in two seconds. */
  private hear = (): Promise<void> => this.look().catch(() => {})

  // ── the record of each area ────────────────────────────────────────────────

  /**
   * Whichever copy comes first writes what the record of an area lacks, so none is missing after a copy was killed. Whoever brings a version waits for it,
   * so with hundreds of areas a few are written at the same time.
   */
  private async writeInRecords(areas: readonly string[], change: number): Promise<void> {
    if (areas.length === 0) return
    const { store, clock } = this.options
    const all = await store.asAdministrator((tx) => listRulesForRecord(tx, 0), 'rules.record')
    await eachOf(areas, RECORDS_AT_ONCE, (areaId) => store.inArea(areaId, async (tx) => {
      const last = await takeRulesForRecord(tx, change)
      if (last === null) return
      for (const row of all.filter((one) => one.change > last && one.change <= change)) await addAreaEvent(tx, clock, { ...eventOf(row), actor: actorOf(row.by) })
    }, 'rules.record'))
  }

  /** The operators of an area hear what of the version does not hold there, and that it does when it does. */
  async tell(areaId: string): Promise<void> {
    const { store, clock } = this.options
    const { held } = this.state
    const lacks = this.notHeldIn(areaId).slice(0, 50)
    // whoever does not want them knows it, and a file that is late for a minute is no trouble
    const offered = this.offered?.problem === 'not_wanted' ? null : this.offered
    await store.inArea(areaId, (tx) => settleTroubles(tx, RULES_NOT_TAKEN, offered ? [{ about: { rules: 'studio' }, message: `Studio has version ${offered.number} of the rules of the organization, and it does not hold here. ${WHY_NOT_TAKEN[offered.problem] ?? `It was refused (${offered.problem}).`} ${held ? `Version ${held.version.number} holds until then.` : 'Until then, the areas have only rules of their own.'}` }] : [], clock.now()), 'rules.trouble')
    await store.inArea(areaId, (tx) => settleTroubles(tx, RULES_TROUBLE, lacks.map(({ what, why }) => ({ about: { rule: what }, message: `"${what}" of the rules of the organization (version ${held!.version.number}) does not hold here. ${why === 'no_part' ? partOff(partOfRule(what)) : WHY[why]} Everything else of the version holds.` })), clock.now()), 'rules.trouble')
  }
}

/** Whoever has done it at the server or through Studio is no person of this Runtime: their name stands in the details. */
const actorOf = (by: string): AreaActor => (by === 'studio' || by.startsWith('server:') ? { kind: 'system' } : { kind: 'person', id: by })

type ForRecord = Awaited<ReturnType<typeof listRulesForRecord>>[number]
function eventOf(row: ForRecord): Pick<AreaEventInput, 'type' | 'v' | 'details'> {
  const { kind, by, reason, number, organization, digest, takes } = row as { kind: RulesRow['kind']; by: string; reason: string } & Partial<Pick<RulesVersionRow, 'number' | 'organization' | 'digest'> & Pick<RulesChoiceRow, 'takes'>>
  switch (kind) {
    case 'version': return { type: 'organization_rules.taken', v: 1, details: { number: number!, organization: organization!, digest: digest!, by, reason } }
    case 'choice': return { type: 'organization_rules.choice', v: 1, details: { takes: takes!, by, reason } }
    case 'end': return { type: 'organization_rules.ended', v: 1, details: { by, reason } }
  }
}
