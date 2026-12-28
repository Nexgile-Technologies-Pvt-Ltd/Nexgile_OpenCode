/**
 * RVW-2: a page with seven findings, as a review leaves them: "Basket merge" with two that contradict "Saved basket", three that say what
 * is missing and two unclear ones, two of them on one line, and a normal comment. The shop is made up.
 */
import type { Page } from '@playwright/test'
import type { CommentOffer, CommentPlaceInput, FindingKind, SpecCommentThread } from '@nexgile/platform-client'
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

/** Twelve more criteria that nothing is wrong with: with them the page has 20. */
const MORE = `
### Requirement 4: What the customer sees

#### Acceptance Criteria

1. WHEN the baskets have become one THE SYSTEM SHALL say how many items came from each
2. WHEN the customer presses Undo within 10 minutes THE SYSTEM SHALL bring both baskets back
3. IF no item came from this device THEN THE SYSTEM SHALL say nothing
4. THE SYSTEM SHALL read the message to a screen reader once

### Requirement 5: When something fails

#### Acceptance Criteria

1. IF the baskets cannot be read within 5 seconds THEN THE SYSTEM SHALL keep both and try once more
2. IF the second try fails THEN THE SYSTEM SHALL show the basket of the account
3. WHEN the customer signs in on two devices at once THE SYSTEM SHALL do it once
4. THE SYSTEM SHALL write each failure in the log without a name or an address

### Requirement 6: Limits

#### Acceptance Criteria

1. THE SYSTEM SHALL keep at most 200 items in a basket
2. IF both have more than 200 items together THEN THE SYSTEM SHALL keep the newest 200
3. THE SYSTEM SHALL keep at most 99 of one item
4. WHEN a limit was reached THE SYSTEM SHALL name what was left out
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

export type NewFinding = { exact: string; kind?: FindingKind; body: string; offer?: CommentOffer; other?: CommentPlaceInput }

export async function comment(team: SpecsTeam, documentId: string, { exact, ...finding }: NewFinding, email?: string): Promise<SpecCommentThread> {
  const client = clientOf(team, email ? team.people[email] : undefined)
  return client.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId }, body: { anchor: { type: 'quote', quote: { exact, prefix: '', suffix: '' } }, ...finding } })
}

/**
 * RVW-4: the change that each of the seven offers, by the words it is on. The sixth offers none. The first one can be settled on either page:
 * here, or in "Saved basket".
 */
export const OFFERS: Readonly<Record<string, CommentOffer>> = {
  'add the numbers': { change: 'replace', text: 'keep the higher number', label: 'Use the higher number' },
  'THE SYSTEM SHALL show the merged basket': { change: 'insert', text: '\n4. WHEN an item is no longer sold THE SYSTEM SHALL show it greyed out', label: 'Add: it stays, greyed out' },
  'fast enough': { change: 'replace', text: 'within 2 seconds', label: 'Say: within 2 seconds' },
  'keep the basket on this device': { change: 'replace', text: 'show the same basket on every device', label: 'Use the same on every device' },
  'WHILE a guest is not signed in': { change: 'insert', text: ', for at most 30 days,', label: 'Say: for 30 days' },
  'say so beside the item': { change: 'replace', text: 'show the old and the new price beside the item', label: 'Say: both prices' },
}
export const OFFER_THERE: CommentOffer = { change: 'replace', text: 'add the numbers', label: 'Add the numbers there' }

const withOffer = (finding: NewFinding): NewFinding => ({
  ...finding,
  ...(OFFERS[finding.exact] ? { offer: OFFERS[finding.exact] } : {}),
  ...(finding.exact === 'add the numbers' && finding.other?.type === 'document' ? { other: { ...finding.other, offer: OFFER_THERE } } : {}),
})

/** The page with its findings, for the people of `roles`, with the new screens on. `hasOffers`: each finding offers the change of `OFFERS`; `isLong`: a page with 20 criteria. */
export async function findingsPage(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1], extra: readonly NewFinding[] = [], { hasOffers = false, isLong = false } = {}): Promise<FindingsPage> {
  await setNewScreens(team, true)
  const made = await editorSpec(team, roles)
  const merge = await createSpec(team, made.project.id, { name: 'Basket merge', type: 'feature' })
  const target: EditorSpec = { project: made.project, spec: merge, documents: Object.fromEntries(merge.documents.map((d) => [d.kind, d.id])) }
  const saved = await createSpec(team, target.project.id, { name: 'Saved basket', type: 'feature' })
  const documentId = target.documents.requirements!
  const savedId = saved.documents.find((d) => d.kind === 'requirements')!.id
  await seedDocuments(team, [
    { document: documentId, markdown: isLong ? MERGE + MORE : MERGE },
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
    findings.push(await comment(team, documentId, hasOffers ? withOffer(finding) : finding))
  if (hasOffers) await nobodyAcceptsAtOnce(team)
  return { target, documentId, savedId, findings }
}

/** "Accept at once" is the person's, and the people of the tests are the same in each of them: a test before this one may have left it on. */
export async function nobodyAcceptsAtOnce(team: SpecsTeam): Promise<void> {
  for (const person of Object.values(team.people)) await clientOf(team, person).call('me.update', { body: { acceptsAtOnce: false } })
}

/** The chips in the text, as a screen reader says them, in the order of the text. */
export const chipsInText = (page: Page): Promise<string[]> => editorContent(page).locator('[data-finding-chip]').evaluateAll((chips) => chips.map((chip) => chip.getAttribute('aria-label') ?? ''))
/** The numbers of the bar above the text. */
export const bar = (page: Page) => page.locator('[data-findings-bar]')
/** The cards of the list, by kind, in their order. */
export const cards = (page: Page) => page.locator('[data-finding-card]')
export const cardKinds = (page: Page): Promise<string[]> => cards(page).evaluateAll((all) => all.map((card) => card.getAttribute('data-finding-card-kind') ?? ''))
