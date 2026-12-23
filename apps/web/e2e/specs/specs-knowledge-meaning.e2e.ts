/**
 * LNG-1 on the local stack, with the real model: a question that has none of a passage's words finds it on the Knowledge
 * page, in English and in German, and the hit says that it was found by its meaning; a code in the question comes first.
 * A Viewer sees the same at 320 px; with the kill switch off the question finds nothing and words are found as before.
 * axe on the list of hits.
 *
 * Skipped where the model is not there (`bun run models:fetch`, 347 MB) and on a database without pgvector: the search is
 * then by words alone, which the other specs test.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type GuardedTeam } from './support/specs-fixtures.ts'

const VIEWER = 'viewer@acme.test'
const MODEL = join(import.meta.dirname, '../../../../infra/.data/models/granite-embedding-311m-multilingual-r2')
/** A note has its vectors within this: the job runs every 15 seconds, and the model starts first. */
const MEANING_MS = 90_000

const NOTES = [
  ['travel.md', '# Business trips\n\n## Reimbursement ceiling\n\nAn employee is paid back at most 75 EUR a day for meals while away.\n'],
  ['kunden.md', '# Kundendienst\n\n## Umtausch\n\nWer einen Artikel nicht behalten will, schickt ihn binnen 14 Tagen zurück.\n'],
  ['errors.md', '# Errors\n\n## ERR-4711\n\nThe amount paid back is larger than the payment.\n\n## ERR-4712\n\nThe trip was reported twice.\n'],
] as const

const hits = (page: Page) => page.locator('[data-knowledge-hit]')

async function search(page: Page, words: string) {
  await page.locator('[data-knowledge-search]').fill(words)
  const answered = page.waitForResponse((r) => r.url().includes('/knowledge/search?'))
  await page.locator('[data-knowledge-search]').press('Enter')
  expect((await answered).status()).toBe(200)
  await expect(page.locator('[data-knowledge-hits], [data-knowledge-no-hits]')).toBeVisible()
}

const openKnowledge = (page: Page, team: GuardedTeam & { orgSlug: string }, key: string) => openShown(page, team, `${specsPaths.project(team.orgSlug, key)}/knowledge`, page.locator('[data-knowledge-panel]'))

test('a question finds the passage that says the same in other words or another language, and the hit says so', async ({ page, browser, specsTeam }) => {
  test.skip(!existsSync(MODEL), 'needs the model of the search by meaning: bun run models:fetch')
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Meaning', key: 'ME' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  for (const [name, markdown] of NOTES) await client.call('specs.knowledge.project.createNote', { params, body: { name, markdown } })
  const found = async (q: string) => (await client.call('specs.knowledge.search', { params, query: { q } })).hits.map((h) => `${h.name} ${h.match}`)
  await expect.poll(async () => (await found('How much may I spend on food?'))[0], { timeout: MEANING_MS, intervals: [2000] }).toBe('travel.md meaning')
  await expect.poll(async () => (await found('Can I send something back that I do not like?'))[0], { timeout: MEANING_MS, intervals: [2000] }).toBe('kunden.md meaning')

  await openKnowledge(page, team, project.key)
  const label = en('specs.knowledge.search.byMeaning')
  await search(page, 'How much may I spend on food?')
  await expect(hits(page).first()).toContainText('travel.md')
  await expect(hits(page).first()).toContainText(label)
  await expectNoSeriousViolations(page)
  await search(page, 'Can I send something back that I do not like?')
  await expect(hits(page).first()).toContainText('kunden.md')
  // the code first, although more of the files speak of paying back
  await search(page, 'What was paid back when ERR-4711 comes?')
  await expect(hits(page).first()).toContainText('ERR-4711')
  // words that are there say nothing about meaning
  await search(page, '"reported twice"')
  await expect(hits(page)).toHaveCount(1)
  await expect(hits(page).first()).not.toContainText(label)

  const viewer = team.people[VIEWER]!.page
  await viewer.setViewportSize({ width: 320, height: 800 })
  await openKnowledge(viewer, team, project.key)
  await search(viewer, 'How much may I spend on food?')
  await expect(hits(viewer).first()).toContainText(label)
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)

  await setFlag('specs.knowledge_meaning', '--deny-org', team.orgSlug)
  await expect.poll(() => found('How much may I spend on food?'), { timeout: 40_000, intervals: [1000] }).toEqual([])
  await search(page, 'reimbursement ceiling')
  await expect(hits(page)).toHaveCount(1)
  await expect(hits(page).first()).not.toContainText(label)
})
