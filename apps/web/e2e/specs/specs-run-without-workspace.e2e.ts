/**
 * QAL-1 (#1954): **Run in cloud** and **Build the next one** for somebody who has no workspace and never heard of one. The first test needs
 * runner containers and a scripted model: one press makes the workspace, its page asks about the repository, and the run starts by itself.
 * For the others the platform's answers about workspaces and runs are given by the test: what happens when something is in the way, before
 * and after the workspace was made, and what the dialog looks like. The last test is of an organisation without an AI provider: the dialog
 * says so before anything is made, and the owner connects one there.
 */
import type { Page, Request, Route } from '@playwright/test'
import type { CloudRunOptions, Workspace } from '@nexgile/platform-client'
import { autoModeVerdict, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { deleteWorkspaces, shareModels } from '../support/workspace.ts'
import { answerCloudRuns, cloudRunAnswer } from './support/cloud-run-answers.ts'
import { connectModel } from './support/connect-model.ts'
import { stepOf } from './support/run-thread.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const [BOX, NEW] = ['01a2bb6e-0000-7000-8000-00000000aa01', '01a2bb6e-0000-7000-8000-00000000aa02']
const [SHOP, SITE] = ['01a2bb6e-0000-7000-8000-00000000bb01', '01a2bb6e-0000-7000-8000-00000000bb02']

const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="run-in-cloud"]')
const field = (page: Page, name: string) => dialog(page).locator(`[data-run-field="${name}"]`)
const start = (page: Page) => dialog(page).locator('[data-run-start]')
const newWorkspace = (page: Page) => dialog(page).locator('[data-run-new-workspace]')
const more = (page: Page) => dialog(page).locator('[data-run-more]')
const problem = (page: Page) => dialog(page).locator('[data-run-problem]')
const button = (page: Page) => page.locator('[data-run-in-cloud]').first()

const model = (page: Page) => dialog(page).locator('[data-run-model]')

async function shop(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  const client = clientOf(team)
  const item = await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Keep the basket for sixty days', status: 'ready', description: { acceptance: ['A basket of last month is kept.'] } } })
  return { team, client, project, item, path: specsPaths.item(team.orgSlug, 'SHOP', item.key) }
}

test('no workspace yet: one press makes one, the repository is confirmed once, and the run starts by itself', async ({ browser, page, specsTeam, fakeGithub, scriptedModel }, testInfo) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(480_000)
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (askedBy(body) !== 'thread') return { content: 'NO_REPLY' }
    if (stepOf(body) > 0) return { content: 'Reported.' }
    return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: 'The basket is kept for sixty days already.', did: 'Read the code.' } }] }
  }, { reply: 'OK.' })
  const team = await specsTeam(browser, [])
  try {
    // a limit in dollars is only asked for where the model has a price
    await shareModels(team.org, model, { [model.model]: { inputPrice: 1, outputPrice: 2 } }, model.model)
    const { repositories: [repo] } = await fakeGithub.installApp(team.org, { repositories: ['hello-world'] })
    const { client, project, item, path } = await shop(team)
    const at = { orgId: team.orgId, key: item.key }
    await client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repo!.id } })

    // From the list: the person reads which item is next, sets a limit and presses the one button
    const next = page.locator('button[data-next-item]')
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/items`, next)
    await next.click()
    await expect(newWorkspace(page)).toHaveText(en('specs.plan.build.newWorkspace'))
    await expect(dialog(page)).toContainText(repo!.fullName)
    await field(page, 'budget').fill('2.5')
    await expectNoSeriousViolations(page)
    await testInfo.attach('dialog.png', { body: await page.screenshot(), contentType: 'image/png' })
    await start(page).click()

    // The page of the workspace: it gets ready, and its owner sees what the repository brings along
    await expect(page).toHaveURL(/\/agents\/w\//, { timeout: 30_000 })
    const trust = page.locator('[data-trust]').getByRole('button', { name: en('cloud.trust.trust') })
    await expect(trust).toBeVisible({ timeout: 180_000 })
    expect((await client.call('specs.cloudRuns.list', { params: at, query: { limit: 20 } })).runs, 'nothing runs before the repository is trusted').toHaveLength(0)
    await testInfo.attach('trust.png', { body: await page.screenshot(), contentType: 'image/png' })
    await trust.click()

    // Back at the item by itself, and nobody presses anything again
    await expect(page).toHaveURL((url) => url.pathname === path && url.search === '', { timeout: 60_000 })
    await expect(page.locator('section.run-box')).toBeVisible({ timeout: 60_000 })
    await expect(dialog(page)).toHaveCount(0)
    await testInfo.attach('started.png', { body: await page.screenshot(), contentType: 'image/png' })
    const [run, ...others] = (await client.call('specs.cloudRuns.list', { params: at, query: { limit: 20 } })).runs
    expect(others).toEqual([])
    expect(run).toMatchObject({ budgetUsd: 2.5, mode: 'code', repository: repo!.fullName, workspaceName: 'hello-world' })
    expect((await client.call('workspaces.list', { params: { orgId: team.orgId }, query: {} })).items).toHaveLength(1)
    await expectNoSeriousViolations(page)

    // Loaded again, or opened with the same address, it starts nothing
    await reloadShown(page, team, page.locator('section.run-box'))
    await openShown(page, team, `${path}?runInCloud=1&workspace=${run!.workspaceId}`, page.locator('section.run-box'))
    await expect(page).toHaveURL((url) => url.search === '')
    // The item goes on without its person: the workspace is there now, and the next time nothing asks
    await expect.poll(async () => (await client.call('specs.cloudRuns.list', { params: at, query: { limit: 20 } })).runs[0]!.status, { timeout: 180_000, intervals: [3000] }).toBe('finished')
    expect((await client.call('specs.cloudRuns.list', { params: at, query: { limit: 20 } })).runs).toHaveLength(1)
  } finally {
    await page.close()
    await deleteWorkspaces(team.org)
  }
})

interface Answers {
  options: CloudRunOptions
  /** What was asked for, in order. */
  workspaces: { key: string | undefined; body: Record<string, unknown> }[]
  runs: Record<string, unknown>[]
  /** The item has no run yet. */
  forget(): void
  /** Refuses the next workspace or the next run. */
  refuse: { workspace?: Refusal; run?: Refusal }
}
interface Refusal { status: number; code: string; message: string; details?: unknown }

/** Somebody without a workspace; one that is made is theirs. */
async function answers(page: Page, all: Awaited<ReturnType<typeof shop>>): Promise<Answers> {
  const list = await answerCloudRuns(page, [])
  const said: Answers = {
    options: {
      workspaces: [], defaultWorkspaceId: null, repositories: [{ id: SHOP, fullName: 'acme-dev/shop', defaultBranch: 'main' }], defaultRepositoryId: null,
      defaultBudgetUsd: 5, maxBudgetUsd: 250, openPullRequestDefault: true, waitsForOpen: [], activeRunId: null,
    },
    workspaces: [], runs: [], refuse: {},
    forget() { [said.runs, list.runs] = [[], []] },
  }
  all.team.owner.consoleGuard.allow(/\/cloud-runs$|\/workspaces$|\/workspaces\/01a2bb6e-/)
  const refuse = (route: Route, which: 'workspace' | 'run') => {
    const { status, ...error } = said.refuse[which]!
    delete said.refuse[which]
    return route.fulfill({ status, json: { error: { ...error, requestId: 'req_e2e_refused' } } })
  }
  const now = new Date().toISOString()
  const workspace: Workspace = {
    id: NEW, name: 'shop', kind: 'interactive', state: 'provisioning', stateReason: null, desiredState: 'running', stateChangedAt: now, resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC',
    owner: { userId: all.team.owner.userId, displayName: null, left: false }, repositories: [], lastActiveAt: null, createdAt: now, myAccess: 'owner',
  }
  const sent = (request: Request) => request.postDataJSON() as Record<string, unknown>
  await page.route(/\/work-items\/[^/]+\/cloud-run-options(\?|$)/, (route) => route.fulfill({ json: said.options }))
  await page.route(/\/orgs\/[^/]+\/workspaces$/, (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    said.workspaces.push({ key: route.request().headers()['idempotency-key'], body: sent(route.request()) })
    if (said.refuse.workspace) return refuse(route, 'workspace')
    said.options = { ...said.options, workspaces: [...said.options.workspaces, { id: NEW, name: 'shop', state: 'running', repositories: said.workspaces.at(-1)!.body.repositoryIds as string[] }], defaultWorkspaceId: NEW }
    return route.fulfill({ status: 201, json: { workspace } })
  })
  await page.route(/\/work-items\/[^/]+\/cloud-runs$/, (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    said.runs.push(sent(route.request()))
    if (said.refuse.run) return refuse(route, 'run')
    const run = cloudRunAnswer({ orgSlug: all.team.orgSlug, projectId: all.project.id, itemKey: all.item.key, userId: all.team.owner.userId }, { workspaceId: NEW })
    list.runs = [run]
    return route.fulfill({ status: 202, json: { run } })
  })
  return said
}

/** Presses the button, and answers with where the page of the new workspace goes on to. */
async function madeOne(page: Page): Promise<string> {
  await start(page).click()
  await expect(page).toHaveURL((url) => url.pathname.endsWith(`/agents/w/${NEW}`) && url.searchParams.has('returnTo'))
  // It is made up, so its page does not find it. Whoever leaves before that ends the network of WebKit on Linux, with the cookies (a fault of its libsoup)
  await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible({ timeout: 30_000 })
  return new URL(page.url()).searchParams.get('returnTo')!
}

test('what was chosen comes through the page of the workspace, and starts once', async ({ browser, page, specsTeam }) => {
  const all = await shop(await specsTeam(browser, []))
  await connectModel(all.team)
  const said = await answers(page, all)
  said.options.repositories = [...said.options.repositories, { id: SITE, fullName: 'acme-dev/site', defaultBranch: 'trunk' }]
  await openShown(page, all.team, all.path, button(page))
  await button(page).click()
  await field(page, 'repository').selectOption(SITE)
  await field(page, 'budget').fill('0')
  await start(page).click()
  // A limit that is none is said before anything is made
  await expect(field(page, 'budget')).toHaveAttribute('aria-invalid', 'true')
  expect(said.workspaces).toEqual([])
  await field(page, 'budget').fill('7,5')
  await more(page).locator('summary').click()
  await field(page, 'baseBranch').fill('release/2')
  await field(page, 'openPullRequest').uncheck()
  await expect(dialog(page)).toContainText(en('specs.cloudRun.simple.noPullRequest'))

  // The answer is lost once: the same press again asks for the same workspace
  said.refuse.workspace = { status: 500, code: 'internal', message: 'Internal.' }
  await start(page).click()
  await expect(problem(page)).toBeVisible()
  await expect(start(page)).toBeEnabled()
  const back = await madeOne(page)
  expect(said.workspaces.map((one) => one.body)).toEqual([0, 1].map(() => expect.objectContaining({ name: 'site', repositoryIds: [SITE], resourceClass: 'small' })))
  expect(said.workspaces[0]!.key).toBeTruthy()
  expect(said.workspaces[1]!.key).toBe(said.workspaces[0]!.key)
  expect(said.runs).toEqual([])
  expect(back).toBe(`${all.path}?runInCloud=1&workspace=${NEW}`)

  await openShown(page, all.team, back, page.locator('section.run-box'))
  expect(said.runs).toEqual([{ workspaceId: NEW, repositoryId: SITE, baseBranch: 'release/2', budgetUsd: 7.5, mode: 'code', openPullRequest: false }])
  await expect(dialog(page)).toHaveCount(0)
  await expect(page).toHaveURL((url) => url.search === '')
  // The same address once more, and somebody else's: the dialog alone, on that workspace
  await openShown(page, all.team, back, dialog(page))
  await expect(start(page)).toBeEnabled()
  await expect(field(page, 'workspace')).toHaveValue(NEW)
  await expect(newWorkspace(page)).toHaveCount(0)
  expect(said.runs).toHaveLength(1)
})

test('something is in the way after the workspace was made: it is said, and nothing starts over the head of the person', async ({ browser, page, specsTeam }) => {
  test.setTimeout(120_000)
  const all = await shop(await specsTeam(browser, []))
  await connectModel(all.team)
  const said = await answers(page, all)
  const empty = said.options
  const again = async () => {
    said.options = empty
    said.forget()
    await openShown(page, all.team, all.path, button(page))
    await button(page).click()
    await expect(newWorkspace(page)).toBeVisible()
    return madeOne(page)
  }

  // An item that it waits for came up meanwhile
  let back = await again()
  said.options = { ...said.options, waitsForOpen: [{ key: 'SHOP-9', title: 'Table for baskets', status: 'ready' }] }
  await openShown(page, all.team, back, dialog(page).locator('[data-run-waits-for]'))
  await expect(start(page)).toHaveText(en('specs.cloudRun.dialog.startAnyway'))
  expect(said.runs).toEqual([])
  await start(page).click()
  await expect(dialog(page)).toHaveCount(0)
  expect(said.runs).toEqual([expect.objectContaining({ workspaceId: NEW, force: true })])

  // The workspace is gone: the same offer as at first
  back = await again()
  said.options = empty
  await openShown(page, all.team, back, newWorkspace(page))
  await expect(start(page)).toBeEnabled()
  expect(said.runs).toEqual([])

  // Somebody else has the item by now
  back = await again()
  said.refuse.run = { status: 409, code: 'assigned_to_other', message: 'Assigned.', details: { assigneeName: 'Eddie Editor' } }
  await openShown(page, all.team, back, problem(page))
  await expect(problem(page)).toHaveText(en('specs.cloudRun.errors.assignedToOther', { name: 'Eddie Editor' }))
  await dialog(page).locator('[data-run-take-over]').click()
  await expect(dialog(page)).toHaveCount(0)
  expect(said.runs.map((body) => body.takeOver)).toEqual([undefined, true])

  // A run of the item is going already
  back = await again()
  said.options = { ...said.options, activeRunId: '01a2bb6e-0000-7000-8000-00000000cc01' }
  await openShown(page, all.team, back, dialog(page).locator('[data-run-active]'))
  expect(said.runs).toEqual([])

  // The reading of the choices fails first
  back = await again()
  let isDown = true
  await page.route(/\/cloud-run-options(\?|$)/, (route) => (isDown ? route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Unavailable.', requestId: 'req_e2e_503' } } }) : route.fallback()))
  all.team.owner.consoleGuard.allow(/\/cloud-run-options/)
  const retry = dialog(page).getByRole('button', { name: en('common.retry') })
  await openShown(page, all.team, back, retry)
  isDown = false
  await retry.click()
  await expect(dialog(page)).toHaveCount(0)
  expect(said.runs).toHaveLength(1)
})

test('refusals: a workspace that may not be made, and a branch that is not there, which opens what is folded away', async ({ browser, page, specsTeam }) => {
  const all = await shop(await specsTeam(browser, []))
  await connectModel(all.team)
  const said = await answers(page, all)
  await openShown(page, all.team, all.path, button(page))
  await button(page).click()
  said.refuse.workspace = { status: 403, code: 'quota_exceeded', message: 'Quota.', details: { limitKey: 'workspaces', limit: 3 } }
  await start(page).click()
  await expect(problem(page)).toBeVisible()
  await expect(problem(page)).not.toContainText('Quota.')
  await expect(more(page)).not.toHaveAttribute('open')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(button(page)).toBeFocused()

  // Somebody who has one: nothing is said about workspaces at first, and another one can still be asked for
  said.options = { ...said.options, workspaces: [{ id: BOX, name: 'Shop box', state: 'stopped', repositories: [SHOP] }], defaultWorkspaceId: BOX }
  await button(page).click()
  await expect(start(page)).toBeEnabled()
  await expect(newWorkspace(page)).toHaveCount(0)
  await expect(field(page, 'workspace')).toHaveValue(BOX)
  await expect(field(page, 'workspace')).toBeHidden()
  said.refuse.run = { status: 400, code: 'validation_failed', message: 'Invalid.', details: [{ path: 'body.baseBranch', message: 'Invalid' }] }
  await start(page).click()
  await expect(problem(page)).toHaveText(en('specs.cloudRun.errors.branchInvalid'))
  await expect(field(page, 'baseBranch')).toBeVisible()
  await field(page, 'baseBranch').fill('main')
  await expect(problem(page)).toHaveCount(0)
  await field(page, 'workspace').selectOption({ label: en('specs.plan.build.aNewWorkspace') })
  await expect(newWorkspace(page)).toBeVisible()
  await expect(dialog(page).locator('[data-run-create-workspace]')).toBeVisible()
  expect(await madeOne(page)).toContain(`workspace=${NEW}`)
})

test('the keyboard alone, a thumb, 1440 to 320 pixels, light and dark; axe finds nothing serious', async ({ browser, page, specsTeam }, testInfo) => {
  test.setTimeout(180_000)
  const all = await shop(await specsTeam(browser, []))
  await connectModel(all.team)
  const said = await answers(page, all)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const [width, height] of [[1440, 900], [390, 844], [320, 700]] as const) {
      const where = `${scheme}, ${width} px`
      await page.setViewportSize({ width, height })
      await openShown(page, all.team, `${all.path}?runInCloud=1`, newWorkspace(page))
      for (const isOpen of [false, true]) {
        if (isOpen) await more(page).locator('summary').click()
        expect(await dialog(page).evaluate((box) => box.scrollWidth - box.clientWidth), where).toBeLessThanOrEqual(0)
        await expectNoSeriousViolations(page)
        await page.screenshot({ path: testInfo.outputPath(`${scheme}-${width}${isOpen ? '-more' : ''}.png`) })
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, all.team, all.path, button(page))
  await button(page).focus()
  await page.keyboard.press('Enter')
  await expect(start(page)).toBeEnabled()
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBe(true)
  // Enter in the field of the limit sends the form
  await field(page, 'budget').press('Enter')
  await expect(page).toHaveURL(new RegExp(`/agents/w/${NEW}`))
  expect(said.workspaces).toHaveLength(1)

  const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const thumb = await phone.newPage()
  await answers(thumb, all)
  await openShown(thumb, all.team, `${all.path}?runInCloud=1`, newWorkspace(thumb))
  await more(thumb).locator('summary').tap()
  await expect(field(thumb, 'baseBranch')).toBeVisible()
  const heights = await dialog(thumb).locator('select, summary, label:has(input), button').evaluateAll((parts) => parts.filter((e) => e.checkVisibility()).map((e) => [e.textContent!.slice(0, 30), Math.round(e.getBoundingClientRect().height)] as const))
  expect(heights.length).toBeGreaterThan(5)
  expect(heights.filter(([, height]) => height < 40)).toEqual([])
  await phone.close()
})

test('no AI provider is connected: it is said before anything is made, and connected right there', async ({ browser, page, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const EDITOR = 'editor@acme.test'
  const answering = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const all = await shop(await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }]))
  await addProjectMember(all.team, all.project.id, EDITOR, 'editor')
  const said = await answers(page, all)
  const form = page.locator('[data-settings-dialog="add-ai-connection"]')
  const of = (name: string) => form.locator(`[data-ai-field="${name}"]`)

  await test.step('an Editor reads who can connect one, and nothing can be started that would fail', async () => {
    const editor = all.team.people[EDITOR]!
    const theirs = await answers(editor.page, all)
    editor.consoleGuard.allow(/\/cloud-runs$|\/workspaces$/)
    await openShown(editor.page, all.team, all.path, button(editor.page))
    await button(editor.page).click()
    await expect(model(editor.page)).toContainText(en('cloud.start.noModel.title'))
    await expect(model(editor.page).locator('[data-ai-connect]')).toHaveCount(0)
    await expect(start(editor.page)).toBeDisabled()
    await field(editor.page, 'budget').press('Enter')
    await expectNoSeriousViolations(editor.page)
    expect(theirs.workspaces).toHaveLength(0)
  })

  await test.step('the owner: a workspace that is there may have its own key, so it is only said', async () => {
    const none = said.options
    said.options = { ...none, workspaces: [{ id: BOX, name: 'mine', state: 'running', repositories: [SHOP] }], defaultWorkspaceId: BOX }
    await openShown(page, all.team, all.path, button(page))
    await button(page).click()
    await expect(model(page)).toContainText(en('specs.agent.missing.none'))
    await expect(model(page)).toContainText(en('specs.cloudRun.dialog.ownKey'))
    await expect(start(page)).toBeEnabled()
    said.options = none
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
  })

  await test.step('without a workspace the button waits; on a phone all of it fits', async () => {
    await button(page).click()
    await expect(newWorkspace(page)).toBeVisible()
    await expect(model(page).locator('[data-ai-connect]')).toBeVisible()
    await expect(model(page)).not.toContainText(en('specs.cloudRun.dialog.ownKey'))
    await expect(start(page)).toBeDisabled()
    await field(page, 'budget').press('Enter')
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      expect(await dialog(page).evaluate((box) => box.scrollWidth - box.clientWidth), `${width} px`).toBeLessThanOrEqual(0)
      await expectNoSeriousViolations(page)
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    expect(said.workspaces).toHaveLength(0)
  })

  await test.step('the form closed again leaves the dialog as it was', async () => {
    await field(page, 'budget').fill('12')
    await model(page).locator('[data-ai-connect]').click()
    await expect(of('preset')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)
    await expect(model(page).locator('[data-ai-connect]')).toBeFocused()
    await expect(field(page, 'budget')).toHaveValue('12')
  })

  await test.step('connected: the button works, with what was chosen before', async () => {
    await model(page).locator('[data-ai-connect]').click()
    await of('preset').selectOption('custom')
    await of('apiKey').fill('e2e-fake-model-key')
    await of('baseUrl').fill(answering.baseUrl)
    await of('models').fill(answering.model)
    await of('models').press('Tab')
    await form.locator('[data-ai-connection-save]').click()
    await expect(model(page)).toHaveAttribute('data-run-model', 'connected', { timeout: 30_000 })
    await expect(start(page)).toBeEnabled()
    expect(said.workspaces).toHaveLength(0)
    await start(page).click()
    await expect(page).toHaveURL(new RegExp(`/agents/w/${NEW}`))
    expect(said.workspaces).toHaveLength(1)
  })

  await test.step('and nobody is told again', async () => {
    said.forget()
    await openShown(page, all.team, `${all.path}?runInCloud=1`, field(page, 'budget'))
    await expect(start(page)).toBeEnabled()
    await expect(model(page)).toHaveCount(0)
  })
})
