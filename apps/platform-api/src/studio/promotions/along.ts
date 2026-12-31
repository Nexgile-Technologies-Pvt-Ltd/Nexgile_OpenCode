/**
 * What comes along when one branch is brought into another (BLD-9), beside the files: the approvals of the business map, the test sets with what
 * people decided about their cases, the cases of steps that choose a class, and which shared texts are used.
 *
 * An approval is about the words of an entry, so it holds in the other branch for the same words, and for nothing else. An entry that
 * somebody stopped or took out over there stays so.
 */
import type { OrgTx } from '@nexgile/db'
import type { MapEntry } from '@nexgile/agent-ontology/entry'
import { STUDIO_TESTS_LIMITS, type StudioMapKey } from '@nexgile/platform-client'
import { copyCases } from '../classes/cases.ts'
import { currentMap, entryOfFile, fileOf, holdMap, isApprovedHere } from '../ontology/catch-up.ts'
import { approvalsBefore, insertDecisions, readEntries, readVariants, writeEntries, type MapRow, type NewDecision } from '../ontology/store.ts'
import { openProject } from '../projects/service.ts'
import { bringSets } from '../tests/store.ts'
import { copyUses } from '../texts/store.ts'
import type { BranchEnv } from '../branches/service.ts'

/** An entry of the map with the digest of its words. */
export interface ApprovedWords extends StudioMapKey {
  digest: string
}

const nameOf = ({ kind, id }: StudioMapKey): string => `${kind}/${id}`
const keyOf = ({ entry }: MapRow): StudioMapKey => ({ kind: entry.kind, id: entry.content.id })

/** The entries of the map that stand in these files, as the map has them now. */
async function entriesIn(tx: OrgTx, projectId: string, paths: readonly string[]): Promise<MapRow[]> {
  const keys = paths.flatMap((path) => entryOfFile(path) ?? [])
  if (keys.length === 0) return []
  return [...(await readEntries(tx, projectId, keys)), ...(await readVariants(tx, projectId, keys.flatMap(({ kind, id }) => (kind === 'rule' ? [id] : []))))]
}

/** Which of the entries in these files are approved now, each with the digest of its words. */
export async function approvedIn(tx: OrgTx, projectId: string, paths: readonly string[]): Promise<ApprovedWords[]> {
  if (!paths.some((path) => entryOfFile(path))) return []
  await currentMap(tx, await openProject(tx, projectId))
  const found: ApprovedWords[] = []
  for (const row of await entriesIn(tx, projectId, paths)) if (row.digest !== null && (await isApprovedHere(row))) found.push({ ...keyOf(row), digest: row.digest })
  return found
}

type Approved = NonNullable<MapEntry['approved']>
interface Given {
  approved: Approved
  personId: string | null
}

/** Writes these approvals on the drafts that have exactly the approved words and whose file says that they are approved. `version` holds them. */
async function approveAs(tx: OrgTx, projectId: string, version: number, paths: readonly string[], given: ReadonlyMap<string, Given>, now: Date): Promise<number> {
  if (given.size === 0) return 0
  await holdMap(tx, await openProject(tx, projectId))
  const rows = (await entriesIn(tx, projectId, paths)).flatMap((row) => {
    const one = given.get(nameOf(keyOf(row)))
    const isOpen = row.inPackage && !row.removed && (row.entry.state === 'draft' || row.entry.state === 'tested') && row.saysApproved
    return one && isOpen && row.digest === one.approved.digest ? [{ row, one }] : []
  })
  await writeEntries(tx, projectId, rows.map(({ row, one }) => {
    const { inUse: _inUse, open: _open, outdated: _outdated, ...entry } = row.entry
    return { ...row, entry: { ...entry, state: 'approved', approved: one.approved } }
  }), now)
  await insertDecisions(tx, projectId, rows.map(({ row, one: { approved, personId } }): NewDecision => ({
    key: keyOf(row), decision: 'approve', digest: row.digest, revision: row.revision, personId, at: new Date(approved.at), note: approved.note ?? '', version,
  })))
  return rows.length
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const personIdOf = ({ by }: Approved): string | null => {
  const id = by.replace(/^person:/, '')
  return UUID.test(id) ? id : null
}

/** What somebody approved in the source holds in the target too, where the words are the same. */
export async function bringApprovals(tx: OrgTx, from: string, to: { id: string; version: number }, paths: readonly string[], now: Date): Promise<number> {
  if (!paths.some((path) => entryOfFile(path))) return 0
  await currentMap(tx, await openProject(tx, from))
  const given = new Map<string, Given>()
  for (const row of await entriesIn(tx, from, paths)) if (await isApprovedHere(row)) given.set(nameOf(keyOf(row)), { approved: row.entry.approved!, personId: personIdOf(row.entry.approved!) })
  return approveAs(tx, to.id, to.version, paths, given, now)
}

/** What was approved before somebody brought another branch in is approved again when that is brought back. */
export async function giveApprovalsBack(tx: OrgTx, to: { id: string; version: number }, before: readonly ApprovedWords[], until: Date, now: Date): Promise<number> {
  const given = new Map((await approvalsBefore(tx, to.id, before, until)).map(({ kind, id, digest, personId, at, note }): [string, Given] => [
    nameOf({ kind, id }), { personId, approved: { by: `person:${personId ?? 'unknown'}`, at: at.toISOString(), digest, tested: false, ...(note !== '' && { note }) } },
  ]))
  return approveAs(tx, to.id, to.version, before.map(({ kind, id }) => fileOf(kind, id)), given, now)
}

/** What is in no file. `since`: when the two branches last met, so nothing comes again that somebody deleted meanwhile. */
export async function bringTheRest(env: BranchEnv, tx: OrgTx, from: string, to: string, since: Date, now: Date): Promise<{ cases: number }> {
  const { cases } = await bringSets(tx, from, to, since, { sets: STUDIO_TESTS_LIMITS.sets, cases: STUDIO_TESTS_LIMITS.cases, bytes: STUDIO_TESTS_LIMITS.storedBytes })
  await copyCases(env, tx, from, to, since)
  await copyUses(tx, from, to, now)
  return { cases }
}
