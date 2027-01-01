/**
 * #2231: whoever goes on to another page before the server has answered reads there that something was not stored, and of what: the answer to a
 * suggestion, a reply to a comment, an approval, the start of a build. Somebody who was slower than a colleague is in `specs-change-request`; a field
 * of a work item, a test case, a result and a bug are in `specs-item-left-behind`.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { deleteWorkspaces, shareModel } from '../support/workspace.ts'
import { pressStep } from './support/document-actions.ts'
import { openPanel } from './support/side-panel.ts'
import { editorSpec, openDocument, seedDocument, untilStored } from './support/spec-editor.ts'
import { clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const DOCUMENT = '# Requirements Document\n\n## Introduction\n\nBuyers keep their basket for five days.\n'
const TASKS = '# Implementation Plan\n\n- [ ] 1. Save the basket with the customer\n  - _Requirements: 1.1_\n'

const toKnowledge = (page: Page) => page.getByRole('link', { name: en('specs.project.tabs.knowledge') }).first().click()
const said = (page: Page) => page.locator('[data-sonner-toast]')

const byTheBrowser = (page: Page) => async () => void (await page.goForward())

/** The server answers these requests only when the person is on another page: it refuses them, or does what was asked (`stores`). */
async function leaveMeanwhile(page: Page, path: RegExp, press: () => Promise<void>, leave = () => toKnowledge(page), stores = false): Promise<void> {
  let answer = () => {}
  const left = new Promise<void>((done) => { answer = done })
  await page.route(path, async (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    await left
    if (stores) return route.fallback()
    await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"Down"}}' })
  })
  const asked = page.waitForRequest((request) => path.test(request.url()) && request.method() !== 'GET')
  await press()
  await asked
  await leave()
  await expect(page).toHaveURL(/\/knowledge/)
  await expect(said(page)).toHaveCount(0)
  answer()
  await expect(said(page)).toBeVisible()
  await page.unroute(path)
}

test('an answer to a suggestion, a reply and an approval that fail after the person went on are said on the next page, with what they were about', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  const { page, consoleGuard } = team.owner
  const client = clientOf(team)
  const documentId = target.documents.requirements!
  consoleGuard.allow(/status of 503/)
  await seedDocument(team, documentId, DOCUMENT)
  const lost = en('specs.workItems.sheet.leftBehind', { key: `${target.spec.title}: Requirements` })

  await client.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'replace', anchor: { quote: { exact: 'five days' } }, text: 'seven days' } })
  await openDocument(page, team, target, 'requirements')
  await openPanel(page, 'suggestions')
  await leaveMeanwhile(page, /\/suggestions\/[^/]+\/accept/, () => page.locator('[data-suggestion-accept]').first().click())
  await expect(said(page)).toContainText(lost)
  await expect(said(page)).toContainText(en('specs.suggestions.errors.notApplied'))
  await expectNoSeriousViolations(page, { include: '[data-sonner-toast]' })
  // from here too
  await said(page).getByRole('button', { name: en('specs.views.tryAgain') }).click()
  await untilStored(team, documentId, (markdown) => markdown.includes('seven days'), 'the change that was accepted from another page')

  await client.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId }, body: { anchor: { type: 'document' }, body: 'Who decides this?' } })
  await openDocument(page, team, target, 'requirements')
  await openPanel(page, 'comments')
  await page.locator('[data-comment-thread-item] button').first().click()
  await page.locator('[data-comment-input]').last().fill('Olivia does, on Monday.')
  await leaveMeanwhile(page, /\/comment-threads\/[^/]+\/comments/, () => page.locator('[data-comment-send]').last().click())
  await expect(said(page)).toContainText(lost)
  await expect(said(page)).toContainText(en('specs.comments.errors.notSent'))
  // as it says, the words are kept
  await said(page).getByRole('button', { name: en('specs.workItems.sheet.backTo', { key: `${target.spec.title}: Requirements` }) }).click()
  await openPanel(page, 'comments')
  await page.locator('[data-comment-thread-item] button').first().click()
  await expect(page.locator('[data-comment-input]').last()).toHaveValue('Olivia does, on Monday.')

  // over a dialog there is no link to press, but the browser's own Forward and Back. What they wrote in it is given back
  const words = page.locator('[data-kept-typing]')
  await openDocument(page, team, target, 'requirements')
  await toKnowledge(page)
  await expect(page).toHaveURL(/\/knowledge/)
  await page.goBack()
  await pressStep(page, 'requirements', 'approve')
  await page.locator('[data-approve-note]').fill('Read with the shop on Thursday. Seven days are agreed.')
  await leaveMeanwhile(page, /\/phases\/requirements\/approve/, () => page.locator('[data-approve-confirm]').click(), byTheBrowser(page))
  await expect(words).toContainText('Read with the shop on Thursday. Seven days are agreed.')
  await expectNoSeriousViolations(page, { include: '[data-kept-typing]' })
  await words.locator('[data-kept-close]').click()
  await expect(said(page)).toContainText(en('specs.workItems.sheet.notSent', { action: en('specs.approvals.approve.title', { file: 'Requirements' }) }))
  await expect(said(page)).toContainText(en('specs.project.errors.unavailable'))
  await said(page).getByRole('button', { name: en('specs.workItems.sheet.backTo', { key: 'Requirements' }) }).click()
  await expect(page).toHaveURL(/\/requirements/)
  await expect(said(page)).toHaveCount(0)

  const at = { orgId: team.orgId, specId: target.spec.id }
  const { phases } = await client.call('specs.approvals.get', { params: at })
  await client.call('specs.phases.approve', { params: { ...at, phase: 'requirements' }, body: { revision: phases.find((p) => p.phase === 'requirements')!.revision! } })
  await openDocument(page, team, target, 'requirements')
  await toKnowledge(page)
  await expect(page).toHaveURL(/\/knowledge/)
  await page.goBack()
  await pressStep(page, 'requirements', 'reopen')
  await page.locator('[data-reopen-reason]').fill('The law asks for ten days from March on.')
  await leaveMeanwhile(page, /\/phases\/requirements\/reopen/, () => page.locator('[data-reopen-confirm]').click(), byTheBrowser(page))
  await expect(said(page)).toContainText(en('specs.workItems.sheet.notSent', { action: en('specs.approvals.reopen.title', { file: 'Requirements' }) }))
  await expect(words).toContainText('The law asks for ten days from March on.')
  // one that got through says nothing, and leaves no words behind
  await words.locator('[data-kept-close]').click()
  await said(page).getByRole('button', { name: en('specs.workItems.sheet.backTo', { key: 'Requirements' }) }).click()
  await pressStep(page, 'requirements', 'reopen')
  await page.locator('[data-reopen-reason]').fill('The law asks for ten days from March on.')
  await page.locator('[data-reopen-confirm]').click()
  await expect(page.locator('[data-reopen-reason]')).toHaveCount(0)
  await expect(said(page)).toHaveCount(0)
  await expect(words).toHaveCount(0)
})

test('a build that does not start after the person went on is said on the next page', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  const team = await specsTeam(browser, [])
  const { page, consoleGuard } = team.owner
  consoleGuard.allow(/status of 503/)
  await shareModel(team.org, await scriptedModel(() => ({ content: 'OK.' }), { reply: 'OK.' }))
  const { repositories: [repo] } = await fakeGithub.installApp(team.org, { repositories: ['hello-world'] })
  const target = await editorSpec(team, {}, 'SHOP')
  await seedDocument(team, target.documents.tasks!, TASKS)
  const client = clientOf(team)
  await client.call('specs.workItems.generate', { params: { orgId: team.orgId, specId: target.spec.id } })
  await client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: target.project.id }, body: { gitRepositoryId: repo!.id } })
  const go = page.locator('[data-build-go]')
  await openShown(page, team, `${specsPaths.spec(team.orgSlug, 'SHOP', target.spec.slug)}/plan`, go)
  await expect(go).toHaveText(en('specs.plan.build.go.cloud'))
  await leaveMeanwhile(page, /\/orgs\/[^/]+\/workspaces$/, () => go.click())
  await expect(said(page)).toContainText(en('specs.workItems.sheet.notSent', { action: en('specs.plan.build.go.cloud') }))
  await said(page).getByRole('button', { name: en('specs.workItems.sheet.backTo', { key: target.spec.title }) }).click()
  await expect(go).toBeVisible()
  await expect(said(page)).toHaveCount(0)

  // its workspace was made, but without its page nobody says what the repository may bring along: nothing builds, and that is said
  try {
    await leaveMeanwhile(page, /\/orgs\/[^/]+\/workspaces$/, () => go.click(), undefined, true)
    await expect(said(page)).toContainText(en('specs.plan.build.errors.left'))
    await expect(page).toHaveURL(/\/knowledge/)
  } finally {
    await deleteWorkspaces(team.org)
  }
})
