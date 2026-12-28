/**
 * "What agents may spend" on Settings > AI (docs/cloud/organisation-ai.md), on the local stack with a fresh organisation:
 *
 * - An Admin sees the standards and what is used today, is told what is wrong with a number before anything is sent, and
 *   saves; the Owner, who had the page open, is told that somebody else saved, reloads and keeps what they had typed. Which
 *   finishes that step of the setup. An Editor has no such card. axe, the keyboard and 320 px.
 * - A day of 1 US dollar: the first draft of the Editor reserves it, the second is refused with who can raise it and where; the
 *   Admin raises it, and the same press goes through.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { shareModel } from '../support/workspace.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { editorSpec, openDocument, seedDocument } from './support/spec-editor.ts'
import { clientOf, createSpec, expect, test } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const [ADMIN, EDITOR] = ['admin@acme.test', 'editor@acme.test']

const card = (page: Page) => page.locator('section[aria-labelledby="settings-ai-limits"]')
const row = (page: Page, name: string) => card(page).locator(`[data-agent-limit="${name}"]`)
const field = (page: Page, name: string) => row(page, name).locator('input')
const save = (page: Page) => card(page).locator('[data-agent-limits-save]')
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

test('an administrator sets what agents may spend, and the next refusal says who can raise it', async ({ browser, consoleGuard, specsTeam, scriptedModel }, testInfo) => {
  test.setTimeout(240_000)
  const model = await scriptedModel(() => ({ content: 'NO_REPLY' }), { reply: 'OK.' })
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }])
  await shareModel(team.org, model)
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'LIM')
  await seedDocument(team, target.documents.requirements!, '# Requirements Document\n\nSessions end after a period of inactivity.\n')
  const owner = team.owner.page
  const admin = team.people[ADMIN]!.page
  const editor = team.people[EDITOR]!.page
  consoleGuard.allow(/\/agent-limits$/)
  team.people[EDITOR]!.consoleGuard.allow(/\/spec-projects\/[^/]+\/agent-jobs$/)
  const settings = `/o/${team.orgSlug}/settings/ai`
  const limits = async () => (await clientOf(team).call('ai.agentLimits.get', { params: { orgId: team.orgId } })).agentLimits

  // The standards, with what is used of them
  await admin.goto(settings)
  await expect(row(admin, 'specsDayUsd')).toContainText(en('web.settings.ai.limits.usedToday', { used: '$0.00', limit: '$25.00' }), { timeout: 15_000 })
  await expect(row(admin, 'runsAtOnce')).toContainText(en('web.settings.ai.limits.standard', { standard: '20' }))
  await expect(save(admin)).toBeDisabled()
  await expectNoSeriousViolations(admin)
  await card(admin).screenshot({ path: testInfo.outputPath('limits.png') })
  await owner.goto(settings)
  await expect(field(owner, 'runsDayUsd')).toHaveValue('', { timeout: 15_000 })

  // What cannot be is said at the field, and nothing is sent
  await field(admin, 'runsAtOnce').fill('1000')
  await expect(row(admin, 'runsAtOnce').getByRole('alert')).toHaveText(en('web.settings.ai.limits.tooHigh', { max: '100' }))
  await expect(field(admin, 'runsAtOnce')).toHaveAttribute('aria-invalid', 'true')
  await expect(save(admin)).toBeDisabled()
  await expectNoSeriousViolations(admin)
  await field(admin, 'runsAtOnce').fill('5')
  await field(admin, 'specsDayUsd').fill('1')
  await field(admin, 'specsDayUsd').press('Enter')
  await expect(card(admin)).toContainText(en('web.settings.ai.limits.saved'))
  await expect(row(admin, 'specsDayUsd')).toContainText(en('web.settings.ai.limits.usedToday', { used: '$0.00', limit: '$1.00' }))
  expect((await limits()).own).toMatchObject({ specsDayUsd: 1, runsAtOnce: 5, runsDayUsd: null })

  // Two at once: the Owner's page is older
  await field(owner, 'runsDayUsd').fill('500')
  await save(owner).click()
  const conflict = card(owner).locator('[data-agent-limits-conflict]')
  await expect(conflict).toContainText(en('web.settings.ai.changedElsewhere'))
  await conflict.getByRole('button').click()
  await expect(conflict).toHaveCount(0)
  await expect(field(owner, 'runsAtOnce')).toHaveValue('5')
  await expect(field(owner, 'runsDayUsd')).toHaveValue('500')
  await save(owner).click()
  await expect(card(owner)).toContainText(en('web.settings.ai.limits.saved'))
  expect((await limits()).own).toMatchObject({ specsDayUsd: 1, runsAtOnce: 5, runsDayUsd: 500 })
  expect((await clientOf(team).call('orgs.setup.get', { params: { orgId: team.orgId } })).limits).toMatchObject({ policySaved: true, dayLimitUsd: 500 })

  // An Editor reads the page without it
  await editor.goto(settings)
  await expect(editor.locator('#settings-ai-policies')).toBeVisible({ timeout: 15_000 })
  await expect(card(editor)).toHaveCount(0)

  // The first draft takes the day's dollar; the second is refused, and says what to do
  await openDocument(editor, team, target, 'requirements')
  await openPanel(editor, 'agent')
  const panel = editor.locator('[data-agent-panel]')
  const other = await createSpec(team, target.project.id, { name: 'Remember the basket', type: 'feature' })
  await clientOf(team).call('specs.agentJobs.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { kind: 'draft', target: 'requirements', specId: other.id } })
  await runDocumentAction(editor, 'agent.draft')
  await panel.locator('[data-agent-submit]').click()
  await expect(panel).toContainText(en('specs.agent.errors.dailyCostRaisable'), { timeout: 15_000 })
  await expectNoSeriousViolations(editor)
  await editor.screenshot({ path: testInfo.outputPath('refused.png') })
  await admin.reload()
  await field(admin, 'specsDayUsd').fill('40')
  await expect(row(admin, 'specsDayUsd')).toContainText(en('web.settings.ai.limits.usedToday', { used: '$1.00', limit: '$1.00' }))
  await save(admin).press('Enter')
  await expect(card(admin)).toContainText(en('web.settings.ai.limits.saved'))
  await panel.locator('[data-agent-submit]').click()
  await expect(panel.locator('[data-agent-status]')).toBeVisible({ timeout: 15_000 })

  // A phone
  await admin.setViewportSize({ width: 320, height: 800 })
  await card(admin).scrollIntoViewIfNeeded()
  await noOverflow(admin)
  await expectNoSeriousViolations(admin)
  await card(admin).screenshot({ path: testInfo.outputPath('phone.png') })
})
