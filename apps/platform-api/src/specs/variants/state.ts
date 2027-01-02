/**
 * How each variant of a project stands (SCP-10): the rules that are for it or not, the values nobody gave for it, and the
 * latest results of the test cases that are for it. Worked out at each read.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecVariantStateDocument, SpecVariantStates, TestResult } from '@nexgile/platform-client'
import { variantDocumentState } from '@nexgile/spec-model/variant-checks'
import { holdsFor, VariantIndex, variantKey, type VariantMark } from '@nexgile/spec-model/variant-marks'
import { variantUnits } from '@nexgile/spec-model/variant-view'
import { projectVariants } from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

/** One read goes through this much text: the documents that changed last come first. */
const DOCUMENTS_MAX = 2_500
const BYTES_MAX = 16 * 1024 * 1024
const LISTED_MAX = 100

interface DocumentRow extends Omit<SpecVariantStateDocument, 'rules' | 'errors'> {
  markdown: string | null
}

/** Documents with a line that may be a mark; `markdown` is null for those that are too much. */
const documentsWithMarks = (tx: OrgTx, projectId: string) => tx.named('specs.variants.documents')<DocumentRow>`
  select id, kind, title, name, "specSlug", case when total <= ${BYTES_MAX} and place <= ${DOCUMENTS_MAX} then markdown end as markdown from (
    select d.id, d.kind, d.markdown, left(coalesce(s.title, d.title), 400) as title, d.name, s.slug as "specSlug",
      sum(d.size_bytes) over (order by d.updated_at desc, d.id) as total, row_number() over (order by d.updated_at desc, d.id) as place
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind not in ('contract', 'skill') and d.deleted_at is null and d.retired_at is null and (d.spec_id is null or s.deleted_at is null)
      and d.markdown ~* '(^|\n)[ \t]*([-*+][ \t]+)?[_*](vari|val|wert)'
  ) d order by place`

/**
 * The variants that these documents name and the project does not have, as written, sorted: the marks of a text that came from
 * another project say nothing here, and without a list of variants no check says so.
 */
export async function variantsNotHere(tx: OrgTx, projectId: string, documentIds: ReadonlySet<string>): Promise<string[]> {
  if (documentIds.size === 0) return []
  const index = new VariantIndex((await projectVariants(tx, projectId)).dimensions)
  const codes = new Map<string, string>()
  for (const d of await documentsWithMarks(tx, projectId)) {
    if (d.markdown === null || !documentIds.has(d.id)) continue
    for (const u of variantUnits(d.markdown, d.kind)) {
      for (const code of [...(u.mark?.mark.codes ?? []), ...u.values.flatMap((v) => v.value.entries.flatMap((e) => e.codes))]) {
        if (!index.find(code) && !codes.has(variantKey(code))) codes.set(variantKey(code), code)
      }
    }
  }
  return [...codes.values()].sort(compareNames)
}

interface CaseRow {
  id: string
  mark: VariantMark | null
}

export async function variantStates(tx: OrgTx, projectId: string): Promise<SpecVariantStates> {
  const { dimensions } = await projectVariants(tx, projectId)
  if (dimensions.length === 0) return { items: [], documents: [], unread: 0 }
  const items = dimensions
    .flatMap((d) => d.variants)
    .map((v) => ({ code: v.code, rulesOnly: 0, rulesNot: 0, missing: 0, tests: { cases: 0, pass: 0, fail: 0, other: 0, untested: 0 } }))

  const documents: SpecVariantStateDocument[] = []
  let unread = 0
  for (const { markdown, ...document } of await documentsWithMarks(tx, projectId)) {
    if (markdown === null) {
      unread++
      continue
    }
    const state = variantDocumentState(markdown, document.kind, dimensions)
    if (state.rules === 0) continue
    documents.push({ ...document, rules: state.rules, errors: state.errors })
    for (const item of items) {
      const mine = state.byVariant.get(item.code)!
      item.rulesOnly += mine.only
      item.rulesNot += mine.not
      item.missing += mine.missing
    }
  }

  const cases = await tx.named('specs.variants.cases')<CaseRow>`
    select id, variant_mark as mark from test_cases where org_id = ${tx.orgId} and project_id = ${projectId} and status = 'active' and deleted_at is null`
  // the latest result of each case in a run for the variant
  const results = await tx.named('specs.variants.results')<{ caseId: string; code: string; result: TestResult }>`
    select distinct on (e.case_id, lower(v.code)) e.case_id as "caseId", v.code, e.result
    from test_runs r join test_executions e on e.org_id = r.org_id and e.run_id = r.id cross join unnest(r.variant) v(code)
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.variant is not null and r.deleted_at is null and e.result <> 'untested'
    order by e.case_id, lower(v.code), e.finished_at desc nulls last, e.id desc`
  const latest = new Map(results.map((r) => [`${r.caseId} ${variantKey(r.code)}`, r.result]))
  const index = new VariantIndex(dimensions)
  for (const item of items) {
    const chosen = index.chosen([item.code])!
    for (const c of cases) {
      if (holdsFor(c.mark ?? undefined, index, chosen) === 'no') continue
      const result = latest.get(`${c.id} ${variantKey(item.code)}`)
      item.tests.cases++
      item.tests[result === undefined ? 'untested' : result === 'pass' || result === 'fail' ? result : 'other']++
    }
  }
  return { items, documents: documents.sort((a, b) => b.errors - a.errors).slice(0, LISTED_MAX), unread }
}
