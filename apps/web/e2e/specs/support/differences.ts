/**
 * DFT: a project whose code and documents say different things, as a check leaves it. The shop is made up: the requirement and the design
 * keep a saved basket for 90 days, and `jobs/clear-baskets.ts` in the fake GitHub's `specs-demo` deletes it after 60.
 *
 * - `basketShop`: the project with both documents and the repository.
 * - `found`: what an agent would have found, written down by platform-api's own code (`scripts/spec-difference.ts`): the suite has no model
 *   for it. The marks on the documents and the messages follow from the stack's jobs, as after a real check.
 * - `remindAt`: what the hourly job would do for the project at that time, when nobody answered until then (DFT-5).
 * - `push`: a commit on the default branch, with its webhook.
 * - `behindTheCode` (DFT-6): thirteen places in nine designs that are behind the code, found by the checks of three pull requests, and two
 *   requirements; `upToDate` is what the agent's model answers when it is asked to bring such designs up to date.
 * - `wellMade`: what every page of it has to be.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { DecideDifferenceBody, Difference, Spec, SpecCommentThread, SpecProjectDetail, SpecsRole } from '@nexgile/platform-client'
import { platformScript } from '../../support/admin.ts'
import { expectNoSeriousViolations } from '../../support/axe.ts'
import type { FakeGithubHelpers } from '../../support/fixtures.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, type SpecsTeam } from './specs-fixtures.ts'
import { seedDocuments } from './spec-editor.ts'

export const BASKET_JOB = 'jobs/clear-baskets.ts'
export const REQUIREMENT = 'THE SYSTEM SHALL keep a saved basket for 90 days'
export const DESIGN = 'It deletes the baskets that nobody opened for 90 days.'
export const QUESTION = 'How long is a basket kept?'

export const basketRequirements = (days = 90): string => `# Saved basket

## Requirements

### Requirement 1: The basket stays

#### Acceptance Criteria

1. THE SYSTEM SHALL show the same basket on every device
2. THE SYSTEM SHALL keep a saved basket for ${days} days
`
export const basketDesign = (days = 90): string => `# Saved basket

## Overview

The baskets are in one table.

## Clearing job

The job runs every night. It deletes the baskets that nobody opened for ${days} days.
`
export const basketJob = (days: number): string => `import { db } from '../db'

const DAY = 24 * 60 * 60 * 1000
/** Baskets that nobody opened for this long are deleted. */
const KEEP_DAYS = ${days}

export async function clearBaskets(now: Date) {
  await db.baskets.deleteOlderThan(new Date(now.getTime() - KEEP_DAYS * DAY))
}
`

export interface BasketShop {
  team: SpecsTeam
  project: SpecProjectDetail
  spec: Spec
  requirements: string
  design: string
  repository: { id: string; fullName: string }
  /** The newest commit of the default branch. */
  commit: string
  /** A commit with these files on the default branch; GitHub's webhook tells the platform. */
  push(files: Record<string, string>, message?: string): Promise<string>
}

/** `roles`: the people of the project beside the owner, by email. `days`: what the code says at first. `repository`: one that the organisation has already. */
export async function basketShop(team: SpecsTeam, fakeGithub: FakeGithubHelpers, roles: Record<string, SpecsRole> = {}, { name = 'Basket shop', key = 'SHOP', days = 60, repository: installed }: { name?: string; key?: string; days?: number; repository?: BasketShop['repository'] } = {}): Promise<BasketShop> {
  const repository = installed ?? (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories.find((r) => r.fullName.endsWith('/specs-demo'))!
  const project = await createProject(team, { name, key, visibility: 'private' })
  for (const [email, role] of Object.entries(roles)) await addProjectMember(team, project.id, email, role)
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repository.id } })
  const spec = await createSpec(team, project.id, { name: 'Saved basket', type: 'feature' })
  const of = (kind: string) => spec.documents.find((d) => d.kind === kind)!.id
  await seedDocuments(team, [
    { document: of('requirements'), markdown: basketRequirements() },
    { document: of('design'), markdown: basketDesign() },
  ])
  const shop: BasketShop = {
    team,
    project,
    spec,
    requirements: of('requirements'),
    design: of('design'),
    repository,
    commit: '',
    async push(files, message = 'A change') {
      shop.commit = await fakeGithub.pushCommit(repository.fullName, files, message)
      expect((await fakeGithub.sendWebhook('push', undefined, { repo: repository.fullName })).status).toBeLessThan(300)
      return shop.commit
    },
  }
  await shop.push({ [BASKET_JOB]: basketJob(days) }, 'Smaller basket table')
  return shop
}

export interface NewDifference {
  question: string
  /** `says` null: the document says nothing about it. */
  passages: Array<{ documentId: string; anchor: string; says?: string | null; value?: string }>
  /** `line`: the extract, one line or more of `text`. */
  code: Array<{ path: string; text: string; line: string; value?: string }>
  opinion?: { side: 'code' | 'text' | 'unsure'; reason?: string }
}
/** The difference of the shop as it is after `basketShop`: the documents 90 days, the code 60. */
export const basketDifference = (shop: BasketShop, more: Partial<NewDifference> = {}): NewDifference => ({
  question: QUESTION,
  passages: [
    { documentId: shop.requirements, anchor: '1.2', says: REQUIREMENT, value: '90 days' },
    { documentId: shop.design, anchor: 'Clearing job', says: DESIGN, value: '90 days' },
  ],
  code: [{ path: BASKET_JOB, text: basketJob(60), line: 'const KEEP_DAYS = 60', value: '60 days' }],
  opinion: { side: 'text', reason: '60 days stands in no document and in no meeting.' },
  ...more,
})

/** Where differences are written down: a project with its code. */
export type DifferencesAt = Pick<BasketShop, 'team' | 'project' | 'repository' | 'commit'>

let checks = 0
/** Writes the differences down as the automation's run would, and answers what became of each. `merged`: as the check of a merged pull request. */
export async function found(shop: DifferencesAt, differences: readonly NewDifference[], pullRequest?: { number: number; title: string; author: string }): Promise<Array<{ is: string; number: number }>> {
  const key = `e2e-${Date.now()}-${++checks}`
  const by = pullRequest
    ? { by: 'pull_request', key, commit: shop.commit, pullRequest: { repositoryId: shop.repository.id, ...pullRequest, mergedAt: new Date().toISOString() } }
    : { by: 'automation', key, commit: shop.commit, repositoryId: shop.repository.id }
  const rows = differences.map((d) => ({
    ...d,
    code: d.code.map(({ path, text, line, value }) => ({ repositoryId: shop.repository.id, commit: shop.commit, path, lineFrom: text.split('\n').indexOf(line.split('\n')[0]!) + 1, code: line, value, file: text.split('\n') })),
  }))
  const dir = mkdtempSync(join(tmpdir(), 'spec-difference-'))
  try {
    const file = join(dir, 'found.json')
    writeFileSync(file, JSON.stringify({ by, found: rows }))
    return JSON.parse((await platformScript(['scripts/spec-difference.ts', 'record', '--org', shop.team.orgId, '--project', shop.project.id, '--file', file])).trim())
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Asks others too about what nobody answered until `when`, and tells people, as the hourly job would (DFT-5). The page then shows that day. */
export const remindAt = async (shop: BasketShop, when: Date): Promise<{ asked: number; told: number }> =>
  JSON.parse((await platformScript(['scripts/spec-difference.ts', 'remind', '--org', shop.team.orgId, '--project', shop.project.id, '--at', when.toISOString()])).trim())

const at = (shop: BasketShop) => ({ orgId: shop.team.orgId, projectId: shop.project.id })
export const differenceOf = (shop: BasketShop, number = 1): Promise<Difference> => clientOf(shop.team).call('specs.differences.get', { params: { ...at(shop), number } })
export const decideDifference = (shop: BasketShop, body: DecideDifferenceBody, number = 1): Promise<Difference> => clientOf(shop.team).call('specs.differences.decide', { params: { ...at(shop), number }, body })
/** What waits for a person of the team, by their page. */
export const waitingFor = async (shop: BasketShop, page: Page): Promise<number> => (await clientOf(shop.team, page).call('specs.differences.counts', { params: at(shop) })).mine
export const reopenDifference = (shop: BasketShop, number = 1): Promise<Difference> => clientOf(shop.team).call('specs.differences.reopen', { params: { ...at(shop), number } })
/** The marks of the kind Differs on a document, open and resolved. */
export const marksOn = async (shop: BasketShop, documentId: string): Promise<SpecCommentThread[]> => (await clientOf(shop.team).call('specs.comments.listThreads', { params: { orgId: shop.team.orgId, documentId }, query: { status: 'all' } })).items.filter((t) => t.kind === 'differs')

// ── DFT-6: a month in which nobody looked ───────────────────────────────────

/** One place of a design that is behind the code. */
interface Behind {
  design: string
  heading: string
  question: string
  /** The sentence of the design with what it says in the place of `@`. */
  says: string
  old: string
  now: string
  pull: 208 | 211 | 214
}
const PULLS = {
  208: { number: 208, title: 'Quieter nights, fewer calls', author: 'mia-member' },
  211: { number: 211, title: 'Retries and time limits', author: 'eddie-editor' },
  214: { number: 214, title: 'Smaller basket table', author: 'mia-member' },
} as const
export const BEHIND: readonly Behind[] = [
  { design: 'Checkout service', heading: 'Clearing', question: 'When does the clearing job run?', says: 'The clearing job runs at @.', old: 'midnight', now: '03:10', pull: 208 },
  { design: 'Checkout service', heading: 'Prices', question: 'How long is a price kept?', says: 'A price is kept for @.', old: '5 minutes', now: '10 minutes', pull: 208 },
  { design: 'Payment gateway', heading: 'Retries', question: 'How often does it try again?', says: 'A failed payment is tried again @.', old: '2 times', now: '3 times', pull: 208 },
  { design: 'Web shop', heading: 'Basket', question: 'Where is the basket stored?', says: 'The basket is stored @.', old: 'in the browser', now: 'on the server', pull: 214 },
  { design: 'Web shop', heading: 'Pictures', question: 'How large may a picture be?', says: 'A picture has at most @.', old: '1 MB', now: '4 MB', pull: 214 },
  { design: 'Search', heading: 'Index', question: 'How often is the index built?', says: 'The index is built every @.', old: '60 minutes', now: '15 minutes', pull: 211 },
  { design: 'Search', heading: 'Results', question: 'How many results has a page?', says: 'A page has @.', old: '20 results', now: '24 results', pull: 214 },
  { design: 'Mail service', heading: 'Reminder', question: 'When is a customer reminded of a basket?', says: 'The reminder goes out after @.', old: '7 days', now: '3 days', pull: 211 },
  { design: 'Stock', heading: 'Holding', question: 'How long is an article held?', says: 'An article is held for @.', old: '30 minutes', now: '20 minutes', pull: 211 },
  { design: 'Delivery', heading: 'Partners', question: 'How long does it wait for a partner?', says: 'A request to a partner waits @.', old: '10 seconds', now: '4 seconds', pull: 211 },
  { design: 'Sign-in', heading: 'Sessions', question: 'When does a session end?', says: 'A session ends after @.', old: '30 minutes of quiet', now: '60 minutes of quiet', pull: 211 },
  { design: 'Reports', heading: 'Numbers', question: 'How old may a number be?', says: 'The numbers are at most @ old.', old: 'one day', now: 'one hour', pull: 211 },
  { design: 'Reports', heading: 'Export', question: 'Which files does the export write?', says: 'The export writes @.', old: 'CSV files', now: 'Excel files', pull: 214 },
]
const sentence = ({ says }: Behind, value: string) => says.replace('@', value)
const fileOf = (design: string) => `shop/${design.toLowerCase().replaceAll(' ', '-')}.ts`
/** The code of one design: a line for each of its places. */
const codeLine = (b: Behind) => `export const ${b.heading.toUpperCase()} = '${b.now}'`
const codeOf = (design: string) => `${BEHIND.filter((b) => b.design === design).map(codeLine).join('\n')}\n`

export const RETRY_QUESTION = 'How often may a customer try again?'
const cardPayment = `# Card payment

## Requirements

### Requirement 1: Paying

#### Acceptance Criteria

1. THE SYSTEM SHALL take a card that the bank accepts
2. THE SYSTEM SHALL say why a card was refused
3. THE SYSTEM SHALL keep no number of a card
4. THE SYSTEM SHALL let a customer try a refused card again 3 times
`

export interface ShopBehind extends BasketShop {
  /** The design documents by their title. */
  designs: Record<string, string>
}

/** The basket shop with nine designs that are behind the code in thirteen places, and two requirements that the code does not keep. */
export async function behindTheCode(team: SpecsTeam, fakeGithub: FakeGithubHelpers, roles: Record<string, SpecsRole> = {}, options: Parameters<typeof basketShop>[3] = {}): Promise<ShopBehind> {
  const shop = await basketShop(team, fakeGithub, roles, options)
  const client = clientOf(team)
  const designs: Record<string, string> = {}
  for (const title of new Set(BEHIND.map((b) => b.design))) {
    designs[title] = (await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: shop.project.id }, body: { kind: 'system_design', name: title.toLowerCase().replaceAll(' ', '-'), title, scope: 'service' } })).id
  }
  const card = await createSpec(team, shop.project.id, { name: 'Card payment', type: 'feature' })
  const payment = card.documents.find((d) => d.kind === 'requirements')!.id
  await seedDocuments(team, [
    ...Object.entries(designs).map(([title, document]) => ({ document, markdown: `# ${title}\n\n${BEHIND.filter((b) => b.design === title).map((b) => `## ${b.heading}\n\n${sentence(b, b.old)}\n`).join('\n')}` })),
    { document: payment, markdown: cardPayment },
  ])
  const RETRIES = "export const TRIES_OF_A_CARD = 5\n"
  await shop.push({ ...Object.fromEntries(Object.keys(designs).map((title) => [fileOf(title), codeOf(title)])), 'shop/card.ts': RETRIES }, 'Quieter nights')
  const all = BEHIND.map((b): NewDifference & { pull: Behind['pull'] } => ({
    pull: b.pull,
    question: b.question,
    passages: [{ documentId: designs[b.design]!, anchor: b.heading, says: sentence(b, b.old), value: b.old }],
    code: [{ path: fileOf(b.design), text: codeOf(b.design), line: codeLine(b), value: b.now }],
    opinion: { side: 'code', reason: `Pull request ${b.pull} says so.` },
  }))
  // the list shows the newest first: found from the last to the first, it stands there in the order of the table
  await found(shop, [
    { question: RETRY_QUESTION, passages: [{ documentId: payment, anchor: '1.4', says: 'THE SYSTEM SHALL let a customer try a refused card again 3 times', value: '3 times' }], code: [{ path: 'shop/card.ts', text: RETRIES, line: 'export const TRIES_OF_A_CARD = 5', value: '5 times' }], opinion: { side: 'unsure', reason: 'Both were changed in the same week.' } },
    { question: QUESTION, passages: [{ documentId: shop.requirements, anchor: '1.2', says: REQUIREMENT, value: '90 days' }], code: [{ path: BASKET_JOB, text: basketJob(60), line: 'const KEEP_DAYS = 60', value: '60 days' }], opinion: { side: 'text', reason: '60 days stands in no document and in no meeting.' } },
  ], PULLS[214])
  for (const pull of [211, 214, 208] as const) await found(shop, all.filter((d) => d.pull === pull).map(({ pull: _, ...d }) => d).reverse(), PULLS[pull])
  return { ...shop, designs }
}

/** What the model answers when it is asked to bring designs up to date: every sentence says what the code says, but for the places of `without`. */
export function upToDate(without: readonly Behind[] = []): (body: unknown) => { content: string } | undefined {
  return (body) => {
    const text = JSON.stringify((body as { messages?: unknown })?.messages ?? [])
    if (!text.includes('difference-changes')) return undefined
    const prompt = (JSON.parse(text) as Array<{ content?: unknown }>).flatMap((m) => (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((c: { text?: string }) => c.text ?? '') : [])).join('\n')
    const places = [...prompt.matchAll(/\[place (\d+)\][^\n]*\n([\s\S]*?)\n\[end of place \1\]/g)].flatMap(([, place, was]) => {
      const now = BEHIND.filter((b) => !without.includes(b)).reduce((words, b) => words.replace(sentence(b, b.old), sentence(b, b.now)), was!)
      return now === was ? [] : [{ place: Number(place), text: now }]
    })
    return { content: ['These places say the old thing.', '', '```difference-changes', JSON.stringify({ places, left: [] }), '```'].join('\n') }
  }
}

// ── what every page has to be ───────────────────────────────────────────────

/** By how much something scrolls sideways: the page, or a part of it that is not code. */
export const sideways = (page: Page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth - window.innerWidth, ...[...document.querySelectorAll('main, main *')].filter((e) => getComputedStyle(e).overflowX !== 'visible' && !e.matches('pre')).map((e) => (e.scrollWidth - e.clientWidth > 1 && e.clientWidth > 0 && getComputedStyle(e).overflowX !== 'clip' && getComputedStyle(e).overflowX !== 'hidden' ? e.scrollWidth - e.clientWidth : 0))))

/** On its light and its dark theme, without anything that scrolls sideways or that a screen reader cannot use. */
export async function wellMade(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  expect(await sideways(page)).toBeLessThanOrEqual(0)
}
