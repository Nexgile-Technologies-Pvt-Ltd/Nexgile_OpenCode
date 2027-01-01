/**
 * How requirements stand with their cases (DPH-3), as rows: kept at their place while the text changes, in the transaction
 * of that change. Apart from the rest, so that the co-editing service can use it without the routes, as `scope/rows.ts` is.
 *
 * A row follows its requirement as everything beside a text does (`followRememberedAnchors`), and so does each criterion
 * that answers the case. A criterion that is gone stays in the row, marked, so that an undo brings the answer back.
 *
 * **A requirement that is cut out of one page and put into another keeps what was said about it.** Two pages are stored one
 * after the other, in either order: whichever comes second finds the other, by all the words of the requirement
 * (`gone_sha`). One that only has the same title is another one, and so is a copy whose first one is still there.
 */
import type { OrgTx } from '@nexgile/db'
import { CASED_DOCUMENT_KINDS, casedRequirementsOf, hasCases, wordsOfRequirement, type CasedRequirement } from '@nexgile/spec-model/cased-requirements'
import { followRememberedAnchors, sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model'

/** A criterion that answers a case, as it is stored. */
export interface AnsweringCriterion {
  anchor: string
  text: string
  gone?: true
}

export interface ChangedText {
  documentId: string
  kind: string
  previous: string
  markdown: string
}

interface PlaceRow {
  id: string
  anchor: string
  text: string
  gone: boolean
  goneSha: string | null
  criteria: AnsweringCriterion[]
}

/** All that a requirement says, whatever its number, its marks and the numbers of its criteria are. */
export const requirementSha = (requirement: Pick<CasedRequirement, 'title' | 'story' | 'criteria'>): string => new Bun.CryptoHasher('sha256').update(wordsOfRequirement(requirement)).digest('hex')

/** The words that a case of a requirement was read with: its own, and those of the criteria of other requirements that answer it. */
export function readSha(requirement: CasedRequirement, answers: readonly AnsweringCriterion[]): string {
  const own = new Set(requirement.criteria.map((c) => c.anchor))
  return requirementSha({ ...requirement, criteria: [...requirement.criteria, ...answers.filter((c) => !c.gone && !own.has(c.anchor))] })
}

/** A title alone is too little to know a requirement by. */
const isKnowable = (r: CasedRequirement) => r.story !== '' || r.criteria.length > 0

function followCriteria(criteria: readonly AnsweringCriterion[], before: readonly SourceAnchor[], after: readonly SourceAnchor[]): AnsweringCriterion[] {
  return followRememberedAnchors(criteria.map((c) => ({ anchor: c.anchor, text: c.text, gone: c.gone === true })), before, after).map((c) => ({ anchor: c.anchor, text: c.text, ...(c.gone ? { gone: true as const } : {}) }))
}

const writeRows = (tx: OrgTx, documentId: string, rows: readonly PlaceRow[]) => tx.named('specs.case_states.follow')`
  update requirement_case_states s set document_id = ${documentId}, anchor = c.anchor, anchor_text = c.text, criteria = c.criteria, gone_sha = c."goneSha",
    anchor_gone_at = case when c.gone then coalesce(s.anchor_gone_at, now()) end
  from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as c(id uuid, anchor text, text text, gone boolean, "goneSha" text, criteria jsonb)
  where s.org_id = ${tx.orgId} and s.id = c.id`

/** The rows of a document follow their requirements from one text to another (the document's row is locked). */
export async function followCaseStatesInTx(tx: OrgTx, input: ChangedText): Promise<void> {
  const { documentId, kind } = input
  if (!hasCases(kind)) return
  const before = sourceAnchorsOf(input.previous, kind)
  const after = sourceAnchorsOf(input.markdown, kind)
  const rows = await tx.named('specs.case_states.places')<PlaceRow>`
    select id, anchor, anchor_text as text, anchor_gone_at is not null as gone, gone_sha as "goneSha", criteria from requirement_case_states
    where org_id = ${tx.orgId} and document_id = ${documentId} order by created_at, id for update`
  const were = new Map(casedRequirementsOf(input.previous, kind, before).filter(isKnowable).map((r) => [r.anchor, r]))
  const moved = followRememberedAnchors(rows, before, after)
  const now = rows.map((from, i): PlaceRow => {
    const to = moved[i]!
    const was = to.gone && !from.gone ? were.get(from.anchor) : undefined
    return { id: from.id, ...to, goneSha: to.gone ? (was ? requirementSha(was) : from.goneSha) : null, criteria: followCriteria(from.criteria, before, after) }
  })
  const changes = now.filter((to, i) => !Bun.deepEquals(to, rows[i]))
  if (changes.length > 0) await writeRows(tx, documentId, changes)

  const seen = new Set(now.flatMap((r) => (r.gone ? [] : [r.anchor])))
  await takeFromOthers(tx, documentId, casedRequirementsOf(input.markdown, kind, after).filter((r) => isKnowable(r) && !seen.has(r.anchor)), after)
  const left = Map.groupBy(now.filter((r, i) => r.gone && !rows[i]!.gone && r.goneSha !== null), (r) => r.goneSha!)
  for (const [sha, theirs] of left) await giveToOther(tx, documentId, sha, theirs)
}

/** This page has a requirement that another page of the project lost before. */
async function takeFromOthers(tx: OrgTx, documentId: string, arrived: readonly CasedRequirement[], after: readonly SourceAnchor[]): Promise<void> {
  if (arrived.length === 0) return
  const bySha = new Map(arrived.map((r) => [requirementSha(r), r]))
  const lost = await tx.named('specs.case_states.gone_elsewhere')<PlaceRow>`
    select s.id, s.anchor, s.anchor_text as text, true as gone, s.gone_sha as "goneSha", s.criteria from requirement_case_states s
    where s.org_id = ${tx.orgId} and s.gone_sha = any(${`{${[...bySha.keys()].join(',')}}`}::text[]) and s.document_id <> ${documentId}
      and s.project_id = (select d.project_id from spec_documents d where d.org_id = ${tx.orgId} and d.id = ${documentId})
    order by s.id for update`
  for (const [sha, rows] of Map.groupBy(lost, (r) => r.goneSha!)) await moveTo(tx, documentId, bySha.get(sha)!, rows, after)
}

/** This page lost a requirement that stands on another page of the project already. */
async function giveToOther(tx: OrgTx, documentId: string, sha: string, rows: readonly PlaceRow[]): Promise<void> {
  const others = await tx.named('specs.case_states.put_elsewhere')<{ id: string; markdown: string; kind: string }>`
    select d.id, d.markdown, d.kind from spec_documents d
    where d.org_id = ${tx.orgId} and d.id <> ${documentId} and d.kind = any(${`{${CASED_DOCUMENT_KINDS.join(',')}}`}::text[]) and d.deleted_at is null
      and d.project_id = (select o.project_id from spec_documents o where o.org_id = ${tx.orgId} and o.id = ${documentId}) and position(${rows[0]!.text} in d.markdown) > 0
    order by d.text_changed_at desc nulls last, d.id limit 5`
  for (const other of others) {
    const after = sourceAnchorsOf(other.markdown, other.kind)
    const to = casedRequirementsOf(other.markdown, other.kind, after).find((r) => requirementSha(r) === sha)
    if (!to) continue
    const [has] = await tx.named('specs.case_states.has')<{ has: boolean }>`
      select exists (select 1 from requirement_case_states where org_id = ${tx.orgId} and document_id = ${other.id} and anchor = ${to.anchor} and anchor_gone_at is null) as has`
    if (!has?.has) {
      await moveTo(tx, other.id, to, rows, after)
      // that page's text does not change now, so nothing else says that its numbers do (`depth/facts.ts`)
      await tx.named('specs.case_states.count_elsewhere')`update spec_documents set depth_revision = null where org_id = ${tx.orgId} and id = ${other.id}`
    }
    return
  }
}

async function moveTo(tx: OrgTx, documentId: string, to: CasedRequirement, rows: readonly PlaceRow[], after: readonly SourceAnchor[]): Promise<void> {
  const own = new Set(to.criteria.map((c) => c.anchor))
  const inside = after.filter((a) => own.has(a.id))
  // its own criteria first; one of another requirement that answers a case is found when that one came along
  const place = (all: readonly AnsweringCriterion[]) => followCriteria(followCriteria(all.map((c) => ({ ...c, gone: true as const })), [], inside), inside, after)
  await writeRows(
    tx,
    documentId,
    rows.map((r) => ({ id: r.id, anchor: to.anchor, text: to.title, gone: false, goneSha: null, criteria: place(r.criteria) })),
  )
}
