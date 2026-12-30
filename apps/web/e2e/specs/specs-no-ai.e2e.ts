/**
 * An organisation that uses no AI (Settings > AI, `docs/cloud/organisation-ai.md`), on the local stack:
 *
 * - the Owner turns it off; the question says what stops. A Viewer reads whether AI is used, and changes nothing;
 * - an Editor who has a page of requirements and a work item open keeps what they write, and the agent goes from their pages without a
 *   reload; what is behind a button or a menu asks no agent either, Cowork's address says why, and the platform refuses a chat;
 * - a new page starts from the person's words, and nobody is told to connect a model;
 * - turned on again, the agent is back beside the open page.
 *
 * And a project with an old system in it: an Editor exchanges a word in every rule (the grammar is an agent's work and nobody asks for it),
 * compares the code, starts the workspace that reads it, and no page of these offers an agent or says what one costs.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { isPlatformApiError } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { sampledSystem } from './support/rule-samples.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, untilStored } from './support/spec-editor.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** The instance reads the switch every 10 seconds, and an open page every 60. */
const FOLLOWS_MS = 90_000

const panel = (page: Page) => page.locator('[data-uses-ai]')
const cowork = (page: Page) => page.locator('[data-product-link="agents"]')
const agentTab = (page: Page) => page.locator('[data-frame-tab="agent"]')
const settings = (team: SpecsTeam) => `${stack.web}/o/${team.orgSlug}/settings/ai`

test('an organisation that uses no AI: nobody is offered an agent, open pages follow, and people go on', async ({ page, browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' }, 'NOAI')
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Show the switch', status: 'ready', description: { purpose: 'Readers want to read in the dark.', acceptance: ['A switch in the settings turns it on'] } } }, { idempotencyKey: randomUUID() })
  const eddie = team.people[EDITOR]!
  await openDocument(eddie.page, team, target, 'requirements')
  await expect(agentTab(eddie.page)).toBeVisible()
  const onItem = await eddie.context.newPage()
  await openShown(onItem, team, `${stack.web}${specsPaths.item(team.orgSlug, 'NOAI', item.key)}`, onItem.locator('[data-run-in-cloud]').first())

  // Off, after a question
  await openShown(page, team, settings(team), panel(page))
  await expect(panel(page)).toHaveAttribute('data-uses-ai', 'on')
  await expectNoSeriousViolations(page)
  await page.getByRole('switch', { name: en('web.settings.ai.use.label') }).click()
  const asked = page.getByRole('dialog', { name: en('web.settings.ai.use.confirmTitle') })
  await expect(asked).toContainText(en('web.settings.ai.use.confirmText'))
  await expectNoSeriousViolations(page)
  await asked.getByRole('button', { name: en('common.cancel') }).click()
  await expect(panel(page)).toHaveAttribute('data-uses-ai', 'on')
  await page.getByRole('switch', { name: en('web.settings.ai.use.label') }).click()
  await asked.getByRole('button', { name: en('web.settings.ai.use.confirm') }).click()
  await expect(panel(page)).toHaveAttribute('data-uses-ai', 'off')
  await expect(cowork(page)).toHaveCount(0, { timeout: 20_000 })

  // The open pages follow, and what is typed stays
  await caretAtEndOf(eddie.page, 'Introduction')
  await eddie.page.keyboard.press('End')
  await eddie.page.keyboard.press('Enter')
  await eddie.page.keyboard.type('Written while the agent went.')
  await expect(agentTab(eddie.page)).toHaveCount(0, { timeout: FOLLOWS_MS })
  await expect(onItem.locator('[data-run-in-cloud]')).toHaveCount(0, { timeout: FOLLOWS_MS })
  await expect(editorContent(eddie.page)).toContainText('Written while the agent went.')
  await untilStored(team, target.documents.requirements!, (markdown) => markdown.includes('Written while the agent went.'), 'the words')
  await expect(eddie.page.getByRole('button', { name: en('specs.agent.analyze.tab'), exact: true })).toHaveCount(0)
  await eddie.page.locator('[data-page-bar-menu]').click()
  const menu = eddie.page.getByRole('menu')
  await expect(menu).toBeVisible()
  await expect(menu).not.toContainText(/agent/i)
  await eddie.page.keyboard.press('Escape')

  // By its address, and by hand
  await openShown(onItem, team, `${stack.web}/o/${team.orgSlug}/agents/open`, onItem.locator('[data-uses-no-ai]'))
  const refused = await clientOf(team, eddie).call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: {} }, { idempotencyKey: randomUUID() }).then(() => 'made', (error: unknown) => (isPlatformApiError(error) ? `${error.status} ${error.code}` : String(error)))
  expect(refused).toBe('403 feature_disabled')

  // A new page from the person's own words
  await openShown(onItem, team, `${stack.web}/o/${team.orgSlug}/specs/start`, onItem.locator('[data-spec-start-go]:enabled'))
  await expect(onItem.locator('#main')).not.toContainText(/\bagent|\bAI\b/)
  await expectNoSeriousViolations(onItem)
  await onItem.setViewportSize({ width: 390, height: 844 })
  expect(await onItem.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  // one press begins it: nobody helps with it, so the words are not asked for a second time
  const idea = 'Whoever is waiting for a lamp hears when it is there again.'
  await onItem.locator('#main textarea').fill(idea)
  await onItem.locator('[data-spec-start-go]').click()
  await expect(onItem).toHaveURL(/\/s\/whoever-is-waiting/, { timeout: 30_000 })
  await expect(onItem.locator('.ProseMirror').first()).toContainText(idea)

  // Who may not change it reads what is so
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, settings(team), panel(viewer))
  await expect(panel(viewer)).toContainText(en('web.settings.ai.use.offReadOnly'))
  await expect(viewer.getByRole('switch')).toHaveCount(0)

  // On again
  await page.getByRole('switch', { name: en('web.settings.ai.use.label') }).click()
  await expect(panel(page)).toHaveAttribute('data-uses-ai', 'on')
  await expect(cowork(page)).toBeVisible({ timeout: 20_000 })
  await expect(agentTab(eddie.page)).toBeVisible({ timeout: FOLLOWS_MS })
})

test('an old system in an organisation that uses no AI: a word is changed in every rule, and the pages about code speak of no agent', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const rules = ['A policy ends after 61 days without money.', 'The policy is paid by direct debit.', 'The clerk calls the customer first.']
  const s = await sampledSystem(team, fakeGithub, 'NOAI', [[EDITOR, 'editor']], [{ name: 'policies', title: 'Policies', prefix: 'POL', rules }])
  await clientOf(team).call('ai.use.put', { params: { orgId: team.orgId }, body: { usesAi: false } })
  const { page } = team.people[EDITOR]!
  const project = specsPaths.project(team.orgSlug, 'NOAI')
  const main = page.locator('#main')
  const speaksOfNone = async (what: string) => {
    await expect(main, what).not.toContainText(/\bagents?\b|\bAI\b|\bCowork\b/i)
    await expectNoSeriousViolations(page, { include: 'main' })
  }

  // The feature: no design by an agent, no second look by one, nobody to ask why a rule was changed
  const feature = `${stack.web}${project}/features/policies`
  await openShown(page, team, feature, editorContent(page))
  await expect(agentTab(page)).toHaveCount(0)
  await expect(page.locator('[data-feature-design-write], [data-second-look]')).toHaveCount(0)

  // One word for another: ten rules are tried, the rest follows, and it goes into the document
  await openShown(page, team, `${stack.web}${project}/old-system/words?change=new`, page.locator('[data-words-form="exchange"]'))
  await expect(page.locator('[data-words-tick="grammar"], input[value="rewrite"]')).toHaveCount(0)
  await page.locator('[data-words-field="from"]').fill('policy')
  await page.locator('[data-words-field="to"]').fill('agreement')
  await expect(page.locator('[data-words-look="2"]')).toBeVisible()
  await speaksOfNone('the form')
  await page.locator('[data-words-try=""]').click()
  await expect(page.locator('[data-words-change-state="trial"], [data-words-change-state="ready"]').first()).toBeVisible({ timeout: 30_000 })
  await speaksOfNone('the trial')
  const make = page.locator('[data-words-make=""]')
  if (await make.isVisible()) await make.click()
  await expect(page.locator('[data-words-change-state="ready"]')).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-words-put=""]').click()
  const asked = page.getByRole('dialog')
  if (await asked.isVisible()) await asked.getByRole('button').last().click()
  await untilStored(team, s.documents.policies!, (markdown) => markdown.includes('An agreement ends after 61 days without money.'), 'the new word')

  // What is about code: compared by our own code, looked up in a workspace, and never by an agent
  await openShown(page, team, `${stack.web}${project}/what-changed`, page.locator('[data-recheck-look=""]'))
  await speaksOfNone('what changed')
  await page.locator('[data-recheck-look=""]').click()
  await expect(page.locator('[data-recheck-run="ready"], [data-recheck-run="done"]')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-recheck-start], [data-recheck-estimate]')).toHaveCount(0)
  await speaksOfNone('what changed, compared')
  await openShown(page, team, `${stack.web}${project}/uses`, main.getByRole('textbox').first())
  await speaksOfNone('what uses it')
})
