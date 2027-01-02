/**
 * The hosted Runtimes for real work in the database (RDY-6; migration 0572_studio_hosted.sql says what each column is). What happens to one is steps.ts, what people do service.ts.
 *
 * As with the trials, one program at a time works on a Runtime: it takes it for a minute (`claimHosted`), says again and again that it is still there, and each of its changes holds only while the Runtime is its
 * own and still in the state that it read. Else `Moved` is thrown, and it reads again. What people change counts `edits` and, when the machine has to hear of it, `generation`.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import type {
  StudioHostedDomainProblem, StudioHostedDomainState, StudioHostedEnd, StudioHostedKeyProvider, StudioHostedPart, StudioHostedProblem, StudioHostedSize, StudioHostedState, StudioHostedStop,
} from '@nexgile/platform-client'
import { textList, uuidList } from '../../lists.ts'
import { Moved } from '../store.ts'
import { windowsOfState } from '../watch/windows.ts'
import type { KeyKind } from './keys.ts'
import type { BeginCopy } from './spec.ts'

export { Moved }
const HELD_MS = 60_000
export const STILL_HERE_MS = HELD_MS / 4

export interface HostedSignIn {
  issuer: string
  clientId: string
  hasSecret: boolean
  groupsClaim: string
  /** An address counts although the service does not say that it is verified. Left out: no. */
  trustAddresses?: boolean
  /** What the service says of itself: where its other parts are, and what it can be asked for. Null: nobody asked it yet, or it did not answer. */
  hosts: string[] | null
  scopes: string[] | null
  /** When it was asked last. */
  askedAt: string | null
  /** The services of before whose people are found by their address until that day. None: they are other people. Left out: there was no other one. */
  formerly?: FormerSignIn[]
}
export interface FormerSignIn {
  issuer: string
  /** The last day, `2027-04-01`. */
  until: string
}
export interface Refused {
  field: string
  message: string
}
/** Each part with the moment when the place said that it is not there any more. */
export type HostedProof = Partial<Record<StudioHostedPart, string>>

export interface HostedRow {
  id: string
  orgId: string
  label: string
  region: string
  state: StudioHostedState
  stopped: StudioHostedStop | null
  size: StudioHostedSize
  image: string
  orderedBy: string | null
  orderedByName: string | null
  createdAt: Date
  edits: number
  generation: number
  told: number
  /** What the machine was told last, and when. */
  asked: number
  askedAt: Date | null
  machineId: string | null
  machineRef: string | null
  machineUrl: string | null
  machineSize: StudioHostedSize | null
  machineSince: Date | null
  door: Uint8Array | null
  secrets: Uint8Array | null
  /** Whose releases it takes, as the machine was told. */
  trusted: Array<{ name: string; publicKey: string }>
  keyKind: 'ours' | 'own'
  keyProvider: StudioHostedKeyProvider | null
  keyId: string | null
  keyAt: Date
  keyAwayAt: Date | null
  keyLookedAt: Date | null
  signIn: HostedSignIn | null
  settings: string
  secretNames: string[]
  refused: Refused[]
  refusedSettings: string | null
  runtimeId: string | null
  version: string | null
  bucketAt: Date | null
  machineAt: Date | null
  databaseAt: Date | null
  keysAt: Date | null
  signInAt: Date | null
  connectedAt: Date | null
  administratorAt: Date | null
  releaseAt: Date | null
  readyAt: Date | null
  stateAt: Date
  tries: number
  nextAt: Date | null
  problem: StudioHostedProblem | null
  toldProblemAt: Date | null
  leaveAskedAt: Date | null
  leaveAskedBy: string | null
  leaveAskedByName: string | null
  exportId: string | null
  exportAt: Date | null
  exportBytes: number | null
  exportFiles: number | null
  exportSha256: string | null
  deleteAt: Date | null
  endedAt: Date | null
  endedWhy: StudioHostedEnd | null
  endedBy: string | null
  endedByName: string | null
  proof: HostedProof | null
  /** The volume of now. */
  spaceId: string
  /** The copy that its machine brings back before it begins. Null: its database is there, or it never had one. */
  begins: BeginCopy | null
  copiesAt: Date | null
  copiesChain: string | null
  copiedUntil: Date | null
  copiesProblem: 'away' | 'full' | null
  copiesLookedAt: Date | null
  /** When it is updated: 0 is Sunday. */
  windowDay: number
  windowHour: number
  windowZone: string
}

const hostedWith = (tx: Tx) => tx.fragment`
  h.id, h.org_id as "orgId", h.label, h.region, h.state, h.stopped_why as stopped, h.size, h.image, h.ordered_by as "orderedBy", o.display_name as "orderedByName", h.created_at as "createdAt", h.edits, h.generation, h.told, h.asked, h.asked_at as "askedAt",
  h.machine_id as "machineId", h.machine_ref as "machineRef", h.machine_url as "machineUrl", h.machine_size as "machineSize", h.machine_since as "machineSince", h.door_encrypted as door, h.secrets_encrypted as secrets,
  h.trusted, h.key_kind as "keyKind", h.key_provider as "keyProvider", h.key_id as "keyId", h.key_at as "keyAt", h.key_away_at as "keyAwayAt", h.key_looked_at as "keyLookedAt", h.sign_in as "signIn", h.settings,
  h.secret_names as "secretNames", h.refused, h.refused_settings as "refusedSettings", h.runtime_id as "runtimeId", h.runtime_version as version, h.bucket_at as "bucketAt", h.machine_at as "machineAt", h.database_at as "databaseAt", h.keys_at as "keysAt",
  h.sign_in_at as "signInAt", h.connected_at as "connectedAt", h.administrator_at as "administratorAt", h.release_at as "releaseAt", h.ready_at as "readyAt", h.state_at as "stateAt", h.tries, h.next_at as "nextAt", h.problem,
  h.told_problem_at as "toldProblemAt", h.leave_asked_at as "leaveAskedAt", h.leave_asked_by as "leaveAskedBy", l.display_name as "leaveAskedByName", h.export_id as "exportId", h.export_at as "exportAt",
  h.export_bytes::float8 as "exportBytes", h.export_files as "exportFiles", h.export_sha256 as "exportSha256", h.delete_at as "deleteAt", h.ended_at as "endedAt", h.ended_why as "endedWhy", h.ended_by as "endedBy",
  e.display_name as "endedByName", h.proof, coalesce(h.space_id, h.id) as "spaceId", h.begins, h.copies_at as "copiesAt", h.copies_chain as "copiesChain", h.copied_until as "copiedUntil", h.copies_problem as "copiesProblem",
  h.copies_looked_at as "copiesLookedAt", h.window_day as "windowDay", h.window_hour as "windowHour", h.window_zone as "windowZone"
  from studio_hosted h left join users o on o.id = h.ordered_by left join users l on l.id = h.leave_asked_by left join users e on e.id = h.ended_by`

export const keyOf = ({ keyKind, keyProvider, keyId }: Pick<HostedRow, 'keyKind' | 'keyProvider' | 'keyId'>): KeyKind => (keyKind === 'own' ? { kind: 'own', provider: keyProvider!, id: keyId! } : { kind: 'ours' })

// ── what people see and ask ──────────────────────────────────────────────────

/** The one of now, else the last one that ended. */
export async function findHosted(tx: OrgTx): Promise<HostedRow | null> {
  const [row] = await tx.named('studio.hosted.get')<HostedRow>`select ${hostedWith(tx)} where h.org_id = ${tx.orgId} order by h.state = 'ended', h.created_at desc, h.id desc limit 1`
  return row ?? null
}

/** `heldBy`: only while this program works on it. */
export async function readHosted(tx: OrgTx, id: string, heldBy: string | null = null): Promise<HostedRow | null> {
  const [row] = await tx.named('studio.hosted.read')<HostedRow>`select ${hostedWith(tx)} where h.org_id = ${tx.orgId} and h.id = ${id} and (${heldBy}::uuid is null or h.held_by = ${heldBy})`
  return row ?? null
}

/** The one of now, held until the end of the transaction. */
export async function lockOpenHosted(tx: OrgTx): Promise<HostedRow | null> {
  const [held] = await tx.named('studio.hosted.lock')<{ id: string }>`select id from studio_hosted where org_id = ${tx.orgId} and state <> 'ended' for no key update`
  return held ? readHosted(tx, held.id) : null
}

/** All of a region that are there now. One new one at a time in the whole installation, so that two cannot both be the last. */
export async function lockAndCountHosted(tx: OrgTx, region: string): Promise<number> {
  await tx.named('studio.hosted.count_lock')`select pg_advisory_xact_lock(hashtextextended('studio-hosted', 0))`
  return countHosted(tx, region)
}

export async function countHosted(tx: OrgTx, region: string): Promise<number> {
  const [row] = await tx.named('studio.hosted.count')<{ n: number }>`select public.studio_hosted_open(${region}) as n`
  return row!.n
}

export interface NewHosted {
  id: string
  label: string
  region: string
  size: StudioHostedSize
  image: string
  orderedBy: string | null
  key: KeyKind
  secrets: Uint8Array
  listHash: Uint8Array
  settings: string
  runtimeId: string
  /** Of its first area: it is updated in the night there. */
  timeZone: string
}

export async function insertHosted(tx: OrgTx, one: NewHosted, at: Date): Promise<void> {
  const own = one.key.kind === 'own' ? one.key : null
  await tx.named('studio.hosted.insert')`
    insert into studio_hosted (id, org_id, label, region, size, image, ordered_by, created_at, secrets_encrypted, list_hash, key_kind, key_provider, key_id, key_at, key_looked_at, settings, runtime_id, window_zone, state_at, next_at)
    values (${one.id}, ${tx.orgId}, ${one.label}, ${one.region}, ${one.size}, ${one.image}, ${one.orderedBy}, ${at}, ${one.secrets}, ${one.listHash}, ${one.key.kind}, ${own?.provider ?? null}, ${own?.id ?? null}, ${at}, ${at},
      ${one.settings}, ${one.runtimeId}, ${one.timeZone}, ${at}, ${at})`
}

/** What a person changed; the row is locked (`lockOpenHosted`). It is looked at at once, also while a program still works on what was before. `isHeard`: the machine has to hear of it. */
export async function edit(tx: OrgTx, id: string, name: string, at: Date, set: ReturnType<Tx['fragment']>, isHeard: boolean): Promise<void> {
  await tx.named(`studio.hosted.${name}`)`update studio_hosted set ${set}, edits = edits + 1, generation = generation + ${isHeard ? 1 : 0}, next_at = ${at}, tries = 0 where org_id = ${tx.orgId} and id = ${id}`
}

export interface AddressRow {
  address: string
  note: string
  addedBy: string | null
  addedByName: string | null
  addedAt: Date
}
export const listAddresses = (tx: OrgTx, id: string): Promise<AddressRow[]> =>
  tx.named('studio.hosted.addresses')<AddressRow>`
    select a.address, a.note, a.added_by as "addedBy", u.display_name as "addedByName", a.added_at as "addedAt" from studio_hosted_addresses a left join users u on u.id = a.added_by where a.org_id = ${tx.orgId} and a.hosted_id = ${id} order by a.added_at, a.address`

// ── its own name ─────────────────────────────────────────────────────────────

export interface DomainRow {
  orgId: string
  hostedId: string
  name: string
  state: StudioHostedDomainState
  provenAt: Date | null
  lookedAt: Date | null
  nextAt: Date
  tries: number
  problem: StudioHostedDomainProblem | null
  certificate: string | null
  key: Uint8Array | null
  account: Uint8Array | null
  validFrom: Date | null
  validUntil: Date | null
  toldAt: Date | null
}
const domainWith = (tx: Tx) => tx.fragment`
  d.org_id as "orgId", d.hosted_id as "hostedId", d.name, d.state, d.proven_at as "provenAt", d.looked_at as "lookedAt", d.next_at as "nextAt", d.tries, d.problem, d.certificate, d.key_encrypted as key, d.account_encrypted as account, d.valid_from as "validFrom",
  d.valid_until as "validUntil", d.told_at as "toldAt" from studio_hosted_domains d`

export async function findDomain(tx: OrgTx, hostedId: string): Promise<DomainRow | null> {
  const [row] = await tx.named('studio.hosted.domain')<DomainRow>`select ${domainWith(tx)} where d.org_id = ${tx.orgId} and d.hosted_id = ${hostedId}`
  return row ?? null
}

// ── one program works on it ──────────────────────────────────────────────────

/** The Runtime of this id, or the one that waits longest. Null: none is due, or another program works on it. */
export async function claimHosted(db: Db, me: string, at: Date, id: string | null = null): Promise<{ id: string; orgId: string } | null> {
  const [row] = await db.system(
    'studio.hosted',
    (tx) => tx.named('studio.hosted.claim')<{ id: string; orgId: string }>`
      update studio_hosted set held_by = ${me}, held_until = ${new Date(at.getTime() + HELD_MS)} where id = (
        select id from studio_hosted where next_at <= ${at} and (held_until is null or held_until < ${at}) and (${id}::uuid is null or id = ${id}) order by next_at, id limit 1 for update skip locked)
      returning id, org_id as "orgId"`,
    { name: 'studio.hosted.claim' },
  )
  return row ?? null
}

export async function holdHosted(db: Db, me: string, at: Date): Promise<void> {
  await db.system('studio.hosted', (tx) => tx.named('studio.hosted.hold')`update studio_hosted set held_until = ${new Date(at.getTime() + HELD_MS)} where held_by = ${me}`, { name: 'studio.hosted.hold' })
}

export async function leaveHosted(db: Db, me: string): Promise<void> {
  await db.system('studio.hosted', (tx) => tx.named('studio.hosted.leave_row')`update studio_hosted set held_by = null, held_until = null where held_by = ${me}`, { name: 'studio.hosted.leave_row' })
}

export type Held = Pick<HostedRow, 'id' | 'state'>

/** One change of the program that holds it. */
export async function change(tx: OrgTx, me: string, one: Held, name: string, set: ReturnType<Tx['fragment']>): Promise<HostedRow> {
  const rows = await tx.named(`studio.hosted.${name}`)`update studio_hosted set ${set} where org_id = ${tx.orgId} and id = ${one.id} and state = ${one.state} and held_by = ${me} returning 1`
  const row = rows.length > 0 ? await readHosted(tx, one.id) : null
  if (!row) throw new Moved()
  return row
}

/** Into another state. `isAsked`: somebody wanted another size, so the time that this takes does not count. */
export async function setState(tx: OrgTx, me: string, one: Held, to: StudioHostedState, at: Date, more: { stopped?: StudioHostedStop; why?: StudioHostedEnd; isAsked?: boolean } = {}): Promise<HostedRow> {
  const row = await change(tx, me, one, `to_${to}`, tx.fragment`state = ${to}, state_at = ${at}, tries = 0, problem = null, stopped_why = ${more.stopped ?? null}, ended_why = coalesce(${more.why ?? null}, ended_why), ready_at = case when ${to} = 'ready' then coalesce(ready_at, ${at}) else ready_at end`)
  if (row.readyAt) await windowsOfState(tx, row.id, one.state, to, at, more.isAsked === true)
  return row
}

/** Written down before anything is made, so that whatever a crash leaves behind has a name. The next machine has heard nothing yet. */
export const setMachine = (tx: OrgTx, me: string, one: Held & Pick<HostedRow, 'size'>, machineId: string, door: Uint8Array, at: Date): Promise<HostedRow> =>
  change(tx, me, one, 'set_machine', tx.fragment`machine_id = ${machineId}, machine_ref = null, machine_url = null, machine_size = ${one.size}, machine_since = ${at}, door_encrypted = ${door}, told = 0, asked = 0, asked_at = null`)

export const setMachineGone = (tx: OrgTx, me: string, one: Held): Promise<HostedRow> =>
  change(tx, me, one, 'set_machine_gone', tx.fragment`machine_id = null, machine_ref = null, machine_url = null, machine_size = null, machine_since = null, door_encrypted = null, told = 0, asked = 0, asked_at = null`)

export const setProblem = (tx: OrgTx, me: string, one: Held, problem: StudioHostedProblem, isTry: boolean): Promise<HostedRow> =>
  change(tx, me, one, 'set_problem', tx.fragment`problem = ${problem}, tries = least(tries + ${isTry ? 1 : 0}, 1000)`)

export const setWell = (tx: OrgTx, me: string, one: Held): Promise<HostedRow> => change(tx, me, one, 'set_well', tx.fragment`problem = null, tries = 0`)

export const setProof = (tx: OrgTx, me: string, one: Held, proof: HostedProof): Promise<HostedRow> => change(tx, me, one, 'set_proof', tx.fragment`proof = ${JSON.stringify(proof)}::text::jsonb`)

/** Nothing of the customer is left in the row either: no key, no setting, no address and no name of theirs. */
export async function setEnded(tx: OrgTx, me: string, one: Held, proof: HostedProof, at: Date): Promise<HostedRow> {
  await tx.named('studio.hosted.drop_addresses')`delete from studio_hosted_addresses where org_id = ${tx.orgId} and hosted_id = ${one.id}`
  await tx.named('studio.hosted.drop_challenges')`delete from studio_hosted_challenges where org_id = ${tx.orgId} and hosted_id = ${one.id}`
  await tx.named('studio.hosted.drop_domains')`delete from studio_hosted_domains where org_id = ${tx.orgId} and hosted_id = ${one.id}`
  return change(tx, me, one, 'set_ended', tx.fragment`
    state = 'ended', state_at = ${at}, ended_at = ${at}, tries = 0, problem = null, machine_id = null, machine_ref = null, machine_url = null, machine_size = null, machine_since = null, door_encrypted = null, secrets_encrypted = null, list_hash = null,
    sign_in = null, settings = '', begins = null, secret_names = '[]', refused = '[]', refused_settings = null, trusted = '[]', key_kind = 'ours', key_provider = null, key_id = null, proof = ${JSON.stringify(proof)}::text::jsonb`)
}

/** Looked at once more after the end. */
export const countLook = (tx: OrgTx, me: string, one: Held): Promise<HostedRow> => change(tx, me, one, 'count_look', tx.fragment`tries = tries + 1`)

/** When it is looked at again. What a person asked for since `seen` does not wait for it. */
export async function setNext(tx: OrgTx, me: string, one: Held, edits: number, next: Date | null): Promise<void> {
  await tx.named('studio.hosted.set_next')`update studio_hosted set next_at = ${next} where org_id = ${tx.orgId} and id = ${one.id} and state = ${one.state} and edits = ${edits} and held_by = ${me}`
}

/** Those of these machines that belong to no Runtime. */
export async function strangeMachines(db: Db, found: ReadonlyArray<{ machineId: string }>): Promise<Set<string>> {
  if (found.length === 0) return new Set()
  const known = await db.system(
    'studio.hosted',
    (tx) => {
      const ids = uuidList(tx, found.map((one) => one.machineId))
      return tx.named('studio.hosted.machines')<{ machineId: string }>`
        select machine_id::text as "machineId" from studio_hosted where machine_id = any(${ids}) union all select machine_id::text from studio_hosted_restores where machine_id = any(${ids})`
    },
    { name: 'studio.hosted.machines' },
  )
  const ours = new Set(known.map((one) => one.machineId))
  return new Set(found.map((one) => one.machineId).filter((one) => !ours.has(one)))
}

/** Whether this person sees the Runtime: one that stands in a unit of the organisation is only for those who see that unit. */
export async function seesRuntime(tx: OrgTx, runtimeId: string | null): Promise<boolean> {
  const rows = await tx.named('studio.hosted.sees_runtime')`select 1 from studio_runtimes where org_id = ${tx.orgId} and id = ${runtimeId}`
  return rows.length > 0
}

/** Whether its Runtime was heard by Studio, whether it works with a release, and the organisation's keys for releases, that of now first. */
export async function linkOf(tx: OrgTx, runtimeId: string | null): Promise<{ connected: boolean; hasRelease: boolean; keys: Array<{ name: string; publicKey: string }> }> {
  const [row] = await tx.named('studio.hosted.link')<{ connected: boolean; hasRelease: boolean }>`
    select public_key is not null and last_seen_at is not null as connected,
      exists (select 1 from jsonb_array_elements(coalesce(said -> 'areas', '[]')) as area where jsonb_array_length(area -> 'active') > 0) as "hasRelease" from studio_runtimes where org_id = ${tx.orgId} and id = ${runtimeId}`
  const keys = await tx.named('studio.hosted.signing_keys')<{ name: string; publicKey: string }>`select name, public_key as "publicKey" from studio_signing_keys where org_id = ${tx.orgId} order by replaced_at desc nulls first, id desc limit 100`
  return { connected: row?.connected ?? false, hasRelease: row?.hasRelease ?? false, keys: keys.map(({ name, publicKey }) => ({ name, publicKey })) }
}

export const OPEN: readonly StudioHostedState[] = ['making', 'ready', 'changing', 'stopped']
export const isOpen = ({ state }: Pick<HostedRow, 'state'>): boolean => OPEN.includes(state)
export const inStates = (tx: Tx, states: readonly StudioHostedState[]) => textList(tx, states)
