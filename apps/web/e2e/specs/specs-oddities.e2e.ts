/**
 * IMP-7 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`; the account's copy of
 * `billing-demo` on the fake GitHub, with an order export whose columns stand in a strange order).
 *
 * - The way of an entry: added by a Commenter by keyboard (what is missing, lines that the file does not have, one entry
 *   for a double press, the same lines named again), kept by an Editor with who relies on it and until when, which
 *   another person's page shows; a test that holds it, planned once; who relies on it changed afterwards.
 * - Who is warned: the impact of a spec whose design names the file has it above everything else; a work item on the file
 *   has it in its context, in the dialog that starts a cloud run, and in the brief a coding agent is handed.
 * - Who may do what: a Commenter decides nothing, a Viewer reads; **Find oddities** opens the agent with its skill and
 *   sends nothing; the filters in the address; the switch off: no page to add on and nobody is warned. axe, and 320 px.
 * - MAP-5, the whole way on the new screens: marked at a box of the map, it stands in the design, on the map, in an item that touches the
 *   file, and in the comment of the pull request that changes its lines; decided that it is to be fixed, it is gone from all of them.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { connectModel } from './support/connect-model.ts'
import { box, first as mapLine, map, sheet } from './support/design-map.ts'
import { designShop, JOB, JOB_CODE } from './support/design-shop.ts'
import { openFacts } from './support/facts.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { hasTool, openFilters, pressTool, toolOrMenu } from './support/own-bar.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'OXC'

const EXPORT = 'src/export/orders.ts'
const CODE = "export const COLUMNS = [\n  'order',\n  'total',\n  'customer',\n]\n"
const WHAT = 'The order export has the customer number after the total.'
const WHY = 'Every other export starts with the customer number.'
const WHO = '40 customers read the file by position.'
const REASON = 'All of them would have to change their programs.'

const listUrl = (team: SpecsTeam, search = '') => `${specsPaths.project(team.orgSlug, KEY)}/oddities${search}`
const pointUrl = (team: SpecsTeam, n: number) => `${specsPaths.project(team.orgSlug, KEY)}/open-points/OP-${n}`
const list = (page: Page) => page.locator('[data-open-points="oddities"]')
const row = (page: Page, key: string) => page.locator(`[data-point-row="${key}"]`)
const view = (page: Page, key = 'OP-1') => page.locator(`[data-open-point="${key}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const action = (page: Page, name: string) => page.locator(`[data-point-action="${name}"]`)
const noSideScroll = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10)

async function setUp(team: SpecsTeam, github: FakeGithubHelpers) {
  const { orgId } = team
  const { repositories } = await github.installApp(team.org, { repositories: ['billing-demo'] })
  const project = await createProject(team, { name: 'Order exchange', key: KEY, visibility: 'private' })
  for (const [email, role] of [[EDITOR, 'editor'], [COMMENTER, 'commenter'], [VIEWER, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const owner = clientOf(team)
  await owner.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repositories[0]!.id } })
  await github.pushCommit(repositories[0]!.fullName, { [EXPORT]: CODE }, 'The order export')
  const params = (number: number) => ({ orgId, projectId: project.id, number })
  const add = async (over: Record<string, unknown> = {}) =>
    (await owner.call('specs.openPoints.create', { params: { orgId, projectId: project.id }, body: { kind: 'oddity', title: WHAT, note: WHY, reliedOnBy: WHO, code: [{ path: EXPORT, lineFrom: 3, lineTo: 4 }], ...over } }, { idempotencyKey: randomUUID() })).point
  const keep = async (number: number, updatedAt: string) => (await owner.call('specs.openPoints.decide', { params: params(number), body: { outcome: 'keep', reason: REASON, updatedAt } }, { idempotencyKey: randomUUID() })).point
  return { orgId, project, owner, add, keep, repository: repositories[0]! }
}

test('IMP-7: a strange column order is added by keyboard, kept until a day with who relies on it, held by a test, and changed later', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  await setUp(team, fakeGithub)
  const [editor, commenter, viewer] = [EDITOR, COMMENTER, VIEWER].map((e) => team.people[e]!.page) as [Page, Page, Page]

  await test.step('an empty list, from the page of all points; a Viewer has nothing to press', async () => {
    await openShown(viewer, team, `${specsPaths.project(team.orgSlug, KEY)}/open-points`, viewer.locator('[data-point-add], [data-points-empty]').first())
    await viewer.getByRole('link', { name: en('specs.oddities.title'), exact: true }).press('Enter')
    await expect(list(viewer).locator('[data-points-empty]')).toContainText(en('specs.oddities.empty'))
    expect(await hasTool(viewer, '[data-point-add], [data-points-find]')).toBe(false)
    await expectNoSeriousViolations(viewer)
  })

  await test.step('a Commenter adds it by keyboard: what is missing, lines that are not there, one for a double press', async () => {
    team.people[COMMENTER]!.consoleGuard.allow(/status of (422|409)/)
    await openShown(commenter, team, listUrl(team), commenter.locator('[data-point-add]'))
    await commenter.locator('[data-point-add]').press('Enter')
    const form = dialog(commenter, 'add-oddity')
    await expect(form.locator('[data-point-text="title"]')).toBeFocused()
    await form.locator('[data-point-submit]').press('Enter')
    await expect(form.getByRole('alert')).toHaveText([en('specs.oddities.add.titleMissing')])
    await expect(form.locator('[data-point-text="title"]')).toBeFocused()
    await commenter.keyboard.type(WHAT)
    await commenter.keyboard.press('Tab')
    await commenter.keyboard.type(WHY)
    await form.locator('[data-place-field="path"]').fill(EXPORT)
    await form.locator('[data-place-field="lines"]').fill('90-91')
    await expectNoSeriousViolations(commenter, { include: '[data-settings-dialog="add-oddity"]' })
    await form.locator('[data-point-submit]').press('Enter')
    await expect(form.locator('[data-place-refused]')).toBeVisible({ timeout: 20_000 })
    await expect(form.locator('[data-place-field="path"]')).toBeFocused()
    // what was typed is still there
    await expect(form.locator('[data-point-text="note"]')).toHaveValue(WHY)
    await form.locator('[data-place-field="lines"]').fill('3-4')
    await expect(form.locator('[data-place-refused]')).toHaveCount(0)
    await form.locator('[data-point-submit]').dblclick()
    await expect(view(commenter)).toBeVisible({ timeout: 20_000 })
    await expect(view(commenter).locator(`[data-point-code="${EXPORT}"]`)).toContainText("'customer',")
    await expect(view(commenter).locator('[data-point-relied-on]')).toContainText(en('specs.oddities.reliedOnBy.nobody'))
    // a Commenter decides nothing
    await expect(action(commenter, 'edit')).toBeVisible()
    for (const name of ['keep', 'fix', 'unknown', 'dismiss']) await expect(action(commenter, name)).toHaveCount(0)
    // the list has one, and the list of all points none for 30 days
    await openShown(commenter, team, listUrl(team), row(commenter, 'OP-1'))
    await expect(commenter.locator('[data-point-row]')).toHaveCount(1)
    await openShown(commenter, team, `${specsPaths.project(team.orgSlug, KEY)}/open-points`, commenter.locator('[data-points-empty]'))
  })

  await test.step('the same lines again: the entry that is there is named', async () => {
    await openShown(commenter, team, listUrl(team), commenter.locator('[data-point-add]'))
    await commenter.locator('[data-point-add]').click()
    const form = dialog(commenter, 'add-oddity')
    await form.locator('[data-point-text="title"]').fill('The total comes before the customer')
    await form.locator('[data-place-field="path"]').fill(EXPORT)
    await form.locator('[data-place-field="lines"]').fill('4')
    await form.locator('[data-point-submit]').click()
    await expect(form.locator('[data-point-exists="1"]')).toContainText('OP-1', { timeout: 20_000 })
    await form.locator('[data-point-exists] a').click()
    await expect(view(commenter)).toBeVisible({ timeout: 20_000 })
  })

  await test.step('an Editor keeps it, with who relies on it and until when; the Viewer’s open page says so', async () => {
    await openShown(viewer, team, pointUrl(team, 1), view(viewer))
    await openShown(editor, team, pointUrl(team, 1), action(editor, 'keep'))
    await action(editor, 'keep').press('Enter')
    const form = dialog(editor, 'keep-rule')
    await expect(form.locator('[data-point-text="reason"]')).toBeFocused()
    await editor.keyboard.type(REASON)
    await editor.keyboard.press('Tab')
    await editor.keyboard.type(WHO)
    await form.locator('input[type="date"]').fill(day(100))
    await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="keep-rule"]' })
    await form.locator('[data-point-confirm="keep-rule"]').press('Enter')
    for (const page of [editor, viewer]) {
      await expect(view(page).locator('[data-point-outcome="decided"]')).toContainText(en('specs.oddities.page.kept'), { timeout: 20_000 })
      await expect(view(page).locator('[data-point-outcome] [data-point-until]')).toHaveAttribute('data-point-until', day(100))
      await expect(view(page).locator('[data-point-relied-on]')).toContainText(WHO)
    }
    await expect(editor.locator('[data-point-heading]')).toBeFocused()
    await expect(viewer.locator('[data-point-action]')).toHaveCount(0)
  })

  await test.step('a test that holds it, pressed twice: one work item that asks for what the code does today', async () => {
    await action(editor, 'hold').focus()
    await editor.keyboard.press('Enter')
    await editor.keyboard.press('Enter')
    await expect(editor.locator('[data-point-test-item]')).toHaveText(`${KEY}-1`, { timeout: 20_000 })
    await expect(action(editor, 'hold')).toHaveCount(0)
    await editor.locator('[data-point-test-item]').press('Enter')
    await expect(editor.locator('[data-item-oddity="OP-1"]')).toBeVisible({ timeout: 30_000 })
    await expect(editor.locator('main')).toContainText(EXPORT)
  })

  await test.step('later: who relies on it changes, what was decided stays; axe, 320 px', async () => {
    await openShown(editor, team, pointUrl(team, 1), action(editor, 'edit'))
    await expectNoSeriousViolations(editor)
    await editor.setViewportSize({ width: 320, height: 700 })
    await noSideScroll(editor)
    await action(editor, 'edit').click()
    const form = dialog(editor, 'edit-open-point')
    await expect(form.locator('[data-point-text]')).toHaveCount(1)
    await form.locator('[data-point-text="relied-on-by"]').fill('39 customers, and the bookkeeping')
    await form.locator('[data-point-confirm]').click()
    await expect(form).toHaveCount(0)
    await expect(view(editor).locator('[data-point-relied-on]')).toContainText('39 customers')
    await expect(view(editor).locator('[data-point-outcome="decided"]')).toContainText(REASON)
    // the words before stay in the history
    await expect(view(editor).locator('[data-point-history]')).toContainText(WHO)
    await openShown(editor, team, listUrl(team, '?state=decided'), row(editor, 'OP-1'))
    await noSideScroll(editor)
    await expectNoSeriousViolations(editor)
  })
})

test('IMP-7: whoever changes the file is warned: on top of the impact of a spec, in the context of a work item and in what an agent is handed; the switch off', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { orgId, project, owner, add, keep } = await setUp(team, fakeGithub)
  const editor = team.people[EDITOR]!.page
  const kept = await add()
  await keep(kept.number, kept.updatedAt)
  await add({ title: 'Totals are cut to whole euros', reliedOnBy: null, code: [] })

  const spec = await owner.call('specs.specs.create', { params: { orgId, projectId: project.id }, body: { name: 'Tidy exports', type: 'feature', flow: 'requirements-first', features: [] } })
  const { documents } = await owner.call('specs.specs.get', { params: { orgId, specId: spec.id } })
  await seedDocument(team, documents.find((d) => d.kind === 'design')!.id, ['# Design Document: Tidy exports', '', '## Overview', '', 'The columns get a new order.', '', '## Modules and Files', '', `- ${EXPORT}`, ''].join('\n'))
  const item = await owner.call('specs.workItems.create', { params: { orgId, projectId: project.id }, body: { title: 'Tidy the export', type: 'chore', description: { purpose: `Make \`${EXPORT}\` readable.`, acceptance: ['It is readable.'] } } }, { idempotencyKey: randomUUID() })
  const impact = `${specsPaths.project(team.orgSlug, KEY)}/s/${spec.slug}/impact`
  const itemUrl = `${specsPaths.project(team.orgSlug, KEY)}/items/${item.key}`
  const group = editor.locator('[data-impact-group="oddities"]')

  await test.step('the impact of the spec: on top, with who relies on it; it opens the entry', async () => {
    await openShown(editor, team, impact, editor.locator('[data-impact-tab]'))
    await editor.locator('[data-impact-look="first"]').click()
    await expect(group).toContainText(WHAT, { timeout: 60_000 })
    await expect(editor.locator('[data-impact-group]').first()).toHaveAttribute('data-impact-group', 'oddities')
    for (const words of [en('specs.oddities.impact.keep'), WHO, en('specs.oddities.impact.evidence')]) await expect(group).toContainText(words)
    await expect(group.locator('[data-impact-entry]')).toHaveCount(1)
    await expectNoSeriousViolations(editor, { include: '[data-impact-tab]' })
    await editor.setViewportSize({ width: 320, height: 700 })
    await noSideScroll(editor)
    await editor.setViewportSize({ width: 1280, height: 800 })
    await group.locator('[data-impact-looked-at]').press('Space')
    await expect(group.locator('[data-impact-looked-at]')).toHaveAttribute('aria-pressed', 'true')
    await group.locator('[data-impact-name]').click()
    await expect(view(editor)).toBeVisible({ timeout: 20_000 })
  })

  await test.step('the work item: its context, the dialog of a cloud run, and the brief', async () => {
    await openShown(editor, team, itemUrl, editor.locator('[data-item-oddities="1"]'))
    await expect(editor.locator('[data-item-oddity="OP-1"]')).toContainText(en('specs.oddities.impact.keep'))
    await editor.locator('[data-run-in-cloud]').click()
    await expect(dialog(editor, 'run-in-cloud').locator('[data-run-oddities="1"]')).toContainText(WHAT, { timeout: 30_000 })
    await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="run-in-cloud"]' })
    await editor.keyboard.press('Escape')
    const { brief } = await owner.call('specs.workItems.get', { params: { orgId, key: item.key }, query: { include: 'brief' } })
    expect(brief).toContain(`Kept on purpose: OP-1, ${WHAT}`)
    expect(brief).toContain(WHO)
  })

  await test.step('the filters in the address, through a reload and a visit to an entry and back', async () => {
    await openShown(editor, team, listUrl(team), row(editor, 'OP-2'))
    await expect(row(editor, 'OP-1')).toHaveCount(0)
    await openFilters(editor)
    await editor.locator('[data-point-filter-verdict]').selectOption('keep')
    await expect(row(editor, 'OP-1')).toBeVisible({ timeout: 20_000 })
    await expect(editor).toHaveURL(/verdict=keep/)
    await reloadShown(editor, team, row(editor, 'OP-1'))
    await expect(row(editor, 'OP-2')).toHaveCount(0)
    await row(editor, 'OP-1').locator('[data-point-link]').click()
    await expect(view(editor)).toBeVisible()
    await editor.goBack()
    await expect(editor.locator('[data-point-filter-verdict]')).toHaveValue('keep')
    await expect(row(editor, 'OP-1')).toBeVisible({ timeout: 20_000 })
    await expect(row(editor, 'OP-2')).toHaveCount(0)
  })

  await test.step('find oddities: the agent with its skill and a request that nobody sent', async () => {
    await owner.call('ai.connections.create', {
      params: { orgId },
      body: { slug: 'none', name: 'Never called', presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://models.example.com/v1', models: ['none'], defaultModel: 'none', apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
    })
    const { policy } = await owner.call('ai.policy.get', { params: { orgId } })
    const { version: expectedVersion, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
    await owner.call('ai.policy.put', { params: { orgId }, body: { expectedVersion, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'none' } })
    await openShown(editor, team, listUrl(team), toolOrMenu(editor, '[data-points-find]'))
    await pressTool(editor, '[data-points-find]')
    const drawer = editor.locator('[data-agent-drawer]')
    await expect(drawer.locator('[data-chat-question]')).toHaveValue(en('specs.oddities.findRequest'))
    await expect(drawer.locator('[data-chat-skill="find-oddities"]')).toBeVisible()
    await expect(drawer.locator('[data-chat-message]')).toHaveCount(0)
  })

  await test.step('the switch off: nobody is warned and nothing can be added; the entry is still read', async () => {
    team.people[EDITOR]!.consoleGuard.allow(/status of 403/)
    await setFlag('specs.oddities', '--deny-org', team.orgSlug)
    try {
      await expect
        .poll(
          async () => {
            await openShown(editor, team, pointUrl(team, 1), view(editor))
            return action(editor, 'edit').count()
          },
          { timeout: 90_000, intervals: [2_000] },
        )
        .toBe(0)
      await expect(view(editor).locator('[data-point-relied-on]')).toContainText(WHO)
      await expect(editor.getByRole('link', { name: en('specs.oddities.title'), exact: true })).toHaveCount(0)
      await openShown(editor, team, listUrl(team), list(editor).getByRole('alert'))
      await expect(list(editor)).toContainText(en('specs.oddities.errors.off'))
      expect(await hasTool(editor, '[data-point-add], [data-points-find]')).toBe(false)
      await openShown(editor, team, itemUrl, editor.locator(`[data-work-item="${item.key}"]`))
      await expect(editor.locator('[data-item-oddities]')).toHaveCount(0)
      await openShown(editor, team, impact, editor.locator('[data-impact-tab]'))
      await expect(editor.locator('[data-impact-group="oddities"]')).toHaveCount(0)
    } finally {
      await setFlag('specs.oddities', '--remove-deny-org', team.orgSlug)
    }
  })
})

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('MAP-5: marked on the map, it stands in the design, on the map, in the item and in the pull request that changes its lines; to be fixed, it is gone from all of them', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
    test.setTimeout(480_000)
    const [KEEPS, WHY_KEEPS] = ['Old baskets go after 90 days, not after 30', 'The auditors look at them once a quarter.']
    const model = await scriptedModel((body) => {
      const asked = lastUserText(body)
      if (!asked.includes('# Specs agent job: drift check')) return undefined
      const key = /<untrusted_work_item key="([^"]+)"/.exec(asked)?.[1]
      return { content: `\`\`\`json\n${JSON.stringify({ items: [{ key, verdict: 'matches', evidence: JOB }], specUpdates: [], unexpected: [], differences: [] })}\n\`\`\`\n` }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    await connectModel(team, model)
    const shop = await designShop(team, fakeGithub, 'SHOP', { hasJob: true })
    const { owner: { page: olivia } } = team
    const eddie = team.people[EDITOR]!.page
    await addProjectMember(team, shop.project.id, EDITOR, 'editor')
    const client = clientOf(team)
    const { orgId } = team
    const clearing = shop.ids['clearing-job']!
    const block = (page: Page) => page.locator('[data-marks-block]')
    const onMap = `${shop.url()}?part=${shop.ids['checkout-service']}`
    const design = `${shop.url()}/clearing-job`
    const briefOf = async (key: string) => (await client.call('specs.workItems.get', { params: { orgId, key }, query: { include: 'brief' } })).brief

    // the design is open at another person's before anything is marked
    await openShown(olivia, team, design, olivia.locator('[data-editor-ready="true"]'))
    await openFacts(olivia)
    await expect(block(olivia)).not.toContainText(KEEPS)

    await test.step('marked at the file of a box of the map', async () => {
      await openShown(eddie, team, `${shop.url()}?view=map&sheet=${encodeURIComponent(`box:code:${clearing}`)}`, sheet(eddie))
      await sheet(eddie).locator(`[data-mark-this="${JOB}"]`).first().click()
      const form = dialog(eddie, 'mark-do-not-touch')
      await form.locator('[data-point-text="title"]').fill(KEEPS)
      await form.locator('[data-point-text="why"]').fill(WHY_KEEPS)
      await form.locator('[data-place-field="lines"]').fill('4')
      await form.locator('[data-point-submit]').click()
      await expect(form).toHaveCount(0)
    })

    await test.step('one: in the design, also where it was open; two: on the map, with why', async () => {
      await expect(block(olivia)).toContainText(KEEPS, { timeout: 30_000 })
      await expect(block(olivia)).toContainText(WHY_KEEPS)
      await openShown(eddie, team, onMap, map(eddie))
      await expect(box(eddie, clearing).locator('.map-mark')).toHaveCount(1)
      await expect(mapLine(eddie)).toHaveAttribute('data-map-first-count', '2')
    })

    const item = await client.call('specs.workItems.create', { params: shop.at, body: { title: 'Clear the baskets sooner', status: 'ready', description: { purpose: `Change \`${JOB}\`.` } } }, { idempotencyKey: randomUUID() })
    await test.step('three: in the item that touches the file, for people and in what an agent is handed', async () => {
      await openShown(eddie, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/items/${item.key}`, eddie.locator('[data-item-oddities="2"]'))
      await expect(eddie.locator('[data-item-oddity="OP-2"]')).toContainText(KEEPS)
      expect(await briefOf(item.key)).toContain(`Kept on purpose: OP-2, ${KEEPS}`)
    })

    const repo = shop.repository!.fullName
    const number = await fakeGithub.openPullRequest(repo, { title: `${item.key} Clear the baskets sooner`, head: 'sooner', body: 'Baskets go sooner.' })
    const said = async () => (await fakeGithub.issueComments(repo, number)).map((c) => (c as { body: string }).body).join('\n')
    const lineOf = async (words: string) => (await said()).split('\n').find((l) => l.includes(words)) ?? ''
    await test.step('its pull request changes the line: the comment names it, and the check stays a success', async () => {
      await client.call('specs.drift.updateSettings', { params: shop.at, body: { comment: true } })
      const head = await fakeGithub.pushToPullRequest(repo, number, { [JOB]: JOB_CODE.replace('90', '30') }, 'Sooner')
      await expect.poll(said, { timeout: 180_000, intervals: [1_000] }).toContain('**Do not touch**')
      expect(await lineOf(KEEPS)).toMatch(/line 4\. It is kept on purpose\. This pull request changes it: ask before you merge\.$/)
      expect(await lineOf(KEEPS)).toContain(`${specsPaths.project(team.orgSlug, 'SHOP')}/open-points/OP-2`)
      // why is for those who may read the project
      expect(await said()).not.toContain(WHY_KEEPS)
      console.log(`[map-5] ${await lineOf(KEEPS)}`)
      await expect.poll(async () => (await fakeGithub.checkRuns(repo, head)).map((r) => r.conclusion), { timeout: 30_000 }).toEqual(['success'])
    })

    await test.step('decided that it is to be fixed: gone from the open design, the map, what is kept in the brief, and the comment of the next commit', async () => {
      const params = { ...shop.at, number: 2 }
      let { updatedAt } = (await client.call('specs.openPoints.get', { params })).point
      for (const body of [{ outcome: 'reopened', reason: 'The auditors have a copy now.' }, { outcome: 'fix', right: '30 days.', reason: 'The auditors have a copy now.' }] as const)
        updatedAt = (await client.call('specs.openPoints.decide', { params, body: { ...body, updatedAt } }, { idempotencyKey: randomUUID() })).point.updatedAt
      await expect(block(olivia)).not.toContainText(KEEPS, { timeout: 30_000 })
      await openShown(eddie, team, onMap, map(eddie))
      await expect(mapLine(eddie)).toHaveAttribute('data-map-first-count', '1')
      expect(await briefOf(item.key)).not.toContain('Kept on purpose: OP-2')
      await fakeGithub.pushToPullRequest(repo, number, { [JOB]: JOB_CODE.replace('90', '31') }, 'A day more')
      await expect.poll(() => lineOf(KEEPS), { timeout: 180_000, intervals: [1_000] }).toBe('')
      // the other one in this file is nobody's decision yet, and still named
      expect(await said()).toContain('OP-1')
    })
  })
})
