/**
 * RPO-10: the code of a release, on the local stack with runner containers (`NEXGILE_DEV_RUNNERS=provider`; the test skips
 * without them). A repository of the fake GitHub has a branch `release/5`; `main` moved the file with the session limit since,
 * raised the basket's, dropped the coupons and added a page.
 *
 * - **Ask about this release** opens the agent on a question that names the release. A scripted model opens its code with
 *   `open_code_release` and finds the limit in the release's folder: the answer says release 5's number, its link is at
 *   release 5's commit and says so, and under the answer stands which code was read.
 * - **Compare the code** on Compare opens the agent with the guide Compare releases; the model lists the files with
 *   `compare_code_releases` and names the lines on both sides.
 * - The Links tab: links that `main` broke are found once the document is about release 5, by keyboard. The Design page says which
 *   release a document is about, and counts the code of the release. A Viewer reads it and changes nothing.
 * - The branch deleted: every link says "Release not found", and the document is written in as before.
 * - The kill switch `specs.code_releases`: no button, no choice.
 * - axe (WCAG 2.2 AA) on each; nothing scrolls sideways at 320 px.
 */
import type { Page } from '@playwright/test'
import type { AgentChatMessage } from '@nexgile/platform-client'
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { lastToolCallName } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { caretAtEndOf, editorContent, seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@code5.test'
const VIEWER = 'viewer@code5.test'
/** A connection key the scripted model accepts; nothing secret about it. */
const TEST_MODEL_KEY = 'e2e-fake-model-key'

const lines = (...of: string[]) => `${of.join('\n')}\n`
const FIVE = {
  'src/session/limits.ts': lines('/** Signed in for this long. */', 'export const SESSION_VALID_HOURS = 8'),
  'src/checkout/basket.ts': lines('export const BASKET_MAX_LINES = 20'),
  'src/pages/coupons.ts': lines("export const title = 'Coupons'"),
}
const SINCE = {
  'src/session/limits.ts': null,
  'src/auth/limits.ts': lines('/** Signed in for this long. */', 'export const SESSION_VALID_HOURS = 24'),
  'src/checkout/basket.ts': lines('export const BASKET_MAX_LINES = 50'),
  'src/pages/coupons.ts': null,
  'src/pages/wishes.ts': lines("export const title = 'Wishes'"),
}

const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const box = (page: Page) => drawer(page).locator('[data-chat-question]')
const answer = (page: Page) => drawer(page).locator('[data-chat-message="agent"]').last()
const row = (page: Page, name: string) => page.locator('[data-release-row]').filter({ hasText: name })
const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const linksPanel = (page: Page) => page.locator('[data-links-panel]')
const about = (page: Page) => page.getByRole('combobox', { name: en('specs.designDocs.release.label') })
const badges = (page: Page, kind: string) => editorContent(page).locator(`[data-link-badge="${kind}"]`)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: {
      expectedVersion: policy.version,
      allowedModels: policy.allowedModels,
      allowedMcpServers: policy.allowedMcpServers,
      defaultPermissionMode: policy.defaultPermissionMode,
      allowWorkspaceConnections: policy.allowWorkspaceConnections,
      defaultConnectionSlug: 'scripted',
    },
  })
}

/** What the scripted model does with the two tools: it waits as it is told to, and says what it read. */
function reads(body: Parameters<typeof lastUserText>[0]) {
  const question = lastUserText(body)
  const said = toolResultTexts(body).at(-1) ?? ''
  const asked = lastMessageRole(body) === 'tool' ? lastToolCallName(body) : null
  const waits = said.includes('again to wait on')
  if (question.includes('How long is a session valid?')) {
    const open = offeredToolName(body, /open_code_release$/)
    if (!open) return { content: 'open_code_release was not offered.' }
    if (asked === null || (asked === open && waits)) return { toolCalls: [{ name: open, arguments: { release: 'Release 5' } }] }
    const folder = /read it in the folder `([^`]+)`/.exec(toolResultTexts(body).findLast((text) => text.includes('read it in the folder')) ?? '')?.[1]
    if (!folder) return { content: `It was not opened: ${said.slice(0, 300)}` }
    if (asked === open) return { toolCalls: [{ name: 'grep', arguments: { pattern: 'SESSION_VALID_HOURS =', path: folder } }] }
    const found = /limits\.ts:(\d+):.*= (\d+)/.exec(said)
    const name = folder.split('/').slice(1).join('/')
    return { content: found ? `In Release 5 a session is valid for ${found[2]} hours [code:${name}/src/session/limits.ts:${found[1]}].` : `Not found: ${said.slice(0, 300)}` }
  }
  if (question.includes('Compare the code of release')) {
    const compare = offeredToolName(body, /compare_code_releases$/)
    if (!compare) return { content: 'compare_code_releases was not offered.' }
    const sides = { from: 'Release 5', to: 'Release 6' }
    if (asked === null || (asked === compare && waits)) return { toolCalls: [{ name: compare, arguments: sides }] }
    if (!said.includes('Link a line of the older code as')) return { content: `They were not compared: ${said.slice(0, 300)}` }
    if (!said.includes('BASKET_MAX_LINES')) return { toolCalls: [{ name: compare, arguments: { ...sides, paths: ['src/checkout/basket.ts'] } }] }
    const [older, newer] = [...said.matchAll(/`\[code:([^\]]+)\/<path>:<line>\]`/g)].map((m) => m[1])
    return { content: `A basket holds 50 lines, before 20 [code:${older}/src/checkout/basket.ts:1] [code:${newer}/src/checkout/basket.ts:1].` }
  }
  return undefined
}

/** The newest answer of the person's newest chat, as it is stored. */
async function lastAnswer(team: SpecsTeam, projectId: string): Promise<AgentChatMessage> {
  const client = clientOf(team, team.people[EDITOR]!)
  const [mine] = (await client.call('specs.agentChats.list', { params: { orgId: team.orgId, projectId }, query: {} })).items
  return (await client.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: mine!.id } })).messages.at(-1) as AgentChatMessage
}

test.describe('The code of a release, with runner containers', () => {
  test.use({ actionTimeout: 30_000 })
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('is asked about and compared with the agent; a document about it keeps its links, until the branch is deleted; the kill switch', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    // a cold agent workspace starts its runner container and clones the repository first
    test.setTimeout(900_000)
    const model = await scriptedModel((body) => reads(body), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(team, model)
    const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['hello-world'] })
    const repository = repositories[0]!
    const five = await fakeGithub.pushCommit(repository.fullName, FIVE, 'Release 5')
    await fakeGithub.pointRef(repository.fullName, 'refs/heads/release/5', five)
    const six = await fakeGithub.pushCommit(repository.fullName, SINCE, 'Release 6')
    await fakeGithub.pointRef(repository.fullName, 'refs/tags/v6', six)
    const project = await createProject(team, { name: 'Shop of two releases', key: 'FIVE', visibility: 'organisation' })
    await addProjectMember(team, project.id, EDITOR, 'editor')
    const client = clientOf(team)
    const params = { orgId: team.orgId, projectId: project.id }
    const connection = await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })
    const doc = await client.call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: 'sessions', title: 'Sessions', scope: 'service' } })
    await seedDocument(team, doc.id, lines('# Sessions', '', 'The limit is in [limits.ts](../../src/session/limits.ts#L2), the coupons in [coupons.ts](../../src/pages/coupons.ts).', '', 'Notes:'))
    const release = async (name: string, refType: 'branch' | 'tag', ref: string) =>
      (await client.call('specs.releases.create', { params, body: { name, kind: 'release', freeze: true, repositories: [{ repositoryId: connection.id, refType, ref }] } })).release
    const [r5, r6] = [await release('Release 5', 'branch', 'release/5'), await release('Release 6', 'tag', 'v6')]

    // ---- the question about release 5, which today's code would answer otherwise ----
    const page = team.people[EDITOR]!.page
    const base = specsPaths.project(team.orgSlug, project.key)
    await openShown(page, team, `${base}/releases`, row(page, 'Release 5'))
    await expectNoSeriousViolations(page, { include: '[data-releases]' })
    await page.getByRole('button', { name: en('specs.releases.code.askOf', { name: 'Release 5' }) }).press('Enter')
    await expect(box(page)).toHaveValue(en('specs.releases.code.askRequest', { release: 'Release 5' }))
    await expect(box(page)).toBeFocused()
    await page.keyboard.press('Control+End')
    await page.keyboard.type('How long is a session valid?')
    await page.keyboard.press('Control+Enter')
    await expect(answer(page)).toBeVisible()
    await expect(answer(page)).toHaveAttribute('data-answer-status', /^(done|failed)$/, { timeout: 600_000 })
    await expect(answer(page)).toContainText('In Release 5 a session is valid for 8 hours')
    const link = answer(page).locator('[data-citation="code"]')
    await expect(link).toHaveAttribute('href', new RegExp(`/${repository.fullName}/blob/${five}/src/session/limits\\.ts#L2$`))
    await expect(link).toContainText('Release 5')
    await expect(answer(page).locator('[data-answer-code-line="release"]')).toHaveText(en('specs.agent.chat.code.answer.release', { release: 'Release 5', repository: repository.fullName, commit: five.slice(0, 7) }))
    expect((await lastAnswer(team, project.id)).codeRead?.releases).toMatchObject([{ release: 'Release 5', state: 'open', commit: five }])
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('release-asked.png') })

    // ---- the two releases compared ----
    await openShown(page, team, `${base}/releases/${r5.id}`, page.locator('[data-release-page]'))
    await expect(page.locator('[data-release-ask]')).toBeVisible()
    await page.locator('[data-release-compare]').first().press('Enter')
    await expect(page.locator('[data-release-compare-page]')).toBeVisible()
    await page.locator('[data-compare-to]').selectOption(r6.id)
    await page.locator('[data-release-compare-code]').press('Enter')
    await expect(box(page)).toHaveValue(en('specs.releases.code.compareRequest', { from: 'Release 5', to: 'Release 6' }))
    await box(page).press('Control+Enter')
    await expect(answer(page)).toBeVisible()
    await expect(answer(page)).toHaveAttribute('data-answer-status', /^(done|failed)$/, { timeout: 300_000 })
    await expect(answer(page)).toContainText('A basket holds 50 lines, before 20')
    await expect(answer(page).locator('[data-citation="code"]').nth(0)).toHaveAttribute('href', new RegExp(`/blob/${five}/src/checkout/basket\\.ts#L1$`))
    await expect(answer(page).locator('[data-citation="code"]').nth(1)).toHaveAttribute('href', new RegExp(`/blob/${six}/src/checkout/basket\\.ts#L1$`))
    await expect(answer(page).locator('[data-answer-code-line="release"]')).toHaveCount(2)
    await page.setViewportSize({ width: 320, height: 700 })
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1280, height: 800 })

    // ---- a document about release 5 ----
    await openShown(page, team, `${base}/design/sessions`, ready(page))
    // a text that was seeded has its links read once somebody writes in it, at the end of that minute
    await caretAtEndOf(page, 'Notes:')
    await page.keyboard.type(' for us.')
    await expect(badges(page, 'notOnMain')).toHaveCount(2, { timeout: 120_000 })
    await page.locator('[data-side-panel-tab="design-docs.links"]').click()
    await expect(about(page)).toHaveValue('')
    await about(page).focus()
    await about(page).selectOption(r5.id)
    await expect(page.locator(`[data-document-release="${r5.id}"]`)).toContainText(en('specs.designDocs.release.hintRelease'))
    await expect(linksPanel(page).locator('[data-link-row="ok"]')).toHaveCount(2, { timeout: 60_000 })
    await expect(badges(page, 'notOnMain')).toHaveCount(0)
    await expect(about(page), 'the field keeps its place for the keyboard').toBeFocused()
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('release-links.png') })
    await page.setViewportSize({ width: 320, height: 700 })
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    await page.setViewportSize({ width: 1280, height: 800 })

    // the Design page says so, and counts release 5's own files
    await openShown(page, team, `${base}/design?view=text`, page.locator('[data-design-doc="sessions"]'))
    await expect(page.locator('[data-design-doc="sessions"] [data-design-doc-release]')).toHaveText(en('specs.designDocs.release.about', { release: 'Release 5' }))
    const coverage = page.locator('[data-code-coverage]')
    await expect(coverage.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', /^0\//, { timeout: 60_000 })
    await coverage.locator('[data-coverage-release] select').selectOption(r5.id)
    await expect(coverage.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', /^2\//)
    await expect(coverage).toContainText(`Counted on release/5 at ${five.slice(0, 7)}`)
    await expectNoSeriousViolations(page)

    // a Viewer reads which release it is, and has nothing to choose
    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, `${base}/design/sessions`, ready(viewer))
    await viewer.locator('[data-side-panel-tab="design-docs.links"]').click()
    await expect(viewer.locator('[data-document-release]')).toHaveText(en('specs.designDocs.release.about', { release: 'Release 5' }))
    await expect(about(viewer)).toHaveCount(0)
    await expect(linksPanel(viewer).locator('[data-link-row="ok"]')).toHaveCount(2)

    // ---- the branch deleted ----
    await fakeGithub.pointRef(repository.fullName, 'refs/heads/release/5', null)
    await openShown(page, team, `${base}/design/sessions`, ready(page))
    await page.locator('[data-side-panel-tab="design-docs.links"]').click()
    await page.locator('[data-link-check-again]').press('Enter')
    await expect(badges(page, 'releaseNotFound')).toHaveCount(2, { timeout: 60_000 })
    await expect(linksPanel(page)).toContainText(en('specs.designDocs.status.releaseNotFound'))
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('release-gone.png') })
    await caretAtEndOf(page, 'for us.')
    await page.keyboard.type(' Still written in.')
    await expect.poll(() => storedMarkdown(team, doc.id), { timeout: 30_000 }).toContain('Notes: for us. Still written in.')

    // ---- the kill switch ----
    await setFlag('specs.code_releases', '--deny-org', team.orgSlug)
    try {
      await expect
        .poll(async () => {
          await reloadShown(page, team, ready(page))
          await page.locator('[data-side-panel-tab="design-docs.links"]').click()
          await expect(linksPanel(page)).toBeVisible()
          return about(page).count()
        }, { message: 'the switch reaches the page', timeout: 60_000, intervals: [2_000] })
        .toBe(0)
      await openShown(page, team, `${base}/releases`, row(page, 'Release 5'))
      await expect(page.locator('[data-release-ask]')).toHaveCount(0)
    } finally {
      await setFlag('specs.code_releases', '--remove-deny-org', team.orgSlug)
    }
  })
})
