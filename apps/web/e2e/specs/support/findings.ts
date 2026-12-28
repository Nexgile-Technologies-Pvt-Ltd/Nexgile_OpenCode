/**
 * RVW-2: a page with seven findings, as a review leaves them: "Basket merge" with two that contradict "Saved basket", three that say what
 * is missing and two unclear ones, two of them on one line, and a normal comment. The shop is made up.
 */
import type { Page } from '@playwright/test'
import type { CommentPlaceInput, FindingKind, SpecCommentThread } from '@nexgile/platform-client'
import { clientOf, createSpec, setNewScreens, type SpecsTeam } from './specs-fixtures.ts'
import { editorContent, editorSpec, seedDocuments, type EditorSpec } from './spec-editor.ts'

export const MERGE = `# Basket merge

## Requirements

### Requirement 1: One basket after sign-in

#### Acceptance Criteria

1. THE SYSTEM SHALL put every item of both baskets in the merged one
2. WHEN an item is in both baskets THE SYSTEM SHALL add the numbers
3. THE SYSTEM SHALL show the merged basket

### Requirement 2: Prices after the merge

#### Acceptance Criteria

1. WHEN a price has changed THE SYSTEM SHALL say so beside the item
2. THE SYSTEM SHALL check the prices fast enough
3. WHILE prices are being checked THE SYSTEM SHALL keep the Pay button off

### Requirement 3: Baskets of guests

#### Acceptance Criteria

1. WHEN a guest signs in THE SYSTEM SHALL merge the basket like a saved one
2. WHILE a guest is not signed in THE SYSTEM SHALL keep the basket on this device
`

export const SAVED = `# Saved basket

## Requirements

### Requirement 1: The basket stays

#### Acceptance Criteria

1. THE SYSTEM SHALL keep a basket for 30 days
2. THE SYSTEM SHALL show the same basket on every device
3. WHEN an item is saved twice THE SYSTEM SHALL keep the higher number
`

export interface FindingsPage {
  target: EditorSpec
  documentId: string
  /** The document "Saved basket". */
  savedId: string
  /** In the order in which they were made. */
  findings: SpecCommentThread[]
}

export type NewFinding = { exact: string; kind?: FindingKind; body: string; other?: CommentPlaceInput }

export async function comment(team: SpecsTeam, documentId: string, { exact, ...finding }: NewFinding, email?: string): Promise<SpecCommentThread> {
  const client = clientOf(team, email ? team.people[email] : undefined)
  return client.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId }, body: { anchor: { type: 'quote', quote: { exact, prefix: '', suffix: '' } }, ...finding } })
}

/** The page with its findings, for the people of `roles`, with the new screens on. */
export async function findingsPage(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1], extra: readonly NewFinding[] = []): Promise<FindingsPage> {
  await setNewScreens(team, true)
  const made = await editorSpec(team, roles)
  const merge = await createSpec(team, made.project.id, { name: 'Basket merge', type: 'feature' })
  const target: EditorSpec = { project: made.project, spec: merge, documents: Object.fromEntries(merge.documents.map((d) => [d.kind, d.id])) }
  const saved = await createSpec(team, target.project.id, { name: 'Saved basket', type: 'feature' })
  const documentId = target.documents.requirements!
  const savedId = saved.documents.find((d) => d.kind === 'requirements')!.id
  await seedDocuments(team, [
    { document: documentId, markdown: MERGE },
    { document: savedId, markdown: SAVED },
  ])
  const findings: SpecCommentThread[] = []
  for (const finding of [
    { exact: 'add the numbers', kind: 'contradicts', body: 'Saved basket 1.3 keeps the **higher** number. This page **adds** them.', other: { type: 'document', documentId: savedId, quote: 'keep the higher number' } },
    { exact: 'THE SYSTEM SHALL show the merged basket', kind: 'missing', body: 'Nothing says what happens to an item that is no longer sold.' },
    { exact: 'fast enough', kind: 'unclear', body: '"Fast enough" can mean anything. Payment uses 2 seconds.' },
    { exact: 'keep the basket on this device', kind: 'contradicts', body: 'Saved basket 1.2 has the same basket on every device.', other: { type: 'document', documentId: savedId, quote: 'the same basket on every device' } },
    { exact: 'WHILE a guest is not signed in', kind: 'missing', body: 'For how long is the basket kept?' },
    { exact: 'merge the basket like a saved one', kind: 'missing', body: 'What happens when both are empty?' },
    { exact: 'say so beside the item', kind: 'unclear', body: 'Says what: the old price, the new one, or both?' },
    ...extra,
  ] satisfies NewFinding[])
    findings.push(await comment(team, documentId, finding))
  return { target, documentId, savedId, findings }
}

/** The chips in the text, as a screen reader says them, in the order of the text. */
export const chipsInText = (page: Page): Promise<string[]> => editorContent(page).locator('[data-finding-chip]').evaluateAll((chips) => chips.map((chip) => chip.getAttribute('aria-label') ?? ''))
/** The numbers of the bar above the text. */
export const bar = (page: Page) => page.locator('[data-findings-bar]')
/** The cards of the list, by kind, in their order. */
export const cards = (page: Page) => page.locator('[data-finding-card]')
export const cardKinds = (page: Page): Promise<string[]> => cards(page).evaluateAll((all) => all.map((card) => card.getAttribute('data-finding-card-kind') ?? ''))
