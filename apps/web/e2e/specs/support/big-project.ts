/**
 * `bigProject()` (UIK-5, plan #1848): one project as a team has it after some weeks, not an empty one. It is the made-up shop
 * of the plan's drawings, so that a screen can be laid beside its target:
 *
 *   test('…', async ({ page, bigProject }) => {
 *     const shop = await bigProject()
 *     await openShown(page, shop.team, specsPaths.project(shop.team.orgSlug, shop.project.key), page.locator('…'))
 *   })
 *
 * What it holds: 9 specs in different phases (one approved up to its tasks, with comments and a suggestion), 20 features in a
 * tree of three levels, 22 work items in 3 phases (14 done, 3 in progress, 1 blocked), 40 knowledge files in 5 folders,
 * 5 feedback themes with 12 items (2 more in no theme), 6 designs, 3 product documents, and one or a few of everything else that
 * has a place in the menu: test cases and a run, automations and a run, open points, questions, a demand list, a release, a change request. The owner is
 * the security contact, so the project has all 22 places. Eddie Editor is a member and has the main spec open
 * (`isAlone: true` leaves that out), so two people are present there.
 *
 * Everything is made in the same order each time and with the same words: a page looks the same in every run. Days are counted
 * from today, so that nothing becomes late with the calendar. It takes some 13 s.
 */
import { randomUUID } from 'node:crypto'
import type { Browser } from '@playwright/test'
import type { ProjectDocumentSummary, Spec, SpecProjectDetail, SpecsRole } from '@nexgile/platform-client'
import { seedDocuments } from './spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openSpec, type SpecsPerson, type SpecsTeam, type SpecsTeamBuilder, type SpecsTeamMember } from './specs-fixtures.ts'

const EDITOR = 'editor@acme.test'

export interface BigProjectOptions {
  /** Everything is made by the one person of a personal space (`personalTeam`), who is `editor` too. */
  isPersonal?: boolean
  /** Nobody else is on the main spec. */
  isAlone?: boolean
  /** The project's key; several projects of one test need different ones. */
  key?: string
  /** Further people of the organisation, each with their role in the project. */
  members?: ReadonlyArray<SpecsTeamMember & { role: SpecsRole }>
  /** Further people of the organisation without a role in the project: the test gives them a part of it, or nothing. */
  colleagues?: readonly SpecsTeamMember[]
}

export interface BigProject {
  team: SpecsTeam
  project: SpecProjectDetail
  /** Eddie Editor, an Editor of the project. */
  editor: SpecsPerson
  /** The 9 specs, in the order they were made; the first is the main one, approved up to its tasks. */
  specs: Spec[]
  /** The main spec's documents by kind. */
  documents: Record<string, string>
  /** The 20 features by name (`saved-basket`). */
  features: Record<string, ProjectDocumentSummary>
  designs: Record<string, ProjectDocumentSummary>
  /** The keys of the 22 work items (`SHOP-1`), in their order. */
  items: string[]
  /** The ids of the 40 knowledge files. */
  files: string[]
  /** The keys of the 5 themes and of the 14 items of feedback. */
  themes: string[]
  feedback: string[]
  automationId: string
  automationRunId: string
  testRunId: string
}

/** A day counted from today, as the API takes it. */
const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10)
const key = () => ({ idempotencyKey: randomUUID() })
const nameOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const REQUIREMENTS = `# Requirements Document

## Introduction

Customers find their basket again on every device they sign in on. Today a basket lives in one browser, and 23 % of the baskets started on a phone are never seen again.

## Requirements

### Requirement 1: The basket survives sign-in

**User Story:** As a customer, I want to keep my basket when I change device, so that I need not search again.

#### Acceptance Criteria

1. WHEN a customer signs in THE SYSTEM SHALL keep every item of the basket
2. WHEN there is an older saved basket THE SYSTEM SHALL add its items to the new one
3. IF the same item is in both baskets THEN THE SYSTEM SHALL keep the higher number

### Requirement 2: Prices are checked again

**User Story:** As a customer, I want to see the price I will pay, so that nothing surprises me at the end.

#### Acceptance Criteria

1. WHEN a price has changed since the item was added THE SYSTEM SHALL say so beside the item
2. THE SYSTEM SHALL use the price of the day of the order

### Requirement 3: Old baskets are cleared

**User Story:** As a customer, I want to be told before my basket is emptied, so that I do not lose it.

#### Acceptance Criteria

1. WHEN a basket was not used for 83 days THE SYSTEM SHALL send the customer an email
2. WHEN a basket was not used for 90 days THE SYSTEM SHALL empty it quickly
`

const TASKS = `# Implementation Plan

- [x] 1. Table for saved baskets
  - _Requirements: 1.1_
- [ ] 2. Merge the older basket at sign-in
  - _Requirements: 1.2, 1.3_
  - _Depends: 1_
- [ ] 3. Say when a price has changed
  - _Requirements: 2.1, 2.2_
- [ ] 4. Send the email after 83 days
  - _Requirements: 3.1_
- [ ] 5. Clear baskets after 90 days
  - _Requirements: 3.2_
`

/** The other 8 specs: their name, their type, and the phases that are approved. */
const SPECS: ReadonlyArray<{ name: string; type: 'feature' | 'bugfix'; approved: readonly ('requirements' | 'bugfix' | 'design')[]; features: readonly string[] }> = [
  { name: 'Pay again after a failed card', type: 'feature', approved: ['requirements', 'design'], features: ['failed-payment-retry'] },
  { name: 'Suggest the address while typing', type: 'feature', approved: ['requirements'], features: ['address-suggestions'] },
  { name: 'Two discount codes in one order', type: 'feature', approved: ['requirements'], features: ['discount-codes'] },
  { name: 'Pay by invoice', type: 'feature', approved: [], features: ['invoice-payment'] },
  { name: 'Pick up the order in a shop', type: 'feature', approved: [], features: ['pickup-point'] },
  { name: 'Send the order confirmation once', type: 'feature', approved: [], features: ['order-confirmation'] },
  { name: 'Find a product with a typing mistake', type: 'feature', approved: [], features: ['product-search'] },
  { name: 'Return part of an order', type: 'feature', approved: [], features: ['returns'] },
]

/** The tree: a feature, and what is under it. */
const FEATURES: ReadonlyArray<readonly [title: string, parent: string | null]> = [
  ['Basket', null], ['Saved basket', 'basket'], ['Basket merge', 'basket'], ['Old baskets', 'basket'], ['Price check', 'basket'],
  ['Checkout', null], ['Delivery address', 'checkout'], ['Address suggestions', 'delivery-address'], ['Pickup point', 'delivery-address'],
  ['Payment', 'checkout'], ['Card payment', 'payment'], ['Failed payment retry', 'payment'], ['Invoice payment', 'payment'], ['Discount codes', 'payment'], ['Order confirmation', 'checkout'],
  ['Customer account', null], ['Order history', 'customer-account'], ['Returns', 'customer-account'], ['Notifications', 'customer-account'],
  ['Product search', null],
]

const featureText = (title: string) => `# ${title}

What the shop does today for **${title.toLowerCase()}**, for customers with and without an account.

## Rules

1. The customer sees the result within one second.
2. Nothing is lost when the connection breaks.
3. A person of customer service can see the same as the customer.

## Open questions

- Does this hold for business customers too?
`

const DESIGNS: ReadonlyArray<readonly [title: string, scope: 'module' | 'service']> = [
  ['Checkout service', 'service'], ['Basket service', 'service'], ['Payment gateway', 'service'], ['Customer database', 'module'], ['Order events', 'module'], ['Search index', 'module'],
]

const designText = (title: string) => `# ${title}

## Overview

The ${title.toLowerCase()} serves the web shop and the app. It keeps its own data and answers in under 200 ms.

## Architecture

- One process for each region, behind the same address.
- Every change is an event that the other services can read.

## Data

| Field | Type | Meaning |
| --- | --- | --- |
| customer | id | Whose it is |
| changed | time | When it was last changed |
`

const PHASES: ReadonlyArray<readonly [name: string, start: number, target: number]> = [['Foundation', -44, -16], ['Saved baskets', -15, 19], ['Payments', 20, 40]]

type ItemState = 'done' | 'in_progress' | 'blocked' | 'ready' | 'backlog'
type Item = readonly [phase: 0 | 1 | 2, title: string, state: ItemState, priority: 'urgent' | 'high' | 'medium' | 'low', whose: 'o' | 'e' | null, type: 'feature' | 'bug' | 'chore' | 'test' | 'docs']
/** The items of the main spec, `SHOP-1` to `SHOP-5`: the approval of its tasks makes them, with these titles. */
const SPEC_ITEMS: readonly Item[] = [
  [1, 'Table for saved baskets', 'done', 'high', 'e', 'feature'],
  [1, 'Merge the older basket at sign-in', 'in_progress', 'high', 'e', 'feature'],
  [1, 'Say when a price has changed', 'in_progress', 'medium', 'o', 'feature'],
  [1, 'Send the email after 83 days', 'done', 'medium', 'e', 'feature'],
  [1, 'Clear baskets after 90 days', 'done', 'low', 'e', 'feature'],
]
/** The other 17: phase, title, state, priority, whose (`o`wner, `e`ditor or nobody). */
const ITEMS: readonly Item[] = [
  [0, 'Set up the test shop', 'done', 'high', 'e', 'chore'],
  [0, 'Sign-in with an email code', 'done', 'high', 'e', 'feature'],
  [0, 'Table for customers', 'done', 'medium', 'o', 'feature'],
  [0, 'Products with pictures', 'done', 'medium', 'e', 'feature'],
  [0, 'Basket in the browser', 'done', 'high', 'e', 'feature'],
  [0, 'Errors reach the on-call person', 'done', 'medium', 'o', 'chore'],
  [0, 'Prices with and without tax', 'done', 'high', 'e', 'feature'],
  [0, 'Test data for 200 products', 'done', 'low', 'e', 'test'],
  [1, 'Basket shows the number of items', 'done', 'low', 'o', 'feature'],
  [1, 'Describe the saved basket for customer service', 'done', 'low', null, 'docs'],
  [1, 'Basket is empty after an update of the app', 'ready', 'urgent', 'o', 'bug'],
  [2, 'Total is wrong with two codes', 'in_progress', 'urgent', 'e', 'bug'],
  [2, 'Pay again after a failed card', 'blocked', 'high', 'e', 'feature'],
  [2, 'Test slow payments', 'ready', 'medium', 'o', 'test'],
  [2, 'Card payment in the test shop', 'done', 'high', 'e', 'feature'],
  [2, 'Save the card for the next order', 'backlog', 'low', null, 'feature'],
  [2, 'Pay by invoice for business customers', 'backlog', 'medium', null, 'feature'],
]

const FILES: Readonly<Record<string, readonly string[]>> = {
  Meetings: ['Kick-off with customer service', 'Weekly, first week', 'Weekly, second week', 'Weekly, third week', 'Weekly, fourth week', 'Workshop on payments', 'Workshop on returns', 'Talk with the warehouse', 'Talk with the legal team', 'Review of the first release'],
  Research: ['Interview 1, a parent of three', 'Interview 2, a student', 'Interview 3, a shop owner', 'Interview 4, a retired teacher', 'Interview 5, a nurse', 'Interview 6, a buyer for an office', 'What 12 interviews say', 'Survey on baskets', 'How other shops do it'],
  Rules: ['Rules for prices', 'Rules for discount codes', 'Rules for returns', 'Tax in 9 countries', 'What we may keep about a customer', 'Words we use', 'How we write to customers'],
  Operations: ['Who is on call', 'What to do when payments fail', 'Opening hours of customer service', 'Address of the warehouse', 'Holidays and closed days', 'Limits of the card provider', 'Delivery companies and their times'],
  Numbers: ['Baskets left behind in autumn', 'Orders by country', 'Speed of the checkout', 'Questions to customer service', 'Payments that failed', 'Products looked for and not found', 'Visits by device'],
}

const fileText = (name: string) => `# ${name}

What matters for the shop:

- A basket is what a customer has picked and not yet ordered.
- A saved basket is kept for 90 days.
- A customer who signs in on a second device expects the same basket.

Written down by the team of the shop.
`

/** The themes, and what people wrote. */
const THEMES: ReadonlyArray<{ title: string; type: 'bug' | 'feature_request' | 'enhancement'; priority: 'urgent' | 'high' | 'medium' | 'low'; said: readonly (readonly [title: string, body: string])[] }> = [
  {
    title: 'Baskets are lost between devices', type: 'enhancement', priority: 'high',
    said: [
      ['Where did my basket go?', 'I filled my basket on the phone in the train. On my laptop it was gone.'],
      ['Search everything again', 'Third time this month that I have to search everything again.'],
      ['I did not order in the end', 'The basket was empty in the evening, so I did not order in the end.'],
      ['Shared basket', 'My partner put things in, I could not see them.'],
    ],
  },
  { title: 'Payment gives up too early', type: 'bug', priority: 'urgent', said: [['Card refused, order lost', 'My card was refused once and I had to start again.'], ['No second try', 'Let me try another card without typing my address again.'], ['Payment takes for ever', 'It turned for a minute and then said that it failed.']] },
  { title: 'Prices change on the last page', type: 'bug', priority: 'high', said: [['Jacket was 79, then 89', 'The price on the last page was not the one in my basket.'], ['Delivery is a surprise', 'I see the cost of the delivery only at the very end.']] },
  { title: 'More ways to pay', type: 'feature_request', priority: 'medium', said: [['Please add invoices', 'Our office can only order by invoice.'], ['Pay with the phone', 'I would like to pay with my phone.']] },
  { title: 'Search finds too little', type: 'enhancement', priority: 'low', said: [['Jaket finds nothing', 'One letter wrong and the shop shows nothing at all.']] },
]
const UNSORTED: ReadonlyArray<readonly [title: string, body: string]> = [['Dark colours, please', 'The page is very bright in the evening.'], ['Thank you', 'The new returns page is easy.']]

const TEST_CASES: ReadonlyArray<readonly [title: string, action: string, expected: string]> = [
  ['A basket is there after sign-in', 'Put two items into the basket and sign in', 'Both items are in the basket'],
  ['Two baskets become one', 'Sign in on a second device', 'The items of both baskets are there'],
  ['The higher number wins', 'Put the same item into both baskets', 'The higher number is kept'],
  ['A changed price is shown', 'Change the price of an item in the basket', 'The old and the new price are shown'],
  ['An email comes after 83 days', 'Leave a basket for 83 days', 'The customer gets one email'],
  ['A refused card can be tried again', 'Pay with a card that is refused', 'The address is still there'],
  ['Two codes give the right total', 'Enter two discount codes', 'Both are taken off once'],
  ['An order is confirmed once', 'Press Order twice', 'One order and one email'],
]

/** Builds it. Tests call the fixture `bigProject()` instead (`specs-fixtures.ts`). */
export async function buildBigProject(browser: Browser, specsTeam: SpecsTeamBuilder, options: BigProjectOptions = {}): Promise<BigProject> {
  const team = await specsTeam(browser, options.isPersonal ? [] : [{ email: EDITOR, orgRole: 'editor' }, ...(options.members ?? []), ...(options.colleagues ?? [])])
  const editor: SpecsPerson = options.isPersonal ? { ...team.owner, orgRole: 'owner', context: team.owner.page.context() } : team.people[EDITOR]!
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Storefront checkout', key: options.key ?? 'SHOP', description: 'The basket, the checkout and the payment of the web shop.' })
  if (!options.isPersonal) await addProjectMember(team, project.id, EDITOR, 'editor')
  for (const { email, role } of options.members ?? []) await addProjectMember(team, project.id, email, role)
  const inOrg = { orgId: team.orgId }
  const params = { ...inOrg, projectId: project.id }
  const texts: Array<{ document: string; markdown: string }> = []

  // What is listed newest first or by its number is made one after the other; the lists beside each other at the same time
  const makeFeatures = async () => {
    const made: Record<string, ProjectDocumentSummary> = {}
    for (const [title, parent] of FEATURES) {
      const name = nameOf(title)
      const feature = await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name, title } })
      if (parent) await client.call('specs.features.move', { params: { ...inOrg, documentId: feature.id }, body: { parentId: made[parent]!.id } })
      texts.push({ document: feature.id, markdown: featureText(title) })
      made[name] = feature
    }
    return made
  }
  const makeDesigns = async () => {
    const made: Record<string, ProjectDocumentSummary> = {}
    for (const [title, scope] of DESIGNS) {
      const design = await client.call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: nameOf(title), title, scope } })
      texts.push({ document: design.id, markdown: designText(title) })
      made[design.name] = design
    }
    for (const [name, title] of [['who-buys-here', 'Who buys here'], ['what-we-sell', 'What we sell'], ['what-we-want-this-year', 'What we want this year']] as const) {
      const product = await client.call('specs.projectDocs.create', { params, body: { kind: 'product', name, title } })
      texts.push({ document: product.id, markdown: featureText(title) })
    }
    return made
  }
  const makeSpecs = async () => {
    const made = [await createSpec(team, project.id, { name: 'Keep the basket across devices', type: 'feature' })]
    for (const spec of SPECS) made.push(await createSpec(team, project.id, { name: spec.name, type: spec.type }))
    for (const [at, spec] of made.entries()) {
      for (const document of spec.documents) {
        if (document.kind === 'requirements') texts.push({ document: document.id, markdown: at === 0 ? REQUIREMENTS : REQUIREMENTS.replace(/## Introduction\n\n.*\n/, `## Introduction\n\n${spec.title}: what the shop should do, for every customer.\n`) })
        if (document.kind === 'design') texts.push({ document: document.id, markdown: designText(spec.title) })
        if (document.kind === 'tasks' && at === 0) texts.push({ document: document.id, markdown: TASKS })
      }
    }
    return made
  }
  const fieldsOf = ([phase, title, status, priority, whose, type]: Item, phases: readonly string[]) => ({
    status, priority, type, phaseId: phases[phase]!,
    assigneeId: whose === 'o' ? team.owner.userId : whose === 'e' ? editor.userId : null,
    dueDate: day(PHASES[phase]![2]),
    ...(status === 'blocked' ? { blockedReason: 'The card provider has no test card for this' } : {}),
    description: {
      purpose: `${title}: a customer who uses two devices notices nothing of it.`,
      acceptance: ['Every item of both baskets is there', 'The higher number wins when an item is in both', 'A merge that fails keeps the basket of this device'],
      outOfScope: 'Merging wish lists',
    },
  })
  /** After the approval of the main spec's tasks, whose five items are there by then. */
  const makeItems = async () => {
    const phases: string[] = []
    for (const [name, start, target] of PHASES) phases.push((await client.call('specs.phases.create', { params, body: { name, startDate: day(start), targetDate: day(target) } })).id)
    // A job makes them
    const listed = async () => (await client.call('specs.workItems.list', { params, query: { limit: 50 } })).items
    await expect.poll(async () => (await listed()).length, { timeout: 60_000, message: 'the items of the approved tasks' }).toBe(SPEC_ITEMS.length)
    const ofSpec = await listed()
    const made: string[] = []
    for (const [at, planned] of SPEC_ITEMS.entries()) {
      const item = ofSpec.find(each => each.key === `${project.key}-${at + 1}`)
      expect(item?.title, 'the approval of the tasks made the item').toBe(planned[1])
      await client.call('specs.workItems.update', { params: { ...inOrg, key: item!.key }, body: { version: item!.version, ...fieldsOf(planned, phases) } })
      made.push(item!.key)
    }
    for (const planned of ITEMS) made.push((await client.call('specs.workItems.create', { params, body: { title: planned[1], ...fieldsOf(planned, phases) } }, key())).key)
    return made
  }
  const makeFiles = async () => {
    const made: string[] = []
    for (const [folder, names] of Object.entries(FILES)) {
      const { folder: place } = await client.call('specs.knowledge.project.folders.create', { params, body: { name: folder } })
      for (const name of names) made.push((await client.call('specs.knowledge.project.createNote', { params, body: { name, markdown: fileText(name), folderId: place.id } }, key())).file.id)
    }
    return made
  }
  const makeFeedback = async () => {
    const themes: string[] = []
    const feedback: string[] = []
    const write = async ([title, body]: readonly [string, string]) => {
      const { item } = await client.call('specs.feedback.submit', { params, body: { title, body } }, key())
      feedback.push(item.key)
      return item.id
    }
    for (const { title, type, priority, said } of THEMES) {
      const { theme } = await client.call('specs.themes.create', { params, body: { title } }, key())
      await client.call('specs.themes.update', { params: { ...inOrg, themeId: theme.id }, body: { type, priority } })
      for (const words of said) {
        const at = { ...inOrg, itemId: await write(words) }
        const { item } = await client.call('specs.feedback.get', { params: at })
        await client.call('specs.feedback.update', { params: at, body: { updatedAt: item.updatedAt, themeId: theme.id } })
      }
      themes.push(theme.key)
    }
    for (const words of UNSORTED) await write(words)
    return { themes, feedback }
  }
  const makeTheRest = async () => {
    const cases: string[] = []
    for (const [title, action, expected] of TEST_CASES) cases.push((await client.call('specs.testCases.create', { params, body: { title, status: 'active', steps: [{ action, expected }] } }, key())).testCase.id)
    const { run } = await client.call('specs.testRuns.create', { params, body: { name: 'Before the release', caseIds: cases } }, key())
    for (const [title, assumed] of [['Do business customers pay by invoice?', 'Yes, from 500 on'], ['Who may see the basket of a customer?', 'Customer service alone'], ['How long is a payment tried again?', 'For ten minutes']] as const) {
      await client.call('specs.openPoints.create', { params, body: { kind: 'assumption', title, assumed, howToCheck: 'Ask customer service', ifWrong: 'The requirement changes' } }, key())
    }
    await client.call('specs.questionSets.create', { params, body: { title: 'Returns, for the warehouse', forRole: 'The warehouse', questions: [{ kind: 'number', text: 'How many returns arrive on a day?', unit: 'returns' }] } }, key())
    await client.call('specs.releases.create', { params, body: { name: 'Winter release', kind: 'release', date: day(40) } }, key())
    await client.call('specs.changeRequests.create', { params, body: { title: 'Keep a basket for 120 days', askedBy: 'Customer service', why: 'People come back after the holidays.' } }, key())
    await client.call('specs.securityContacts.set', { params, body: { userIds: [team.owner.userId] } })
    const automations: string[] = []
    for (const name of ['Tell the team about each new release', 'Tell customer service about new feedback', 'Tell the warehouse on Mondays']) {
      const { automation } = await client.call('specs.automations.create', {
        params,
        body: {
          name, enabled: false, trigger: { type: 'schedule', cron: '0 9 * * 1', timezone: 'Europe/London' },
          // Without a model the run ends at once, and its page says so
          action: { type: 'agent_prompt', instructions: 'Write down what changed since last week.', tools: {} },
        },
      })
      automations.push(automation.id)
    }
    const started = await client.call('specs.automations.runNow', { params: { ...inOrg, automationId: automations[0]! } })
    return { testRunId: run.id, automationId: automations[0]!, automationRunId: started.run.id }
  }
  const [features, designs, specs, files, feedback, rest] = await Promise.all([makeFeatures(), makeDesigns(), makeSpecs(), makeFiles(), makeFeedback(), makeTheRest()])
  await seedDocuments(team, texts)

  const documents = Object.fromEntries(specs[0]!.documents.map(d => [d.kind, d.id]))
  const approve = async (spec: Spec, phases: readonly string[]) => {
    const at = { ...inOrg, specId: spec.id }
    for (const phase of phases as readonly ('requirements' | 'design' | 'tasks')[]) {
      const view = await client.call('specs.approvals.get', { params: at })
      await client.call('specs.phases.approve', { params: { ...at, phase }, body: { revision: view.phases.find(p => p.phase === phase)!.revision! } })
    }
  }
  const setFeatures = (spec: Spec, names: readonly string[]) => client.call('specs.features.setForSpec', { params: { ...inOrg, specId: spec.id }, body: { documentIds: names.map(name => features[name]!.id) } })
  await setFeatures(specs[0]!, ['saved-basket', 'basket-merge'])
  await approve(specs[0]!, ['requirements', 'design', 'tasks'])
  const items = await makeItems()
  for (const [at, spec] of SPECS.entries()) {
    await setFeatures(specs[at + 1]!, spec.features)
    await approve(specs[at + 1]!, spec.approved)
  }
  // Eddie asks two things and proposes other words on the approved requirements
  const asEditor = clientOf(team, editor)
  const onRequirements = { ...inOrg, documentId: documents.requirements! }
  const quote = (exact: string) => ({ type: 'quote' as const, quote: { exact, prefix: '', suffix: '' } })
  await asEditor.call('specs.comments.createThread', { params: onRequirements, body: { anchor: quote('empty it quickly'), body: '"Quickly" cannot be tested. How fast must it be?' } })
  await asEditor.call('specs.comments.createThread', { params: onRequirements, body: { anchor: quote('the price of the day of the order'), body: 'Also when the customer waited on the last page?' } })
  await asEditor.call('specs.suggestions.create', { params: onRequirements, body: { kind: 'replace', anchor: { quote: { exact: 'send the customer an email' } }, text: 'send the customer one email' } })

  const shop: BigProject = { team, project, editor, specs, documents, features, designs, items, files, ...feedback, ...rest }
  // Every file is read and the run is over before a page shows them, so that each run of a test sees the same page
  const waiting = async () => (await client.call('specs.knowledge.project.list', { params, query: { limit: 100 } })).items.filter(file => file.status !== 'ready').length
  await expect.poll(waiting, { timeout: 90_000, message: 'files that are not read yet' }).toBe(0)
  await expect.poll(async () => (await client.call('specs.automations.run', { params: { ...inOrg, runId: shop.automationRunId } })).run.status, { timeout: 60_000, message: 'the run of the automation has ended' }).toMatch(/^(failed|succeeded|skipped)$/)
  await client.call('specs.demandLists.create', { params, body: { name: 'What the card provider asks for', kind: 'contract', fileIds: [files[files.length - 9]!] } }, key())
  if (!options.isAlone && !options.isPersonal) await openSpec(editor.page, team, project.key, specs[0]!.slug, 'requirements')
  return shop
}
