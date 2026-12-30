/**
 * A made-up product in which one limit stands in many places (SOU-3): a change with its criteria and its design, a feature, a page of the
 * product, a test case, a work item and a term, and two pages where the same number is about something else.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { Suggestion, ValueChange } from '@nexgile/platform-client'
import { seedDocuments } from './spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, specsPaths, type SpecsPerson, type SpecsTeam } from './specs-fixtures.ts'

const REQUIREMENTS = `# Approve an invoice

An invoice goes to the person who ordered. Up to 5,000 euros one approval is enough.

## Requirements

### Requirement 1: The right people approve, by amount

**User Story:** As a manager, I want two people to look at a large invoice, so that nothing is paid by mistake.

#### Acceptance Criteria

1. WHEN an invoice is up to 5,000 euros, THE SYSTEM SHALL ask for one approval.
2. WHEN it is above that and up to 50,000 euros, THE SYSTEM SHALL ask two different people.
3. WHEN the last approval is given, THE SYSTEM SHALL show the ledger number within 5 seconds.
`
const DESIGN = '# Design\n\n## Rules service\n\nThe rules service has a table of limits.\n\n| Limit | People |\n| --- | --- |\n| 5000 euros | one |\n| 50,000 euros | two |\n'
const APPROVAL = '# Approval\n\nWho approves an invoice.\n\n## Behaviour and rules\n\n- REQ-APR-001: More than five thousand euros need two people.\n'
const LIMITS = '# Limits\n\n## Signatures\n\nEUR 5.000 for one signature.\n'
const IMPORT = '# Import\n\nHow old invoices come in.\n\n## Behaviour and rules\n\n- REQ-IMP-001: At most 5,000 rows are read from one file.\n'
const SUPPLIERS = '# Suppliers\n\nThe company buys from 5,000 suppliers.\n'

/** The criterion in which a person or a meeting changes the limit. */
export const CRITERION = 'WHEN an invoice is up to 5,000 euros, THE SYSTEM SHALL ask for one approval.'
export const [OLD, NEW] = ['5,000', '10,000']

export interface InvoicePages {
  team: SpecsTeam
  key: string
  params: { orgId: string; projectId: string }
  slug: string
  documents: Readonly<Record<'requirements' | 'design' | 'approval' | 'limits' | 'import' | 'suppliers', string>>
  testCase: { id: string; number: number }
  item: { id: string; key: string }
  url(page?: 'requirements' | 'design', query?: string): string
}

export async function invoicePages(team: SpecsTeam, roles: Record<string, 'admin' | 'editor' | 'commenter' | 'viewer'> = {}, key = 'INV'): Promise<InvoicePages> {
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Invoice approval', key })
  const params = { orgId: team.orgId, projectId: project.id }
  for (const [email, role] of Object.entries(roles)) await addProjectMember(team, project.id, email, role)
  const spec = await createSpec(team, project.id, { name: 'Approve an invoice', type: 'feature' })
  const of = (kind: string) => spec.documents.find((d) => d.kind === kind)!.id
  const page = async (kind: 'feature' | 'product', name: string, title: string) => (await client.call('specs.projectDocs.create', { params, body: { kind, name, title } })).id
  const documents = {
    requirements: of('requirements'),
    design: of('design'),
    approval: await page('feature', 'approval', 'Approval'),
    limits: await page('product', 'limits', 'Limits'),
    import: await page('feature', 'import', 'Import'),
    suppliers: await page('product', 'suppliers', 'Suppliers'),
  }
  await seedDocuments(team, [
    { document: documents.requirements, markdown: REQUIREMENTS },
    { document: documents.design, markdown: DESIGN },
    { document: documents.approval, markdown: APPROVAL },
    { document: documents.limits, markdown: LIMITS },
    { document: documents.import, markdown: IMPORT },
    { document: documents.suppliers, markdown: SUPPLIERS },
  ])
  const { testCase } = await client.call('specs.testCases.create', { params, body: { title: 'One person is enough', steps: [{ action: 'Approve an invoice of 4,999.99 euros.', expected: 'It is approved.' }, { action: 'Approve an invoice of 5,000.01 euros.', expected: 'A second person is asked.' }] } }, { idempotencyKey: randomUUID() })
  const item = await client.call('specs.workItems.create', { params, body: { title: 'Limit of 5 000 euros in the settings' } }, { idempotencyKey: randomUUID() })
  return { team, key, params, slug: spec.slug, documents, testCase, item, url: (kind = 'requirements', query = '') => `${specsPaths.spec(team.orgSlug, key, spec.slug, kind)}${query}` }
}

/** What an agent or a meeting proposes for the criterion. */
export function suggestLimit({ team, documents }: InvoicePages, as?: SpecsPerson, text = CRITERION.replace(OLD, NEW)): Promise<Suggestion> {
  return clientOf(team, as).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: documents.requirements }, body: { kind: 'replace', anchor: { quote: { exact: CRITERION } }, text } })
}
export async function changesOf({ team, params }: InvoicePages, as?: SpecsPerson): Promise<ValueChange[]> {
  const client = clientOf(team, as)
  const { changes } = await client.call('specs.valueChanges.list', { params, query: {} })
  return Promise.all(changes.map(({ id }) => client.call('specs.valueChanges.get', { params: { ...params, changeId: id } })))
}

// ── what stands on the page ─────────────────────────────────────────────────

export const valueTab = (page: Page) => page.locator('[data-frame-tab="value"]')
export const valueChip = (page: Page) => page.locator('.page-bar-chip')
export const valuePanel = (page: Page) => page.locator('[data-value-change]')
export const places = (page: Page) => valuePanel(page).locator('[data-value-place]')
export const placeCalled = (page: Page, name: string) => places(page).filter({ hasText: name })
export const ticked = (page: Page) => places(page).locator('input:checked')
export const act = (page: Page, name: 'change' | 'flag' | 'other' | 'back' | 'item') => valuePanel(page).locator(`[data-value-act="${name}"]`)
/** The list as somebody reads it: what is ticked, the name and the sentence. */
export const lines = (page: Page): Promise<string[]> =>
  places(page).evaluateAll((all) => all.map((li) => `${li.querySelector('input') ? (li.querySelector<HTMLInputElement>('input')!.checked ? '[x]' : '[ ]') : ' - '} ${li.querySelector('label')!.textContent}: ${li.querySelector('p')!.textContent}`))
export async function untilFound(page: Page, count: number): Promise<void> {
  await expect(places(page)).toHaveCount(count, { timeout: 30_000 })
}
