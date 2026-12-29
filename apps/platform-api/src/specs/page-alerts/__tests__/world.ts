/**
 * The causes of the nine alerts beside a page of a spec (PGE-6), each written straight into the tables as the product leaves them, and each taken
 * away again: for the integration tests.
 */
import { PAGE_ALERT_KINDS, type PageAlertKind } from '@nexgile/platform-client'
import type { Admin } from '../../../handover/__tests__/world.ts'
import { aComment, aDifference, aRewordedItem, type WaitsFor } from '../../home-waits/__tests__/world.ts'
import { wordingKey } from '../../rule-certainty.ts'

const id = () => Bun.randomUUIDv7()
const MINUTE = 60_000
let n = 0

export const REQUIREMENTS = `# Saved basket

What the shop keeps of a basket.

### Requirement 1: The basket survives sign-in

**User Story:** As a customer, I want to keep my basket, so that I need not search again.

#### Acceptance Criteria

1. WHEN a customer signs in THE SYSTEM SHALL keep every item of the basket.
2. WHEN a basket is empty THE SYSTEM SHALL say so.

### Requirement 2: Old baskets are cleared

**User Story:** As a shop, I want no old baskets, so that prices are right.

#### Acceptance Criteria

1. WHEN nobody opened a basket for 90 days THE SYSTEM SHALL empty the basket.
`
export const DESIGN = '# Design\n\n## Overview\n\nThe basket is one row for each customer.\n\n## How long it stays\n\nIt is kept for 90 days.\n'
export const PLAN = '# Implementation Plan\n\n- [ ] 1. Keep the basket\n  - Save it at sign-in\n  - _Requirements: 1.1_\n'

export interface AlertPage {
  projectId: string
  specId: string
  slug: string
  requirements: string
  design: string
  tasks: string
}

/** Whether a page stood for a while, so that nobody writes in it. */
export const leftAlone = (sql: Admin, documentId: string, at: Date) => sql`update spec_documents set updated_at = ${at} where id = ${documentId}`
/** When the text of a page was last written. */
export const written = (sql: Admin, documentId: string, at: Date) => sql`update spec_documents set text_changed_at = ${at} where id = ${documentId}`

export async function agreed(sql: Admin, specId: string, phases: ReadonlyArray<'requirements' | 'design'>, at: Date): Promise<void> {
  const approvals = Object.fromEntries(phases.map((phase) => [phase, { approvedAt: at.toISOString() }]))
  await sql`update specs set workflow = jsonb_set(workflow, '{approvals}', coalesce(workflow -> 'approvals', '{}'::jsonb) || ${approvals}::jsonb) where id = ${specId}`
}

export async function aTestCase(sql: Admin, o: Pick<WaitsFor, 'orgId' | 'projectId'>, specId: string, criteria: readonly string[], status = 'active'): Promise<string> {
  const test = id()
  await sql`insert into test_cases (id, org_id, project_id, number, title, steps, status) values (${test}, ${o.orgId}, ${o.projectId}, (select coalesce(max(number), 0) + 1 from test_cases where project_id = ${o.projectId}), ${`The basket ${++n}`},
    '[{"action": "Sign in", "expected": "The basket is there"}]'::jsonb, ${status})`
  for (const criterion of criteria) await sql`insert into test_case_criteria (org_id, case_id, spec_id, criterion_id) values (${o.orgId}, ${test}, ${specId}, ${criterion})`
  return test
}

/** Lines of code that a requirement rests on, which a push changed. */
export async function aChangedSource(sql: Admin, o: WaitsFor, documentId: string, at = new Date(o.now - MINUTE)): Promise<string> {
  const source = id()
  const words = 'keep every item of the basket'
  await sql`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
    values (${source}, ${o.orgId}, ${o.projectId}, ${documentId}, '1', ${words}, 'code', ${wordingKey(words)}, 'person', ${at}, ${at})`
  await sql`insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at, now_path, now_commit_sha, now_line_from, now_line_to, now_lines, changed_at)
    values (${source}, ${o.orgId}, ${o.projectId}, 'shop/web', 'src/basket.ts', 2, 3, ${'a'.repeat(40)}, 'const DAYS = 90', 'changed', ${at}, 'src/basket.ts', ${'b'.repeat(40)}, 2, 3, 'const DAYS = 60', ${at})`
  return source
}

/** The kinds that are beside the pages of a spec. The tenth is of the rules of a feature: value-elsewhere.integration.ts. */
export type SpecPageKind = Exclude<PageAlertKind, 'value_elsewhere'>
export const SPEC_PAGE_KINDS = PAGE_ALERT_KINDS.filter((kind): kind is SpecPageKind => kind !== 'value_elsewhere')

/** The page of a spec that each kind is beside. */
export const pageOfKind = (page: AlertPage, kind: SpecPageKind): string => (kind === 'design_behind' ? page.design : page.requirements)

/** Makes the cause of one alert; answers what takes it away again. */
export async function cause(sql: Admin, o: WaitsFor, page: AlertPage, kind: SpecPageKind): Promise<() => Promise<void>> {
  const [at, now] = [new Date(o.now - 30 * MINUTE), new Date(o.now)]
  const after = (minutes: number) => new Date(o.now - 30 * MINUTE + minutes * MINUTE)
  switch (kind) {
    case 'difference':
    case 'contradiction': {
      const difference = await aDifference(sql, o, { requirement: page.requirements, ...(kind === 'contradiction' ? { design: page.design } : {}) }, { at })
      return async () => void (await sql`update drift_differences set state = 'code_wrong', decided_at = ${now}, decided_by = ${o.other} where id = ${difference}`)
    }
    case 'flags': {
      const thread = await aComment(sql, o, page.requirements, { at, kind: 'unclear', source: 'agent', body: 'How long is that?' })
      return async () => void (await sql`update spec_comment_threads set status = 'resolved', resolved_at = ${now}, resolved_by = ${o.other} where id = ${thread}`)
    }
    case 'untested':
      await agreed(sql, page.specId, ['requirements'], at)
      return async () => void (await aTestCase(sql, o, page.specId, ['1.1', '1.2', '2.1']))
    case 'source_changed': {
      const source = await aChangedSource(sql, o, page.requirements, at)
      return async () => void (await sql`update requirement_source_code set state = 'checked', checked_at = ${now}, now_path = null, now_commit_sha = null, now_line_from = null, now_line_to = null, now_lines = null, changed_at = null where source_id = ${source}`)
    }
    case 'summary_behind': {
      // the page rests on another one that somebody deleted since
      await sql`insert into document_summaries (document_id, org_id, project_id, of_kind, sources, made_by, made_at, compared_at)
        values (${page.requirements}, ${o.orgId}, ${o.projectId}, 'product', ${JSON.stringify([{ kind: 'document', id: id(), mark: 'then' }])}::text::jsonb, ${o.other}, ${at}, ${at})`
      return async () => void (await sql`delete from document_summaries where document_id = ${page.requirements}`)
    }
    case 'design_behind':
      await written(sql, page.design, at)
      await written(sql, page.requirements, after(5))
      return async () => void (await written(sql, page.design, after(10)))
    case 'work_behind': {
      // it is blocked: while somebody builds it, or once it is done, the criteria without a test are an alert too
      const item = await aRewordedItem(sql, o, { at, specId: page.specId, status: 'blocked' })
      return async () => void (await sql`update work_item_requirement_words set changed_at = null where work_item_id = ${item}`)
    }
    case 'ready':
      await leftAlone(sql, page.requirements, at)
      return async () =>
        void (await sql`insert into spec_review_requests (id, org_id, project_id, spec_id, phase, requested_by, requested_of, created_at)
          values (${id()}, ${o.orgId}, ${o.projectId}, ${page.specId}, 'requirements', ${o.other}, ${`{${o.person}}`}::uuid[], ${now})`)
  }
}
