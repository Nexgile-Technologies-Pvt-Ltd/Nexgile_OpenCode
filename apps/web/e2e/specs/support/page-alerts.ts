/**
 * What is open on a page (PGE-6), for the browser tests: a spec of a made-up shop, and the causes of the seven alerts beside its pages,
 * written as rows by the makers of platform-api's own tests (`src/specs/page-alerts/__tests__/world.ts`), because they come from a check of
 * the code, a push, or a day that passes. A page that is open is not told of rows: a test opens it after they are written.
 */
import type { Page } from '@playwright/test'
import type { PageAlertKind } from '@nexgile/platform-client'
import { platformScript } from '../../support/admin.ts'
import { shareConnection } from './chat-turns.ts'
import { seedDocuments } from './spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, setNewScreens, specsPaths, userIdOf, type SpecsTeam } from './specs-fixtures.ts'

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
const DESIGN = '# Design\n\n## Overview\n\nThe basket is one row for each customer.\n\n## How long it stays\n\nIt is kept for 90 days.\n'

export type AlertedPage = 'requirements' | 'design'

export interface AlertPages {
  team: SpecsTeam
  projectId: string
  key: string
  specId: string
  slug: string
  documents: Readonly<Record<AlertedPage | 'tasks', string>>
  url(page?: AlertedPage, query?: string): string
}

/** The box of the chat is there only with a connection to a model: this one is never asked. */
const NEVER_ASKED = { baseUrl: 'https://models.example.com/v1', model: 'never-asked' }
const connected = new WeakSet<SpecsTeam>()

/** A spec with its requirements and its design, with the new screens on. The Owner of the team looks after it. */
export async function alertPages(team: SpecsTeam, roles: Record<string, 'editor' | 'commenter' | 'viewer'>, { key = 'ALR', model = NEVER_ASKED }: { key?: string; model?: Parameters<typeof shareConnection>[1] } = {}): Promise<AlertPages> {
  await setNewScreens(team, true)
  if (!connected.has(team)) await shareConnection(team, model)
  connected.add(team)
  const project = await createProject(team, { name: 'Web shop', key })
  for (const [email, role] of Object.entries(roles)) await addProjectMember(team, project.id, email, role)
  const spec = await createSpec(team, project.id, { name: 'Saved basket', type: 'feature' })
  const documents = Object.fromEntries(spec.documents.map((d) => [d.kind, d.id])) as AlertPages['documents']
  await seedDocuments(team, [
    { document: documents.requirements, markdown: REQUIREMENTS },
    { document: documents.design, markdown: DESIGN },
  ])
  return {
    team, projectId: project.id, key, specId: spec.id, slug: spec.slug, documents,
    url: (page = 'requirements', query = '') => `${specsPaths.spec(team.orgSlug, key, spec.slug, page)}${query}`,
  }
}

/** The page of the spec that shows the alert. */
export const pageOf = (kind: PageAlertKind): AlertedPage => (kind === 'design_behind' ? 'design' : 'requirements')

/** Writes the causes of these alerts, in their order: the same kind twice is two of them. The first difference of a project has the number 1. */
export async function causes(pages: AlertPages, kinds: readonly PageAlertKind[], person?: string): Promise<void> {
  const { team, projectId, specId, slug, documents } = pages
  const o = { orgId: team.orgId, projectId, person: person ? userIdOf(team, person) : team.owner.userId, other: team.owner.userId }
  await platformScript(['-e', [
    "const { cause } = await import('./src/specs/page-alerts/__tests__/world.ts')",
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    `const o = { ...${JSON.stringify(o)}, now: Date.now() }`,
    `const page = ${JSON.stringify({ projectId, specId, slug, ...documents })}`,
    `for (const kind of ${JSON.stringify(kinds)}) await cause(sql, o, page, kind)`,
    'await sql.end()',
  ].join('\n')])
}

/** Comments with a kind, as a review leaves them. */
export async function flags(pages: AlertPages, passages: readonly string[]): Promise<string[]> {
  const ids: string[] = []
  for (const exact of passages) {
    const thread = await clientOf(pages.team).call('specs.comments.createThread', {
      params: { orgId: pages.team.orgId, documentId: pages.documents.requirements },
      body: { anchor: { type: 'quote', quote: { exact, prefix: '', suffix: '' } }, body: `What does “${exact}” mean?`, kind: 'unclear' },
    })
    ids.push(thread.id)
  }
  return ids
}

export const settle = (pages: AlertPages, threadId: string) => clientOf(pages.team).call('specs.comments.resolve', { params: { orgId: pages.team.orgId, threadId } })

// ── what stands on the page ─────────────────────────────────────────────────

export const alertCard = (page: Page, kind?: PageAlertKind) => page.locator(kind ? `[data-document-alert="page-${kind}"]` : '[data-document-alert^="page-"]:not([data-document-alert^="page-alert"])')
/** The kinds of the cards that are drawn, in their order. */
export const alertKinds = (page: Page): Promise<string[]> => alertCard(page).evaluateAll((all) => all.map((card) => card.getAttribute('data-document-alert')!.slice('page-'.length)))
export const more = (page: Page) => page.locator('[data-document-alerts-more]')
/** Every card: what lies behind "1 more" too. */
export async function allKinds(page: Page): Promise<string[]> {
  if ((await more(page).getAttribute('aria-expanded').catch(() => null)) === 'false') await more(page).click()
  return alertKinds(page)
}
export const line = (page: Page, id: 'page-alerts-unread' | 'page-alert-gone') => page.locator(`[data-document-alert="${id}"]`)
export const notNow = (page: Page, kind: PageAlertKind) => alertCard(page, kind).locator('[data-piece-action="quiet"]')
export const reason = (page: Page, id: 'later' | 'not_a_problem' | 'not_my_part') => page.locator(`[data-piece-choices] [data-piece-choice="${id}"]`)
export async function putAside(page: Page, kind: PageAlertKind, why: Parameters<typeof reason>[1]): Promise<void> {
  await notNow(page, kind).click()
  await reason(page, why).click()
}
/** The answer of the server about this page's alerts, and what a person says to one. */
export const ALERTS = /\/api\/v1\/orgs\/[^/]+\/documents\/[^/]+\/alerts(\/|\?|$)/
