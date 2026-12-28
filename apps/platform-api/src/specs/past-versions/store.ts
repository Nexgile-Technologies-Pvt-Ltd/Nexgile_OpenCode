/**
 * The history a document had before Nexgile (JSY-5, docs/specs/past-versions.md): earlier versions and approvals as
 * another system, a file or a table says them, in rows of their own (`spec_past_versions`).
 *
 * - An entry never touches the document, its versions, a phase or an approval: this module writes one table and the
 *   audit log. What decides about a phase reads `spec_phase_approvals`, which no code here names.
 * - `proposed` entries come from the agent (read-kind.ts) and from a connected source (source.ts) and are shown only to
 *   people who may confirm them. A person confirms them, corrected or not, or writes an entry (`taken_over`); after that
 *   it is never changed, only removed.
 * - No entry has a day after the one the document was made here, in UTC (422 `past_version_refused`, `day_too_new`):
 *   from then on the document has a history of its own.
 * - The proof is a knowledge file's version, whose name and SHA-256 are kept with the entry, or an address. A file that
 *   proves an entry is not deleted, and that version of it is not cleaned up (../../knowledge/proofs.ts).
 * - Names are text. The policy on personal data decides about addresses, numbers and the like in them, and what looks
 *   like a credential is refused. Audit rows and activity hold ids and counts, never a name.
 *
 * Every write locks the document's row first, so two people cannot take the same entry over twice.
 */
import type { OrgTx } from '@nexgile/db'
import { PAST_VERSION_FACTS, PAST_VERSION_LIMITS, type KnowledgeOriginalPlace, type PastVersion, type PastVersionFacts, type PastVersionOrigin, type PastVersionsProposed } from '@nexgile/platform-client'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { ApiError } from '../../http/errors.ts'
import { mayOnKnowledgeFile } from '../../knowledge/authz.ts'
import { originalPlaces, versionKey } from '../../knowledge/original-places.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { countsIn, ofProject } from '../../knowledge/shared/rule.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'

export const PAST_VERSIONS_FLAG = 'specs.past_versions'

export const FACT_KEYS = ['version', 'datedOn', 'author', 'approvedBy', 'approvedOn', 'meaning'] as const satisfies ReadonlyArray<keyof PastVersionFacts>
const TEXT_KEYS = ['version', 'author', 'approvedBy', 'meaning'] as const
const NO_FACTS: PastVersionFacts = { version: null, datedOn: null, author: null, approvedBy: null, approvedOn: null, meaning: null }
export const factsOf = (from: Partial<PastVersionFacts>): PastVersionFacts => Object.fromEntries(FACT_KEYS.map((k) => [k, from[k] ?? NO_FACTS[k]])) as PastVersionFacts

export type PastVersionRefusal = 'day_missing' | 'day_too_new' | 'nothing_said' | 'already' | 'decided' | 'secret' | 'file_not_usable' | 'no_versions_there' | 'not_at_source' | 'source_refused' | 'table_unreadable' | 'table_changed'

/** 422 `past_version_refused` with what is wrong; `details` hold ids, days and codes. */
export const refused = (problem: PastVersionRefusal, message: string, details: Record<string, string | number> = {}): ApiError => new ApiError('past_version_refused', message, { details: { problem, ...details } })

/** The document as this module needs it. */
export interface PastDocument {
  id: string
  projectId: string
  specId: string | null
  madeAt: Date
}

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`
export const dayOf = (at: Date): string => at.toISOString().slice(0, 10)

/** The live document, or null; a knowledge note is none, it is the project's own file. */
export async function readPastDocument(tx: OrgTx, documentId: string, opts: { lock?: boolean } = {}): Promise<PastDocument | null> {
  if (opts.lock) await tx.named('specs.past_versions.lock_document')`select 1 from spec_documents where id = ${documentId} and org_id = ${tx.orgId} for no key update`
  const rows = await tx.named('specs.past_versions.document')<PastDocument>`
    select id, project_id as "projectId", spec_id as "specId", created_at as "madeAt" from spec_documents where id = ${documentId} and org_id = ${tx.orgId} and deleted_at is null and kind <> 'knowledge'`
  return rows[0] ?? null
}

/** The live document, its row locked for the change; 404 without one. */
export async function lockPastDocument(tx: OrgTx, documentId: string): Promise<PastDocument> {
  const document = await readPastDocument(tx, documentId, { lock: true })
  if (!document) throw new ApiError('not_found')
  return document
}

// ── what an entry says ──────────────────────────────────────────────────────

const lower = (text: string | null) => (text === null ? null : text.replace(/\s+/g, ' ').trim().toLowerCase())

/** Two entries that say the same are one. */
export const factsKey = (facts: PastVersionFacts): string => JSON.stringify(FACT_KEYS.map((k) => (k === 'datedOn' || k === 'approvedOn' ? facts[k] : lower(facts[k]))))
/** The same without the names. */
const namelessKey = (facts: PastVersionFacts): string => factsKey({ ...facts, author: null, approvedBy: null })

/** What a document has already. */
export interface KnownPastVersions {
  count: number
  /** Something it has says the same, or could: an entry without names stands for each one it was made from. */
  has(facts: PastVersionFacts): boolean
  /** Something it has says exactly the same. */
  hasSame(facts: PastVersionFacts): boolean
  add(facts: PastVersionFacts, namesLeftOut?: boolean): void
}

export function knownPastVersions(rows: ReadonlyArray<PastVersionFacts & { namesLeftOut: boolean }> = []): KnownPastVersions {
  const full = new Set<string>()
  const nameless = new Set<string>()
  const known: KnownPastVersions = {
    count: 0,
    has: (facts) => full.has(factsKey(facts)) || nameless.has(namelessKey(facts)),
    hasSame: (facts) => full.has(factsKey(facts)),
    add(facts, namesLeftOut = false) {
      known.count++
      ;(namesLeftOut ? nameless : full).add(namesLeftOut ? namelessKey(facts) : factsKey(facts))
    },
  }
  for (const row of rows) known.add(row, row.namesLeftOut)
  return known
}

/** What keeps `facts` from being taken over into a document made on `madeOn` (a UTC day), or null. */
export function factsProblem(facts: PastVersionFacts, madeOn: string): 'day_missing' | 'day_too_new' | 'nothing_said' | null {
  if (facts.datedOn === null && facts.approvedOn === null) return 'day_missing'
  if ([facts.datedOn, facts.approvedOn].some((day) => day !== null && day > madeOn)) return 'day_too_new'
  // "approved on 12 March 2023" says something without a name; a day alone does not
  return facts.version === null && facts.author === null && facts.approvedBy === null && facts.approvedOn === null ? 'nothing_said' : null
}

function requireFacts(facts: PastVersionFacts, madeOn: string, id?: string): void {
  const problem = factsProblem(facts, madeOn)
  const details = { madeOn, ...(id ? { id } : {}) }
  if (problem === 'day_missing') throw refused(problem, 'An entry needs the day of the version or of its approval.', details)
  if (problem === 'day_too_new') throw refused(problem, `The document was made in Nexgile on ${madeOn}: only what happened until then can be taken over.`, details)
  if (problem === 'nothing_said') throw refused(problem, 'An entry needs a version, a name or the day of an approval.', details)
}

/** The texts as they may be stored: 422 for a credential (`where`: in which entry), and what the policy on personal data says. */
export async function checkedFacts(tx: OrgTx, facts: PastVersionFacts, where: { id?: string } = {}): Promise<PastVersionFacts> {
  const out = { ...facts }
  const said = TEXT_KEYS.map((k) => facts[k]).filter((text) => text !== null)
  const found = findSecretsInContent(said.join('\n'))[0]
  if (found) throw refused('secret', 'An entry looks like it holds a credential, so it was not saved.', { rule: found.rule, ...where })
  for (const key of TEXT_KEYS) {
    const text = facts[key]
    if (text !== null) out[key] = await enforceText(tx, text, key === 'version' ? PAST_VERSION_LIMITS.versionChars : key === 'meaning' ? PAST_VERSION_LIMITS.meaningChars : PAST_VERSION_LIMITS.nameChars)
  }
  return out
}

/** The quote as it may be stored: left out, not refused, when the policy or the check for credentials objects. */
async function checkedQuote(tx: OrgTx, quote: string | null): Promise<string | null> {
  if (quote === null || findSecretsInContent(quote).length > 0) return null
  return enforceText(tx, quote, PAST_VERSION_LIMITS.quoteChars).catch((err: unknown) => {
    if (err instanceof ApiError) return null
    throw err
  })
}

// ── the proof ───────────────────────────────────────────────────────────────

export interface ProofFile {
  fileId: string
  fileVersion: number
  fileName: string
  sha256: string
  /** Null: the bytes stay at the file's source (SRC-11). */
  objectId: string | null
  contentType: string
  sizeBytes: number
  /** The connected source the file comes from. */
  source: { id: string; kind: string; name: string; externalId: string; url: string | null } | null
}

/**
 * The current version of a file that proves something about a document of `projectId`: one of the project's or the
 * organisation's own that the person can read (404 otherwise), ready, and no note, whose text changes in place (422
 * `file_not_usable`). Its row is locked, so it cannot be deleted before the entry names it.
 */
export async function proofFile(tx: OrgTx, who: { userId: string; projectId: string }, fileId: string): Promise<ProofFile> {
  if (!(await mayOnKnowledgeFile(tx, who.userId, fileId, 'knowledge.read'))) throw new ApiError('not_found')
  const [row] = await tx.named('specs.past_versions.proof')<
    Omit<ProofFile, 'source'> & { status: string; ours: boolean; note: boolean; hasOriginal: boolean; sourceId: string | null; sourceKind: string | null; sourceName: string | null; externalId: string | null; sourceUrl: string | null }
  >`
    select f.id as "fileId", f.status, f.name as "fileName", ${ofProject(tx, who.projectId)} as ours, f.document_id is not null as note,
      v.version as "fileVersion", v.sha256, v.object_id as "objectId", (v.object_id is not null or v.original_ref is not null) as "hasOriginal", v.content_type as "contentType", v.size_bytes::float8 as "sizeBytes",
      f.source_id as "sourceId", s.kind as "sourceKind", s.name as "sourceName", f.external_id as "externalId", f.source_url as "sourceUrl"
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
      left join knowledge_sources s on s.org_id = f.org_id and s.id = f.source_id
    where f.id = ${fileId} and f.org_id = ${tx.orgId} and f.status <> 'deleted' for share of f`
  if (!row?.ours) throw new ApiError('not_found')
  if (row.status !== 'ready' || row.note || !row.hasOriginal) throw refused('file_not_usable', 'Only a file that was read can be a proof, and no note.', { fileId })
  const { status: _status, ours: _ours, note: _note, hasOriginal: _hasOriginal, sourceId, sourceKind, sourceName, externalId, sourceUrl, ...file } = row
  return { ...file, source: sourceId && sourceKind && externalId ? { id: sourceId, kind: sourceKind, name: sourceName ?? '', externalId, url: sourceUrl } : null }
}

// ── reading ─────────────────────────────────────────────────────────────────

interface PastVersionRow extends PastVersionFacts {
  id: string
  documentId: string
  state: 'proposed' | 'taken_over'
  origin: PastVersionOrigin
  datedAt: Date | null
  quote: string | null
  sourceName: string | null
  namesLeftOut: boolean
  corrected: PastVersion['corrected']
  fileId: string | null
  fileVersion: number | null
  fileName: string | null
  sha256: string | null
  removedAt: Date | null
  url: string | null
  takenOverBy: string | null
  takenOverByName: string | null
  takenOverAt: Date | null
}

/** SRC-6, SRC-8: the name of the proof, and the words it is quoted with, are for who may read that file, while it counts in the document's project; the entry is for everyone. */
const PROOF_SHOWN = (tx: OrgTx) =>
  tx.fragment`(p.proof_file_id is null or exists (select 1 from knowledge_files f where f.org_id = p.org_id and f.id = p.proof_file_id and ${countsIn(tx, tx.fragment`p.project_id`)}))`

/** KNW-2: what was read in a file waits with it while that is deleted and can still be brought back. */
const FILE_IS_THERE = (tx: OrgTx) => tx.fragment`not exists (select 1 from knowledge_files f where f.org_id = p.org_id and f.id = p.proof_file_id and f.status = 'deleted')`

const columns = (tx: OrgTx) => tx.fragment`
  p.id, p.document_id as "documentId", p.state, p.origin, p.version_label as version, p.dated_on::text as "datedOn", p.dated_at as "datedAt", p.author, p.approved_by as "approvedBy",
  p.approved_on::text as "approvedOn", p.meaning, case when ${PROOF_SHOWN(tx)} then p.quote end as quote, p.source_name as "sourceName", p.names_left_out as "namesLeftOut", p.corrected, p.proof_file_id as "fileId", p.proof_file_version as "fileVersion",
  case when ${PROOF_SHOWN(tx)} then p.proof_file_name end as "fileName", p.proof_sha256 as sha256, p.proof_url as url, p.proof_removed_at as "removedAt", p.taken_over_by as "takenOverBy", u.display_name as "takenOverByName", p.taken_over_at as "takenOverAt"`

const pastVersionJson = ({ fileId, fileVersion, fileName, sha256, removedAt, url, datedAt, takenOverAt, corrected, ...row }: PastVersionRow, atSource?: KnowledgeOriginalPlace): PastVersion => ({
  ...row,
  ...(corrected?.length ? { corrected } : {}),
  datedAt: datedAt?.toISOString() ?? null,
  proof: { fileId, fileVersion, fileName, ...(atSource ? { atSource } : {}), sha256, removedAt: removedAt?.toISOString() ?? null, url },
  takenOverAt: takenOverAt?.toISOString() ?? null,
})

/** The version that proves the entry, for who may read it. */
const proofVersion = (r: PastVersionRow) => (r.fileId !== null && r.fileVersion !== null && r.fileName !== null ? { fileId: r.fileId, version: r.fileVersion } : null)

/** The entries of a document: those taken over with the latest first, and the proposed ones in the order they were read. */
export async function readPastVersions(tx: OrgTx, documentId: string, opts: { proposed: boolean }): Promise<{ items: PastVersion[]; proposed: PastVersion[] }> {
  const rows = await tx.named('specs.past_versions.list')<PastVersionRow>`
    select ${columns(tx)} from spec_past_versions p left join users u on u.id = p.taken_over_by
    where p.org_id = ${tx.orgId} and p.document_id = ${documentId} and (p.state = 'taken_over' or (${opts.proposed} and ${FILE_IS_THERE(tx)}))
    order by coalesce(p.dated_on, p.approved_on) desc nulls last, p.dated_at desc nulls last, p.id desc`
  const away = await originalPlaces(tx, rows.flatMap((r) => proofVersion(r) ?? []))
  const entries = rows.map((r) => {
    const proof = proofVersion(r)
    return pastVersionJson(r, proof ? away.get(versionKey(proof)) : undefined)
  })
  return {
    items: entries.filter((e) => e.state === 'taken_over'),
    proposed: entries.filter((e) => e.state === 'proposed').toSorted((a, b) => (a.id < b.id ? -1 : 1)),
  }
}

export async function knownOf(tx: OrgTx, documentId: string, except: readonly string[] = []): Promise<KnownPastVersions> {
  const rows = await tx.named('specs.past_versions.known')<PastVersionFacts & { namesLeftOut: boolean }>`
    select version_label as version, dated_on::text as "datedOn", author, approved_by as "approvedBy", approved_on::text as "approvedOn", meaning, names_left_out as "namesLeftOut"
    from spec_past_versions where org_id = ${tx.orgId} and document_id = ${documentId} and not (id = any(${uuidArray(except)}::uuid[]))`
  return knownPastVersions(rows)
}

// ── writing ─────────────────────────────────────────────────────────────────

export interface PastVersionsEnv {
  events: SpecsEventContext
  now: () => number
}

export type EntryProof = Pick<ProofFile, 'fileId' | 'fileVersion' | 'fileName' | 'sha256'> | null

interface NewEntry extends PastVersionFacts {
  state: 'proposed' | 'taken_over'
  origin: PastVersionOrigin
  datedAt?: Date | null
  quote?: string | null
  sourceName?: string | null
  proof: EntryProof
  url?: string | null
  jobId?: string | null
  namesLeftOut?: boolean
}

/** Writes one entry of a locked document; its facts were checked. */
export async function insertEntry(tx: OrgTx, document: PastDocument, entry: NewEntry, by: { userId: string | null; now: Date }): Promise<string> {
  const id = Bun.randomUUIDv7()
  const taken = entry.state === 'taken_over'
  await tx.named('specs.past_versions.insert')`
    insert into spec_past_versions (id, org_id, project_id, document_id, state, origin, version_label, dated_on, dated_at, author, approved_by, approved_on, meaning, quote, source_name, names_left_out,
      proof_file_id, proof_file_version, proof_file_name, proof_sha256, proof_url, job_id, asked_by, created_at, taken_over_by, taken_over_at)
    values (${id}, ${tx.orgId}, ${document.projectId}, ${document.id}, ${entry.state}, ${entry.origin}, ${entry.version}, ${entry.datedOn}::date, ${entry.datedAt ?? null}, ${entry.author}, ${entry.approvedBy},
      ${entry.approvedOn}::date, ${entry.meaning}, ${entry.quote ?? null}, ${entry.sourceName ?? null}, ${entry.namesLeftOut ?? false},
      ${entry.proof?.fileId ?? null}, ${entry.proof?.fileVersion ?? null}, ${entry.proof?.fileName ?? null}, ${entry.proof?.sha256 ?? null}, ${entry.url ?? null}, ${entry.jobId ?? null}, ${by.userId}, ${by.now},
      ${taken ? by.userId : null}, ${taken ? by.now : null})`
  return id
}

export interface ProposedEntry extends PastVersionFacts {
  datedAt?: Date | null
  quote?: string | null
}

/**
 * Keeps what the agent read or a source listed until a person confirms it. An entry without a day may wait (the person
 * writes it); one the document has already, one from after the document was made here and those past the most a document
 * keeps are left out and counted, and so is one the policy on personal data refuses (`already` counts none of these).
 */
export async function proposeEntries(
  tx: OrgTx,
  document: PastDocument,
  from: { origin: 'file' | 'source'; proof: EntryProof; url?: string | null; sourceName?: string | null; jobId?: string | null; askedBy: string | null; now: Date },
  entries: readonly ProposedEntry[],
): Promise<PastVersionsProposed> {
  const counts: PastVersionsProposed = { proposed: 0, already: 0, tooNew: 0, tooMany: 0 }
  const known = await knownOf(tx, document.id)
  const madeOn = dayOf(document.madeAt)
  for (const entry of entries) {
    const facts = factsOf(entry)
    if (known.has(facts)) counts.already++
    else if (factsProblem(facts, madeOn) === 'day_too_new' || (entry.datedAt && entry.datedAt > document.madeAt)) counts.tooNew++
    else if (known.count >= PAST_VERSION_LIMITS.perDocument) counts.tooMany++
    else {
      const checked = await checkedFacts(tx, facts).catch((err: unknown) => {
        if (err instanceof ApiError) return null
        throw err
      })
      if (!checked) continue
      const { askedBy, now, ...origin } = from
      await insertEntry(tx, document, { ...checked, ...origin, state: 'proposed', datedAt: entry.datedAt ?? null, quote: await checkedQuote(tx, entry.quote ?? null) }, { userId: askedBy, now })
      known.add(facts)
      counts.proposed++
    }
  }
  return counts
}

/** One `specs.past_version.taken_over` for the entries of a document, in the transaction that wrote them. */
export async function recordTakenOver(tx: OrgTx, env: PastVersionsEnv, actor: SpecsChangeActor, document: PastDocument, what: { origin: PastVersionOrigin; entries: number; namesLeftOut: boolean }): Promise<void> {
  await recordSpecsEvent(tx, env.events, {
    projectId: document.projectId,
    verb: 'specs.past_version.taken_over',
    objectType: 'spec_document',
    objectId: document.id,
    ...(document.specId ? { specId: document.specId } : {}),
    eventType: 'document.past_versions_changed',
    ...eventActor(actor),
    data: { project_id: document.projectId, document_id: document.id, origin: what.origin, entries: what.entries, names_left_out: what.namesLeftOut },
    meta: actor.meta,
  })
}

const tooMany = () =>
  new ApiError('limit_reached', `A document keeps at most ${PAST_VERSION_LIMITS.perDocument} entries of its earlier history.`, { details: { limit: 'past_versions_per_document', max: PAST_VERSION_LIMITS.perDocument } })

/** An entry a person wrote, with a file they can read or a link as its proof. */
export async function addPastVersion(tx: OrgTx, env: PastVersionsEnv, actor: SpecsChangeActor, documentId: string, input: PastVersionFacts & { fileId: string | null; url: string | null }): Promise<PastVersion> {
  const document = await lockPastDocument(tx, documentId)
  const given = factsOf(input)
  requireFacts(given, dayOf(document.madeAt))
  const facts = await checkedFacts(tx, given)
  const known = await knownOf(tx, document.id)
  if (known.hasSame(facts)) throw refused('already', 'The history has an entry that says the same.')
  if (known.count >= PAST_VERSION_LIMITS.perDocument) throw tooMany()
  const proof = input.fileId === null ? null : await proofFile(tx, { userId: actor.userId, projectId: document.projectId }, input.fileId)
  const id = await insertEntry(tx, document, { ...facts, state: 'taken_over', origin: 'person', proof, url: input.url }, { userId: actor.userId, now: new Date(env.now()) })
  await recordTakenOver(tx, env, actor, document, { origin: 'person', entries: 1, namesLeftOut: false })
  return (await readPastVersions(tx, documentId, { proposed: false })).items.find((e) => e.id === id)!
}

/**
 * A person confirms proposed entries, as they were read or corrected. All or none: an entry that somebody confirmed or
 * discarded meanwhile stops it (422 `decided`), and so does one with a day that is missing or too new.
 */
export async function confirmPastVersions(tx: OrgTx, env: PastVersionsEnv, actor: SpecsChangeActor, documentId: string, entries: ReadonlyArray<PastVersionFacts & { id: string }>, withoutNames: boolean): Promise<number> {
  const document = await lockPastDocument(tx, documentId)
  const now = new Date(env.now())
  const wanted = new Map(entries.map((e) => [e.id, factsOf(e)]))
  const ids = [...wanted.keys()]
  const rows = await tx.named('specs.past_versions.lock_proposed')<PastVersionFacts & { id: string; origin: PastVersionOrigin; quote: string | null; datedAt: Date | null }>`
    select id, origin, quote, version_label as version, dated_on::text as "datedOn", dated_at as "datedAt", author, approved_by as "approvedBy", approved_on::text as "approvedOn", meaning from spec_past_versions p
    where org_id = ${tx.orgId} and document_id = ${document.id} and id = any(${uuidArray(ids)}::uuid[]) and state = 'proposed' and ${FILE_IS_THERE(tx)} order by id for update of p`
  if (rows.length < wanted.size) throw refused('decided', 'Somebody confirmed or discarded one of these entries already.')
  const known = await knownOf(tx, document.id, ids)
  const byOrigin = new Map<PastVersionOrigin, number>()
  for (const row of rows) {
    const given = wanted.get(row.id)!
    requireFacts(given, dayOf(document.madeAt), row.id)
    if (known.hasSame(given)) throw refused('already', 'Two of these entries say the same, or the history has one of them.', { id: row.id })
    known.add(given)
    const facts = await checkedFacts(tx, withoutNames ? { ...given, author: null, approvedBy: null } : given, { id: row.id })
    // an auditor has to see which words are the original's and which are this person's
    const corrected = PAST_VERSION_FACTS.filter((f) => given[f] !== row[f] && !(withoutNames && (f === 'author' || f === 'approvedBy')))
    await tx.named('specs.past_versions.take_over')`
      update spec_past_versions set state = 'taken_over', version_label = ${facts.version}, dated_on = ${facts.datedOn}::date, dated_at = ${facts.datedOn === row.datedOn ? row.datedAt : null},
        author = ${facts.author}, approved_by = ${facts.approvedBy}, approved_on = ${facts.approvedOn}::date, meaning = ${facts.meaning}, quote = ${withoutNames ? null : row.quote},
        names_left_out = ${withoutNames}, corrected = ${`{${corrected.join(',')}}`}::text[], taken_over_by = ${actor.userId}, taken_over_at = ${now}
      where id = ${row.id} and org_id = ${tx.orgId}`
    byOrigin.set(row.origin, (byOrigin.get(row.origin) ?? 0) + 1)
  }
  for (const [origin, n] of byOrigin) await recordTakenOver(tx, env, actor, document, { origin, entries: n, namesLeftOut: withoutNames })
  return rows.length
}

/**
 * Removes entries, taken over or only proposed; an id the document does not have (any more) is passed over. With `onlyProposed`,
 * for somebody who discards what waits, one that was taken over meanwhile stops it (422 `decided`): nothing is removed.
 */
export async function removePastVersions(tx: OrgTx, env: PastVersionsEnv, actor: SpecsChangeActor, documentId: string, ids: readonly string[], onlyProposed = false): Promise<number> {
  const document = await lockPastDocument(tx, documentId)
  const rows = await tx.named('specs.past_versions.remove')<{ state: string }>`
    delete from spec_past_versions where org_id = ${tx.orgId} and document_id = ${document.id} and id = any(${uuidArray(ids)}::uuid[]) returning state`
  if (rows.length === 0) return 0
  const taken = rows.filter((r) => r.state === 'taken_over').length
  if (onlyProposed && taken > 0) throw refused('decided', 'Somebody took over one of these entries already.')
  await recordSpecsEvent(tx, env.events, {
    projectId: document.projectId,
    verb: 'specs.past_version.removed',
    objectType: 'spec_document',
    objectId: document.id,
    ...(document.specId ? { specId: document.specId } : {}),
    eventType: 'document.past_versions_changed',
    ...eventActor(actor),
    data: { project_id: document.projectId, document_id: document.id, taken_over: taken, proposed: rows.length - taken },
    meta: actor.meta,
  })
  return rows.length
}

// ── for the auditor ─────────────────────────────────────────────────────────

/** An entry with the document it belongs to, as an export names it. */
export type TakenOverEntry = PastVersion

/**
 * The entries taken over into these documents until `until`, by document and the oldest first: what an export for an
 * auditor lists beside the approvals made here (a release's in ../releases/export.ts, SCP-7's), and never among them.
 */
export async function takenOverUntil(tx: OrgTx, documentIds: readonly string[], until: Date): Promise<TakenOverEntry[]> {
  const rows = await tx.named('specs.past_versions.taken_over_until')<PastVersionRow>`
    select ${columns(tx)} from spec_past_versions p left join users u on u.id = p.taken_over_by
    where p.org_id = ${tx.orgId} and p.document_id = any(${uuidArray(documentIds)}::uuid[]) and p.state = 'taken_over' and p.taken_over_at <= ${until}
    order by p.document_id, coalesce(p.dated_on, p.approved_on), p.dated_at nulls first, p.id`
  return rows.map((r) => pastVersionJson(r))
}
