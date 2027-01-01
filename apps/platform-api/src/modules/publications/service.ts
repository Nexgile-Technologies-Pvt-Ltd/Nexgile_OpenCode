/**
 * Publishing a creation (SHW-3, docs/cloud/published-creations.md): the workspace's runner draws the page, this service looks once more for keys in it and
 * keeps a copy as an object of the organisation, and an address opens that copy (`visits.ts`). No workspace has to run for it afterwards.
 *
 * Whom a page opens to is worked out at each visit and each look, and never copied anywhere: what its audience says, held back by the organisation's rules,
 * by the sets of rules that hold for who made it (CTL-6), and, without an account, by their still being there. So a rule that changes holds at once.
 */
import type { OrgTx } from '@nexgile/db'
import {
  mayThere, PUBLICATION_LIMITS, PUBLICATION_REACHES, publicationAudiencesWithin, publicationEnd, type Publication, type PublicationAudience, type PublicationDetail,
  type PublicationLookResponse, type PublicationMay, type PublicationReach, type PublicationRules, type PublishCreationRequest, type PublishCreationResponse, type UpdatePublicationRequest,
  PUBLISHED_PAGE_TYPE, WEB_PUBLICATION_PATH,
} from '@nexgile/platform-client'
import { PUBLICATION_PIECE_BYTES, type PublicationMade, type PublicationMakeProblem, PublicationsMakeResult, PublicationsPieceResult, PublicationsRows } from '@nexgile/platform-client/internal'
import { credentialsInText } from '@nexgile/shared/artifacts/secret-patterns'
import { createHash, randomBytes } from 'node:crypto'
import type { z } from 'zod'
import type { AuditEventInput } from '../../audit/sink.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { standingIn } from '../../authz/own-roles.ts'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { isOutdated, isStillStarting } from '../chat-moves/service.ts'
import { rulesFor, within } from '../rule-sets/hold.ts'
import { placeFor } from '../runners/access.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import { getWorkspace } from '../runners/store.ts'
import { PUBLISHED_PAGE_CLASS } from './object-class.ts'
import {
  bringRows, changeAddress, changePublication, countOpen, findPublication, insertPublication, lockCreation, markEnded, membersAmong, type PublicationRow, publicationOf, putVersion, readRules, setPeople,
  versionOut, versionsOf,
} from './store.ts'

export const PUBLICATIONS_FLAG = 'cloud.published_creations'

/** A page that shows slides or a code project is built in the workspace first. */
const MAKE_MS = 75_000
const STARTING_MS = 20_000
const PIECE_MS = 20_000

export type PublishingDeps = Pick<AppDeps, 'auditSink' | 'config' | 'db' | 'keys' | 'logger' | 'now' | 'objects' | 'runnerCalls'>

export interface Publisher {
  userId: string
  /** A service token: it reads, and publishes nothing, because a page stands for a person. */
  isService: boolean
  actor: AuditEventInput['actor']
  requestId?: string
  ip?: string | null
  userAgent?: string | null
}

export const conflict = (reason: string, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
export const changedMeanwhile = () => conflict('changed_meanwhile', 'This changed meanwhile. Look at it as it is now, then try again.')
const wrong = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

// ── the address ──────────────────────────────────────────────────────────────

const LABEL = 'publication-address'
export const hashOfName = (name: string): Uint8Array => new Uint8Array(createHash('sha256').update(name).digest())
const newName = (): string => randomBytes(16).toString('base64url')

async function sealName(deps: Pick<AppDeps, 'keys'>, tx: OrgTx, id: string, name: string): Promise<Uint8Array> {
  return packEncrypted(await deps.keys.encryptForOrg(tx, { label: LABEL, id }, name))
}
async function urlOf(deps: Pick<AppDeps, 'config' | 'keys'>, tx: OrgTx, row: PublicationRow): Promise<string> {
  const name = new TextDecoder().decode(await deps.keys.decryptForOrg(tx, { label: LABEL, id: row.id }, unpackEncrypted(row.address)))
  return `${deps.config.publicOrigin}${WEB_PUBLICATION_PATH}${name}`
}

// ── how far ──────────────────────────────────────────────────────────────────

const lesser = (a: PublicationReach, b: PublicationReach): PublicationReach => (PUBLICATION_REACHES.indexOf(a) < PUBLICATION_REACHES.indexOf(b) ? a : b)

/** How far this person's pages may go: the organisation's rules and the sets of rules for them there. */
export async function reachOf(tx: OrgTx, rules: PublicationRules, workspaceId: string | null, userId: string | null): Promise<PublicationReach> {
  if (rules.reach === 'nobody') return 'nobody'
  // The sets speak of an app in a workspace: its own people alone are nobody here
  const held = within('public', await rulesFor(tx, { ...(workspaceId !== null && { workspaceId }), people: [userId] }))
  return lesser(rules.reach, held === 'public' ? 'link' : held === 'workspace' ? 'nobody' : held)
}

/** Its maker is in the organisation, and may still publish. */
export const makerStands = (row: PublicationRow): boolean => row.createdBy !== null && row.maker !== null && !row.makerIsBarred && memberAllows(row.maker, 'cowork.files.change')

/** Whom the page opens to now. Strangers only as long as somebody of the organisation stands for it. */
export async function opensTo(tx: OrgTx, rules: PublicationRules, row: PublicationRow): Promise<PublicationReach> {
  const reach = await reachOf(tx, rules, row.workspaceId, row.createdBy)
  return lesser(row.audience, reach === 'link' && !makerStands(row) ? 'org' : reach)
}

export const keepsData = (row: Pick<PublicationRow, 'declares'>): boolean => row.declares.includes('db')
export const asksModelNow = (row: PublicationRow, rules: PublicationRules): boolean => row.asksModel && rules.asksModel && row.needs.includes('model') && makerStands(row)

export async function publicationJson(deps: Pick<AppDeps, 'config' | 'keys'>, tx: OrgTx, rules: PublicationRules, row: PublicationRow): Promise<Publication> {
  return {
    id: row.id, workspaceId: row.workspaceId, creationId: row.creationId, title: row.title, type: row.type, url: await urlOf(deps, tx, row),
    audience: row.audience, opensTo: await opensTo(tx, rules, row), people: row.people.slice(0, PUBLICATION_LIMITS.people), keepsData: keepsData(row), visitorsWrite: row.visitorsWrite && keepsData(row), needs: row.needs, asksModel: asksModelNow(row, rules),
    version: row.version, visitors: row.visitors, linkVisits: row.linkVisits, openedAt: row.openedAt?.toISOString() ?? null,
    createdBy: row.createdBy === null ? null : { userId: row.createdBy, displayName: row.createdByName }, createdAt: row.createdAt.toISOString(), publishedAt: row.publishedAt.toISOString(), expiresAt: row.expiresAt.toISOString(), revision: row.revision,
  }
}

// ── who may ──────────────────────────────────────────────────────────────────

/** Refuses whoever is not on the workspace's access list (404: it is not theirs to see), and with `publish` whoever may not change files there. */
export async function mayIn(tx: OrgTx, workspaceId: string, by: Pick<Publisher, 'userId' | 'isService'>, need: 'look' | 'publish'): Promise<boolean> {
  const [ws, place] = [await getWorkspace(tx, workspaceId), await placeFor(tx, workspaceId, by.userId)]
  const target = { workspace_id: workspaceId }
  if (!ws || ws.state === 'deleted' || ws.state === 'deleting' || ws.desiredState === 'deleted' || ws.kind === 'thread' || place === null) throw new AuthzRefusal('workspace.connect', 'not_workspace_member', 'not_found', { target })
  const may = mayThere(place, 'cowork.files.change') && !by.isService
  if (need === 'publish' && !may) {
    throw by.isService
      ? new ApiError('forbidden', 'A published page stands for a person. Use a token of a person for it.', { details: { reason: 'person_needed' } })
      : new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message: 'Only people who may change files in this workspace publish its creations.' })
  }
  return may
}

/** What this person may do with a page, and whether they may see it in a list or as a manager at all. */
export async function mayWith(tx: OrgTx, rules: PublicationRules, row: PublicationRow, by: Pick<Publisher, 'userId' | 'isService'>, standing: Standing): Promise<PublicationMay> {
  const isMaker = row.createdBy === by.userId
  const works = memberAllows(standing, 'cowork.files.change')
  const place = row.workspaceId === null ? null : await placeFor(tx, row.workspaceId, by.userId)
  // A page whose workspace is gone, or that its maker was taken off, stays with who made it
  const change = !by.isService && (mayThere(place, 'cowork.files.change') || (isMaker && works))
  const reach = change ? lesser(await reachOf(tx, rules, row.workspaceId, by.userId), await reachOf(tx, rules, row.workspaceId, row.createdBy)) : 'nobody'
  return {
    audiences: publicationAudiencesWithin(reach === 'link' && !makerStands(row) ? 'org' : reach), days: rules.days, asksModel: rules.asksModel,
    change, end: change || (!by.isService && (isMaker || memberAllows(standing, 'org.update'))),
  }
}

async function detailOf(deps: Pick<AppDeps, 'config' | 'keys'>, tx: OrgTx, row: PublicationRow, by: Publisher, standing: Standing): Promise<PublicationDetail> {
  const { rules } = await readRules(tx)
  return {
    publication: await publicationJson(deps, tx, rules, row),
    versions: (await versionsOf(tx, row.id)).slice(0, PUBLICATION_LIMITS.versions).map(({ n, sizeBytes, publishedBy, publishedAt }) => ({ n, sizeBytes, publishedBy, publishedAt })),
    may: await mayWith(tx, rules, row, by, standing),
  }
}

const standingOf = async (tx: OrgTx, userId: string): Promise<Standing> => {
  const standing = await standingIn(tx, userId)
  if (!standing) throw new ApiError('not_found')
  return standing
}

/** The published page of a creation, for everybody on the workspace's access list. */
export async function ofCreation(deps: PublishingDeps, tx: OrgTx, workspaceId: string, creationId: string, by: Publisher): Promise<{ detail: PublicationDetail | null; may: PublicationMay }> {
  const change = await mayIn(tx, workspaceId, by, 'look')
  const standing = await standingOf(tx, by.userId)
  const row = await publicationOf(tx, workspaceId, creationId)
  if (row && row.expiresAt.getTime() > deps.now()) {
    const detail = await detailOf(deps, tx, row, by, standing)
    return { detail, may: detail.may }
  }
  const { rules } = await readRules(tx)
  return { detail: null, may: { audiences: change ? publicationAudiencesWithin(await reachOf(tx, rules, workspaceId, by.userId)) : [], days: rules.days, asksModel: rules.asksModel, change, end: change } }
}

/** One page for who may manage it: its maker, who may publish in its workspace, and administrators. For everybody else it is not there. */
export async function managed(tx: OrgTx, id: string, by: Publisher, standing: Standing, { lock = false } = {}): Promise<{ row: PublicationRow; rules: PublicationRules; may: PublicationMay }> {
  const row = await findPublication(tx, id, { lock })
  if (!row) throw new ApiError('not_found')
  const { rules } = await readRules(tx)
  const may = await mayWith(tx, rules, row, by, standing)
  if (!may.end && !(by.isService && memberAllows(standing, 'org.update'))) throw new ApiError('not_found')
  return { row, rules, may }
}
export const detail = async (deps: PublishingDeps, tx: OrgTx, id: string, by: Publisher): Promise<PublicationDetail> => {
  const standing = await standingOf(tx, by.userId)
  const { row } = await managed(tx, id, by, standing)
  if (row.endedAt !== null || row.expiresAt.getTime() <= deps.now()) throw new ApiError('not_found')
  return detailOf(deps, tx, row, by, standing)
}

// ── what the workspace says ──────────────────────────────────────────────────

interface At { orgId: string; workspaceId: string }

const PROBLEMS: Record<PublicationMakeProblem, () => ApiError> = {
  not_found: () => new ApiError('not_found', 'This creation was not found in the workspace.'),
  not_built: () => conflict('not_built', 'This creation was not built yet. Open it, wait until it shows, then publish it.'),
  unreadable: () => conflict('unreadable', 'This creation can not be read. Open it, repair it or go back to an earlier version, then publish it.'),
  too_large: () => conflict('too_large', `This creation is larger than ${PUBLICATION_LIMITS.pageBytes / 1024 / 1024} MB as a page. Use smaller pictures.`, { limitBytes: PUBLICATION_LIMITS.pageBytes }),
  disk_full: () => conflict('disk_full', 'The disk of the workspace is full. Delete files that are not needed, then publish it.'),
  not_allowed: () => conflict('not_allowed', 'The rules of the organisation keep web pages from being exported from this workspace, and so from being published.'),
}

async function askRunner<T>(deps: PublishingDeps, at: At, by: Publisher, channel: string, args: unknown, answer: z.ZodType<T>, how: { timeoutMs: number; wake: boolean }): Promise<T | 'starting' | 'asleep'> {
  let said: unknown
  try {
    said = await deps.runnerCalls.callRunner(at, channel, [args], { service: 'publications', actingFor: { userId: by.userId }, timeoutMs: how.timeoutMs, startingMs: STARTING_MS, wake: how.wake })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    if (isOutdated(err)) throw conflict('workspace_outdated', 'This workspace runs an older version, which can not publish a creation. Stop it and start it again.')
    if (!how.wake && err.reason === 'workspace_unavailable') return 'asleep'
    if (isStillStarting(err)) return 'starting'
    if (err.reason === 'workspace_unavailable') throw conflict('workspace_unavailable', 'This workspace can not be started now.', { why: err.detail })
    throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: `runner_${err.reason}` } })
  }
  const parsed = answer.safeParse(said)
  if (!parsed.success) throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
  return parsed.data
}

async function make(deps: PublishingDeps, at: At, by: Publisher, creationId: string, { wake, sha256 }: { wake: boolean; sha256?: string }): Promise<PublicationMade | 'starting' | 'asleep'> {
  const made = await askRunner(deps, at, by, 'publications:make', { creationId, ...(sha256 !== undefined && { sha256 }) }, PublicationsMakeResult, { timeoutMs: MAKE_MS, wake })
  if (typeof made === 'string') return made
  if (made.state === 'none') throw PROBLEMS[made.problem]()
  if (made.creationId !== creationId) throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
  return made
}

/** What would go out now. The person reads it before anything leaves the workspace. */
export async function lookAt(deps: PublishingDeps, at: At, by: Publisher, creationId: string, wake: boolean): Promise<PublicationLookResponse> {
  await deps.db.withOrg(at.orgId, (tx) => mayIn(tx, at.workspaceId, by, 'publish'), { userId: by.userId, name: 'publications.look_check' })
  const made = await make(deps, at, by, creationId, { wake })
  if (typeof made === 'string') return { state: made }
  const isOut = await deps.db.withOrg(at.orgId, async (tx) => {
    const row = await publicationOf(tx, at.workspaceId, creationId)
    return row !== null && row.version === made.version && (await versionsOf(tx, row.id)).some((v) => v.n === made.version && v.sha256 === made.sha256)
  }, { userId: by.userId, name: 'publications.look_out' })
  return {
    state: 'ready',
    look: {
      creationId, name: made.name, type: made.type, version: made.version, sizeBytes: made.pageBytes, sha256: made.sha256, keys: made.keys, personal: made.personal, needs: made.needs, keepsData: made.declares.includes('db'), isOut,
    },
  }
}

const GONE_MEANWHILE = () => conflict('changed_meanwhile', 'The creation changed meanwhile. Look at it again, then publish it.')

/** A file that the runner made, whole. Its size was said before, so nothing larger is ever held. */
async function fetchFile(deps: PublishingDeps, at: At, by: Publisher, makeId: string, file: 'page' | 'rows', bytes: number): Promise<Uint8Array | 'starting'> {
  const whole = new Uint8Array(bytes)
  for (let offset = 0; offset < bytes; ) {
    const said = await askRunner(deps, at, by, 'publications:piece', { makeId, file, offset }, PublicationsPieceResult, { timeoutMs: PIECE_MS, wake: true })
    if (typeof said === 'string') return 'starting'
    if (said.base64 === null) throw GONE_MEANWHILE()
    const piece = Buffer.from(said.base64, 'base64')
    if (piece.length !== Math.min(PUBLICATION_PIECE_BYTES, bytes - offset)) throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
    whole.set(piece, offset)
    offset += piece.length
  }
  return whole
}

// ── publish ──────────────────────────────────────────────────────────────────

type Settings = Pick<PublishCreationRequest, 'audience' | 'people' | 'days' | 'visitorsWrite' | 'asksModel'>
interface Wanted { audience: PublicationAudience; people: string[] | null; expiresAt: Date; visitorsWrite: boolean; asksModel: boolean }

/** The organisation, or a set of rules, says how far. Administrators read who wanted more. */
const refusedByReach = (message: string, audiences: readonly PublicationAudience[]) => new AuthzRefusal('publication.publish', 'reach', 'forbidden', { message, details: { reason: 'reach', audiences } })

/** What the page is to be after this, or why it can not: what is not named stays, and what is named has to be allowed. `bringsPage`: another version is out after it. */
async function wantedOf(tx: OrgTx, row: PublicationRow | null, may: PublicationMay, body: Settings, page: Pick<PublicationRow, 'declares' | 'needs'>, at: Date, bringsPage: boolean): Promise<Wanted> {
  const audience = body.audience ?? row?.audience ?? 'org'
  if ((body.audience !== undefined && body.audience !== row?.audience) || row === null) {
    if (!may.audiences.includes(audience)) throw refusedByReach('The rules of the organisation do not allow to publish this far.', may.audiences)
  } else if (bringsPage) {
    // Another page at an address that a colleague opened further than this person may: they would publish it that far
    const { rules } = await readRules(tx)
    const now = await opensTo(tx, rules, row)
    if (now !== 'nobody' && !may.audiences.includes(now)) throw refusedByReach('This page opens to more people than the rules of the organisation allow you to publish for. Choose fewer people, or ask who published it.', may.audiences)
  }
  if (body.people !== undefined && audience !== 'people') throw wrong('body.people', 'goes with the audience people alone')
  let people: string[] | null = null
  if (audience !== 'people') people = []
  else if (body.people !== undefined) {
    people = [...new Set(body.people)]
    const members = new Set(await membersAmong(tx, people))
    if (people.some((id) => !members.has(id))) throw wrong('body.people', 'names somebody who is not in the organisation')
  }
  if (audience === 'people' && (people ?? row?.people.map(({ userId }) => userId) ?? []).length === 0) throw wrong('body.people', 'names nobody')
  if (body.visitorsWrite && !keepsData(page)) throw wrong('body.visitorsWrite', 'goes with a creation that keeps data alone')
  if (body.asksModel && !page.needs.includes('model')) throw wrong('body.asksModel', 'goes with a creation that asks a model alone')
  if (body.asksModel && !may.asksModel) throw new ApiError('forbidden', 'The rules of the organisation do not allow pages that ask a model.', { details: { reason: 'asks_model' } })
  return {
    audience, people,
    // A next version keeps the time that was chosen; without one it is out for as long as the rules say
    expiresAt: body.days === undefined && row !== null ? row.expiresAt : publicationEnd(at, Math.min(body.days ?? may.days, may.days)),
    visitorsWrite: body.visitorsWrite ?? row?.visitorsWrite ?? false,
    asksModel: body.asksModel ?? row?.asksModel ?? false,
  }
}

const isOutNow = (row: PublicationRow, at: Date): boolean => row.endedAt === null && row.expiresAt > at

export async function publish(deps: PublishingDeps, at: At, by: Publisher, body: z.output<typeof PublishCreationRequest>): Promise<PublishCreationResponse> {
  /** The person's right, the page of before, and what they want of it: asked before anything is fetched, and again in the transaction that publishes. */
  const settle = async (tx: OrgTx, page: Pick<PublicationRow, 'declares' | 'needs'> | null) => {
    await mayIn(tx, at.workspaceId, by, 'publish')
    const now = new Date(deps.now())
    const standing = await standingOf(tx, by.userId)
    const { rules } = await readRules(tx)
    const there = await publicationOf(tx, at.workspaceId, body.creationId)
    if (there && !isOutNow(there, now)) await endPublication(deps, tx, there.id, 'expired', { actor: { type: 'system', id: 'publications.publish' } })
    const row = there && isOutNow(there, now) ? there : null
    if (body.revision !== undefined && body.revision !== (row?.revision ?? 0)) throw changedMeanwhile()
    const may: PublicationMay = row
      ? await mayWith(tx, rules, row, by, standing)
      : { audiences: publicationAudiencesWithin(await reachOf(tx, rules, at.workspaceId, by.userId)), days: rules.days, asksModel: rules.asksModel, change: true, end: true }
    // Nothing goes out while the rules let nobody publish, also not a next version
    if (rules.reach === 'nobody' || may.audiences.length === 0) throw refusedByReach('The rules of the organisation let nobody publish a creation.', [])
    return { now, row, wanted: page ? await wantedOf(tx, row, may, body, page, now, true) : null, standing }
  }

  const first = await deps.db.withOrg(at.orgId, (tx) => settle(tx, null), { userId: by.userId, name: 'publications.publish_check' })
  if (!first.row && (await deps.db.withOrg(at.orgId, countOpen, { userId: by.userId, name: 'publications.publish_count' })) >= PUBLICATION_LIMITS.perOrganisation) throw tooManyPages()

  const made = await make(deps, at, by, body.creationId, { wake: true, sha256: body.sha256 })
  if (typeof made === 'string') return { state: 'starting' }
  if (made.sha256 !== body.sha256 || made.version !== body.version) throw GONE_MEANWHILE()
  if (made.keys.length > 0) throw keyFound(made.keys)
  if (made.personal.length > 0 && !body.hasSeenPersonalData) throw conflict('personal_data', 'There is personal data in this page. Look at it, then publish it.', { personal: made.personal })
  const page = await fetchFile(deps, at, by, made.makeId, 'page', made.pageBytes)
  const rows = made.rowsBytes === 0 ? null : await fetchFile(deps, at, by, made.makeId, 'rows', made.rowsBytes)
  if (page === 'starting' || rows === 'starting') return { state: 'starting' }
  const hash = createHash('sha256').update(page).update('\0')
  if (rows) hash.update(rows)
  if (hash.digest('hex') !== made.sha256) throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
  const kept = rowsIn(rows)
  // The runner looked already. What it says is not taken for granted: an agent works in the same machine
  const keys = [page, rows].flatMap((bytes) => (bytes ? credentialsInText(new TextDecoder().decode(bytes)) : []))
  if (keys.length > 0) throw keyFound(keys.map(({ label }) => ({ label, line: null })))

  const published = { id: '' }
  await deps.objects.putFromServer(
    { orgId: at.orgId, class: PUBLISHED_PAGE_CLASS, fileName: 'page.html', contentType: PUBLISHED_PAGE_TYPE, body: page, createdBy: by.userId },
    async (tx, object) => {
      await lockCreation(tx, at.workspaceId, body.creationId)
      const { now, row, wanted } = await settle(tx, { declares: made.declares, needs: made.needs })
      if (!wanted) return
      let id = row?.id
      if (row) await changePublication(tx, row.id, { ...wanted, version: made.version })
      else {
        if ((await countOpen(tx)) >= PUBLICATION_LIMITS.perOrganisation) throw tooManyPages()
        id = Bun.randomUUIDv7(undefined, now.getTime())
        const name = newName()
        await insertPublication(tx, {
          id, workspaceId: at.workspaceId, creationId: body.creationId, title: made.name, type: made.type, hash: hashOfName(name), address: await sealName(deps, tx, id, name), audience: wanted.audience, visitorsWrite: wanted.visitorsWrite,
          asksModel: wanted.asksModel, version: made.version, createdBy: by.userId, at: now, expiresAt: wanted.expiresAt,
        })
      }
      published.id = id!
      await versionOut(tx, id!, { title: made.name, type: made.type, at: now })
      if (wanted.people) await setPeople(tx, id!, wanted.people, now)
      const old = await putVersion(tx, id!, { n: made.version, objectId: object.id, sizeBytes: made.pageBytes, sha256: made.sha256, declares: made.declares, needs: made.needs, by: by.userId, at: now })
      for (const file of old) await deps.objects.delete(tx, tx.orgId, file)
      await bringRows(tx, id!, kept, now)
      await deps.auditSink.record({
        orgId: tx.orgId, actor: by.actor, action: 'publication.published', target: { type: 'publication', id: id! }, outcome: 'success',
        details: {
          workspace_id: at.workspaceId, version: made.version, first: row === null, audience: wanted.audience, people: (wanted.people ?? row?.people ?? []).length, visitors_write: wanted.visitorsWrite, asks_model: wanted.asksModel,
          personal_data: made.personal.length > 0, size_bytes: made.pageBytes, expires_at: wanted.expiresAt.toISOString(),
        }, requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
      }, tx)
    },
  )
  return deps.db.withOrg(at.orgId, async (tx) => ({ state: 'published' as const, ...(await detail(deps, tx, published.id, by)) }), { userId: by.userId, name: 'publications.published' })
}

const tooManyPages = () => new ApiError('limit_reached', `This organisation has ${PUBLICATION_LIMITS.perOrganisation} published pages, which is the most. Unpublish some first.`, { details: { reason: 'too_many_pages', limit: PUBLICATION_LIMITS.perOrganisation } })
const keyFound = (keys: ReadonlyArray<{ label: string; line: number | null }>) =>
  conflict('key_found', 'There is something in this page that looks like a key. Take it out, then publish it.', { keys: keys.slice(0, 50).map(({ label, line }) => ({ label: label.slice(0, 200), line })) })

function rowsIn(bytes: Uint8Array | null): PublicationsRows {
  if (!bytes) return []
  let said: unknown
  try {
    said = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    said = null
  }
  const parsed = PublicationsRows.safeParse(said)
  if (!parsed.success || parsed.data.some(({ rows }) => rows.some((row) => Number.isNaN(Date.parse(row.updatedAt))))) throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
  return parsed.data
}

// ── change and end ───────────────────────────────────────────────────────────

export async function update(deps: PublishingDeps, orgId: string, id: string, by: Publisher, body: z.output<typeof UpdatePublicationRequest>): Promise<PublicationDetail> {
  return deps.db.withOrg(orgId, async (tx) => {
    const standing = await standingOf(tx, by.userId)
    const { row, may } = await managed(tx, id, by, standing, { lock: true })
    const at = new Date(deps.now())
    if (!isOutNow(row, at)) throw conflict('ended', 'This page is not published any more. Publish the creation again.')
    if (!may.change) throw new ApiError('forbidden', 'Only people who may change files in its workspace change a published page. You may unpublish it.', { details: { reason: 'cannot_change' } })
    if (body.revision !== row.revision) throw changedMeanwhile()
    const version = body.version ?? row.version
    if (version !== row.version && !(await versionsOf(tx, id)).some(({ n }) => n === version)) throw conflict('version_gone', 'This version is not kept any more. Publish the creation again.')
    const wanted = await wantedOf(tx, row, may, body, row, at, version !== row.version)
    await changePublication(tx, id, { ...wanted, version })
    if (wanted.people) await setPeople(tx, id, wanted.people, at)
    if (body.newAddress) {
      const name = newName()
      await changeAddress(tx, id, hashOfName(name), await sealName(deps, tx, id, name))
    }
    await deps.auditSink.record({
      orgId, actor: by.actor, action: 'publication.changed', target: { type: 'publication', id }, outcome: 'success',
      details: {
        workspace_id: row.workspaceId, version, audience: wanted.audience, people: (wanted.people ?? row.people).length, visitors_write: wanted.visitorsWrite, asks_model: wanted.asksModel, expires_at: wanted.expiresAt.toISOString(),
        ...(body.newAddress && { new_address: true }),
      }, requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
    }, tx)
    return detailOf(deps, tx, (await findPublication(tx, id))!, by, standing)
  }, { userId: by.userId, name: 'publications.update' })
}

/** In the caller's transaction: from its end on the address opens nothing. False: it had ended before. */
export async function endPublication(deps: Pick<AppDeps, 'auditSink' | 'now' | 'objects'>, tx: OrgTx, id: string, reason: 'person' | 'expired', by: Pick<Publisher, 'actor' | 'requestId' | 'ip' | 'userAgent'>): Promise<boolean> {
  const row = await findPublication(tx, id, { lock: true })
  const ended = row && (await markEnded(tx, id, new Date(deps.now()), reason))
  if (!ended) return false
  for (const file of ended.files) await deps.objects.delete(tx, tx.orgId, file)
  await deps.auditSink.record({
    orgId: tx.orgId, actor: by.actor, action: 'publication.ended', target: { type: 'publication', id }, outcome: 'success', details: { workspace_id: row.workspaceId, reason, versions: ended.files.length },
    requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
  }, tx)
  return true
}

/** Unpublish: asked again it answers the same. */
export async function endByPerson(deps: PublishingDeps, orgId: string, id: string, by: Publisher): Promise<void> {
  await deps.db.withOrg(orgId, async (tx) => {
    const { may } = await managed(tx, id, by, await standingOf(tx, by.userId), { lock: true })
    if (!may.end) throw new ApiError('forbidden')
    await endPublication(deps, tx, id, 'person', by)
  }, { userId: by.userId, name: 'publications.end' })
}
