/**
 * DGN-2 (#2257): the pages of the system's design that a long recovery run writes after its features, with `specs.full_depth` on for the team's
 * organisation and runner containers.
 *
 * - From the approval of the tree to the end nobody presses anything. The agent is asked for each part that runs, then the shared piece, then the overview, once each.
 * - The page of the run has them in a group of their own, each with what it is about; a viewer reads them. A page is created, opened, and is the text
 *   of its part on the map. The overview, which the run made with the map, has a suggestion for each of its sections.
 * - A second run after a change of the code proposes no page again. The page of a part whose code went away is named, and has one suggestion.
 * - DGN-3 (#2258): the feature has a design of its own, which says first what nobody decided about it; once somebody decides, a suggestion says so there.
 * - The keys alone, axe, 320 px, dark and German.
 *
 * Which pages, what each has to hold, failures, rights and two repositories are tested in platform-api (`pages.integration.ts`).
 */
import type { Page } from '@playwright/test'
import { SMALL_SHOP } from '../../../platform-api/src/specs/design-map/__tests__/small-shop.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { shareConnection } from './support/chat-turns.ts'
import { EDDIE, TEAM, VICTOR } from './support/connections-shop.ts'
import { map, named, sheet } from './support/design-map.ts'
import { askedPage, pageTurn } from './support/design-page-agent.ts'
import { designs } from './support/design-shop.ts'
import { stepOf } from './support/scripted-prompt.ts'
import { storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { approveTree, branchTurn, treeTurn } from './support/tree-agent.ts'

test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

const p = (key: string, values?: Record<string, string | number>) => en(`specs.recovery.pages.${key}`, values)
const FEATURE = 'Order a basket'
const HOW_LONG = 'How long is a basket kept?'
/** What the branch writes of it, with one point that nobody decided. */
const FEATURE_PAGE = {
  markdown: '## Overview\n\nA customer orders a basket.\n\n## Requirements\n\n- REQ-ORD-001: The shop keeps a basket for 30 minutes.\n',
  states: [{ rule: 'REQ-ORD-001', state: 'concluded', reason: 'The basket is there when the customer comes back.' }],
  flags: [{ at: 'REQ-ORD-001', kind: 'missing', says: 'Nobody says why.', question: HOW_LONG }],
}
const PARTS = ['Storefront', 'Back office', 'Catalog', 'Ordering', 'Payment', 'Shipping', 'Mail worker']
const pages = (page: Page) => page.locator('[data-recovery-pages-list]')
const row = (page: Page, name: string) => pages(page).locator('[data-recovery-page]').filter({ has: page.getByRole('heading', { name, exact: true }) })
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

test('DGN-2: a run writes a page for each part and shared piece and fills in the overview; one is created and opened; a second run leaves it alone', async ({ page, browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
  // the answers start in the workspace of the agent, which starts its container first
  test.setTimeout(900_000)
  consoleGuard.allow(/ERR_NETWORK_CHANGED/)
  const team = await specsTeam(browser, TEAM)
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const asked: string[] = []
  const model = await scriptedModel((body) => {
    if (JSON.stringify(body?.messages ?? []).includes('This answer completes the map of the system')) return { content: 'Looked.\n\n```json\n{ "parts": [] }\n```' }
    const wanted = askedPage(body)
    if (wanted && stepOf(body) === 0) asked.push(wanted.title)
    return treeTurn(body, FEATURE) ?? branchTurn(body, 'PAG', FEATURE, FEATURE_PAGE)
      ?? pageTurn(body, 'PAG', (one, section) => (one.title === 'Ordering' && section === 'Responsibility' ? 'Takes an order and follows it until it is shipped. It leaves the money to Payment.' : null)) ?? undefined
  }, { reply: 'ok' })
  const shop = await designs(team, [], { key: 'PAG', name: 'Summit' })
  const [repository] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
  await fakeGithub.pushCommit(repository!.fullName, SMALL_SHOP, 'The shop')
  await clientOf(team).call('specs.repositories.connect', { params: shop.at, body: { gitRepositoryId: repository!.id } })
  await shareConnection(team, model)
  for (const [who, role] of [[EDDIE, 'editor'], [VICTOR, 'viewer']] as const) await addProjectMember(team, shop.project.id, who, role)
  const client = clientOf(team)
  const home = `${specsPaths.project(team.orgSlug, 'PAG')}/recovery`
  const eddie = team.people[EDDIE]!.page
  await eddie.setViewportSize({ width: 1440, height: 900 })
  const ended = async (between: (id: string) => Promise<void> = async () => {}) => {
    const { id } = await client.call('specs.recovery.create', { params: shop.at, body: { filesPerArea: 200, budgetUsd: 50 } })
    await approveTree(clientOf(team, eddie), { ...shop.at, runId: id })
    await openShown(eddie, team, `${home}?run=${id}`, eddie.locator(`[data-recovery-run="${id}"]`))
    await between(id)
    await expect(eddie.locator(`[data-recovery-run="${id}"][data-recovery-run-state="done"]`)).toBeVisible({ timeout: 600_000 })
    return id
  }

  let first = ''
  await test.step('while they are written the page says so', async () => {
    first = await ended(async () => {
      // while it works the page shows who writes what (WHL-4); the list of all stands below
      await eddie.locator('[data-work-rest] > summary').click()
      // the designs of the features join them once the features are written
      await expect(pages(eddie)).toHaveAttribute('data-recovery-pages-list', /^(9|10)$/, { timeout: 400_000 })
      await expect(eddie.locator('[data-recovery-pages-progress]')).toBeVisible()
    })
    // each once, two at a time, and the overview when all others are there
    expect(asked.toSorted()).toEqual([...PARTS, 'Money', 'System overview'].toSorted())
    expect(asked.at(-1)).toBe('System overview')
  })

  await test.step('in a group of their own, each with what it is about', async () => {
    await expect(pages(eddie).locator('[data-recovery-page="part"]')).toHaveCount(7)
    await expect(pages(eddie)).toHaveAttribute('data-recovery-pages-list', '10')
    await expect(pages(eddie).locator('[data-recovery-page="features"]')).toContainText(p('features'))
    await expect(row(eddie, 'Money')).toContainText(p('piece'))
    await expect(row(eddie, 'System overview')).toContainText(p('overview'))
    await expect(row(eddie, 'Ordering')).toContainText(p('part'))
    await expect(pages(eddie).locator('[data-recovery-area-press="rename"], [data-recovery-area-press="split"], [data-recovery-area-press="join"]')).toHaveCount(0)
    await expectNoSeriousViolations(eddie, { include: 'main' })
    const viewer = team.people[VICTOR]!.page
    await openShown(viewer, team, `${home}?run=${first}`, pages(viewer))
    await expect(row(viewer, 'Ordering')).toBeVisible()
    await expect(viewer.locator('[data-recovery-area-press]')).toHaveCount(0)
  })

  await test.step('at 320 px, dark and in German', async () => {
    const small = team.people[VICTOR]!.page
    await small.setViewportSize({ width: 320, height: 800 })
    await small.emulateMedia({ colorScheme: 'dark' })
    await fits(small)
    await expectNoSeriousViolations(small, { include: 'main' })
  })

  const createPage = async (name: string, how?: (of: ReturnType<Page['locator']>) => Promise<void>) => createIn(row(eddie, name), how)
  const createIn = async (at: ReturnType<Page['locator']>, how: (of: ReturnType<Page['locator']>) => Promise<void> = (of) => of.click()) => {
    await how(at.locator('[data-recovery-area-press="create"]'))
    await expect(eddie.locator('[data-recovery-document]')).toHaveCount(1)
    await eddie.locator('[data-recovery-create-confirm]').click()
    await expect(eddie.locator('[data-recovery-created="1"]')).toBeVisible()
    await eddie.locator('[data-recovery-create-close]').click()
  }
  const documentOf = async (name: string) => (await client.call('specs.projectDocs.list', { params: shop.at, query: { kind: 'system_design' } })).items.find((d) => d.name === name)!

  await test.step('one is created with the keys and opened: it has the sections, and it is the text of its part on the map', async () => {
    await createPage('Ordering', async (button) => {
      await button.focus()
      await eddie.keyboard.press('Enter')
    })
    await createPage('Mail worker')
    const doc = await documentOf('ordering-part')
    expect(doc).toMatchObject({ title: 'Ordering', design: { scope: 'service' } })
    const text = await storedMarkdown(team, doc.id)
    expect(text).toContain('It leaves the money to Payment.')
    expect(text.match(/^## /gm)!.length).toBeGreaterThanOrEqual(9)
    await openShown(eddie, team, shop.url(), map(eddie))
    await named(eddie, 'Ordering').click()
    await expect(sheet(eddie).locator(`[data-box-document="${doc.id}"]`)).toBeVisible()
    // one box, although two documents speak of it
    await expect(named(eddie, 'Ordering')).toHaveCount(1)
  })

  await test.step('the overview waits with a suggestion for each section', async () => {
    const overview = await documentOf('system-overview')
    await openShown(eddie, team, `${home}?run=${first}`, pages(eddie))
    const { items } = await client.call('specs.recovery.areas', { params: { ...shop.at, runId: first }, query: {} })
    const at = items.find((a) => a.page?.kind === 'overview')!
    expect(at.page).toMatchObject({ documentId: overview.id })
    // one for each section that holds nothing but the line that says what belongs there
    expect(at.page!.suggested).toBe([...(await storedMarkdown(team, overview.id)).matchAll(/^## .+\n\n_.+_$/gm)].length)
    expect(at.page!.suggested).toBeGreaterThan(5)
    await expect(row(eddie, 'System overview')).toContainText(p('suggested_other', { count: at.page!.suggested, number: at.page!.suggested }))
    await row(eddie, 'System overview').getByText(p('answer')).click()
    await expect(eddie).toHaveURL(/system-overview/)
  })

  await test.step('DGN-3: the design of the feature says first what nobody decided, and once it is decided a suggestion says so', async () => {
    await openShown(eddie, team, `${home}?run=${first}`, pages(eddie))
    await createIn(eddie.locator('[data-recovery-areas] [data-recovery-area]:not([data-recovery-page])'))
    await createIn(pages(eddie).locator('[data-recovery-page="features"]'))
    const feature = (await client.call('specs.projectDocs.list', { params: shop.at, query: { kind: 'feature' } })).items.find((d) => d.title === FEATURE)!
    const design = await documentOf(`${feature.name}-design`)
    const text = await storedMarkdown(team, design.id)
    expect(text.indexOf(HOW_LONG)).toBeGreaterThan(text.indexOf('## Not settled yet'))
    expect([...text.matchAll(/^## (.+)$/gm)][0]![1]).toBe('Not settled yet')
    expect(text).toContain('REQ-ORD-001')
    await openShown(eddie, team, shop.url(`/${design.name}`), eddie.getByRole('heading', { name: 'Not settled yet' }))
    await expect(eddie.getByText(HOW_LONG).first()).toBeVisible()
    await expectNoSeriousViolations(eddie, { include: 'main' })

    const [flag] = (await client.call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: feature.id }, query: {} })).items
    await client.call('specs.comments.reply', { params: { orgId: team.orgId, threadId: flag!.id }, body: { body: 'One day, as the terms say.' } })
    await client.call('specs.comments.resolve', { params: { orgId: team.orgId, threadId: flag!.id }, body: {} })
    const waiting = async () => (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: design.id }, query: { status: 'pending' } })).items
    await expect.poll(async () => (await waiting()).map((s) => s.afterText).join('\n'), { timeout: 60_000 }).toContain('One day, as the terms say.')
    expect(await storedMarkdown(team, design.id)).toBe(text)
  })

  await test.step('a second run: the page that is there is left out by itself, and the one of a part whose code went away is named; a third reads it again after a change', async () => {
    const before = await storedMarkdown(team, (await documentOf('ordering-part')).id)
    const compose = SMALL_SHOP['compose.yaml']!.replace(/ {2}mail-worker:\n(?: {4}.*\n)+/, '')
    const gone = Object.fromEntries(Object.keys(SMALL_SHOP).filter((path) => path.startsWith('services/mail-worker/')).map((path) => [path, null]))
    await fakeGithub.pushCommit(repository!.fullName, { ...gone, 'compose.yaml': compose }, 'No more mail')
    asked.length = 0
    const pageOf = async (runId: string) => (await client.call('specs.recovery.areas', { params: { ...shop.at, runId }, query: {} })).items.find((a) => a.page?.name === 'ordering-part')!
    const second = await ended()
    // Ordering has its page, and its code is as the last run read it: the run leaves it out by itself and says why
    expect(asked.toSorted()).toEqual([...PARTS.filter((name) => name !== 'Mail worker' && name !== 'Ordering'), 'Money', 'System overview'].toSorted())
    expect(await pageOf(second)).toMatchObject({ state: 'left_out', lastError: 'unchanged', documents: 0, page: { suggested: 0 } })
    expect(await storedMarkdown(team, (await documentOf('ordering-part')).id)).toBe(before)
    await openShown(eddie, team, `${home}?run=${second}`, pages(eddie))
    await expect(row(eddie, 'Ordering')).toContainText(en('specs.recovery.failed.pageUnchangedThen'))
    await expect(row(eddie, 'Ordering').getByRole('link', { name: en('specs.recovery.area.actionOf', { action: p('open'), name: 'Ordering' }) })).toBeVisible()
    await expect(eddie.locator('[data-recovery-gone]')).toContainText('Mail worker')
    await eddie.locator('[data-recovery-gone]').getByRole('link').click()
    await expect(eddie).toHaveURL(/mail-worker-part/)
    await expect(eddie.getByText('The code of this part is gone.').first()).toBeVisible()

    // once its code says something else it is read again, and a page that says what the code says stays as it is
    await fakeGithub.pushCommit(repository!.fullName, { 'services/ordering-api/src/index.ts': `${SMALL_SHOP['services/ordering-api/src/index.ts']!}export const version = 2\n` }, 'Another version')
    asked.length = 0
    const third = await ended()
    expect(asked).toContain('Ordering')
    expect(await pageOf(third)).toMatchObject({ state: 'done', documents: 0, page: { suggested: 0 } })
    expect(await storedMarkdown(team, (await documentOf('ordering-part')).id)).toBe(before)
  })
  await page.close()
})
