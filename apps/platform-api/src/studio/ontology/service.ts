/**
 * What a person decides about the business map of a project (ONT-6, docs/agents/map-review.md).
 *
 * The rules of the states are in `@nexgile/agent-ontology/entry`: only a person approves, and an approval holds for exactly the content that
 * this person saw. Here they meet the project: a decision that changes the package saves a version of it, in the same transaction as the
 * row of the map, the row of the decision and the audit row. So none of them is ever there without the others.
 *
 * A decision holds the project first and the map after it, as every save does. Of two people who decide at the same moment, the second one
 * finds another `revision` than they saw and gets 409.
 *
 * A rule whose table has variants and each of its variants are entries of their own in one file (STP-2). A decision about one of them writes only its
 * part of the file, and afterwards the others are taken over from the file again: a rule that has lost a variant has no entry for it any more.
 */
import type { OrgTx } from '@nexgile/db'
import {
  aloneBecause, approve, contentText, dropDraft, dropProposal, entryKey, markOutdated, ruleFileWith, takeProposal, variantOfEntry, withState, type Actor, type EntryContent, type MapEntry,
} from '@nexgile/agent-ontology/entry'
import { writeFile } from '@nexgile/agent-spec/files'
import { OwnerSchema, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { bodiesOf, headsOf, partId, partOfId, partsOfRuleFile, withBody, type JsonGroup } from '@nexgile/agent-spec/tables'
import {
  STUDIO_MAP_LIMITS as L, StudioMapDecide, type StudioFileInput, type StudioMadeBy, type StudioMapApprove, type StudioMapApproved, type StudioMapConflict, type StudioMapDecided, type StudioMapEntry, type StudioMapHistory, type StudioMapKey, type StudioMapList, type StudioMapQuery,
  type StudioMapRefusal, type StudioMapReviewers, type StudioMapSet, type StudioMapSettings, type StudioMapState,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { allowsInProject, type ProjectStanding } from '../../authz/studio-project.ts'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseChange } from '../branches/check.ts'
import { refuseOverwriting } from '../meanwhile.ts'
import { holdProject, openProject, saveVersion, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { readFiles, type ProjectRow } from '../projects/store.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { packageReading } from '../reading/index.ts'
import { approvesIn, noProjectRight, releaseApprovalOf } from '../rights.ts'
import { showsPeople } from '../builders/store.ts'
import { currentMap, fileOf, holdMap, known, partOfKind, personOf, takeOver, writtenAs } from './catch-up.ts'
import {
  approvalsOf, approvedBy, approvedSince, countEntries, countFiltered, decisionsOf, digestOf, facetsOf, insertDecisions, itemJson, listEntries, readEntries, readEntry, readVariants, reviewersOf, setHead, writeEntries, type ListFilter, type ListPlace, type MapHead, type MapRow,
  type NewDecision, type NewRow,
} from './store.ts'
import { isGroup } from './file-content.ts'
import { UNKNOWN, writersOf } from './writers.ts'
import { alsoApproved, blocksOf, decides, earliestToday, entryJson, mayDecide, nameInPackage, neededFor, ownerPersonOf, problemsOf, rejectMeans, waitsForRule, type Caller } from './view.ts'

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

/** Who approved how many entries in which time, those who were very fast marked. An organisation that shows nobody what single people do shows the sum, and everybody themselves. */
export async function mapReviewers(tx: OrgTx, projectId: string, userId: string | null): Promise<StudioMapReviewers> {
  await openProject(tx, projectId)
  const [people, shown] = [await reviewersOf(tx, projectId), await showsPeople(tx)]
  const sum = (of: (one: (typeof people)[number]) => number): number => people.reduce((all, one) => all + of(one), 0)
  const all = { people: people.length, approved: sum(({ approved }) => approved), rejected: sum(({ rejected }) => rejected), changed: sum(({ changed }) => changed), fast: sum(({ fast }) => fast.length) }
  return { people: shown ? people : people.filter(({ person }) => person !== null && person.id === userId), shown, all }
}

export async function setMap(env: StudioEnv, tx: OrgTx, actor: MapActor, projectId: string, { was, ...to }: StudioMapSet): Promise<StudioMapSettings> {
  const head = await holdMap(tx, await holdProject(tx, projectId))
  await refuseChange(env, tx, actor, projectId, 'project')
  refuseOverwriting<StudioMapSettings>({ peopleForFinal: head.peopleForFinal }, to, was)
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
  /** Other entries that change with it: the variants of a rule that waits outside the package. */
  with?: NewRow[]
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
  /** Whether the caller may decide about everything, or about this variant alone. */
  may: 'all' | 'variant'
  /** The files that this decision wrote. */
  saved: Array<{ path: string; content: string | null }>
}

/**
 * After the rows of a decision are written: a rule and its variants stand in one file, so the others follow what it says now. `updatedBy` is the
 * person who decided, as for every change of a file.
 */
async function takeOverRules({ tx, project, caller, at, saved }: Situation): Promise<void> {
  const rules = saved.filter(({ path }) => path.startsWith('ontology/rules/'))
  if (rules.length > 0) await takeOver(tx, { id: project.id, updatedBy: caller.userId, updatedAt: at }, rules)
}

/** Saves the package with what these entries say now, or without the file of one. The title stands in the message, as in every version of a person. */
async function save(
  { env, tx, actor, project, saved: files }: Pick<Situation, 'env' | 'tx' | 'actor' | 'project' | 'saved'>, change: { files: StudioFileInput[] } | { gone: string }, message: string, madeBy: StudioMadeBy, writtenBy: readonly string[] = [],
): Promise<number> {
  const saved = await saveVersion(env, tx, actor, project.id, {
    base: project.version, message: [...message].slice(0, 500).join(''), files: 'files' in change ? change.files : [], deleted: 'gone' in change ? [change.gone] : [],
  }, madeBy, [...new Set(writtenBy)])
  // this change of the package came from the map, so there is nothing to take over, but for what stands in a file beside the entry (`takeOverRules`)
  await setHead(tx, project.id, { version: saved.version.version })
  files.push(...('files' in change ? change.files : [{ path: change.gone, content: null }]))
  return saved.version.version
}

const ownerOf = ({ content: { owner } }: MapEntry): string | undefined => (typeof owner === 'string' ? owner : undefined)

const incomplete = (problems: readonly { path: readonly (string | number)[]; message: string }[]): never =>
  refuse({ reason: 'not_complete', problems: problems.slice(0, L.problems).map(({ path, message }) => ({ path: path.map(String), message })) })

/** The files of these entries: each with its approval, as an outdated entry, or as a draft that may still miss something. Several can stand in one. */
async function filesWith({ tx, project }: Pick<Situation, 'tx' | 'project'>, entries: readonly { entry: MapEntry; inPackage: boolean }[]): Promise<StudioFileInput[]> {
  const files: StudioFileInput[] = []
  for (const [path, here] of Map.groupBy(entries, ({ entry }) => fileOf(entry.kind, entry.content.id))) {
    const [{ entry }] = here as [(typeof here)[number]]
    const { kind, content: { id } } = entry
    const before = here.some(({ inPackage }) => inPackage) ? (await readFiles(tx, project.id, project.version, [path]))[0]?.content : undefined
    const value = kind === 'rule' || kind === 'variant' ? await ruleWith(tx, project.id, path, before, here.map((one) => one.entry)) : withState(entry)
    const hasVariants = bodiesOf(value).size > 0
    // what is wrong with another variant is no reason against this one. Each was looked at when somebody decided about it
    const written = writeFile(partOfKind(kind), kind === 'variant' ? partOfId(id)!.rule : id, value, before, { draft: hasVariants || kind === 'variant' || entry.state !== 'approved' })
    files.push({ path, content: written.ok ? written.text : incomplete(written.problems) })
  }
  return files
}
const fileWith = async (at: Situation, entry: MapEntry): Promise<StudioFileInput> => (await filesWith(at, [{ entry, inPackage: at.row.inPackage }]))[0]!

/** A rule with what these entries of it say now: itself, some of its variants, or both. Everything else stays as it stands in the file. */
async function ruleWith(tx: OrgTx, projectId: string, path: string, before: string | undefined, entries: readonly MapEntry[]): Promise<JsonGroup> {
  const [read] = before === undefined ? [] : await packageReading().values([{ path, content: before }])
  const rule = entries.find(({ kind }) => kind === 'rule')
  const known = new Map(rule ? (await readVariants(tx, projectId, [rule.content.id])).map(({ entry }) => [entry.content.id, entry]) : [])
  // its rule is not there, or nobody can read its file. `waitsForRule` says so before somebody comes here
  return ruleFileWith(isGroup(read) ? read : null, entries, (id) => known.get(id)) ?? incomplete([{ path: ['rule'], message: 'Its rule is not in the package.' }])
}

const titled = ({ kind, content }: MapEntry): string => `"${typeof content.title === 'string' && content.title.trim() !== '' ? content.title : content.id}"${kind === 'variant' ? ` of the table ${partOfId(content.id)!.rule}` : ''}`

/**
 * A changed content: in the package as a new version, outside of it only in the map. `put`: who had put in the words that this person took.
 */
async function rewrite(at: Situation, entry: MapEntry, message: string, put: string | null = null): Promise<Outcome> {
  const { tx, project, key, row, caller } = at
  const { saysApproved: _says, writers: _writers, ...rest } = row
  const next: NewRow = { ...rest, entry, restart: true }
  const wrote = [...(await writersOf(tx, project.id, key, row)), ...(put === null ? [] : [put])]
  if (!row.inPackage) return { row: { ...next, writers: [...wrote, caller.userId] }, version: null, with: key.kind === 'variant' ? await inRuleOutside(at, entry) : await variantsOutside(at, entry.content) }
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
  const files = await filesWith({ tx, project }, inPackage.map(({ entry }) => ({ entry, inPackage: true })))
  const version = files.length > 0 ? await save({ env, tx, actor, project, saved: [] }, { files }, messageFor(titled(inPackage[0]!.entry), inPackage.length - 1), 'person') : null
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

/** What an approval of this person makes of the entry. It is not complete while somebody else has to approve it too, and then no file says it. */
interface Approval {
  row: NewRow
  isComplete: boolean
  /** This person counts for what they approve: they wrote it outside of the package, or nobody knows who did. */
  own: boolean
  /** Everybody whose words come in with it. */
  wrote: string[]
  given: number
  needed: number
}

/** Changes nothing. Refuses when this person cannot approve the entry, or when it is not what they saw. */
async function approvalOf(at: Situation, body: { seen: string; note: string }, together: ReadonlySet<string> = new Set()): Promise<Approval> {
  const { env, tx, caller, project, head, key, row, may } = at
  if (row.digest !== null && body.seen !== row.digest) refuse({ reason: 'changed', last: await lastDecision(at) })
  const responsible = ownerOf(row.entry)
  const owner = responsible?.startsWith('person:') ? await ownerPersonOf(tx, project.id, responsible) : null
  const given = row.digest === null ? [] : await approvalsOf(tx, project.id, key, row.digest, row.countsFrom)
  const problems = await problemsOf(tx, project.id, row.entry)
  const today = earliestToday(env.now())
  const needed = neededFor(row.entry, await peopleForFinal(tx, head))
  // a rule that is approved in the same moment is one that comes first
  const ruleFirst = !(key.kind === 'variant' && together.has(entryKey('rule', partOfId(key.id)!.rule))) && (await waitsForRule(tx, project.id, row.entry, owner))
  const [block] = blocksOf(row, caller, { today, problems, owner, given, needed, decides: may, ruleFirst })
  if (block) refuse({ reason: block, ...(block === 'not_complete' && { problems }), ...(block === 'nothing_to_approve' && { last: await lastDecision(at) }) })
  // who has written this draft and approves it now has written it all the same: only an approval of somebody else's words is no change
  const writers = [...(await writersOf(tx, project.id, key, row)), ...(await writersOfVariants(at))]
  const wrote = writers.includes(UNKNOWN) ? [...writers.filter((id) => id !== UNKNOWN), ...given.map(({ personId }) => personId), caller.userId] : writers
  const counted = { given: given.length + 1, needed, own: wrote.includes(caller.userId), wrote }
  if (counted.given < needed) return { row, isComplete: false, ...counted }

  // the owner is one of those who approved, whichever way the package writes their address, or a role that the Runtime gives to people
  const id = owner ? (responsible as `person:${string}`) : nameInPackage(caller)
  const others = [...given.map((one) => ({ email: one.email, userId: one.personId })), caller].filter(({ userId }) => userId !== (owner?.id ?? caller.userId)).map(nameInPackage)
  const note = [body.note, others.length > 0 ? alsoApproved(others) : ''].filter((part) => part !== '').join('\n')
  const approved = await approve(row.entry, { by: { kind: 'person', id, roles: [responsible!] }, at: at.at.toISOString(), today, seen: body.seen, ...(note !== '' && { note: note.slice(-L.note) }) })
  if (!approved.ok) throw new Error(`${key.kind}/${key.id}: ${approved.code}`)
  const { writers: _writers, ...rest } = row
  return { row: { ...rest, entry: approved.entry, inPackage: true, saysApproved: true }, isComplete: true, ...counted }
}

/** A rule that comes into the package brings its variants in with it, as drafts: whoever wrote them is an author too. */
async function writersOfVariants({ tx, project, key, row }: Situation): Promise<string[]> {
  if (key.kind !== 'rule' || row.inPackage) return []
  const writers: string[] = []
  for (const one of await readVariants(tx, project.id, [key.id])) if (!one.removed && !one.inPackage) writers.push(...(await writersOf(tx, project.id, { kind: 'variant', id: one.entry.content.id }, one)))
  return writers
}

async function approveEntry(at: Situation, body: Extract<Decide, { decision: 'approve' }>): Promise<Outcome & Approval> {
  const approval = await approvalOf(at, body)
  const version = approval.isComplete ? await save(at, { files: [await fileWith(at, approval.row.entry)] }, `Approved ${titled(at.row.entry)}`, approval.own ? 'person' : 'review', approval.wrote) : null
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
    onlyItsOwn(at, back.entry.content)
    return { ...(await rewrite(at, back.entry, `Rejected the change of ${titled(row.entry)}`)), back: true }
  }
  // for whom there are other rules is said by the table, and so is that there are none any more
  if (at.may === 'variant') throw notTheTable()
  const next = takenOut(row, me, at.at)
  const message = `Rejected ${titled(row.entry)}`
  if (at.key.kind === 'variant') {
    if (!row.inPackage) return { row: next, version: null, with: await inRuleOutside(at, null), back: false }
    return { row: next, version: await save(at, { files: await withoutVariant(at) }, message, 'person'), back: false }
  }
  if (!row.inPackage) return { row: next, version: null, with: await variantsOutside(at, null), back: false }
  return { row: next, version: await save(at, { gone: fileOf(at.key.kind, at.key.id) }, message, 'person'), back: false }
}

const takenOut = ({ saysApproved: _says, ...rest }: MapRow, by: Extract<Actor, { kind: 'person' }>, at: Date): NewRow => ({ ...rest, inPackage: false, removed: { at: at.toISOString(), by }, restart: true })

// ── a rule and its variants ──────────────────────────────────────────────────

const notTheTable = (): AuthzRefusal =>
  new AuthzRefusal('studio.entry.approve', 'variant_only', 'forbidden', {
    message: 'You decide about this variant, and not about its name, for whom it holds or who approves it. Ask somebody who may approve the table.', details: { reason: 'variant_only' },
  })

/** What the basis says about a variant, which somebody approves together with the basis. */
const ofBasis = ({ title, values, owner, owner_of_rule: isOfRule, by }: EntryContent): string => JSON.stringify([title, values, isOfRule === true ? null : owner, by])
/** Refuses what the owner of a variant alone may not decide. */
function onlyItsOwn({ may, row }: Situation, content: EntryContent): void {
  if (may === 'variant' && ofBasis(content) !== ofBasis(row.entry.content)) throw notTheTable()
}

/** The file of the rule without this variant. */
async function withoutVariant({ tx, project, key }: Situation): Promise<StudioFileInput[]> {
  const { rule: id, variant } = partOfId(key.id)!
  const path = fileOf('rule', id)
  const before = (await readFiles(tx, project.id, project.version, [path]))[0]!.content
  const [value] = await packageReading().values([{ path, content: before }])
  const written = writeFile('rules', id, withBody(value as JsonGroup, variant, null), before, { draft: true })
  return [{ path, content: written.ok ? written.text : incomplete(written.problems) }]
}

/** The row of a rule that waits outside the package, with what this variant says now in its basis, or without the variant. */
async function inRuleOutside({ tx, project, key, caller, at }: Situation, now: MapEntry | null): Promise<NewRow[]> {
  const { rule: id, variant } = partOfId(key.id)!
  const row = await readEntry(tx, project.id, { kind: 'rule', id })
  if (!row || row.removed || row.inPackage) return []
  const content = withHeads(withBody(row.entry.content, variant, now && variantOfEntry({ content: now.content, state: 'draft' }), now?.content.by) as EntryContent)
  if (contentText(content) === contentText(row.entry.content)) return []
  return [{ ...row, entry: writtenAs(row.entry, content, personOf(caller.userId), at.toISOString()), restart: true, writers: [...(await writersOf(tx, project.id, { kind: 'rule', id }, row)), caller.userId] }]
}
const withHeads = (content: EntryContent): EntryContent => partsOfRuleFile(content).basis as JsonGroup & EntryContent

/** For a rule outside the package: its variants that it does not name any more are out, and all of them when it is out itself (`content` null). */
async function variantsOutside({ tx, project, key, caller, at }: Situation, content: EntryContent | null): Promise<NewRow[]> {
  if (key.kind !== 'rule') return []
  const named = new Set(content === null ? [] : headsOf(content).map((head) => partId(key.id, String(head.id))))
  return (await readVariants(tx, project.id, [key.id])).filter((row) => !row.removed && !row.inPackage && !named.has(row.entry.content.id)).map((row) => takenOut(row, personOf(caller.userId), at))
}

/** An entry that was out is a draft again, whatever somebody approved before. */
async function backAsDraft({ tx, project, caller }: Situation, row: MapRow, inPackage: boolean): Promise<NewRow> {
  const { removed: _removed, ...rest } = row
  const { approved: _approved, inUse: _inUse, outdated: _outdated, checks: _checks, ...bare } = row.entry
  const key = { kind: row.entry.kind, id: row.entry.content.id }
  return { ...rest, entry: { ...bare, state: 'draft' }, inPackage, restart: true, ...(!inPackage && { writers: [...(await writersOf(tx, project.id, key, row)), caller.userId] }) }
}

/** It waits outside the package again, and a rule brings its variants with it. A variant is a part of its rule, so it is there where the rule is. */
async function bringBack(at: Situation): Promise<Outcome> {
  const { tx, project, key, row } = at
  if (key.kind === 'variant') {
    const rule = await readEntry(tx, project.id, { kind: 'rule', id: partOfId(key.id)!.rule })
    if (!rule || rule.removed) return incomplete([{ path: ['rule'], message: 'Its rule is out. Bring the rule back first.' }])
    if (headsOf(rule.entry.content).length >= PACKAGE_LIMITS.variants) return incomplete([{ path: ['rule'], message: `A table has at most ${PACKAGE_LIMITS.variants} variants.` }])
    const back = await backAsDraft(at, row, rule.inPackage)
    if (!rule.inPackage) return { row: back, version: null, with: await inRuleOutside(at, back.entry) }
    const files = await filesWith(at, [{ entry: back.entry, inPackage: true }])
    return { row: back, version: await save(at, { files }, `Brought ${titled(row.entry)} back`, 'person', (await writersOf(tx, project.id, key, row)).filter((id) => id !== UNKNOWN)) }
  }
  const named = key.kind === 'rule' ? new Set(headsOf(row.entry.content).map((head) => partId(key.id, String(head.id)))) : null
  const variants = named?.size ? (await readVariants(tx, project.id, [key.id])).filter((one) => one.removed && named.has(one.entry.content.id)) : []
  return { row: await backAsDraft(at, row, false), version: null, with: await Promise.all(variants.map((one) => backAsDraft(at, one, false))) }
}

/** The content with what the page sent. The id stays, and so does the source, which a person cannot make up here. */
function changedContent(entry: MapEntry, sent: Record<string, unknown>): EntryContent {
  const { id, source: _source, state: _state, approved: _approved, version: _version, ...fields } = sent
  if (id !== undefined && id !== entry.content.id) refuse({ reason: 'changed' })
  const { source, version, rule, by } = entry.content
  return { id: entry.content.id, ...fields, ...(entry.kind === 'variant' && { rule, by }), title: typeof fields.title === 'string' ? fields.title : '', ...(source !== undefined && { source }), ...(version !== undefined && { version }) }
}

/** Refuses an owner that nobody could be: a person who is not here, or who may not approve in this project. The owner of a variant only has to see it. */
export async function checkOwner(tx: OrgTx, projectId: string, owner: string, kind?: StudioMapKey['kind']): Promise<void> {
  if (!OwnerSchema.safeParse(owner).success) refuse({ reason: 'no_such_owner' })
  if (!owner.startsWith('person:')) return
  const person = await ownerPersonOf(tx, projectId, owner)
  if (!person) refuse({ reason: 'no_such_owner' })
  if (!(kind === 'variant' ? allowsInProject(person, 'studio.project.view') : mayDecide(person))) refuse({ reason: 'owner_may_not' })
}

async function giveEntry(at: Situation, owner: string): Promise<Outcome> {
  const { tx, row } = at
  const { owner_of_rule: isOfRule, ...content } = row.entry.content
  if (owner === content.owner && isOfRule !== true) refuse({ reason: 'same_owner' })
  if (at.may === 'variant') throw notTheTable()
  await checkOwner(tx, at.project.id, owner, at.key.kind)
  return rewrite(at, writtenAs(row.entry, { ...content, owner }, personOf(at.caller.userId), at.at.toISOString()), `${titled(row.entry)} has another owner`)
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

/** Refuses whoever may not decide about this entry. The route has asked for the right to approve before, but for a variant that belongs to the caller. */
async function mayHere(tx: OrgTx, projectId: string, key: StudioMapKey, caller: Caller): Promise<'all' | 'variant'> {
  const may = await decides(tx, projectId, key, caller)
  if (may === 'nothing') throw noProjectRight('studio.entry.approve', projectId)
  return may
}

export async function decide(env: StudioEnv, tx: OrgTx, actor: MapActor, caller: Caller, projectId: string, key: StudioMapKey, body: Decide): Promise<StudioMapDecided> {
  const project = await holdProject(tx, projectId)
  const head = await holdMap(tx, project)
  const row = known(await readEntry(tx, projectId, key))
  // also a decision that changes the map alone: it would change the file the next time
  await refuseChange(env, tx, actor, projectId, [fileOf(key.kind, key.id)])
  const at = new Date(env.now())
  const now: Situation = { env, tx, actor, caller, project, head, key, row, at, may: await mayHere(tx, projectId, key, caller), saved: [] }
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
        onlyItsOwn(now, content)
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
        if (now.may === 'variant') throw notTheTable()
        outcome = await bringBack(now)
      } else outcome = await stopEntry(now, body.note)
      const decision = decisionOf(now, body.decision, outcome, note)
      decision.digestAfter = await digestOf(outcome.row.entry)
      await insertDecisions(tx, projectId, [decision])
      await record(env, tx, actor, AUDITED[body.decision], projectId, { entry: entryName, digest: row.digest, digestAfter: decision.digestAfter, version: outcome.version })
    }
  }
  await writeEntries(tx, projectId, [outcome.row, ...(outcome.with ?? [])], at)
  await takeOverRules(now)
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
  const rows = new Map((await readEntries(tx, projectId, body.entries.map(({ kind, id }) => ({ kind, id })))).map((row) => [entryKey(row.entry.kind, row.entry.content.id), row]))
  const saved: Situation['saved'] = []
  const refused: Array<StudioMapKey & { reason: StudioMapRefusal }> = []
  const approvals: Array<Approval & { now: Situation }> = []
  for (const { kind, id, seen, revision } of body.entries) {
    const key = { kind, id }
    const row = rows.get(entryKey(kind, id))
    if (!row) { refused.push({ ...key, reason: 'not_there' }); continue }
    const now: Situation = { env, tx, actor, caller, project, head, key, row, at, may: await mayHere(tx, projectId, key, caller), saved }
    if (aloneBecause(row.entry) !== null) { refused.push({ ...key, reason: 'alone' }); continue }
    try {
      await sameAsSeen(now, revision)
      const approval = await approvalOf(now, { seen, note: body.note }, new Set(rows.keys()))
      // only an action can need a second person, and an action is never here
      if (!approval.isComplete) throw new Error(`${kind}/${id} needs somebody else`)
      approvals.push({ ...approval, now })
    } catch (error) {
      if (!(error instanceof MapRefused)) throw error
      refused.push({ ...key, reason: error.reason })
    }
  }
  if (refused.length > 0) refuse({ reason: 'some', entries: refused })
  const together = approvals.length
  const [first] = approvals
  const message = together === 1 ? `Approved ${titled(first!.row.entry)}` : `Approved ${together} entries of the map, such as ${titled(first!.row.entry)}`
  const files = await filesWith({ tx, project }, approvals.map(({ row, now }) => ({ entry: row.entry, inPackage: now.row.inPackage })))
  const version = await save({ env, tx, actor, project, saved }, { files }, message, approvals.some(({ own }) => own) ? 'person' : 'review', approvals.flatMap(({ wrote }) => wrote))
  await insertDecisions(tx, projectId, approvals.map(({ now, row }) => decisionOf(now, 'approve', { row, version }, body.note)))
  for (const { now, given, needed } of approvals) await record(env, tx, actor, 'studio.entry.approved', projectId, { entry: `${now.key.kind}/${now.key.id}`, digest: now.row.digest!, version, people: given, needed, together })
  await markFast(first!.now, together)
  await writeEntries(tx, projectId, approvals.map(({ row }) => row), at)
  await takeOverRules(first!.now)
  return { approved: approvals.map(({ now }) => now.key), version }
}

/** Marks the moment in which somebody has approved very many entries in a very short time. Each burst is marked once. */
async function markFast({ env, tx, actor, project, at }: Situation, added: number): Promise<void> {
  const count = await approvedSince(tx, project.id, actor.userId, new Date(at.getTime() - L.fastSeconds * 1_000))
  if (count >= L.fastApprovals && count - added < L.fastApprovals) await record(env, tx, actor, 'studio.map.approved_fast', project.id, { count, seconds: L.fastSeconds })
}
