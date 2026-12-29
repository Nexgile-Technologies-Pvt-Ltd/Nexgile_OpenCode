/**
 * Something of a project is switched off while somebody writes in it (QAL): the form stays with the words, the platform does not take them
 * and the form says why. Once the words are gone, so is what is off. The page asks every minute what is on (`FLAGS_REFRESH_MS`).
 *
 * And a page that shows a piece of what is off does without it: it does not ask the server for it, to be refused.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { openStill } from './support/measure.ts'
import { expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const WORDS = 'Refunds that wait for longer than two days'

/** A form of the project, behind a switch. */
interface Form {
  flag: string
  path: string
  /** What opens the form; without it the page is the form. */
  open?: string
  /** What has to be filled in, the longest text first. */
  fields: Readonly<Record<string, string>>
  save: string
  /** What leads to the page in the menu of the project, and goes with it. The page itself stays as it is until it reads again. */
  leads?: string
}

const FORMS: readonly Form[] = [
  { flag: 'specs.tests', path: '/tests', open: '[data-new-case-open]', fields: { '[data-case-title-input]': WORDS, '[data-step-action]': 'Ask for a refund', '[data-step-expected]': 'It is paid' }, save: '[data-create-case]', leads: '[data-place="tests"]' },
  { flag: 'specs.places', path: '/places', open: '[data-places-add]', fields: { '[data-places-names]': WORDS }, save: '[data-places-save]' },
  { flag: 'specs.releases', path: '/releases', open: '[data-release-new]', fields: { 'dialog[open] input[maxlength]': WORDS }, save: '[data-release-plan]' },
  { flag: 'specs.terms', path: '/settings/terms', open: '[data-term-add]', fields: { '[data-term-field="meaning"]': WORDS, '[data-term-field="term"]': 'refund' }, save: '[data-term-save="add"]' },
  { flag: 'specs.change_requests', path: '/changes/new', fields: { '[data-change-field="what"]': WORDS, '[data-change-field="title"]': 'Refunds' }, save: '[data-change-save]' },
]

/** A minute later: the page has asked what is on, and shows it. */
async function aMinuteLater(page: Page): Promise<void> {
  const answer = page.waitForResponse((r) => /\/orgs\/[^/]+\/flags$/.test(new URL(r.url()).pathname))
  await page.clock.runFor(61_000)
  await answer
  await page.clock.runFor(1_000)
}

test('what somebody writes stays when its part of the project is switched off, with the reason; without words the part goes', async ({ bigProject, page, consoleGuard }) => {
  test.setTimeout(240_000)
  const { team, project } = await bigProject()
  consoleGuard.allow(/status of 403/)
  await page.clock.install()
  for (const { flag, path, open, fields, save, leads } of FORMS) {
    await test.step(flag, async () => {
      const [[longest]] = Object.entries(fields) as [[string, string]]
      const field = page.locator(longest).first()
      const opener = page.locator(open ?? longest).first()
      await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}${path}`, opener)
      if (open) await opener.click()
      for (const [one, words] of Object.entries(fields)) await page.locator(one).first().fill(words)
      await setFlag(flag, '--deny-org', team.orgSlug)
      try {
        await aMinuteLater(page)
        await expect(field).toHaveValue(WORDS)
        const refused = page.waitForResponse((r) => r.request().method() === 'POST' && r.status() === 403)
        await page.locator(save).first().click()
        expect((await (await refused).json()).error.code).toBe('feature_disabled')
        await page.clock.runFor(1_000)
        await expect(page.locator('[role="alert"]').filter({ hasText: /(?:turned|switched|are|is) off/ }).first()).toBeVisible()
        await expect(field).toHaveValue(WORDS)

        if (leads) await expect(page.locator(`nav[data-project-menu] ${leads}`)).toHaveCount(1)
        for (const one of Object.keys(fields)) await page.locator(one).first().fill('')
        await aMinuteLater(page)
        if (leads) await expect(page.locator(`nav[data-project-menu] ${leads}`)).toHaveCount(0)
      } finally {
        await setFlag(flag, '--remove-deny-org', team.orgSlug)
      }
    })
  }
})

test('the pages do without what is off: nothing of it is asked for and refused, and what needs it is not offered', async ({ bigProject, page }) => {
  test.setTimeout(180_000)
  const { team, project, specs } = await bigProject()
  const base = specsPaths.project(team.orgSlug, project.key)
  const OFF = ['specs.agent_workflows', 'specs.knowledge_copies', 'specs.repo_sync', 'specs.source_coverage', 'specs.agent_chat_models', 'specs.releases', 'specs.model_words', 'specs.rule_states', 'specs.tests'] as const
  for (const flag of OFF) await setFlag(flag, '--deny-org', team.orgSlug)
  try {
    const refused: string[] = []
    page.on('response', (answer) => {
      if ([403, 404].includes(answer.status()) && answer.url().includes('/api/')) refused.push(new URL(answer.url()).pathname)
    })
    for (const path of ['', `/s/${specs[0]!.slug}/requirements`, '/knowledge', '/design', '/features/saved-basket', '/items', '/changes/new', '/automations/new']) {
      await openStill(page, `${base}${path}`)
      await expect(page.locator('[data-specs-page] :is(h1, h2)').filter({ visible: true }).first(), path).toBeVisible()
      expect(refused, path).toEqual([])
      for (const gone of ['[data-knowledge-copies]', '[data-project-export]', '[data-project-import]', `a[href="${base}/requirements-without-source"]`]) await expect(page.locator(gone), `${path} ${gone}`).toHaveCount(0)
    }
  } finally {
    for (const flag of OFF) await setFlag(flag, '--remove-deny-org', team.orgSlug)
  }
})
