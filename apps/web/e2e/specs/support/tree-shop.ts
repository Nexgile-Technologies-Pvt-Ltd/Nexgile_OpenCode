/**
 * PGE-4: a project as in the plan's picture of the tree beside a document: a product overview, the folders Basket and Checkout (with
 * Payment in it), specs with numbered requirements in them, two features, a system design. The shop is made up.
 */
import type { Page } from '@playwright/test'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { addProjectMember, clientOf, createProject, createSpec, expect, specsPaths, type SpecsTeam } from './specs-fixtures.ts'
import { setFlag } from '../../support/admin.ts'
import { seedDocuments } from './spec-editor.ts'

/** A requirement with an ID and two criteria. */
export const requirement = (id: string, name: string, words = `what "${name}" needs`): string =>
  `### REQ-${id}: ${name}\n\n**User Story:** As a customer, I want ${words}, so that I can go on.\n\n#### Acceptance Criteria\n\n1. WHEN a customer asks for it THE SYSTEM SHALL do ${words}.\n2. IF it cannot be done THEN THE SYSTEM SHALL say why.\n`
export const requirementsText = (title: string, requirements: readonly string[]): string => `# ${title}\n\n## Introduction\n\nWhat the shop does with it.\n\n## Requirements\n\n${requirements.join('\n')}`

export interface TreeSpecOfShop {
  id: string
  slug: string
  title: string
  documents: Record<string, string>
}

export interface TreeShop {
  team: SpecsTeam
  project: SpecProjectDetail
  folders: Record<'basket' | 'checkout' | 'payment', string>
  /** By the first word of their name. */
  specs: Record<'saved' | 'merge' | 'card' | 'order', TreeSpecOfShop>
  overviewId: string
  features: Record<'sign-in' | 'by-code', string>
  /** The page of a document of a spec. */
  url(spec: keyof TreeShop['specs'], document?: string, hash?: string): string
}

export const SAVED_REQUIREMENTS = [
  requirement('SAV-001', 'Survives sign-in', 'my basket after I signed in'),
  requirement('SAV-002', 'Old baskets', 'a reminder before my basket is emptied'),
  ...Array.from({ length: 10 }, (_, i) => requirement(`SAV-${String(i + 3).padStart(3, '0')}`, `Rule ${i + 3} of a saved basket`)),
]

export async function treeShop(team: SpecsTeam, people: Record<string, 'editor' | 'viewer'> = {}, key = 'TREE'): Promise<TreeShop> {
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Storefront checkout', key })
  for (const [email, role] of Object.entries(people)) await addProjectMember(team, project.id, email, role)
  const params = { orgId: team.orgId, projectId: project.id }
  const spec = async (name: string): Promise<TreeSpecOfShop> => {
    const made = await createSpec(team, project.id, { name, type: 'feature' })
    return { id: made.id, slug: made.slug, title: name, documents: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
  }
  const specs = { saved: await spec('Saved basket'), merge: await spec('Basket merge'), card: await spec('Card payment'), order: await spec('Order confirmation') }
  const overview = await client.call('specs.projectDocs.create', { params, body: { kind: 'product', name: 'overview', title: 'Product overview' } })
  const system = await client.call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: 'shop', title: 'The shop as a whole', scope: 'overview' } })
  const feature = async (name: string, title: string) => (await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name, title } })).id
  const features = { 'sign-in': await feature('sign-in', 'Sign in'), 'by-code': await feature('by-code', 'By a code') }
  await client.call('specs.features.move', { params: { orgId: team.orgId, documentId: features['by-code'] }, body: { parentId: features['sign-in'] } })
  const folder = async (name: string, parentId: string | null, entries: TreeSpecOfShop[]) =>
    (await client.call('specs.contents.addFolder', { params, body: { name, parentId, entries: entries.map(({ id }) => ({ kind: 'spec' as const, id })) } })).folderId
  const basket = await folder('Basket', null, [specs.saved, specs.merge])
  const checkout = await folder('Checkout', null, [specs.order])
  const payment = await folder('Payment', checkout, [specs.card])
  await client.call('specs.contents.move', { params, body: { entries: [{ kind: 'folder', id: payment }], to: checkout, before: { kind: 'spec', id: specs.order.id } } })
  await seedDocuments(team, [
    { document: specs.saved.documents.requirements!, markdown: requirementsText('Saved basket', SAVED_REQUIREMENTS) },
    { document: specs.merge.documents.requirements!, markdown: requirementsText('Basket merge', [requirement('MER-001', 'One basket after sign-in')]) },
    { document: specs.card.documents.requirements!, markdown: requirementsText('Card payment', [requirement('CAR-001', 'Pay by card'), requirement('CAR-002', 'The card is refused', 'to try another card')]) },
    { document: specs.order.documents.requirements!, markdown: requirementsText('Order confirmation', [requirement('ORD-001', 'What the mail says')]) },
    { document: specs.card.documents.design!, markdown: '# Design Document\n\n## Overview\n\nThe provider keeps the card.\n\n## Architecture\n\nOne service.\n' },
    { document: overview.id, markdown: '# Product overview\n\n## Who buys here\n\nPeople in a hurry.\n\n## What we promise\n\nNo surprises.\n' },
    { document: system.id, markdown: '# The shop as a whole\n\n## Parts\n\nBasket and checkout.\n' },
    { document: features['sign-in'], markdown: '# Sign in\n\n## Overview\n\nWho somebody is.\n' },
  ])
  return {
    team, project, folders: { basket, checkout, payment }, specs, overviewId: overview.id, features,
    url: (name, document = 'requirements', hash = '') => `${specsPaths.spec(team.orgSlug, key, specs[name].slug, document)}${hash}`,
  }
}

// ---- the tree on a page ----

export const treeOf = (page: Page) => page.locator('.document-tree')
/** The row with exactly this name; of a requirement, the name without its number. */
export const rowOf = (page: Page, title: string) => page.locator('.document-tree > li').filter({ has: page.locator('.tree-name > span:last-child', { hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) })
/** What a person sees, from the top: the level as spaces, `001` before a requirement, `(2)` or `(2!)` where 2 are open, `!` when one waits for them. */
export const treeLines = (page: Page): Promise<string[]> =>
  page.locator('.document-tree > li').evaluateAll((rows) =>
    rows.map((row) => {
      const [chip, dot] = [row.querySelector('[data-count]'), row.querySelector('.tree-dot')]
      const count = chip ? ` (${chip.getAttribute('data-count')}${chip.getAttribute('data-tone') === 'waiting' ? '!' : ''})` : dot ? (dot.hasAttribute('data-mine') ? ' (dot!)' : ' (dot)') : ''
      return `${'  '.repeat(Number(row.getAttribute('aria-level')) - 1)}${[...row.querySelectorAll('.tree-name > span')].map((span) => span.textContent).join(' ')}${count}`
    }),
  )
export const expectLines = (page: Page, lines: readonly string[], message?: string) => expect.poll(() => treeLines(page), { ...(message ? { message } : {}), timeout: 15_000 }).toEqual([...lines])
