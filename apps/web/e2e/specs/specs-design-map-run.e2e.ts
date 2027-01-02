/**
 * DGN-1 (#2256): the map of the system that a long recovery run draws, with `specs.full_depth` on for the team's organisation (without it
 * `specs-design-map.e2e.ts` and `specs-recovery-run.e2e.ts` walk the pages as they were).
 *
 * - What an agent concluded says so on the map, in the list, in the legend and on its page, with the lines that it was read from. A viewer reads it,
 *   a commenter's **Confirm it** waits as a suggestion, an editor's is an edit that leaves the rest of the block alone. Below a name stands
 *   what the code calls the part. axe, 320 px, and the switch turned off again.
 * - The plan of a run says how many parts it found and which file does not read, before anybody starts it.
 * - **The run** (with runner containers): from the approval of its tree to the finished map nobody presses anything; the map says that a run made it; what the agent
 *   added stands there as concluded, and what it could not prove does not.
 *
 * What is found, how it is compared with a map that is there, rights and failures are tested in platform-api (`draw-map.integration.ts`).
 */
import type { Page } from '@playwright/test'
import { SMALL_SHOP, SMALL_SHOP_PARTS } from '../../../platform-api/src/specs/design-map/__tests__/small-shop.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { shareConnection } from './support/chat-turns.ts'
import { EDDIE, TEAM, VICTOR } from './support/connections-shop.ts'
import { drawn, expectSound, legend, list, map, named, sheet, states } from './support/design-map.ts'
import { pageTurn } from './support/design-page-agent.ts'
import { designs } from './support/design-shop.ts'
import { storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, expect, isInDepth, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { approveTree, branchTurn, treeTurn } from './support/tree-agent.ts'

const m = (key: string, values?: Record<string, string | number>) => en(`specs.designMap.${key}`, values)
const MIA = 'member@acme.test'
const FEATURE = 'Order a basket'
const block = (...lines: string[]) => ['```component', ...lines, '```'].join('\n')
const said = (page: Page) => page.locator('[data-map-said]')
const confirm = (page: Page) => sheet(page).locator('[data-box-confirm]')
const lineOf = (page: Page, name: string) => list(page).locator('[data-map-row]').filter({ hasText: name }).first()

async function withFullDepth(team: SpecsTeam): Promise<SpecsTeam> {
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  return team
}

test('DGN-1: what an agent concluded says so until somebody confirms it; what the code calls a part stands below its name; the switch', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await withFullDepth(await specsTeam(browser, [...TEAM, { email: MIA, orgRole: 'editor' }]))
  const shop = await designs(team, [{
    title: 'System overview',
    name: 'system-overview',
    scope: 'overview',
    text: [
      block('name: OrderingApi', 'title: Ordering', 'kind: service', 'responsibility: Takes an order', 'depends_on:', '  - ParcelCarrier: labels', '  - NightlyTotals'),
      block('name: ParcelCarrier', 'title: Parcel carrier', 'kind: outside', 'responsibility: Prints labels', 'concluded_from: src/labels.ts:12'),
      block('name: NightlyTotals', 'title: Nightly totals', 'kind: job', 'responsibility: Adds up the day', 'owner: Finance', 'concluded_from:', '  - db/nightly.sql:3', '  - db/schema.sql:40'),
    ].join('\n\n'),
  }])
  for (const [who, role] of [[EDDIE, 'editor'], [MIA, 'commenter'], [VICTOR, 'viewer']] as const) await addProjectMember(team, shop.project.id, who, role)
  await page.setViewportSize({ width: 1440, height: 900 })

  await test.step('on the map, in the list and in the legend', async () => {
    await openShown(page, team, shop.url(), map(page).locator('.map-called'))
    expect((await drawn(page)).boxes.map((b) => [b.name, b.called]).toSorted()).toEqual([['Nightly totals', undefined], ['Ordering', 'OrderingApi'], ['Parcel carrier', undefined]])
    expect(await states(page)).toEqual({ Ordering: m('state.notChecked'), 'Parcel carrier': m('state.concluded'), 'Nightly totals': m('state.concluded') })
    expect((await legend(page))[m('state.concluded')]).toBe(m('legend.concluded'))
    await expect(named(page, 'Nightly totals')).toHaveAttribute('data-state', 'concluded')
    // people drew this one
    await expect(page.locator('[data-map-made], [data-map-may-miss]')).toHaveCount(0)
    await expectSound(page)
    await expectNoSeriousViolations(page)
  })

  await test.step('a viewer reads the lines and has no button; the route refuses them', async () => {
    const viewer = team.people[VICTOR]!.page
    await openShown(viewer, team, shop.url(), map(viewer))
    await named(viewer, 'Nightly totals').click()
    await expect(sheet(viewer).locator('[data-box-concluded="2"]')).toContainText(m('box.concluded'))
    await expect(sheet(viewer).locator('[data-box-concluded-from]')).toHaveText(['db/nightly.sql:3', 'db/schema.sql:40'])
    await expect(confirm(viewer)).toHaveCount(0)
    const id = (await named(viewer, 'Nightly totals').getAttribute('data-map-box'))!
    await expect(clientOf(team, viewer).call('specs.designMap.change', { params: shop.at, body: { what: 'confirm', box: id } })).rejects.toMatchObject({ status: 403 })
  })

  await test.step('a commenter: it waits, the map stays, and a second press says that it waits', async () => {
    const commenter = team.people[MIA]!.page
    team.people[MIA]!.consoleGuard.allow(/status of 409/)
    await commenter.setViewportSize({ width: 1440, height: 900 })
    await openShown(commenter, team, shop.url(), map(commenter))
    await named(commenter, 'Parcel carrier').click()
    await confirm(commenter).dblclick()
    await expect(said(commenter)).toHaveAttribute('data-map-said', 'suggested')
    expect(await storedMarkdown(team, shop.ids['system-overview']!)).toContain('concluded_from: src/labels.ts:12')
    await expect(sheet(commenter).locator('[data-box-concluded]')).toBeVisible()
    await confirm(commenter).click()
    await expect(sheet(commenter).locator('[data-box-confirm-refused]')).toHaveText(m('box.confirmWaits'))
  })

  await test.step('an editor, with the keys alone: it is in the text, and nothing else of the block changed', async () => {
    const editor = team.people[EDDIE]!.page
    await editor.setViewportSize({ width: 1440, height: 900 })
    await openShown(editor, team, shop.url(), map(editor))
    await named(editor, 'Nightly totals').focus()
    await editor.keyboard.press('Enter')
    await expect(sheet(editor).locator('[data-box-concluded]')).toBeVisible()
    await expectNoSeriousViolations(editor)
    await confirm(editor).focus()
    await editor.keyboard.press('Enter')
    await expect(said(editor)).toHaveAttribute('data-map-said', 'changed')
    await expect(sheet(editor).locator('[data-box-concluded]')).toHaveCount(0)
    expect((await states(editor))['Nightly totals']).toBe(m('state.notChecked'))
    const text = await storedMarkdown(team, shop.ids['system-overview']!)
    expect(text).toContain(block('name: NightlyTotals', 'title: Nightly totals', 'kind: job', 'responsibility: Adds up the day', 'owner: Finance'))
    expect(text).toContain('concluded_from: src/labels.ts:12')
  })

  await test.step('at 320 px the list has all of it, and nothing goes sideways', async () => {
    await page.setViewportSize({ width: 320, height: 800 })
    await openShown(page, team, shop.url(), list(page))
    await expect(lineOf(page, 'OrderingApi').locator('.map-row-called')).toHaveText('OrderingApi')
    await expect(lineOf(page, 'Prints labels').locator('.map-row-state')).toHaveText(m('state.concluded'))
    await lineOf(page, 'Prints labels').click()
    await expect(sheet(page).locator('[data-box-concluded]')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(), map(page))
  })

  await test.step('with the switch off the names of the code are gone again, and what nobody confirmed still says so', async () => {
    await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
    // a page that opens before the service has read the switch again asks for what it is refused a moment later
    await expect.poll(() => isInDepth(team), { timeout: 60_000 }).toBe(false)
    await reloadShown(page, team, map(page))
    await expect(map(page).locator('.map-called')).toHaveCount(0)
    expect((await states(page))['Parcel carrier']).toBe(m('state.concluded'))
  })
})

/** The shop with a file that does not read, two things that no build file shows, and a project with its people. */
async function shopToRead(team: SpecsTeam, fakeGithub: Parameters<Parameters<typeof test>[2]>[0]['fakeGithub'], key: string) {
  const shop = await designs(team, [], { key, name: 'Summit' })
  const [repository] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
  await fakeGithub.pushCommit(repository!.fullName, {
    ...SMALL_SHOP,
    'services/returns/package.json': '{ "name": "returns", ',
    'services/shipping/src/labels.ts': "export const label = (to: string) => fetch('https://api.carrier.test/labels', { method: 'POST', body: to })\n",
    'db/nightly.sql': "select cron.schedule('nightly-totals', '0 2 * * *', 'call add_up_the_day()');\n",
  }, 'The shop')
  await clientOf(team).call('specs.repositories.connect', { params: shop.at, body: { gitRepositoryId: repository!.id } })
  return { ...shop, repository: repository!.fullName, home: `${specsPaths.project(team.orgSlug, key)}/recovery` }
}
const runMap = (page: Page, state?: string) => page.locator(`[data-recovery-map${state ? `="${state}"` : ''}]`)

test('DGN-1: the plan of a run says how many parts it found and which file does not read; without the switch nothing of it', async ({ page, browser, specsTeam, fakeGithub, scriptedModel }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  const { at, home, project } = await shopToRead(team, fakeGithub, 'SUM')
  const client = clientOf(team)
  // a run in full depth reads the product before it has a tree, which nobody answers here
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const plan = async (state: 'planned' | 'reading') => {
    const { id } = await client.call('specs.recovery.create', { params: at, body: { filesPerArea: 20 } })
    await openShown(page, team, `${home}?run=${id}`, page.locator(`[data-recovery-run="${id}"]`))
    try {
      await expect(page.locator(`[data-recovery-run="${id}"][data-recovery-run-state="${state}"]`)).toBeVisible({ timeout: 30_000 })
    } catch (error) {
      await client.call('specs.recovery.stop', { params: { ...at, runId: id } })
      throw error
    }
    return id
  }
  const off = await plan('planned')
  await expect(runMap(page)).toHaveCount(0)
  await client.call('specs.recovery.stop', { params: { ...at, runId: off } })

  await withFullDepth(team)
  // the switch takes a moment to come through
  await expect(async () => void (await plan('reading'))).toPass({ timeout: 120_000 })
  await expect(runMap(page, 'found')).toBeVisible()
  await expect(runMap(page)).toContainText(en('specs.recovery.map.found_other', { count: SMALL_SHOP_PARTS.length }))
  await expect(runMap(page).locator('[data-recovery-map-line="broken"]')).toContainText('services/returns/package.json')
  await expectNoSeriousViolations(page, { include: 'main' })
  // nothing is written before somebody starts it
  for (const kind of ['system_design', 'feature'] as const) expect((await client.call('specs.projectDocs.list', { params: at, query: { kind } })).items).toEqual([])
  const viewer = team.people[VICTOR]!.page
  await openShown(viewer, team, `${specsPaths.project(team.orgSlug, project.key)}/design`, viewer.locator('[data-map-empty]'))
})

test.describe('A run, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('DGN-1: from the approval to the finished map nobody presses anything, and a second run changes nothing', async ({ page, browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    // the answers start in the workspace of the agent, which starts its container first
    test.setTimeout(600_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const team = await withFullDepth(await specsTeam(browser, TEAM))
    let repository = ''
    const asked: string[] = []
    const model = await scriptedModel((body) => {
      const text = JSON.stringify(body?.messages ?? [])
      if (text.includes('This answer completes the map of the system')) {
        asked.push('map')
        const parts = [
          { name: 'Parcel carrier', kind: 'outside', line: 'Prints labels', uses: [], usedBy: [{ part: 'Shipping', what: 'labels' }], seen: [{ file: `${repository}//services/shipping/src/labels.ts`, line: 1, text: 'https://api.carrier.test/labels' }] },
          { name: 'Nightly totals', kind: 'job', line: 'Adds up the day', code: [`${repository}//db/nightly.sql`], uses: [{ part: 'PostgreSQL', what: 'totals' }], seen: [{ file: `${repository}//db/nightly.sql`, line: 1, text: "cron.schedule('nightly-totals'" }] },
          // nothing of the kind stands there
          { name: 'Loyalty points', kind: 'service', line: 'Counts points', seen: [{ file: `${repository}//services/shipping/src/labels.ts`, line: 1, text: 'loyalty.points()' }] },
        ]
        return { content: `Looked.\n\n\`\`\`json\n${JSON.stringify({ parts })}\n\`\`\`` }
      }
      const branch = branchTurn(body, 'RUN', FEATURE)
      if (branch) asked.push(text.includes('## The map of the system') && text.includes('Parcel carrier') ? 'branch with the map' : 'branch')
      // the pages of the design that come after the branches: `specs-design-pages-run.e2e.ts`
      return treeTurn(body, FEATURE) ?? branch ?? pageTurn(body, 'RUN') ?? undefined
    }, { reply: 'ok' })
    const shop = await shopToRead(team, fakeGithub, 'RUN')
    repository = shop.repository
    await shareConnection(team, model)
    await addProjectMember(team, shop.project.id, EDDIE, 'editor')
    const client = clientOf(team)
    const eddie = team.people[EDDIE]!.page
    await eddie.setViewportSize({ width: 1440, height: 900 })
    // the yes to the tree is the one press; what becomes of a tree is tested in `specs-recovery-tree.e2e.ts`
    const drawnByRun = async () => {
      const { id } = await client.call('specs.recovery.create', { params: shop.at, body: { filesPerArea: 200, budgetUsd: 50 } })
      await approveTree(clientOf(team, eddie), { ...shop.at, runId: id })
      // while it works the page shows who writes what (WHL-4); the map of the run stands under the rest
      const rest = eddie.locator('[data-work-rest] > summary')
      await openShown(eddie, team, `${shop.home}?run=${id}`, rest)
      await rest.click()
      await expect(runMap(eddie, 'drawn')).toBeVisible({ timeout: 300_000 })
      return id
    }
    const first = await drawnByRun()
    await expect(runMap(eddie).locator('[data-recovery-map-line]')).toHaveText([
      en('specs.recovery.map.drawn_other', { count: SMALL_SHOP_PARTS.length + 2 }),
      en('specs.recovery.map.concluded_other', { count: 2 }),
      m('run.broken_one', { names: 'services/returns/package.json' }),
    ])
    // the branches come after it, and know it
    await expect(eddie.locator(`[data-recovery-run="${first}"][data-recovery-run-state="done"]`)).toBeVisible({ timeout: 300_000 })
    expect(asked[0]).toBe('map')
    expect(new Set(asked.slice(1))).toEqual(new Set(['branch with the map']))

    await runMap(eddie).locator('[data-recovery-map-open]').click()
    await expect(map(eddie)).toBeVisible()
    const boxes = async () => (await client.call('specs.designMap.get', { params: shop.at, query: {} })).boxes.map((b) => [b.name, b.kind, b.concludedFrom?.length ?? 0]).toSorted()
    const all = [...SMALL_SHOP_PARTS.map(([name, kind]) => [name, kind, 0]), ['Parcel carrier', 'outside', 1], ['Nightly totals', 'job', 1]].toSorted()
    expect(await boxes()).toEqual(all)
    // 11 parts of the shop without its shared piece, and the two that the agent saw
    await expect(eddie.locator('[data-map-made]')).toHaveText(m('run.made_other', { count: SMALL_SHOP_PARTS.length - 1 + 2 }))
    await expect(eddie.locator('[data-map-made]')).toHaveAttribute('href', new RegExp(`recovery\\?run=${first}$`))
    await expect(eddie.locator('[data-map-may-miss]')).toContainText('services/returns/package.json')
    await expect(map(eddie)).not.toContainText('Loyalty')
    await expectSound(eddie)
    await expectNoSeriousViolations(eddie)
    await page.close()

    // the same code once more: nothing is written, nothing waits
    const now = async () => client.call('specs.designMap.get', { params: shop.at, query: {} })
    const { documents: [overview], waiting } = await now()
    const before = await storedMarkdown(team, overview!.id)
    const second = await drawnByRun()
    await client.call('specs.recovery.stop', { params: { ...shop.at, runId: second } })
    expect(await storedMarkdown(team, overview!.id)).toBe(before)
    expect(await boxes()).toEqual(all)
    // what the first run wrote for the sections of the overview goes on waiting (DGN-2), and nothing new does
    expect((await now()).waiting).toEqual(waiting)
  })
})
