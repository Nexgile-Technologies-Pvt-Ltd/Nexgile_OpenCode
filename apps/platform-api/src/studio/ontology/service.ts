/**
 * What a person decides about the business map of a project (ONT-6, docs/agents/map-review.md).
 *
 * The rules of the states are in `@nexgile/agent-ontology/entry`: only a person approves, and an approval holds for exactly the content that
 * this person saw. Here they meet the project: a decision that changes the package saves a version of it, in the same transaction as the
 * row of the map, the row of the decision and the audit row. So none of them is ever there without the others.
 *
 * A decision holds the project first and the map after it, as every save does. Of two people who decide at the same moment, the second one
 * finds another `revision` than they saw and gets 409.
 */
import type { OrgTx } from '@nexgile/db'
import { aloneBecause, approve, dropDraft, dropProposal, markOutdated, takeProposal, type Actor, type EntryContent, type MapEntry } from '@nexgile/agent-ontology/entry'
import { writeFile } from '@nexgile/agent-spec/files'
import { OwnerSchema } from '@nexgile/agent-spec/schema'
import {
  STUDIO_MAP_LIMITS as L, StudioMapDecide, type StudioFileInput, type StudioMadeBy, type StudioMapApprove, type StudioMapApproved, type StudioMapConflict, type StudioMapDecided, type StudioMapEntry, type StudioMapHistory, type StudioMapKey, type StudioMapList, type StudioMapQuery,
  type StudioMapRefusal, type StudioMapReviewers, type StudioMapSettings, type StudioMapState,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import type { ProjectStanding } from '../../authz/studio-project.ts'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseChange } from '../branches/check.ts'
import { holdProject, openProject, saveVersion, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { readFiles, type ProjectRow } from '../projects/store.ts'
import { approvesIn, releaseApprovalOf } from '../rights.ts'
import { currentMap, fileOf, holdMap, known, partOfKind, personOf, writtenAs } from './catch-up.ts'
import {
  approvalsOf, approvedBy, approvedSince, countEntries, countFiltered, decisionsOf, digestOf, facetsOf, insertDecisions, itemJson, listEntries, readEntries, readEntry, reviewersOf, setHead, writeEntries, type ListFilter, type ListPlace, type MapHead, type MapRow,
  type NewDecision, type NewRow,
} from './store.ts'
import { UNKNOWN, writersOf } from './writers.ts'
import { alsoApproved, blocksOf, earliestToday, entryJson, mayDecide, nameInPackage, neededFor, ownerPersonOf, problemsOf, rejectMeans, type Caller } from './view.ts'

type Decide = z.output<typeof StudioMapDecide>
/** A person: nothing else decides about the map. */
export type MapActor = StudioActor & { userId: string }

export function record<A extends AuditAction>(env: StudioEnv, tx: OrgTx, actor: StudioActor, action: A, projectId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'studio_project', id: projectId }, outcome: 'success', ...actor.meta, details }, tx)
}

export const mapIsFull = (): ApiError =>
  new ApiError('limit_reached', `The map of a project can have at most ${L.entries} entries. Take out some that no agent needs.`, { details: { limit: 'studio_map_entries_per_project', max: L.entries } })

const SENTENCES: Partial<Record<StudioMapConflict['reason'], string>> = {
  changed: 'This entry says something else now.',
  decided: 'Somebody else decided about this entry.',
  other_owner: 'This entry belongs to another person.',
  some: 'Some of these entries cannot be approved together, so none of them was.',
  not_complete: 'Something is missing in this entry.',
}
class MapRefused extends ApiError {
  constructor(readonly reason: StudioMapRefusal, details: StudioMapConflict) {
    super('conflict', SENTENCES[reason] ?? 'This cannot be decided like this.', { details })
  }
}
function refuse(details: StudioMapConflict): never {
  throw new MapRefused(details.reason, details)
}

/** In a personal space nobody could be the second person. */
async function peopleForFinal(tx: OrgTx, head: MapHead): Promise<number> {
  return head.peopleForFinal === 1 || (await releaseApprovalOf(tx)).personal ? 1 : head.peopleForFinal
}

// ── reading ──────────────────────────────────────────────────────────────────

const OPEN: readonly StudioMapState[] = ['draft', 'tested', 'outdated']
const statesOf = (state: z.output<typeof StudioMapQuery>['state']): readonly StudioMapState[] => (state === 'open' ? OPEN : state === 'all' ? [...OPEN, 'approved'] : [state])

const cursorOf = ({ rank, title, kind, id }: ListPlace): string => Buffer.from(JSON.stringify([rank, title, kind, id])).toString('base64url')
function placeOf(cursor: string | undefined): ListPlace | null {
  if (cursor === undefined) return null
  try {
    const [rank, title, kind, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as [unknown, unknown, unknown, unknown]
    if (typeof rank === 'number' && Number.isInteger(rank) && rank >= 0 && rank <= 32_767 && typeof title === 'string' && typeof kind === 'string' && typeof id === 'string') return { rank, title, kind: kind as ListPlace['kind'], id }
  } catch {
    // said below
  }
  throw new ApiError('validation_failed', 'This is no place in the list.', { details: { reason: 'after' } })
}

export async function mapList(tx: OrgTx, projectId: string, caller: ProjectStanding & { userId: string }, query: z.output<typeof StudioMapQuery>): Promise<StudioMapList> {
  const project = await openProject(tx, projectId)
  const place = placeOf(query.after)
  const head = await currentMap(tx, project)
  const states = statesOf(query.state)
  const filter: ListFilter = { states, kind: query.kind ?? null, risk: query.risk ?? null, owner: query.owner ?? null, source: query.source ?? null, search: query.search }
  const rows = await listEntries(tx, projectId, filter, place, query.limit + 1)
  const page = rows.slice(0, query.limit)
  const last = rows.length > query.limit ? page.at(-1) : undefined
  const { states: counted, ...facets } = await facetsOf(tx, projectId, states)
  return {
    version: project.version, entries: page.map(itemJson), next: last ? cursorOf(last) : null, total: await countFiltered(tx, projectId, filter), states: counted, facets,
    settings: { peopleForFinal: await peopleForFinal(tx, head), approvers: await approversIn(tx, projectId) },
    mayDecide: mayDecide(caller),
    approvedByYou: await approvedBy(tx, projectId, caller.userId, L.page),
  }
}

/** How many people may approve in the project. */
async function approversIn(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('studio.map.approvers')<{ n: number }>`select count(*)::int as n from memberships m where m.org_id = ${tx.orgId} and ${approvesIn(tx, projectId, 'studio.entry.approve')}`
  return row?.n ?? 0
}

export async function mapEntry(env: StudioEnv, tx: OrgTx, projectId: string, key: StudioMapKey, caller: Caller): Promise<StudioMapEntry> {
  const project = await openProject(tx, projectId)
  const head = await currentMap(tx, project)
  const row = known(await readEntry(tx, projectId, key))
  return entryJson(tx, projectId, key, caller, { peopleForFinal: await peopleForFinal(tx, head), now: env.now() }, row)
}

/** The decisions about an entry before the one that is named, in parts. None about an entry that the map does not have. */
export async function mapHistory(tx: OrgTx, projectId: string, key: StudioMapKey, before: string): Promise<StudioMapHistory> {
  await openProject(tx, projectId)
  return decisionsOf(tx, projectId, key, L.history, { before })
}

/** Who approved how many entries in which time, those who were very fast marked. */
export async function mapReviewers(tx: OrgTx, projectId: string): Promise<StudioMapReviewers> {
  await openProject(tx, projectId)
  return { people: await reviewersOf(tx, projectId) }
}

export async function setMap(env: StudioEnv, tx: OrgTx, actor: MapActor, projectId: string, to: StudioMapSettings): Promise<StudioMapSettings> {
  const head = await holdMap(tx, await holdProject(tx, projectId))
  await refuseChange(env, tx, actor, projectId, 'project')
  if (head.peopleForFinal !== to.peopleForFinal) {
    await setHead(tx, projectId, to)
    await record(env, tx, actor, 'studio.map.settings_changed', projectId, { peopleForFinal: { from: head.peopleForFinal, to: to.peopleForFinal } })
  }
  return { peopleForFinal: await peopleForFinal(tx, { ...head, ...to }) }
}

// ── deciding ─────────────────────────────────────────────────────────────────

/** What a decision does: the row of the map after it, and the version of the project when it changed the package. */
interface Outcome {
  row: NewRow
  version: number | null
}

interface Situation {
  env: StudioEnv
  tx: OrgTx
  actor: MapActor
  caller: Caller
  project: ProjectRow
  head: MapHead
  key: StudioMapKey
  row: MapRow
  at: Date
}

/** Saves the package with what these entries say now, or without the file of one. The title stands in the message, as in every version of a person. */
async function save(
  { env, tx, actor, project }: Pick<Situation, 'env' | 'tx' | 'actor' | 'project'>, change: { files: StudioFileInput[] } | { gone: string }, message: string, madeBy: StudioMadeBy, writtenBy: readonly string[] = [],
): Promise<number> {
  const saved = await saveVersion(env, tx, actor, project.id, {
    base: project.version, message: [...message].slice(0, 500).join(''), files: 'files' in change ? change.files : [], deleted: 'gone' in change ? [change.gone] : [],
  }, madeBy, [...new Set(writtenBy)])
  // this change of the package came from the map, so there is nothing to take over
  await setHead(tx, project.id, { version: saved.version.version })
  return saved.version.version
}

const ownerOf = ({ content: { owner } }: MapEntry): string | undefined => (typeof owner === 'string' ? owner : undefined)
const isDraft = (entry: MapEntry) => entry.state === 'draft' || entry.state === 'tested'

/** The entry's file: with its approval, as an outdated entry, or as a draft that may still miss something. */
async function fileWith({ tx, project, key, row }: Pick<Situation, 'tx' | 'project' | 'key' | 'row'>, entry: MapEntry): Promise<StudioFileInput> {
  const path = fileOf(key.kind, key.id)
  const before = row.inPackage ? (await readFiles(tx, project.id, project.version, [path]))[0]?.content : undefined
  const value = { ...entry.content, state: entry.state, ...(entry.approved && !isDraft(entry) && { approved: entry.approved }) }
  const written = writeFile(partOfKind(key.kind), key.id, value, before, { draft: entry.state !== 'approved' })
  if (!written.ok) refuse({ reason: 'not_complete', problems: written.problems.slice(0, L.problems).map(({ path, message }) => ({ path: path.map(String), message })) })
  return { path, content: written.text }
}

const titled = (entry: MapEntry): string => `"${typeof entry.content.title === 'string' && entry.content.title.trim() !== '' ? entry.content.title : entry.content.id}"`

/**
 * A changed content: in the package as a new version, outside of it only in the map. `put`: who had put in the words that this person took.
 */
async function rewrite(at: Situation, entry: MapEntry, message: string, put: string | null = null): Promise<Outcome> {
  const { tx, project, key, row, caller } = at
  const { saysApproved: _says, writers: _writers, ...rest } = row
  const next: NewRow = { ...rest, entry, restart: true }
  const wrote = [...(await writersOf(tx, project.id, key, row)), ...(put === null ? [] : [put])]
  if (!row.inPackage) return { row: { ...next, writers: [...wrote, caller.userId] }, version: null }
  return {
    row: { ...next, ...(entry.state === 'approved' && { saysApproved: true as const }) },
    version: await save(at, { files: [await fileWith(at, entry)] }, message, 'person', wrote.filter((id) => id !== UNKNOWN)),
  }
}

/** What a person wrote for several entries at once: one version of the project for those in the package, and a decision and an audit row for each of them. */
export async function rewriteAll(
  env: StudioEnv, tx: OrgTx, actor: MapActor, project: ProjectRow, changed: ReadonlyArray<{ row: MapRow; entry: MapEntry }>, at: Date, messageFor: (titled: string, more: number) => string,
): Promise<{ rows: NewRow[]; version: number | null }> {
  const inPackage = changed.filter(({ row }) => row.inPackage)
  const of = ({ row }: (typeof changed)[number]) => ({ tx, project, key: { kind: row.entry.kind, id: row.entry.content.id }, row })
  const files: StudioFileInput[] = []
  for (const one of inPackage) files.push(await fileWith(of(one), one.entry))
  const version = files.length > 0 ? await save({ env, tx, actor, project }, { files }, messageFor(titled(inPackage[0]!.entry), files.length - 1), 'person') : null
  const rows: NewRow[] = []
  const decisions: NewDecision[] = []
  for (const one of changed) {
    const { row, entry } = one
    const { saysApproved: _says, writers: _writers, ...rest } = row
    rows.push({ ...rest, entry, restart: true, ...(row.inPackage ? entry.state === 'approved' && { saysApproved: true as const } : { writers: [...(await writersOf(tx, project.id, of(one).key, row)), actor.userId] }) })
    const key = { kind: entry.kind, id: entry.content.id }
    const digestAfter = await digestOf(entry)
    decisions.push({ key, decision: 'change', digest: row.digest, digestAfter, revision: row.revision, personId: actor.userId, at, note: '', version: row.inPackage ? version : null })
    await record(env, tx, actor, 'studio.entry.changed', project.id, { entry: `${key.kind}/${key.id}`, digest: row.digest, digestAfter, version: row.inPackage ? version : null })
  }
  await insertDecisions(tx, project.id, decisions)
  return { rows, version }
}

/** What an approval of this person makes of the entry: its file, or no file yet while somebody else has to approve it too. */
interface Approval {
  row: NewRow
  file: StudioFileInput | null
  /** This person counts for what they approve: they wrote it outside of the package, or nobody knows who did. */
  own: boolean
  /** Everybody whose words come in with it. */
  wrote: string[]
  given: number
  needed: number
}

/** Changes nothing. Refuses when this person cannot approve the entry, or when it is not what they saw. */
async function approvalOf(at: Situation, body: { seen: string; note: string }): Promise<Approval> {
  const { env, tx, caller, project, head, key, row } = at
  if (row.digest !== null && body.seen !== row.digest) refuse({ reason: 'changed', last: await lastDecision(at) })
  const responsible = ownerOf(row.entry)
  const owner = responsible?.startsWith('person:') ? await ownerPersonOf(tx, project.id, responsible) : null
  const given = row.digest === null ? [] : await approvalsOf(tx, project.id, key, row.digest, row.countsFrom)
  const problems = await problemsOf(tx, project.id, row.entry)
  const today = earliestToday(env.now())
  const needed = neededFor(row.entry, await peopleForFinal(tx, head))
  const [block] = blocksOf(row, caller, { today, problems, owner, given, needed })
  if (block) refuse({ reason: block, ...(block === 'not_complete' && { problems }), ...(block === 'nothing_to_approve' && { last: await lastDecision(at) }) })
  // who has written this draft and approves it now has written it all the same: only an approval of somebody else's words is no change
  const writers = await writersOf(tx, project.id, key, row)
  const wrote = writers.includes(UNKNOWN) ? [...writers.filter((id) => id !== UNKNOWN), ...given.map(({ personId }) => personId), caller.userId] : writers
  const counted = { given: given.length + 1, needed, own: wrote.includes(caller.userId), wrote }
  if (counted.given < needed) return { row, file: null, ...counted }

  // the owner is one of those who approved, whichever way the package writes their address, or a role that the Runtime gives to people
  const id = owner ? (responsible as `person:${string}`) : nameInPackage(caller)
  const others = [...given.map((one) => ({ email: one.email, userId: one.personId })), caller].filter(({ userId }) => userId !== (owner?.id ?? caller.userId)).map(nameInPackage)
  const note = [body.note, others.length > 0 ? alsoApproved(others) : ''].filter((part) => part !== '').join('\n')
  const approved = await approve(row.entry, { by: { kind: 'person', id, roles: [responsible!] }, at: at.at.toISOString(), today, seen: body.seen, ...(note !== '' && { note: note.slice(-L.note) }) })
  if (!approved.ok) throw new Error(`${key.kind}/${key.id}: ${approved.code}`)
  const { writers: _writers, ...rest } = row
  return { row: { ...rest, entry: approved.entry, inPackage: true, saysApproved: true }, file: await fileWith(at, approved.entry), ...counted }
}

async function approveEntry(at: Situation, body: Extract<Decide, { decision: 'approve' }>): Promise<Outcome & Approval> {
  const approval = await approvalOf(at, body)
  const version = approval.file ? await save(at, { files: [approval.file] }, `Approved ${titled(at.row.entry)}`, approval.own ? 'person' : 'review', approval.wrote) : null
  return { ...approval, version }
}

async function rejectEntry(at: Situation, body: Extract<Decide, { decision: 'reject' }>): Promise<Outcome & { back: boolean }> {
  const { row } = at
  if (row.removed) refuse({ reason: 'nothing_to_approve', last: await lastDecision(at) })
  // what the page said that it does, so that nobody takes an approved entry out who only wanted to turn a change down
  if (body.means !== rejectMeans(row)) refuse({ reason: 'changed', last: await lastDecision(at) })
  const me = personOf(at.caller.userId)
  if (body.means === 'back') {
    const back = dropDraft(row.entry, me, at.at.toISOString())
    if (!back.ok) throw new Error(back.code)
    return { ...(await rewrite(at, back.entry, `Rejected the change of ${titled(row.entry)}`)), back: true }
  }
  const { saysApproved: _says, ...rest } = row
  const next: NewRow = { ...rest, inPackage: false, removed: { at: at.at.toISOString(), by: me }, restart: true }
  return { row: next, version: row.inPackage ? await save(at, { gone: fileOf(at.key.kind, at.key.id) }, `Rejected ${titled(row.entry)}`, 'person') : null, back: false }
}

/** The content with what the page sent. The id stays, and so does the source, which a person cannot make up here. */
function changedContent(entry: MapEntry, sent: Record<string, unknown>): EntryContent {
  const { id, source: _source, state: _state, approved: _approved, version: _version, ...fields } = sent
  if (id !== undefined && id !== entry.content.id) refuse({ reason: 'changed' })
  const { source, version } = entry.content
  return { id: entry.content.id, ...fields, title: typeof fields.title === 'string' ? fields.title : '', ...(source !== undefined && { source }), ...(version !== undefined && { version }) }
}

/** Refuses an owner that nobody could be: a person who is not here, or who may not approve in this project. */
export async function checkOwner(tx: OrgTx, projectId: string, owner: string): Promise<void> {
  if (!OwnerSchema.safeParse(owner).success) refuse({ reason: 'no_such_owner' })
  if (!owner.startsWith('person:')) return
  const person = await ownerPersonOf(tx, projectId, owner)
  if (!person) refuse({ reason: 'no_such_owner' })
  if (!mayDecide(person)) refuse({ reason: 'owner_may_not' })
}

async function giveEntry(at: Situation, owner: string): Promise<Outcome> {
  const { tx, row } = at
  if (owner === row.entry.content.owner) refuse({ reason: 'same_owner' })
  await checkOwner(tx, at.project.id, owner)
  return rewrite(at, writtenAs(row.entry, { ...row.entry.content, owner }, personOf(at.caller.userId), at.at.toISOString()), `${titled(row.entry)} has another owner`)
}

async function stopEntry(at: Situation, reason: string): Promise<Outcome> {
  const { row, caller } = at
  const owner = ownerOf(row.entry)
  const holds = row.entry.state === 'approved' || row.entry.inUse !== undefined
  if (!holds || row.removed) refuse({ reason: 'nothing_to_stop' })
  if (owner?.startsWith('person:') && (await ownerPersonOf(at.tx, at.project.id, owner))?.id !== caller.userId) refuse({ reason: 'other_owner' })
  const by: Actor = { kind: 'person', id: owner?.startsWith('person:') ? (owner as `person:${string}`) : nameInPackage(caller), roles: owner ? [owner] : [] }
  const stopped = markOutdated(row.entry, { by, at: at.at.toISOString(), reason })
  if (!stopped.ok) refuse({ reason: 'no_owner' })
  const entry: MapEntry = { ...stopped.entry, outdated: { ...stopped.entry.outdated!, by: personOf(caller.userId) } }
  if (entry.state !== 'outdated') return { row: { ...row, entry, restart: true }, version: null }
  return rewrite(at, entry, `${titled(entry)} is not right any more`)
}

/** Refuses when the entry is not what the person saw: somebody decided about it, or its file says something else. */
async function sameAsSeen(at: Situation, revision: number): Promise<void> {
  if (revision === at.row.revision) return
  const last = await lastDecision(at)
  refuse({ reason: last !== null && Date.parse(last.at) >= at.row.updatedAt.getTime() ? 'decided' : 'changed', last })
}

const lastDecision = async ({ tx, project, key }: Pick<Situation, 'tx' | 'project' | 'key'>) => (await decisionsOf(tx, project.id, key, 1)).decisions[0] ?? null

const AUDITED = {
  change: 'studio.entry.changed', give: 'studio.entry.given', take: 'studio.entry.changed', turn_down: 'studio.entry.proposal_turned_down', bring_back: 'studio.entry.brought_back', stop: 'studio.entry.stopped',
} as const

export async function decide(env: StudioEnv, tx: OrgTx, actor: MapActor, caller: Caller, projectId: string, key: StudioMapKey, body: Decide): Promise<StudioMapDecided> {
  const project = await holdProject(tx, projectId)
  const head = await holdMap(tx, project)
  const row = known(await readEntry(tx, projectId, key))
  // also a decision that changes the map alone: it would change the file the next time
  await refuseChange(env, tx, actor, projectId, [fileOf(key.kind, key.id)])
  const at = new Date(env.now())
  const now: Situation = { env, tx, actor, caller, project, head, key, row, at }
  await sameAsSeen(now, body.revision)
  const me = personOf(caller.userId)
  const entryName = `${key.kind}/${key.id}`
  if (row.removed && body.decision !== 'bring_back' && body.decision !== 'reject' && body.decision !== 'approve') refuse({ reason: 'nothing_to_approve', last: await lastDecision(now) })

  const answer = async () => entryJson(tx, projectId, key, caller, { peopleForFinal: await peopleForFinal(tx, head), now: env.now() })
  let outcome: Outcome
  let note = 'note' in body ? body.note : ''
  switch (body.decision) {
    case 'approve': {
      const approved = await approveEntry(now, body)
      outcome = approved
      await insertDecisions(tx, projectId, [decisionOf(now, body.decision, outcome, note)])
      await record(env, tx, actor, 'studio.entry.approved', projectId, { entry: entryName, digest: row.digest!, version: outcome.version, people: approved.given, needed: approved.needed, together: 1 })
      await markFast(now, 1)
      break
    }
    case 'reject': {
      const rejected = await rejectEntry(now, body)
      outcome = rejected
      await insertDecisions(tx, projectId, [decisionOf(now, body.decision, outcome, note)])
      await record(env, tx, actor, 'studio.entry.rejected', projectId, { entry: entryName, digest: row.digest, version: outcome.version, back: rejected.back })
      break
    }
    default: {
      if (body.decision === 'change') {
        const content = changedContent(row.entry, body.content)
        // the same words again: nothing is decided
        if (row.digest !== null && (await digestOf({ kind: key.kind, content })) === row.digest) return { version: null, entry: await answer() }
        outcome = await rewrite(now, writtenAs(row.entry, content, me, at.toISOString()), `Changed ${titled(row.entry)}`)
      } else if (body.decision === 'give') { outcome = await giveEntry(now, body.owner); note ||= body.owner.startsWith('role:') ? body.owner : '' }
      else if (body.decision === 'take') {
        const taken = takeProposal(row.entry, body.proposal, me, at.toISOString())
        if (!taken) refuse({ reason: 'no_such_proposal' })
        outcome = await rewrite(now, taken, `Took what was found for ${titled(row.entry)}`, row.putBy?.[body.proposal] ?? UNKNOWN)
      } else if (body.decision === 'turn_down') {
        if (!row.entry.proposals?.some((one) => one.digest === body.proposal)) refuse({ reason: 'no_such_proposal' })
        outcome = { row: { ...row, entry: dropProposal(row.entry, body.proposal) }, version: null }
      } else if (body.decision === 'bring_back') {
        if (!row.removed) refuse({ reason: 'changed', last: await lastDecision(now) })
        if ((await countEntries(tx, projectId)) >= L.entries) throw mapIsFull()
        const { removed: _removed, ...rest } = row
        const { approved: _approved, inUse: _inUse, outdated: _outdated, checks: _checks, ...bare } = row.entry
        outcome = { row: { ...rest, entry: { ...bare, state: 'draft' }, inPackage: false, restart: true, writers: [...(await writersOf(tx, projectId, key, row)), caller.userId] }, version: null }
      } else outcome = await stopEntry(now, body.note)
      const decision = decisionOf(now, body.decision, outcome, note)
      decision.digestAfter = await digestOf(outcome.row.entry)
      await insertDecisions(tx, projectId, [decision])
      await record(env, tx, actor, AUDITED[body.decision], projectId, { entry: entryName, digest: row.digest, digestAfter: decision.digestAfter, version: outcome.version })
    }
  }
  await writeEntries(tx, projectId, [outcome.row], at)
  return { version: outcome.version, entry: await answer() }
}

const decisionOf = ({ key, row, actor, at }: Situation, decision: NewDecision['decision'], { version }: Outcome, note: string): NewDecision => ({ key, decision, digest: row.digest, revision: row.revision, personId: actor.userId, at, note, version })

/**
 * Approves several entries with one click: all of them or none, in one version of the project. An action, a rule about money and what a
 * machine guessed are never among them.
 */
export async function approveTogether(env: StudioEnv, tx: OrgTx, actor: MapActor, caller: Caller, projectId: string, body: z.output<typeof StudioMapApprove>): Promise<StudioMapApproved> {
  const project = await holdProject(tx, projectId)
  const head = await holdMap(tx, project)
  await refuseChange(env, tx, actor, projectId, body.entries.map(({ kind, id }) => fileOf(kind, id)))
  const at = new Date(env.now())
  const rows = new Map((await readEntries(tx, projectId, body.entries.map(({ kind, id }) => ({ kind, id })))).map((row) => [fileOf(row.entry.kind, row.entry.content.id), row]))
  const refused: Array<StudioMapKey & { reason: StudioMapRefusal }> = []
  const approvals: Array<Approval & { file: StudioFileInput; now: Situation }> = []
  for (const { kind, id, seen, revision } of body.entries) {
    const key = { kind, id }
    const row = rows.get(fileOf(kind, id))
    if (!row) { refused.push({ ...key, reason: 'not_there' }); continue }
    const now: Situation = { env, tx, actor, caller, project, head, key, row, at }
    if (aloneBecause(row.entry) !== null) { refused.push({ ...key, reason: 'alone' }); continue }
    try {
      await sameAsSeen(now, revision)
      const approval = await approvalOf(now, { seen, note: body.note })
      // only an action can need a second person, and an action is never here
      if (!approval.file) throw new Error(`${kind}/${id} needs somebody else`)
      approvals.push({ ...approval, file: approval.file, now })
    } catch (error) {
      if (!(error instanceof MapRefused)) throw error
      refused.push({ ...key, reason: error.reason })
    }
  }
  if (refused.length > 0) refuse({ reason: 'some', entries: refused })
  const together = approvals.length
  const [first] = approvals
  const message = together === 1 ? `Approved ${titled(first!.row.entry)}` : `Approved ${together} entries of the map, such as ${titled(first!.row.entry)}`
  const version = await save({ env, tx, actor, project }, { files: approvals.map(({ file }) => file) }, message, approvals.some(({ own }) => own) ? 'person' : 'review', approvals.flatMap(({ wrote }) => wrote))
  await insertDecisions(tx, projectId, approvals.map(({ now, row }) => decisionOf(now, 'approve', { row, version }, body.note)))
  for (const { now, given, needed } of approvals) await record(env, tx, actor, 'studio.entry.approved', projectId, { entry: `${now.key.kind}/${now.key.id}`, digest: now.row.digest!, version, people: given, needed, together })
  await markFast(first!.now, together)
  await writeEntries(tx, projectId, approvals.map(({ row }) => row), at)
  return { approved: approvals.map(({ now }) => now.key), version }
}

/** Marks the moment in which somebody has approved very many entries in a very short time. Each burst is marked once. */
async function markFast({ env, tx, actor, project, at }: Situation, added: number): Promise<void> {
  const count = await approvedSince(tx, project.id, actor.userId, new Date(at.getTime() - L.fastSeconds * 1_000))
  if (count >= L.fastApprovals && count - added < L.fastApprovals) await record(env, tx, actor, 'studio.map.approved_fast', project.id, { count, seconds: L.fastSeconds })
}
