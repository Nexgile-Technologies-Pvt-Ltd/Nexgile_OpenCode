/**
 * How complete a page is, as facts beside its text (DPH-6, EAS-1, migration 0586, docs/specs/features.md#how-complete-a-page-is): its
 * requirements and criteria, how they stand with each case, the letters of its numbers and what it is about. `document-facts.ts` works
 * them out after each new revision and before anybody counts; `numbers.ts` adds them up.
 *
 * What a requirement says of a case is decided in `requirement-cases/states.ts`, here as for the page itself, so a number in a list never
 * differs from the page.
 */
import type { OrgTx } from '@nexgile/db'
import { casedRequirementsOf, hasCases } from '@nexgile/spec-model/cased-requirements'
import { openingSentence, type PageCounts } from '@nexgile/spec-model/page-depth'
import { parseStableRequirementId } from '@nexgile/spec-model/requirement-ids'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { countsOf, keyOf, saysNow, type CountedRow } from '../requirement-cases/states.ts'

export interface DepthFacts extends PageCounts {
  /** `BAS` of `REQ-BAS-001`; null without a number of its own, and for a requirements document. */
  letters: string | null
  sentence: string | null
}

type CaseRow = CountedRow & { documentId: string; anchor: string; caseId: string }

const LETTERS = /(?<![\w-])REQ-([A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*)-\d{1,6}(?![\w-])/
const HEADING = /^#{1,6}[ \t]+REQ-([A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*)-\d{1,6}(?![\w-])/m
/** The letters of the first number on a feature's page (`REQ-BAS-001`), as a page has it that nobody wrote on yet. */
export const lettersOf = (markdown: string): string | undefined => LETTERS.exec(markdown)?.[1]

/** The letters of the page's own numbers. Its first sentences may name a requirement of another page, whose letters are not its own. */
const ownLetters = (markdown: string, requirements: ReadonlyArray<{ anchor: string }>): string | null =>
  (requirements.map((r) => parseStableRequirementId(r.anchor)?.prefix).find((letters) => letters !== undefined) ?? HEADING.exec(markdown)?.[1] ?? null)?.slice(0, 64) ?? null

/** What was said about the cases of these pages, the newest first. */
export async function caseRowsOf(tx: OrgTx, pages: ReadonlyArray<{ id: string; kind: string }>): Promise<Map<string, CaseRow[]>> {
  const ids = pages.filter((p) => hasCases(p.kind)).map((p) => p.id)
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.depth.case_rows')<CaseRow>`
    select s.document_id as "documentId", s.anchor, s.case_id as "caseId", s.state, s.criteria, s.source, to_char(s.decided_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as at
    from requirement_case_states s
    where s.org_id = ${tx.orgId} and s.document_id = any(${uuidArray(ids)}::uuid[]) and s.anchor_gone_at is null
    order by s.decided_at desc, s.id desc`
  return Map.groupBy(rows, (r) => r.documentId)
}

/** The facts of one text, with what was said about its cases. Null for a kind without cases. Pure. */
export function depthFactsOf(page: { kind: string; markdown: string }, rows: readonly CaseRow[] = []): DepthFacts | null {
  if (!hasCases(page.kind)) return null
  const requirements = casedRequirementsOf(page.markdown, page.kind)
  const there = new Set(requirements.map((r) => r.anchor))
  const cases: Record<string, [number, number, number]> = Object.create(null)
  for (const said of Map.groupBy(rows.filter((r) => there.has(r.anchor)), (r) => keyOf(r.anchor, r.caseId)).values()) {
    const state = saysNow(countsOf(said)!)
    const count = (cases[said[0]!.caseId] ??= [0, 0, 0])
    count[state === 'missing' ? 2 : state === 'question' ? 1 : 0]++
  }
  return {
    requirements: requirements.length,
    criteria: requirements.reduce((n, r) => n + r.criteria.length, 0),
    cases,
    letters: page.kind === 'feature' ? ownLetters(page.markdown, requirements) : null,
    sentence: openingSentence(page.markdown, requirements[0]?.line),
  }
}

/** Keeps the facts of pages as the ones of this revision of each text, in one statement. The documents are locked. */
export async function writeDepth(tx: OrgTx, pages: ReadonlyArray<{ id: string; revision: string; facts: DepthFacts }>): Promise<void> {
  if (pages.length === 0) return
  const rows = pages.map(({ id, revision, facts }) => ({ id, revision, requirements: facts.requirements, criteria: facts.criteria, cases: facts.cases, letters: facts.letters, sentence: facts.sentence }))
  await tx.named('specs.depth.write')`
    update spec_documents d set depth_revision = x.revision, requirement_count = x.requirements, criterion_count = x.criteria, case_counts = x.cases, id_letters = x.letters, opening_sentence = x.sentence
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as x(id uuid, revision bigint, requirements int, criteria int, cases jsonb, letters text, sentence text)
    where d.org_id = ${tx.orgId} and d.id = x.id`
}
