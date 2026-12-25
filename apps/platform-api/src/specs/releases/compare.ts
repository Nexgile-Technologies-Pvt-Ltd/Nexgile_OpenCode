/**
 * Comparing a frozen release with another one of its project, or with the project now (SCP-4 step 5).
 *
 * - Documents are paired by their identity, so one that was renamed or moved is that, and never removed and added. Which
 *   ones have other words is told by the texts' SHA-256; texts are only read for the requirements of those, a few at a
 *   time.
 * - Requirements are paired inside their document by their IDs, a numbered one also by its words
 *   (`compareRequirements`, packages/spec-model). Those of a document only one side has are all added or removed.
 * - Approvals are what each side has open: gained and lost by spec, phase, step and person. One given again after the
 *   phase was reopened is neither.
 * - What was decided about a requirement (SCP-11) is compared for those both sides have, and for new ones; a requirement
 *   that is gone is named among the requirements.
 * - "Now" is the release's scope read again (scope.ts) and every document it holds that is still there: a spec that no
 *   longer changes a feature in the scope is not removed from the project. Its texts are the documents' stored copies,
 *   as `specs.versions.compare` takes them for `current`.
 *
 * The counts are always whole; the lists end at `RELEASE_LIMITS` (`complete` says so).
 */
import type { OrgTx } from '@nexgile/db'
import { RELEASE_LIMITS, type ReleaseApprovalChange, type ReleaseCompare, type ReleaseCompareSide, type ReleaseDocumentChange, type ReleaseRequirementChange, type ReleaseScope, type ReleaseScopeChange, type VersionCompare } from '@nexgile/platform-client'
import { compareRequirements, requirementItemsOf, type RequirementChange } from '@nexgile/spec-model/requirement-changes'
import { ApiError } from '../../http/errors.ts'
import { deciderName } from '../decider-names.ts'
import type { SpecDocumentKind } from '../repo-sync/layout.ts'
import { compareMarkdown } from '../versions/compare.ts'
import { decisionOf, decisionsNow, type StoredDecision } from '../scope/decisions.ts'
import { heldApprovals, heldDecisions, heldDocuments, markOf, readFrozen, type FrozenRow, type HeldApproval } from './contents.ts'
import { scopeTables } from './scope.ts'

/** A document on one side, without its text. */
export interface SideDocument {
  documentId: string
  kind: SpecDocumentKind
  name: string | null
  title: string
  parentId: string | null
  specId: string | null
  specTitle: string | null
  sha256: string
  /** The version that holds its text; a document of the project now is its own copy. */
  versionId?: string
}

/** Characters of requirement text one answer holds; a project rewritten from end to end lists its first ones. */
const COMPARED_TEXT_CHARS = 2_000_000
/** Texts read at once: at most this many documents of 512 KB on each side. */
const TEXTS_AT_ONCE = 20

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

const cut = (text: string) => (text.length > RELEASE_LIMITS.comparedChars ? `${text.slice(0, RELEASE_LIMITS.comparedChars).replace(/[\uD800-\uDBFF]$/, '')}…` : text)

/** What changed about each document, in `to`'s order, then the removed ones in `from`'s. Pure. */
export function compareDocuments(from: readonly SideDocument[], to: readonly SideDocument[]): { changes: ReleaseDocumentChange[]; unchanged: number } {
  const before = new Map(from.map((d) => [d.documentId, d]))
  const after = new Set(to.map((d) => d.documentId))
  const spec = (d: SideDocument) => (d.specId === null ? null : { id: d.specId, title: d.specTitle! })
  const whole = (change: 'added' | 'removed', d: SideDocument): ReleaseDocumentChange => ({ documentId: d.documentId, change, kind: d.kind, title: d.title, spec: spec(d), text: false, renamed: false, fromTitle: null, fromSpecTitle: null, moved: false })
  const changes: ReleaseDocumentChange[] = []
  let unchanged = 0
  for (const b of to) {
    const a = before.get(b.documentId)
    if (!a) {
      changes.push(whole('added', b))
      continue
    }
    const text = a.sha256 !== b.sha256
    const fromTitle = a.title !== b.title ? a.title : a.name !== b.name ? a.name : null
    const fromSpecTitle = a.specTitle !== b.specTitle ? a.specTitle : null
    const renamed = fromTitle !== null || fromSpecTitle !== null
    const moved = a.parentId !== b.parentId
    if (!text && !renamed && !moved) unchanged++
    else changes.push({ ...whole('added', b), change: 'changed', text, renamed, fromTitle, fromSpecTitle, moved })
  }
  for (const a of from) if (!after.has(a.documentId)) changes.push(whole('removed', a))
  return { changes, unchanged }
}

type SideApproval = Pick<HeldApproval, 'approvalId' | 'specId' | 'phase' | 'step' | 'userId' | 'name' | 'guestDomain' | 'asDeputy' | 'forUserId' | 'forName' | 'approvedAt'>

/** The approvals only one side has. The same person's of the same phase and step count as one, however often it was given. Pure. */
export function compareApprovals(from: readonly SideApproval[], to: readonly SideApproval[]): { gained: SideApproval[]; lost: SideApproval[] } {
  const only = (list: readonly SideApproval[], other: readonly SideApproval[]) => {
    const keys = new Set(other.flatMap((a) => [a.approvalId, ...(a.userId ? [`${a.specId}:${a.phase}:${a.step ?? ''}:${a.userId}`] : [])]))
    return list.filter((a) => !keys.has(a.approvalId) && !(a.userId && keys.has(`${a.specId}:${a.phase}:${a.step ?? ''}:${a.userId}`)))
  }
  return { gained: only(to, from), lost: only(from, to) }
}

/**
 * Requirements whose importance, value or effort is another one, in `to`'s order, then those nobody decides any more.
 * `idNow`: the ID that a requirement of `from` has in `to`, null when it is gone from the text (which is said among the
 * requirements). Pure.
 */
export function compareDecisions(from: readonly StoredDecision[], to: readonly StoredDecision[], specs: ReadonlyMap<string, string>, idNow: (documentId: string, id: string) => string | null): ReleaseScopeChange[] {
  const key = (documentId: string, anchor: string) => `${documentId} ${anchor}`
  const before = new Map(from.flatMap((d) => {
    const id = idNow(d.documentId, d.anchor)
    return id === null ? [] : [[key(d.documentId, id), d] as const]
  }))
  const after = new Set(to.map((d) => key(d.documentId, d.anchor)))
  const change = (at: StoredDecision, id: string, a: StoredDecision | undefined, b: StoredDecision | undefined): ReleaseScopeChange[] => {
    const [old, now] = [a ? decisionOf(a) : null, b ? decisionOf(b) : null]
    return JSON.stringify(old) === JSON.stringify(now) ? [] : [{ documentId: at.documentId, spec: { id: at.specId, title: specs.get(at.specId) ?? '' }, id, title: at.title ?? '', from: old, to: now }]
  }
  return [
    ...to.flatMap((d) => change(d, d.anchor, before.get(key(d.documentId, d.anchor)), d)),
    ...[...before].flatMap(([at, d]) => (after.has(at) ? [] : change(d, at.slice(d.documentId.length + 1), d, undefined))),
  ]
}

const scopeKey = (scope: ReleaseScope) => (scope.type === 'project' ? 'project' : `${scope.type}:${[...(scope.type === 'features' ? scope.featureIds : scope.specIds)].sort().join(',')}`)

/** The documents of the project now that belong to a comparison with `from`: see the file comment. */
async function documentsNow(tx: OrgTx, from: FrozenRow, held: readonly string[], only?: string): Promise<SideDocument[]> {
  return await tx.named('specs.releases.compare.now')<SideDocument>`
    ${scopeTables(tx, from.projectId, from.scope)}
    select d.id as "documentId", d.kind, d.name, d.title, d.parent_id as "parentId", s.id as "specId", s.title as "specTitle", d.markdown_sha256 as sha256
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${from.projectId} and d.deleted_at is null and s.deleted_at is null
      and (d.id in (select id from scope_documents) or d.id = any(${uuidArray(held)}::uuid[])) and (${only ?? null}::uuid is null or d.id = ${only ?? null}::uuid)
    order by d.spec_id is null, s.slug collate "C",
             array_position(array['requirements', 'bugfix', 'design', 'tasks', 'contract', 'product', 'steering', 'system_design', 'feature', 'skill'], d.kind),
             d.position collate "C" nulls last, d.name collate "C", d.id`
}

async function approvalsNow(tx: OrgTx, specIds: readonly string[]): Promise<SideApproval[]> {
  return await tx.named('specs.releases.compare.approvals')<SideApproval>`
    select a.id as "approvalId", a.spec_id as "specId", a.phase, nullif(a.step_name, '') as step, a.user_id as "userId", ${deciderName(tx, tx.fragment`coalesce(a.signed_name, u.display_name)`, tx.fragment`a.user_id`)} as name, a.guest_domain as "guestDomain", a.created_at as "approvedAt",
      a.for_user_id::text as "forUserId", ${deciderName(tx, tx.fragment`(select f.display_name from users f where f.id = a.for_user_id)`, tx.fragment`a.for_user_id`)} as "forName", a.as_deputy as "asDeputy"
    from spec_phase_approvals a left join users u on u.id = a.user_id
    where a.org_id = ${tx.orgId} and a.withdrawn_at is null and a.spec_id = any(${uuidArray(specIds)}::uuid[]) order by a.created_at, a.id`
}

/** The texts of these documents on one side: a release's held versions, or the documents' own. */
async function textsOf(tx: OrgTx, side: { releaseId: string | null }, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = side.releaseId
    ? await tx.named('specs.releases.compare.held_texts')<{ id: string; markdown: string }>`
        select d.document_id as id, v.markdown from spec_release_documents d join spec_document_versions v on v.org_id = d.org_id and v.id = d.version_id
        where d.org_id = ${tx.orgId} and d.release_id = ${side.releaseId} and d.document_id = any(${uuidArray(ids)}::uuid[])`
    : await tx.named('specs.releases.compare.texts')<{ id: string; markdown: string }>`
        select id, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.markdown]))
}

const REQUIREMENT_KINDS: ReadonlySet<string> = new Set(['requirements', 'bugfix', 'feature'])

function requirementJson(d: ReleaseDocumentChange, c: RequirementChange): ReleaseRequirementChange {
  return {
    documentId: d.documentId,
    spec: d.spec,
    change: c.change,
    id: cut(c.id).slice(0, 100),
    fromId: c.fromId?.slice(0, 100) ?? null,
    title: cut(c.title),
    fromTitle: c.fromTitle === null ? null : cut(c.fromTitle),
    textChanged: c.textChanged,
    criteria: c.criteria.slice(0, 500).map((k) => ({ change: k.change, id: k.id.slice(0, 100), fromId: k.fromId?.slice(0, 100) ?? null, from: k.from === null ? null : cut(k.from), to: k.to === null ? null : cut(k.to) })),
  }
}

const sizeOf = (c: ReleaseRequirementChange) => c.title.length + (c.fromTitle?.length ?? 0) + c.criteria.reduce((n, k) => n + (k.from?.length ?? 0) + (k.to?.length ?? 0) + 100, 200)

const sideJson = (release: FrozenRow): ReleaseCompareSide => ({ releaseId: release.id, name: release.name, at: release.frozenAt.toISOString() })

/** The other side of a comparison: a frozen release of the same project (404, 409 `release_not_frozen`), or null for the project now. */
async function otherSide(tx: OrgTx, from: FrozenRow, to: string): Promise<FrozenRow | null> {
  if (to === 'current') return null
  const other = await readFrozen(tx, to)
  if (other.projectId !== from.projectId) throw new ApiError('not_found')
  return other
}

export async function compareReleases(tx: OrgTx, now: number, from: FrozenRow, to: string): Promise<ReleaseCompare> {
  const other = await otherSide(tx, from, to)
  const before: SideDocument[] = await heldDocuments(tx, from.id)
  const after: SideDocument[] = other ? await heldDocuments(tx, other.id) : await documentsNow(tx, from, before.map((d) => d.documentId))
  const { changes, unchanged } = compareDocuments(before, after)
  const count = { added: 0, removed: 0, changed: 0, renumbered: 0 }
  const requirements: ReleaseRequirementChange[] = []
  /** The ID that a requirement has in `to` now, where that is another one; null when it is gone. */
  const ids = new Map<string, string | null>()
  let room = COMPARED_TEXT_CHARS
  let complete = changes.length <= RELEASE_LIMITS.comparedDocuments
  const wanted = changes.filter((c) => REQUIREMENT_KINDS.has(c.kind) && (c.change !== 'changed' || c.text))
  for (let i = 0; i < wanted.length; i += TEXTS_AT_ONCE) {
    const some = wanted.slice(i, i + TEXTS_AT_ONCE)
    const old = await textsOf(tx, { releaseId: from.id }, some.filter((c) => c.change !== 'added').map((c) => c.documentId))
    const current = await textsOf(tx, { releaseId: other?.id ?? null }, some.filter((c) => c.change !== 'removed').map((c) => c.documentId))
    for (const d of some) {
      for (const c of compareRequirements(requirementItemsOf(old.get(d.documentId) ?? '', d.kind), requirementItemsOf(current.get(d.documentId) ?? '', d.kind))) {
        count[c.change]++
        if (c.fromId !== null) ids.set(`${d.documentId} ${c.fromId}`, c.change === 'removed' ? null : c.id)
        const json = room > 0 && requirements.length < RELEASE_LIMITS.comparedRequirements ? requirementJson(d, c) : null
        if (!json) {
          complete = false
          continue
        }
        room -= sizeOf(json)
        requirements.push(json)
      }
    }
  }
  const specs = new Map([...before, ...after].flatMap((d) => (d.specId === null ? [] : [[d.specId, d.specTitle!] as const])))
  const approvals = compareApprovals(await heldApprovals(tx, from.id), other ? await heldApprovals(tx, other.id) : await approvalsNow(tx, [...new Set(after.flatMap((d) => d.specId ?? []))]))
  const approvalJson = (change: 'gained' | 'lost') => (a: SideApproval): ReleaseApprovalChange => ({ change, spec: { id: a.specId, title: specs.get(a.specId) ?? '' }, phase: a.phase, step: a.step, userId: a.userId, name: a.name, ...markOf(a), approvedAt: a.approvedAt.toISOString() })
  const changedApprovals = [...approvals.gained.map(approvalJson('gained')), ...approvals.lost.map(approvalJson('lost'))]
  if (changedApprovals.length > RELEASE_LIMITS.comparedDocuments) complete = false
  const documentIds = after.map((d) => d.documentId)
  const gone = new Set(changes.flatMap((d) => (d.change === 'removed' ? [d.documentId] : [])))
  const decided = compareDecisions((await heldDecisions(tx, from.id, before)).filter((d) => !gone.has(d.documentId)), other ? await heldDecisions(tx, other.id, after) : await decisionsNow(tx, documentIds), specs, (documentId, id) => ids.get(`${documentId} ${id}`) ?? (ids.has(`${documentId} ${id}`) ? null : id))
  if (decided.length > RELEASE_LIMITS.comparedRequirements) complete = false
  const documents = (change: ReleaseDocumentChange['change']) => changes.filter((c) => c.change === change).length
  return {
    projectId: from.projectId,
    from: sideJson(from),
    to: other ? sideJson(other) : { releaseId: null, name: null, at: new Date(now).toISOString() },
    otherScope: other !== null && scopeKey(from.scope) !== scopeKey(other.scope),
    counts: {
      documents: { added: documents('added'), removed: documents('removed'), changed: documents('changed'), unchanged },
      requirements: count,
      approvals: { gained: approvals.gained.length, lost: approvals.lost.length },
      ...(decided.length > 0 ? { scope: decided.length } : {}),
    },
    documents: changes.slice(0, RELEASE_LIMITS.comparedDocuments),
    requirements,
    approvals: changedApprovals.slice(0, RELEASE_LIMITS.comparedDocuments),
    ...(decided.length > 0 ? { scope: decided.slice(0, RELEASE_LIMITS.comparedRequirements) } : {}),
    complete,
  }
}

/** One document of both sides as `specs.versions.compare` answers two versions; the side without it is an empty text. 404 when neither has it. */
export async function compareReleaseDocument(tx: OrgTx, from: FrozenRow, to: string, documentId: string): Promise<VersionCompare> {
  const other = await otherSide(tx, from, to)
  const [a] = await heldDocuments(tx, from.id, documentId)
  const [b] = other ? await heldDocuments(tx, other.id, documentId) : await documentsNow(tx, from, a ? [documentId] : [], documentId)
  const kind = (a ?? b)?.kind
  if (!kind) throw new ApiError('not_found')
  const old = (await textsOf(tx, { releaseId: from.id }, a ? [documentId] : [])).get(documentId) ?? ''
  const current = (await textsOf(tx, { releaseId: other?.id ?? null }, b ? [documentId] : [])).get(documentId) ?? ''
  const out = compareMarkdown(old, current, kind)
  const side = async (versionId: string | undefined, lineCount: number) => {
    const [v] = versionId
      ? await tx.named('specs.releases.compare.version')<{ versionId: string; kind: NonNullable<VersionCompare['from']['kind']>; name: string | null; revision: number | null; createdAt: Date }>`
          select id as "versionId", kind, name, revision::int as revision, created_at as "createdAt" from spec_document_versions where org_id = ${tx.orgId} and id = ${versionId}`
      : []
    return v ? { ...v, createdAt: v.createdAt.toISOString(), lineCount } : { versionId: null, kind: null, name: null, revision: null, createdAt: null, lineCount }
  }
  return { documentId, from: await side(a?.versionId, out.fromLines), to: await side(b?.versionId, out.toLines), hunks: out.hunks, stats: out.stats }
}
