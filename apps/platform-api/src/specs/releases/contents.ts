/**
 * Reading a frozen release (SCP-4 step 5): what it holds, one document's text, and the states beside the text. All of it
 * comes from the release's own rows (freeze.ts) and the versions they hold, never from the project as it is now, so a
 * document that was renamed, moved or deleted since reads as it was. Two things are read live: a person's name (none
 * once the account is gone) and whether a release exists at all.
 *
 * A planned release holds nothing yet: 409 `release_not_frozen`.
 */
import type { OrgTx } from '@nexgile/db'
import type { ReleaseApproval, ReleaseContents, ReleaseDocument, ReleaseDocumentText, ReleaseOpenPoint, ReleaseSpec, ReleaseStates, ReleaseStateSection, ReleaseTestCase, ReleaseWorkItem } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { recordedListJson, recordedLists } from '../controls/frozen.ts'
import { deciderName } from '../decider-names.ts'
import { CONTRACTS_FOLDER, projectDocumentPath, specFilePath, type SpecDocumentKind } from '../repo-sync/layout.ts'
import { decisionJson, sortDecisions, type StoredDecision } from '../scope/decisions.ts'
import type { SignatureRow } from '../signatures/store.ts'
import { readRelease, type ReleaseRow } from './store.ts'

export type FrozenRow = ReleaseRow & { frozenAt: Date }

/** The frozen release: 404 when there is none (a deleted one), 409 while it is only planned. */
export async function readFrozen(tx: OrgTx, releaseId: string): Promise<FrozenRow> {
  const row = await readRelease(tx, releaseId)
  if (!row) throw new ApiError('not_found')
  if (row.state !== 'frozen' || !row.frozenAt) throw new ApiError('release_not_frozen')
  return row as FrozenRow
}

/** The repository folders of the freeze: a document's file, and so every link to it, is what it was. */
export async function rootsOfRelease(tx: OrgTx, releaseId: string): Promise<{ specsRoot: string; steeringRoot: string }> {
  const [row] = await tx.named('specs.releases.roots')<{ specsRoot: string; steeringRoot: string }>`
    select specs_root as "specsRoot", steering_root as "steeringRoot" from spec_releases where org_id = ${tx.orgId} and id = ${releaseId}`
  if (!row) throw new ApiError('not_found')
  return row
}

export interface HeldDocument {
  documentId: string
  versionId: string
  kind: SpecDocumentKind
  name: string | null
  title: string
  parentId: string | null
  position: string | null
  approved: boolean
  exportPath: string | null
  specId: string | null
  specSlug: string | null
  specTitle: string | null
  specType: 'feature' | 'bugfix' | null
  revision: number
  sizeBytes: number
  sha256: string
}

/**
 * The release's documents without their text: the specs by their name in the repository with their documents in the
 * order they are written, then the project's documents by kind, the features by their place beside each other.
 */
export async function heldDocuments(tx: OrgTx, releaseId: string, only?: string): Promise<HeldDocument[]> {
  return await tx.named('specs.releases.held')<HeldDocument>`
    select d.document_id as "documentId", d.version_id as "versionId", d.kind, d.name, d.title, d.parent_id as "parentId", d.position, d.approved,
           d.export_path as "exportPath", d.spec_id as "specId", d.spec_slug as "specSlug", d.spec_title as "specTitle", d.spec_type as "specType",
           d.revision::int as revision, octet_length(v.markdown) as "sizeBytes", v.markdown_sha256 as sha256
    from spec_release_documents d join spec_document_versions v on v.org_id = d.org_id and v.id = d.version_id
    where d.org_id = ${tx.orgId} and d.release_id = ${releaseId} and (${only ?? null}::uuid is null or d.document_id = ${only ?? null}::uuid)
    order by d.spec_id is null, d.spec_slug collate "C",
             array_position(array['requirements', 'bugfix', 'design', 'tasks', 'contract', 'product', 'steering', 'system_design', 'feature', 'skill'], d.kind),
             d.position collate "C" nulls last, d.name collate "C", d.document_id`
}

/** The file of a held document in the repository's layout, with the names and folders of the freeze. */
export function heldPath(roots: { specsRoot: string; steeringRoot: string }, d: Pick<HeldDocument, 'kind' | 'name' | 'exportPath' | 'specSlug'>): string {
  if (d.specSlug !== null) return specFilePath(roots, d.specSlug, d.kind === 'contract' ? `${CONTRACTS_FOLDER}/${d.name}` : `${d.kind}.md`)
  return projectDocumentPath(roots, d) ?? `${roots.steeringRoot}/${d.name}.md`
}

export function heldJson(roots: { specsRoot: string; steeringRoot: string }, d: HeldDocument): ReleaseDocument {
  return {
    documentId: d.documentId,
    kind: d.kind,
    name: d.name,
    title: d.title,
    spec: d.specId === null ? null : { id: d.specId, slug: d.specSlug!, title: d.specTitle!, type: d.specType! },
    path: heldPath(roots, d),
    parentId: d.parentId,
    position: d.position,
    approved: d.approved,
    revision: d.revision,
    versionId: d.versionId,
    sizeBytes: d.sizeBytes,
  }
}

/** Every entry of a section of the record, in its order. */
export async function recordedAll<T>(tx: OrgTx, releaseId: string, section: string): Promise<T[]> {
  const rows = await tx.named('specs.releases.record_all')<{ entries: T[] }>`
    select entries from spec_release_records where org_id = ${tx.orgId} and release_id = ${releaseId} and section = ${section} order by part`
  return rows.flatMap((r) => r.entries)
}

export interface HeldApproval {
  approvalId: string
  specId: string
  phase: string
  step: string | null
  userId: string | null
  name: string | null
  /** The mail domain of a guest who gave it (SGN-2). */
  guestDomain: string | null
  /** A deputy gave it, for this person (SGN-8). */
  asDeputy?: boolean
  forUserId?: string | null
  forName?: string | null
  approvedAt: Date
  /** SGN-11: signed after its person signed in again; the names above are those that were signed. */
  signature?: HeldSignature | null
}

export type HeldSignature = Pick<SignatureRow, 'id' | 'meaning' | 'signedLocal' | 'timeZone' | 'method' | 'documentId' | 'revision' | 'sha256' | 'contracts'> & { signedAt: string }

export async function heldApprovals(tx: OrgTx, releaseId: string): Promise<HeldApproval[]> {
  return await tx.named('specs.releases.held_approvals')<HeldApproval>`
    select a.approval_id as "approvalId", a.spec_id as "specId", a.phase, a.step_name as step, a.user_id as "userId", ${deciderName(tx, tx.fragment`coalesce(g.printed_name, p.signed_name, u.display_name)`, tx.fragment`a.user_id`)} as name,
      p.guest_domain as "guestDomain", a.approved_at as "approvedAt",
      p.for_user_id::text as "forUserId", ${deciderName(tx, tx.fragment`coalesce(g.signed_for, (select f.display_name from users f where f.id = p.for_user_id))`, tx.fragment`p.for_user_id`)} as "forName", coalesce(p.as_deputy, false) as "asDeputy",
      case when g.id is not null then jsonb_build_object('id', g.id, 'meaning', g.meaning, 'signedAt', g.signed_at, 'signedLocal', g.signed_local, 'timeZone', g.time_zone, 'method', g.method,
        'documentId', g.document_id, 'revision', g.revision, 'sha256', g.text_sha256, 'contracts', g.contracts) end as signature
    from spec_release_approvals a left join users u on u.id = a.user_id left join spec_phase_approvals p on p.org_id = a.org_id and p.id = a.approval_id
      left join approval_signatures g on g.org_id = a.org_id and g.approval_id = a.approval_id
    where a.org_id = ${tx.orgId} and a.release_id = ${releaseId} order by a.approved_at, a.approval_id`
}

/** That a guest gave an approval, or a deputy for somebody. */
export const markOf = (a: Pick<HeldApproval, 'guestDomain' | 'asDeputy' | 'forUserId' | 'forName'>): Pick<ReleaseApproval, 'guest' | 'standingInFor'> => ({
  ...(a.guestDomain ? { guest: { domain: a.guestDomain } } : {}),
  ...(a.asDeputy ? { standingInFor: { userId: a.forUserId ?? null, displayName: a.forName ?? null } } : {}),
})

const approvalJson = (a: HeldApproval): ReleaseApproval => ({ specId: a.specId, phase: a.phase, step: a.step, userId: a.userId, name: a.name, ...markOf(a), approvedAt: a.approvedAt.toISOString(), ...(a.signature ? { signature: signatureJson(a.signature) } : {}) })
const signatureJson = ({ id, meaning, signedLocal, timeZone, method, sha256 }: HeldSignature): ReleaseApproval['signature'] => ({ id, meaning, signedLocal, timeZone, method, sha256 })

/** What was decided about the requirements when the release was frozen (SCP-11), by document and requirement. */
export const heldDecisions = async (tx: OrgTx, releaseId: string, documents: readonly Pick<HeldDocument, 'documentId'>[]): Promise<StoredDecision[]> =>
  sortDecisions(await recordedAll<StoredDecision>(tx, releaseId, 'requirementScope'), documents.map((d) => d.documentId))

/** What the release holds, without texts and without the lists `specs.releases.states` pages. */
export async function releaseContents(tx: OrgTx, release: FrozenRow): Promise<Omit<ReleaseContents, 'release' | 'allowed'>> {
  const roots = await rootsOfRelease(tx, release.id)
  const documents = await heldDocuments(tx, release.id)
  const decided = await heldDecisions(tx, release.id, documents)
  return {
    documents: documents.map((d) => heldJson(roots, d)),
    specs: await recordedAll<ReleaseSpec>(tx, release.id, 'specs'),
    approvals: (await heldApprovals(tx, release.id)).map(approvalJson),
    featureLinks: await recordedAll<{ specId: string; documentId: string }>(tx, release.id, 'featureLinks'),
    controlLists: (await recordedLists(tx, release.id)).map(recordedListJson),
    // absent without any, as in a release from before SCP-11
    ...(decided.length > 0 ? { requirementScope: decided.map(decisionJson) } : {}),
  }
}

/** One document's text as it was; 404 for one the release does not hold. */
export async function releaseDocument(tx: OrgTx, release: FrozenRow, documentId: string): Promise<ReleaseDocumentText> {
  const [held] = await heldDocuments(tx, release.id, documentId)
  if (!held) throw new ApiError('not_found')
  const [text] = await tx.named('specs.releases.text')<{ markdown: string; createdAt: Date }>`
    select markdown, created_at as "createdAt" from spec_document_versions where org_id = ${tx.orgId} and id = ${held.versionId}`
  if (!text) throw new ApiError('not_found')
  return {
    ...heldJson(await rootsOfRelease(tx, release.id), held),
    releaseId: release.id,
    releaseName: release.name,
    frozenAt: release.frozenAt.toISOString(),
    markdown: text.markdown,
    markdownSha256: held.sha256,
    versionCreatedAt: text.createdAt.toISOString(),
  }
}

/** One part of the recorded work items, test cases or open points. A part the record does not have is empty. */
export async function releaseStates(tx: OrgTx, release: FrozenRow, section: ReleaseStateSection, part: number): Promise<ReleaseStates> {
  const rows = await tx.named('specs.releases.record_part')<{ part: number; entries: unknown[] }>`
    select part, entries from spec_release_records
    where org_id = ${tx.orgId} and release_id = ${release.id} and section = ${section} and part in (${part}::int, ${part + 1}::int) order by part`
  const items = rows.find((r) => r.part === part)?.entries ?? []
  const nextPart = rows.some((r) => r.part === part + 1) ? part + 1 : null
  if (section === 'workItems') return { section, items: items as ReleaseWorkItem[], nextPart }
  if (section === 'testCases') return { section, items: items as ReleaseTestCase[], nextPart }
  return { section, items: items as ReleaseOpenPoint[], nextPart }
}
