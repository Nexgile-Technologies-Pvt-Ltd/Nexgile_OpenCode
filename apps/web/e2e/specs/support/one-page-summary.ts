/**
 * The made-up shop of the one-page summary (PGE-7): its overview, two requirements in a folder, a phase and an open decision; what an agent
 * that read them well writes; and the ways to a summary without its screens.
 */
import { constants, inflateSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { asAgent } from './agent-acts.ts'
import { connectModel } from './connect-model.ts'
import { seedDocuments } from './spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, setNewScreens, userIdOf, type SpecsTeam } from './specs-fixtures.ts'

export const OWNER = 'owner@acme.test'
export const EDDIE = 'editor@acme.test'
export const MIA = 'member@acme.test'
export const VIC = 'viewer@acme.test'
export const SHOP_TEAM = [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }] as const

const OVERVIEW = `# Product overview

## What it is

Storefront checkout is the part of the shop in which people pay for what is in their basket. It is for shoppers who buy on the phone.

## Why we build it

Half of the shoppers who fill a basket leave at the sign-in. In November 2026, 12 people wrote to us that their basket was empty.

## What we leave out

Paying in instalments stays out: the bank needs a contract of its own for it.

## When

We go live on 1 March 2027.
`
export const BASKET = `# Requirements: Saved basket

## Requirement 1: The basket survives sign-in

**User Story:** As a shopper, I want to keep my basket, so that I need not search again.

### Acceptance Criteria

1. WHEN a shopper signs in THE SYSTEM SHALL keep every item of the basket.
2. THE SYSTEM SHALL keep the basket for 30 days.
`
export const PAYMENT = `# Requirements: Card payment

## Requirement 1: Pay by card

**User Story:** As a shopper, I want to pay by card, so that I get my things at once.

### Acceptance Criteria

1. WHEN a shopper pays by card THE SYSTEM SHALL confirm the order within 5 seconds.
`

export interface SummaryShop {
  team: SpecsTeam
  project: SpecProjectDetail
  overview: string
  basket: { id: string; slug: string; requirements: string }
  payment: { id: string; slug: string; requirements: string }
  folder: string
  phase: string
}

export async function summaryShop(team: SpecsTeam, { connected = true, model }: { connected?: boolean; model?: Parameters<typeof connectModel>[1] } = {}): Promise<SummaryShop> {
  await setNewScreens(team, true)
  if (connected) await connectModel(team, model)
  const project = await createProject(team, { name: 'Storefront checkout', key: 'SHOP' })
  for (const [email, role] of [[EDDIE, 'editor'], [MIA, 'commenter'], [VIC, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const overview = (await client.call('specs.projectDocs.create', { params, body: { kind: 'product', name: 'product', title: 'Product overview' } })).id
  const aSpec = async (name: string) => {
    const spec = await createSpec(team, project.id, { name, type: 'feature' })
    return { id: spec.id, slug: spec.slug, requirements: spec.documents.find((d) => d.kind === 'requirements')!.id }
  }
  const basket = await aSpec('Saved basket')
  const payment = await aSpec('Card payment')
  await seedDocuments(team, [{ document: overview, markdown: OVERVIEW }, { document: basket.requirements, markdown: BASKET }, { document: payment.requirements, markdown: PAYMENT }])
  const { folderId } = await client.call('specs.contents.addFolder', { params, body: { parentId: null, name: 'Checkout', entries: [{ kind: 'spec', id: basket.id }, { kind: 'spec', id: payment.id }] } })
  const phase = await client.call('specs.phases.create', { params, body: { name: 'Payments', startDate: '2027-01-04', targetDate: '2027-03-01' } })
  return { team, project, overview, basket, payment, folder: folderId, phase: phase.id }
}

export interface Statement {
  part: string
  text: string
  sources: string[]
}
/** What the page says of the shop, each statement with its source. Nothing names what it costs. */
export const statementsOf = (s: SummaryShop): Statement[] => [
  { part: 'what', text: 'Shoppers on the phone pay for what is in their basket.', sources: [`doc:${s.overview}#what-it-is`] },
  { part: 'why_now', text: 'Half of the shoppers who fill a basket leave at the sign-in.', sources: [`doc:${s.overview}#why-we-build-it`] },
  { part: 'included', text: 'The basket stays for 30 days.', sources: [`doc:${s.basket.requirements}`] },
  { part: 'included', text: 'An order paid by card is confirmed within 5 seconds.', sources: [`doc:${s.payment.requirements}`] },
  { part: 'not_included', text: 'Paying in instalments.', sources: [`doc:${s.overview}#what-we-leave-out`] },
  { part: 'when', text: 'It goes live on 1 March 2027, when the phase Payments ends.', sources: [`doc:${s.overview}#when`, `phase:${s.phase}`] },
  { part: 'risk', text: 'Shoppers keep leaving if the basket is empty when they come back.', sources: [`doc:${s.overview}#why-we-build-it`] },
]

export const summaryPath = (s: SummaryShop, name = 'storefront-checkout-on-one-page') => `/o/${s.team.orgSlug}/specs/${s.project.key}/product/${name}`

/** The summary with Create pressed, without the screens. Answers the id and the name of its page. */
export async function madeSummary(s: SummaryShop, { email = EDDIE, of = {}, statements = statementsOf(s) }: { email?: string; of?: { folder?: string; spec?: string }; statements?: Statement[] } = {}): Promise<{ id: string; name: string }> {
  const answer = await asAgent(s.team, email, userIdOf(s.team, email), s.project.id, 'Write a one-page summary for people who decide.', (tool) => tool('propose_summary', { ...of, statements }))
  expect(answer.isError ? answer.structuredContent : null).toBeNull()
  const client = clientOf(s.team, s.team.people[email]!)
  const { items } = await client.call('specs.agentChats.list', { params: { orgId: s.team.orgId, projectId: s.project.id } })
  for (const chat of items) {
    const { messages } = await client.call('specs.agentChats.get', { params: { orgId: s.team.orgId, chatId: chat.id } })
    const message = messages.find((m) => m.proposals?.some((p) => p.id === answer.structuredContent.proposal?.id && !p.applied))
    if (!message) continue
    const res = await client.call('specs.agentChats.apply', { params: { orgId: s.team.orgId, chatId: chat.id, messageId: message.id }, body: { proposalId: answer.structuredContent.proposal.id } }, { idempotencyKey: crypto.randomUUID() })
    const { id, name } = res.proposal.applied!.created as { id: string; name: string }
    return { id, name }
  }
  throw new Error('no card under any answer')
}

export const onePage = (page: Page) => ({
  state: page.locator('.frame-page-bar [data-bar-part="state"]'),
  pdf: page.locator('[data-one-page-pdf]'),
  right: page.locator('[data-one-page-right]'),
  from: page.locator('[data-one-page-from]'),
  said: page.locator('[data-action-said]'),
  failure: page.locator('[data-action-failure]'),
  behind: page.locator('[data-alert-update-summary]'),
})

/** How many pages a PDF has. Its pages may stand in packed streams. */
export function pagesOfPdf(bytes: Buffer): number {
  const plain = bytes.toString('latin1')
  const packed = [...plain.matchAll(/stream\r?\n/g)].map(({ index, 0: mark }) => {
    try {
      return inflateSync(bytes.subarray(index + mark.length), { finishFlush: constants.Z_SYNC_FLUSH }).toString('latin1')
    } catch {
      return ''
    }
  })
  return [plain, ...packed].join('\n').match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0
}
