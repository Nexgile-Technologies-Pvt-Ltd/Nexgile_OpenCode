/**
 * SRC-17 (#920): adding, checking and removing the places that specs are published to. For Owners and Admins of the
 * organisation; the routes check the right (`knowledge.connect`).
 *
 * - **Nothing is stored before the check said yes** (check.ts): the credential signs in, sees the place, may write in it, and
 *   may write in no other place that it sees. There is no way around the last one. A refusal answers 400
 *   `validation_failed` with the field, a sentence and the `reason`, and is one audit row with the reason only.
 * - **A new credential** is checked for the same place. The place of a target never changes, because the pages are there:
 *   for another one, another target is added.
 * - **A check** later stores what it found: when somebody asks for one, and before the first publication of a day (job.ts). A
 *   target that could write elsewhere since then publishes nothing until it cannot.
 * - **A space behind a relay** (../../relay/tracker.ts): the relay's file has the address, the space and the token, so there is no
 *   credential here and none to replace. What the file says is read again with each check.
 * - **Removed**: the credential is gone with the row, and the projects publish nowhere. The pages stay, and the syncs go on
 *   leaving them out.
 *
 * The kill switch `specs.publishing` stops everything here that calls a document system; the list and the removal go on.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import { PUBLISHING_LIMITS, type PublishTarget, type PublishTargetCreateBody, type PublishTargetCredentialBody, type PublishTargetKind, type PublishTargetProblem, type ThroughRelay } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { baseAddressOf, ConnectionProblem, isCloud, type ConnectionConfig, type ConnectionCredential } from '../../knowledge/connections/kinds.ts'
import type { ConnectionCaller, ConnectionDeps } from '../../knowledge/connections/service.ts'
import { openSession, problemOf, readCertificate, type ConnectionSession } from '../../knowledge/connections/session.ts'
import { listConnections } from '../../knowledge/connections/store.ts'
import { systemThrough } from '../../relay/through.ts'
import { THROUGH_RELAY_MS, viaTracker } from '../../relay/tracker.ts'
import { checkTarget, TargetProblem, type TargetConfig, type TargetPlace } from './check.ts'
import { targetMended } from './store.ts'
import { credentialOf, deleteTarget, findTarget, insertTarget, listTargets, storeTargetCheck, storeTargetCredential, targetJson, type TargetRow } from './target-store.ts'

/** A person waits for it; up to `spacesLookedAt` spaces are asked for one by one. */
const CHECK_TIMEOUT_MS = 90_000

export type TargetDeps = Pick<ConnectionDeps, 'db' | 'auditSink' | 'logger' | 'encryptForOrg' | 'decryptForOrg' | 'version' | 'now' | 'fetchRules' | 'relays'>

type Verb = 'specs.publishing.target_added' | 'specs.publishing.target_checked' | 'specs.publishing.target_credential_changed' | 'specs.publishing.target_removed' | 'specs.publishing.target_refused'

async function record<V extends Verb>(deps: Pick<TargetDeps, 'auditSink'>, caller: ConnectionCaller, action: V, targetId: string | null, details: AuditDetailsOf<V>, tx?: OrgTx): Promise<void> {
  await deps.auditSink.record(
    {
      action,
      orgId: caller.orgId,
      actor: { type: 'user', id: caller.userId },
      ...(targetId ? { target: { type: 'publish_target', id: targetId } } : {}),
      outcome: action === 'specs.publishing.target_refused' ? 'failure' : 'success',
      details: details as never,
      requestId: caller.meta?.requestId ?? null,
      ip: caller.meta?.ip ?? null,
      userAgent: caller.meta?.userAgent ?? null,
    },
    tx,
  )
}

/** The session of a target: `sites` are the hosts of SharePoint that may be called besides Graph's. */
export function targetSession(deps: Pick<TargetDeps, 'version' | 'now' | 'fetchRules' | 'relays'>, orgId: string, kind: PublishTargetKind, config: Omit<TargetConfig, 'place'>, credential: ConnectionCredential, sites: readonly string[], signal: AbortSignal) {
  const { tenant, clientId, address, cloudId, relay } = config
  const places = kind === 'sharepoint' ? sites.map((ref) => ({ ref, id: null, name: null, access: 'unknown' as const, writable: false })) : []
  const called: ConnectionConfig = { tenant, clientId, address, cloudId, credential: config.credential, places, ...(relay ? { relay } : {}) }
  const rules = relay ? { via: viaTracker(deps.relays, orgId, 'confluence', relay, address!), timeoutMs: THROUGH_RELAY_MS } : deps.fetchRules
  return openSession(kind, called, credential, { version: deps.version, now: deps.now, signal, ...(rules ? { rules } : {}) }) as ConnectionSession & { kind: PublishTargetKind }
}

/** The failure as a problem of the target; anything else, such as our database, is thrown on. */
export function targetProblemOf(err: unknown): TargetProblem {
  if (err instanceof TargetProblem) return err
  const { code, message, rights } = problemOf(err)
  return new TargetProblem(code, message, rights)
}

/** The sites that the organisation's connections to the same tenant know. */
async function otherSites(deps: TargetDeps, orgId: string, kind: PublishTargetKind): Promise<string[]> {
  if (kind !== 'sharepoint') return []
  const connections = await deps.db.withOrg(orgId, (tx) => listConnections(tx), { name: 'specs.publishing.sites' })
  return [...new Set(connections.flatMap((c) => (c.kind === 'sharepoint' ? c.config.places.map((p) => p.ref) : [])))]
}

const orTargetProblem = <T>(work: Promise<T>): Promise<T> =>
  work.catch((err: unknown) => {
    throw targetProblemOf(err)
  })

async function check(deps: TargetDeps, orgId: string, kind: PublishTargetKind, config: Omit<TargetConfig, 'place'>, credential: ConnectionCredential, place: string): Promise<{ place: TargetPlace; cloudId?: string }> {
  try {
    const others = await otherSites(deps, orgId, kind)
    const session = targetSession(deps, orgId, kind, config, credential, [place, ...others].filter((ref) => URL.canParse(ref)), AbortSignal.timeout(CHECK_TIMEOUT_MS))
    const found = await checkTarget(session, place, others)
    return { place: found, ...(session.config.cloudId ? { cloudId: session.config.cloudId } : {}) }
  } catch (err) {
    throw targetProblemOf(err)
  }
}

// ── refusals ─────────────────────────────────────────────────────────────────

const FIELDS: Partial<Record<PublishTargetProblem, string>> = {
  tenant_unknown: 'tenant',
  app_unknown: 'clientId',
  certificate_invalid: 'credential.certificate',
  key_invalid: 'credential.privateKey',
  key_mismatch: 'credential.privateKey',
  place_invalid: 'place',
  places_closed: 'place',
  place_read_only: 'credential',
}
/** The field of the form a problem is about. `through`: a relay has the address, the space and the token, so its form has none of them. */
function fieldOf(kind: PublishTargetKind, code: PublishTargetProblem, through: boolean): string {
  if (through) return 'relay'
  if (['address_invalid', 'address_private', 'address_unknown', 'not_confluence', 'version_too_old'].includes(code)) return kind === 'sharepoint' ? 'place' : 'address'
  if (code === 'unreachable' || code === 'too_many_requests') return kind === 'sharepoint' ? 'tenant' : 'address'
  return FIELDS[code] ?? 'credential'
}

async function orRefused<T>(deps: TargetDeps, caller: ConnectionCaller, about: { kind: PublishTargetKind; operation: 'add' | 'credential'; targetId?: string; through?: boolean }, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    if (!(err instanceof TargetProblem) && !(err instanceof ConnectionProblem)) throw err
    const { code, message, names } = targetProblemOf(err)
    deps.logger.info('A place to publish to was refused', { event: 'specs.publish_target_refused', org_id: caller.orgId, kind: about.kind, reason: code, operation: about.operation, ...(about.targetId ? { target_id: about.targetId } : {}) })
    await record(deps, caller, 'specs.publishing.target_refused', about.targetId ?? null, { kind: about.kind, reason: code, operation: about.operation, places: code === 'writes_elsewhere' ? names.length : 0 })
    throw new ApiError('validation_failed', 'The place could not be added.', {
      details: [{ path: fieldOf(about.kind, code, about.through ?? false), message, reason: code, ...(names.length > 0 ? (code === 'rights_missing' ? { rights: names } : { places: names }) : {}) }],
    })
  }
}

const keptAs = (credential: PublishTargetCredentialBody['credential']): Exclude<TargetConfig['credential'], 'relay'> => ('secret' in credential ? 'secret' : 'token' in credential ? 'token' : 'certificate')

/** The end of the credential: the certificate's own, or what the person said. One that has passed is refused. */
function endOf(credential: ConnectionCredential, given: string | null | undefined, now: number): Date | null {
  const end = 'certificate' in credential ? readCertificate(credential).expiresAt : given ? new Date(given) : null
  if (end && end.getTime() <= now) throw new TargetProblem('credential_expired', 'certificate' in credential ? 'The certificate has expired.' : 'The end date of the credential has passed.')
  return end
}

const nameTaken = () => new ApiError('name_taken', 'Another place has this name.', { details: { field: 'name' } })
const isUnique = (err: unknown) => sqlState(err) === '23505' || sqlState((err as { cause?: unknown }).cause) === '23505'

async function requireRoom(tx: OrgTx, name: string, onLimit: (limit: string) => void): Promise<void> {
  const there = await listTargets(tx)
  if (there.some((t) => t.name.toLowerCase() === name.toLowerCase())) throw nameTaken()
  if (there.length < PUBLISHING_LIMITS.targetsPerOrg) return
  onLimit('publish_targets')
  throw new ApiError('limit_reached', `The limit publish_targets (${PUBLISHING_LIMITS.targetsPerOrg}) is reached.`, { details: { limit: 'publish_targets', max: PUBLISHING_LIMITS.targetsPerOrg } })
}

// ── the operations ───────────────────────────────────────────────────────────

export const targetsJson = async (tx: OrgTx, now: number): Promise<PublishTarget[]> => (await listTargets(tx)).map((row) => targetJson(row, now))

async function requireTarget(tx: OrgTx, id: string): Promise<TargetRow> {
  const row = await findTarget(tx, id)
  if (!row) throw new ApiError('not_found')
  return row
}

const calledAt = (body: PublishTargetCreateBody): Pick<TargetConfig, 'tenant' | 'clientId' | 'address'> =>
  body.kind === 'sharepoint' ? { tenant: body.tenant.toLowerCase(), clientId: body.clientId.toLowerCase() } : { address: baseAddressOf(body.kind, body.address!) }

/** The space that the relay's file names now, and where it is. */
async function placeThrough(deps: TargetDeps, orgId: string, relay: ThroughRelay): Promise<{ relay: ThroughRelay; address: string; place: string }> {
  const { address, space } = await systemThrough(deps, orgId, 'confluence', relay)
  return { relay, address, place: space! }
}

export async function addTarget(deps: TargetDeps, caller: ConnectionCaller, body: PublishTargetCreateBody, onLimit: (limit: string) => void): Promise<PublishTarget> {
  // a name that is taken and a full list are told before anything is called
  await deps.db.withOrg(caller.orgId, (tx) => requireRoom(tx, body.name, onLimit), { name: 'specs.publishing.room' })
  const { kind } = body
  const relay = body.kind === 'confluence_datacenter' ? (body.relay ?? null) : null
  if (relay && !deps.relays?.enabled(caller.orgId)) throw new ApiError('feature_disabled', 'Relays are turned off for now.', { details: { flag: 'specs.knowledge_relay' } })
  const credential: ConnectionCredential = relay ? { relay: true } : body.credential!
  const made = await orRefused(deps, caller, { kind, operation: 'add', through: relay !== null }, async () => {
    const { place, ...where } = relay ? await placeThrough(deps, caller.orgId, relay) : { place: body.place!, ...calledAt(body) }
    const config = { ...where, credential: relay ? ('relay' as const) : keptAs(body.credential!) }
    const expiresAt = endOf(credential, body.credentialExpiresAt, deps.now())
    return { expiresAt, config: { ...config, ...(await check(deps, caller.orgId, kind, config, credential, place)) } }
  })
  const id = Bun.randomUUIDv7()
  const row = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      await tx.named('specs.publishing.targets_lock')`select pg_advisory_xact_lock(hashtextextended(${`publish-targets:${caller.orgId}`}, 0))`
      await requireRoom(tx, body.name, onLimit)
      await insertTarget(tx, deps.encryptForOrg, { id, kind, name: body.name, config: made.config, credential, expiresAt: made.expiresAt, checkedAt: new Date(deps.now()), createdBy: caller.userId }).catch((err: unknown) => {
        throw isUnique(err) ? nameTaken() : err
      })
      await record(deps, caller, 'specs.publishing.target_added', id, { kind, sign_in: made.config.credential, expires_at: made.expiresAt?.toISOString() ?? null }, tx)
      return requireTarget(tx, id)
    },
    { name: 'specs.publishing.add' },
  )
  deps.logger.info('A place to publish to was added', { event: 'specs.publish_target_added', org_id: caller.orgId, target_id: id, kind })
  return targetJson(row, deps.now())
}

export async function loaded(deps: Pick<TargetDeps, 'db' | 'decryptForOrg'>, orgId: string, id: string): Promise<{ row: TargetRow; credential: ConnectionCredential; mark: string }> {
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const row = await requireTarget(tx, id)
      const stored = await credentialOf(tx, deps.decryptForOrg, id)
      if (!stored) throw new ApiError('not_found')
      return { row, ...stored }
    },
    { name: 'specs.publishing.load' },
  )
}

/** What the place is found by again: its key, or its address. */
const givenOf = (place: TargetPlace) => (place.kind === 'space' ? place.key : place.url)
/** A place that is another one under the same name or address is not ours any more. */
const isSame = (a: TargetPlace, b: TargetPlace) => (a.kind === 'space' ? b.kind === 'space' && a.id === b.id : b.kind === 'folder' && a.driveId === b.driveId && a.folderId === b.folderId)

async function checkAgain(deps: TargetDeps, orgId: string, row: TargetRow, given: TargetConfig, credential: ConnectionCredential): Promise<TargetConfig> {
  // the relay's file can have another address for it, or name another space
  const { place, ...where } = given.relay ? await orTargetProblem(placeThrough(deps, orgId, given.relay)) : { place: givenOf(row.config.place) }
  const config = { ...given, ...where }
  const found = await check(deps, orgId, row.kind, config, credential, place)
  if (!isSame(row.config.place, found.place)) throw new TargetProblem('places_closed', 'Another place is at this address now.')
  return { ...config, ...found }
}

/** Checks the place again and stores what came of it, with `also` in the same transaction. */
export async function recheck(deps: TargetDeps, orgId: string, id: string, also?: (tx: OrgTx, row: TargetRow, problem: PublishTargetProblem | null) => Promise<void>): Promise<TargetRow> {
  const { row, credential, mark } = await loaded(deps, orgId, id)
  let config: TargetConfig | undefined
  let problem: TargetProblem | null = null
  try {
    if (row.credentialExpiresAt && row.credentialExpiresAt.getTime() <= deps.now()) throw new TargetProblem('credential_expired', 'The credential has expired.')
    config = await checkAgain(deps, orgId, row, row.config, credential)
  } catch (err) {
    if (!(err instanceof TargetProblem)) throw err
    problem = err
  }
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const at = new Date(deps.now())
      const stored = await storeTargetCheck(tx, id, mark, { problem: problem?.code ?? null, elsewhere: problem?.code === 'writes_elsewhere' ? problem.names : [], ...(config ? { config } : {}), at })
      if (stored) await also?.(tx, row, problem?.code ?? null)
      if (stored && !problem) await targetMended(tx, id, at)
      return requireTarget(tx, id)
    },
    { name: 'specs.publishing.check' },
  )
}

export async function checkNow(deps: TargetDeps, caller: ConnectionCaller, id: string): Promise<PublishTarget> {
  const row = await recheck(deps, caller.orgId, id, (tx, { kind }, problem) => record(deps, caller, 'specs.publishing.target_checked', id, { kind, result: problem ?? 'ok' }, tx))
  return targetJson(row, deps.now())
}

export async function changeTargetCredential(deps: TargetDeps, caller: ConnectionCaller, id: string, body: PublishTargetCredentialBody): Promise<PublishTarget> {
  const { row } = await loaded(deps, caller.orgId, id)
  if (row.config.relay) throw new ApiError('validation_failed', undefined, { details: [{ path: 'credential', message: 'is kept on the relay, in its own file' }] })
  const { credential } = body
  const wanted = row.kind === 'sharepoint' ? 'secret' in credential || 'certificate' in credential : 'token' in credential && (isCloud(row.kind) || credential.email === undefined)
  if (!wanted) throw new ApiError('validation_failed', undefined, { details: [{ path: 'credential', message: 'is not a credential of this kind of place' }] })
  if (body.clientId !== undefined && row.kind !== 'sharepoint') throw new ApiError('validation_failed', undefined, { details: [{ path: 'clientId', message: 'is only for SharePoint' }] })
  const signIn = keptAs(credential)
  const config: TargetConfig = { ...row.config, credential: signIn, ...(body.clientId ? { clientId: body.clientId.toLowerCase() } : {}) }
  const made = await orRefused(deps, caller, { kind: row.kind, operation: 'credential', targetId: id }, async () => {
    const expiresAt = endOf(credential, body.credentialExpiresAt, deps.now())
    return { expiresAt, config: await checkAgain(deps, caller.orgId, row, config, credential) }
  })
  const after = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      const at = new Date(deps.now())
      await requireTarget(tx, id)
      await storeTargetCredential(tx, deps.encryptForOrg, id, { credential, config: made.config, expiresAt: made.expiresAt, at })
      await record(deps, caller, 'specs.publishing.target_credential_changed', id, { kind: row.kind, sign_in: signIn, expires_at: made.expiresAt?.toISOString() ?? null }, tx)
      await targetMended(tx, id, at)
      return requireTarget(tx, id)
    },
    { name: 'specs.publishing.credential' },
  )
  return targetJson(after, deps.now())
}

export async function removeTarget(tx: OrgTx, deps: Pick<TargetDeps, 'auditSink'>, caller: ConnectionCaller, id: string): Promise<void> {
  const row = await requireTarget(tx, id)
  if (!(await deleteTarget(tx, id))) throw new ApiError('not_found')
  await record(deps, caller, 'specs.publishing.target_removed', id, { kind: row.kind, projects: Number(row.projects) }, tx)
}
