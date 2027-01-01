/**
 * MAP-3 (#1937): what differs and what is being built, on the map of a system, on the local stack. The made-up shop of
 * the plan's picture (`support/design-shop.ts`), in which the clearing job runs at another time than its design says.
 *
 * - A difference in a piece is on the piece, its part and the system; the line at the lower end leads to it; decided by somebody else, the map says
 *   so within five seconds. The bug that comes of it is the work on the box, and its sign opens it.
 * - The switch State, Work, Tests, Changes, each with what its words mean; the same after a reload, in a second tab and in the list.
 * - Who may only read gets no button to decide; what an agent does is not a guest's (the platform's tests).
 * - Answers of three seconds, answers that fail, and facts that could not be read.
 * - The words of all states, without colour, light and dark, in five sizes, on a phone, and with the keys alone.
 */
import { randomUUID } from 'node:crypto'
import type { DesignMap, DesignMapBox } from '@nexgile/platform-client'
import type { Page, Route } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { EDDIE, REQUIREMENTS, TEAM, VICTOR } from './support/connections-shop.ts'
import { box, drawn, faults, first, legend, list, map, named, outOfSight, query, row, sheet, shows, sign, states, view } from './support/design-map.ts'
import { designShop, JOB, JOB_CODE, type DesignShop } from './support/design-shop.ts'
import { found } from './support/differences.ts'
import { inPanel } from './support/side-panel.ts'
import { seedDocuments } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createSpec, expect, openShown, reloadShown, test } from './support/specs-fixtures.ts'

const m = (key: string, values?: Record<string, string | number>) => en(`specs.designMap.${key}`, values)
const QUESTION = 'When does the clearing job run?'
const ONE = m('state.differs_one', { count: 1 })
const MATCHES = m('state.matches')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** The design says midnight, the code 03:10. */
const jobRunsLater = async (shop: DesignShop) => {
  const [made] = await found({ team: shop.team, project: shop.project, repository: shop.repository!, commit: shop.commit }, [
    { question: QUESTION, passages: [{ documentId: shop.ids['clearing-job']!, anchor: 'Clearing job', says: 'Removes old baskets every night.', value: 'midnight' }], code: [{ path: JOB, text: JOB_CODE, line: "export const RUNS_AT = '03:10'", value: '03:10' }] },
  ])
  return made!.number
}

const MAP = /\/spec-projects\/[^/]+\/design-map(\?|$)/
type Change = (map: DesignMap) => DesignMap
/** An answer about the map, changed on its way. */
const change = async (route: Route, how: Change) => {
  const answer = await route.fetch()
  await route.fulfill({ response: answer, json: how((await answer.json()) as DesignMap) })
}

test.describe('what differs, and what is being built, on the map', () => {
  test('a difference in a piece is on the piece, the part and the system; somebody decides it, and the map follows; its bug is the work there', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, TEAM)
    const shop = await designShop(team, fakeGithub, 'DIF', { hasJob: true })
    for (const [email, role] of [[EDDIE, 'editor'], [VICTOR, 'viewer']] as const) await addProjectMember(team, shop.project.id, email, role)
    const { 'checkout-service': checkout, 'clearing-job': job } = shop.ids as Record<string, string>
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(), map(page))

    await test.step('nothing differs: everything that names its code matches it, and the line says what must not be touched', async () => {
      expect(await states(page)).toEqual({ 'Web shop': MATCHES, 'Checkout service': MATCHES, 'Payment gateway': MATCHES })
      await expect(first(page)).toHaveAttribute('data-map-first', 'mark')
      await expect(first(page).getByRole('heading')).toHaveText(m('line.touch', { title: 'Clearing job runs at 03:10, not at midnight' }))
      await expect(first(page).locator('[data-map-first-decide]')).toHaveCount(0)
    })

    const number = await jobRunsLater(shop)
    await test.step('the difference comes by itself, on the system, and on the piece when its part opens', async () => {
      await expect(box(page, checkout!)).toHaveAttribute('data-state', 'differs')
      expect(await states(page)).toEqual({ 'Web shop': MATCHES, 'Checkout service': ONE, 'Payment gateway': MATCHES })
      await expect(page.locator(`[data-map-tree-box="${checkout}"] .map-tree-count`)).toContainText('1')
      await box(page, checkout!).click()
      await expect(box(page, job!)).toHaveAttribute('data-state', 'differs')
      expect(await states(page)).toEqual({ 'Web shop': MATCHES, 'Checkout service': ONE, 'Clearing job': ONE, 'Payment gateway': MATCHES })
      expect(Object.keys(await legend(page))).toEqual([m('legend.difference'), MATCHES, m('legend.none.state')])
      // the words of the box, for somebody who hears it
      await expect(box(page, job!)).toHaveAttribute('aria-label', new RegExp(`^Clearing job\\. Removes old baskets every night\\. ${ONE}\\. `))
      expect(await faults(page)).toEqual([])
      expect(await outOfSight(page)).toEqual([])
    })
    await test.step('the line: what must not be touched stands at the same box, with why, who found it, and the way to decide', async () => {
      await expect(first(page)).toHaveAttribute('data-map-first', 'difference')
      await expect(first(page)).toContainText('At midnight the old price list is still loaded and baskets lose their prices.')
      await expect(first(page)).toContainText(/Found by Olivia Owner, [A-Z][^.]*\d\./)
      await expect(first(page).locator('[data-map-first-sides]')).toHaveText('The design: midnight · The code: 03:10')
      await expect(first(page).locator('[data-map-first-why]')).toHaveText(m('line.why'))
      await expect(first(page).locator('[data-map-first-decide]')).toHaveText(m('line.decide'))
    })
    await test.step('a second tab with the same address, after a reload, and somebody who may only read', async () => {
      const second = await page.context().newPage()
      await second.setViewportSize({ width: 1440, height: 900 })
      await openShown(second, team, page.url(), map(second))
      await expect(box(second, job!)).toHaveAttribute('data-state', 'differs')
      await reloadShown(page, team, box(page, job!))
      expect(await drawn(second)).toEqual(await drawn(page))
      await second.close()
      const viewer = team.people[VICTOR]!.page
      await openShown(viewer, team, page.url(), map(viewer))
      await expect(box(viewer, job!)).toHaveAttribute('data-state', 'differs')
      await expect(first(viewer).locator('[data-map-first-decide]')).toHaveText(m('line.read'))
    })
    await test.step('the page of the box and the tab This page name the difference', async () => {
      await box(page, job!).click()
      await expect(sheet(page).locator(`[data-box-difference="${number}"]`)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(sheet(page)).toHaveCount(0)
      await inPanel(page, 'connections', () => expect(page.locator(`[data-map-facts="differences"] [data-map-difference="${number}"]`)).toHaveText(m('facts.difference', { number, names: 'Clearing job' })))
    })
    await test.step('an editor decides it: within five seconds the map says so, without a reload', async () => {
      const editor = clientOf(team, team.people[EDDIE]!)
      await editor.call('specs.differences.decide', { params: { ...shop.at, number }, body: { answer: 'code_wrong' } })
      await expect(box(page, job!)).toHaveAttribute('data-state', 'decided', { timeout: 5_000 })
      await expect(box(page, checkout!)).toHaveAttribute('data-state', 'decided', { timeout: 1_000 })
      expect(await states(page)).toMatchObject({ 'Checkout service': m('state.decided'), 'Clearing job': m('state.decided') })
      await expect(first(page)).toHaveAttribute('data-map-first', 'mark')
      // the bug that came of it: nobody works on it yet
      await expect(sign(page, job!)).toHaveCount(0)
      const { items } = await editor.call('specs.workItems.list', { params: shop.at, query: {} })
      const bug = items.find((i) => i.title?.includes('clearing job'))!
      const itself = { orgId: team.orgId, key: bug.key }
      await editor.call('specs.workItems.update', { params: itself, body: { version: (await editor.call('specs.workItems.get', { params: itself })).version, status: 'in_progress' } })
      await expect(sign(page, job!)).toBeVisible({ timeout: 5_000 })
      await expect(sign(page, job!)).toHaveAttribute('aria-label', new RegExp(`^${bug.key}, ${en('specs.workItems.status.inProgress')}: `))
      // the open part names it at its piece
      await expect(sign(page, checkout!)).toHaveCount(0)
      expect(await faults(page)).toEqual([])
      await sign(page, job!).click()
      await expect(page).toHaveURL(new RegExp(`/items/${bug.key}$`))
      await page.goBack()
      await expect(sign(page, job!)).toBeVisible()
      expect(query(page, 'part')).toBe(checkout)
    })
    await test.step('the way to decide leads to the difference', async () => {
      await clientOf(team).call('specs.differences.reopen', { params: { ...shop.at, number } })
      await expect(first(page)).toHaveAttribute('data-map-first', 'difference', { timeout: 10_000 })
      await first(page).locator('[data-map-first-decide]').click()
      await expect(page).toHaveURL(new RegExp(`/differences/${number}$`))
      await expect(page.locator(`[data-difference="${number}"]`)).toBeVisible()
    })
  })

  test('State, Work, Tests, Changes: one at a time, each with what its words mean; the address, a second tab and the list say the same', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, [])
    const shop = await designShop(team, fakeGithub, 'SWI', { hasJob: true })
    const client = clientOf(team)
    const { 'checkout-service': checkout, 'web-shop': web } = shop.ids as Record<string, string>
    // a feature that the checkout is a part of, with three criteria, of which a test proves one and another fails
    const spec = await createSpec(team, shop.project.id, { name: 'Returns', type: 'feature' })
    const of = (kind: string) => spec.documents.find((d) => d.kind === kind)!.id
    await seedDocuments(team, [
      { document: of('requirements'), markdown: REQUIREMENTS },
      { document: of('design'), markdown: '# Design: Returns\n\nThe [checkout](../../steering/design-checkout-service.md) takes them back.\n' },
    ], { links: true })
    const item = await client.call('specs.workItems.create', { params: shop.at, body: { title: 'Take a return', specId: spec.id, status: 'in_progress' } })
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(), map(page))

    await test.step('the state is what everybody sees first', async () => {
      await expect(shows(page, 'state')).toHaveAttribute('aria-pressed', 'true')
      expect(Object.keys(await legend(page))).toEqual([MATCHES, m('legend.none.state')])
      expect(query(page, 'show')).toBeNull()
    })
    await test.step('the work', async () => {
      await shows(page, 'work').click()
      await expect(shows(page, 'work')).toHaveAttribute('aria-pressed', 'true')
      await expect(shows(page, 'state')).toHaveAttribute('aria-pressed', 'false')
      expect(await states(page)).toEqual({ 'Checkout service': en('specs.workItems.status.inProgress') })
      expect(await legend(page)).toEqual({ [m('show.work')]: m('legend.work'), [m('legend.none.work')]: m('legend.noWork') })
      await expect(sign(page, checkout!)).toHaveAttribute('href', new RegExp(`/items/${item.key}$`))
    })
    await test.step('the tests', async () => {
      await shows(page, 'tests').click()
      await expect(box(page, checkout!)).toHaveAttribute('data-state', 'unproved')
      expect((await states(page))['Checkout service']).toMatch(/^0 of \d+ proved$/)
      expect(await legend(page)).toEqual({ [m('legend.prove')]: m('legend.proved'), [m('legend.none.tests')]: m('legend.noTests') })
    })
    await test.step('the changes: first without a release, then since one', async () => {
      await shows(page, 'changes').click()
      await expect(page.locator('[data-map-since=""]')).toContainText(m('changes.noRelease'))
      expect(await states(page)).toEqual({})
      await client.call('specs.releases.create', { params: shop.at, body: { name: '1.4', kind: 'release', freeze: true } }, { idempotencyKey: randomUUID() })
      await seedDocuments(team, [{ document: web!, markdown: '---\ninclusion: manual\n---\n\n# Web shop\n\nPages of the shop, and of the depot.\n' }], { links: true })
      // written past the application, so nothing tells the page; coming back to the window reads it again
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(box(page, web!)).toHaveAttribute('data-state', 'changed')
      expect(await states(page)).toEqual({ 'Web shop': m('changes.changed') })
      expect(await legend(page)).toEqual({ [m('changes.changed')]: m('legend.changed', { release: '1.4' }), [m('legend.none.changes')]: m('legend.noChanges', { release: '1.4' }) })
      await expect(page.locator('[data-map-since]')).toContainText('Since 1.4, frozen on')
    })
    await test.step('the address: a reload, a second tab, the list, and back to the state', async () => {
      expect(query(page, 'show')).toBe('changes')
      const picture = await drawn(page)
      await reloadShown(page, team, box(page, web!))
      await expect(box(page, web!)).toHaveAttribute('data-state', 'changed')
      expect(await drawn(page)).toEqual(picture)
      await view(page, 'list').click()
      await expect(row(page, web!)).toHaveAttribute('data-state', 'changed')
      expect(await states(page)).toEqual({ 'Web shop': m('changes.changed') })
      await expect(list(page).locator(`[data-map-row-work="${checkout}"] [data-map-work="${item.key}"]`)).toBeVisible()
      const second = await page.context().newPage()
      await second.setViewportSize({ width: 1440, height: 900 })
      await openShown(second, team, page.url(), list(second))
      await expect(shows(second, 'changes')).toHaveAttribute('aria-pressed', 'true')
      await expect.poll(() => states(second)).toEqual({ 'Web shop': m('changes.changed') })
      await second.close()
      await shows(page, 'state').click()
      // with "Specs in full depth" the map begins with the features, so the state is a choice of its own there
      expect([null, 'state']).toContain(query(page, 'show'))
      await expect(row(page, checkout!)).toHaveAttribute('data-state', 'matches')
      // a word that means nothing shows the state
      await openShown(page, team, shop.url('?show=money'), map(page))
      await expect(shows(page, 'state')).toHaveAttribute('aria-pressed', 'true')
    })
  })

  test('answers of three seconds, answers that fail, and facts that could not be read', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    const shop = await designShop(team, fakeGithub, 'LAT', { hasJob: true })
    await page.setViewportSize({ width: 1440, height: 900 })
    const answers = { afterMs: 0, isFailing: false, asked: [] as string[], change: null as Change | null }
    await page.route(MAP, async (route) => {
      answers.asked.push(new URL(route.request().url()).searchParams.get('show')!)
      if (answers.isFailing) return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'no' } } })
      if (answers.change) return change(route, answers.change)
      await new Promise((resolve) => setTimeout(resolve, answers.afterMs))
      await route.continue()
    })
    await openShown(page, team, shop.url(), map(page))
    // the page hears of the documents that were made just before it opened, and reads the map again at once and two seconds later
    let before = -1
    await expect.poll(() => {
      const isQuiet = answers.asked.length === before
      before = answers.asked.length
      return isQuiet
    }, { intervals: [2_500] }).toBe(true)
    await test.step('the map stays while the tests are read, and two presses ask once', async () => {
      Object.assign(answers, { afterMs: 3_000, asked: [] })
      await shows(page, 'tests').dblclick()
      await expect(page.locator('[data-map-reading]')).toHaveText(m('legend.reading'))
      expect((await drawn(page)).boxes).toHaveLength(6)
      expect(await states(page)).toEqual({})
      await expect(page.locator('[data-map-reading]')).toHaveCount(0, { timeout: 8_000 })
      expect(answers.asked).toEqual(['tests'])
      expect(Object.keys(await legend(page))).toEqual([m('legend.none.tests')])
    })
    await test.step('the work and the state are there at once', async () => {
      Object.assign(answers, { asked: [] })
      await shows(page, 'work').click()
      expect(await legend(page)).toEqual({ [m('legend.none.work')]: m('legend.noWork') })
      await shows(page, 'state').click()
      expect((await states(page))['Web shop']).toBe(MATCHES)
    })
    await test.step('it fails: said beside the switch, and asked again', async () => {
      team.owner.consoleGuard.allow(/status of 500/)
      Object.assign(answers, { afterMs: 0, isFailing: true })
      await shows(page, 'changes').click()
      await expect(page.locator('[data-map-not-read]')).toContainText(m('legend.notRead'))
      expect((await drawn(page)).boxes).toHaveLength(6)
      answers.isFailing = false
      await page.locator('[data-map-retry]').click()
      await expect(page.locator('[data-map-not-read]')).toHaveCount(0)
      await expect(page.locator('[data-map-since]')).toBeVisible()
    })
    await test.step('the differences could not be read: the map is there, and claims nothing', async () => {
      await shows(page, 'state').click()
      answers.change = (one) => ({ ...one, failed: ['differences', 'work'], differences: [], boxes: one.boxes.map((b) => ({ ...b, state: b.documents.length > 0 ? 'unknown' : b.state })) })
      await page.reload()
      await expect(page.locator('[data-map-failed]')).toHaveText(`${m('failed.differences')} ${m('failed.work')}`)
      expect(Object.values(await states(page))).toContain(m('state.unknown'))
      expect(await legend(page)).toMatchObject({ [m('state.unknown')]: m('legend.unknown') })
      await shows(page, 'work').click()
      expect(await states(page)).toMatchObject({ 'Web shop': m('state.unknown'), 'Checkout service': m('state.unknown') })
      expect(await faults(page)).toEqual([])
      answers.change = null
      await shows(page, 'state').click()
      await page.locator('[data-map-again]').click()
      await expect(page.locator('[data-map-failed]')).toHaveCount(0)
      expect((await states(page))['Web shop']).toBe(MATCHES)
    })
  })

  test('all states in words, light and dark, in five sizes, with the keys alone and on a phone', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, [])
    const shop = await designShop(team, fakeGithub, 'ALL', { hasJob: true })
    const { 'checkout-service': checkout, 'clearing-job': job } = shop.ids as Record<string, string>
    const works: DesignMapBox['work'] = [
      { id: randomUUID(), key: 'ALL-7', title: 'Keep baskets longer', status: 'in_progress', run: 'needs_you' },
      { id: randomUUID(), key: 'ALL-8', title: 'Write the letter in the words of the customer', status: 'in_review', run: null },
    ]
    /** Each box in another state, as the platform could answer. */
    const AS: Record<string, Partial<DesignMapBox>> = {
      'Web shop': { state: 'matches' },
      'Checkout service': { state: 'differs', differences: 2, work: works, workCount: 7 },
      'Payment gateway': { state: 'decided', decided: 1, work: [works[1]!], workCount: 1 },
      'Basket merge': { state: 'not_checked', checkedAt: '2026-10-20T10:00:00.000Z' },
      'Price check': { state: 'not_checked', code: [{ repository: null, path: 'services/checkout/price.ts' }] },
      Orders: { state: 'not_written' },
      'Clearing job': { state: 'differs', differences: 2, work: [works[0]!], workCount: 1 },
      'Baskets and orders': { state: 'unknown' },
    }
    const all: Change = (one) => ({ ...one, boxes: one.boxes.map((b) => ({ ...b, ...AS[b.name] })) })
    await page.route(MAP, (route) => change(route, all))
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, shop.url(`?part=${checkout}`), box(page, job!))

    await test.step('each in words, and each word in the legend', async () => {
      expect(await states(page)).toEqual({ 'Web shop': MATCHES, 'Checkout service': m('state.differs_other', { count: 2 }), 'Payment gateway': m('state.decided'), 'Basket merge': m('state.notLately'), 'Price check': m('state.notChecked'), Orders: m('state.notWritten'), 'Clearing job': m('state.differs_other', { count: 2 }), 'Baskets and orders': m('state.unknown') })
      expect(Object.keys(await legend(page))).toEqual([m('legend.difference'), m('state.unknown'), m('state.decided'), m('state.notLately'), m('state.notChecked'), m('state.notWritten'), MATCHES, m('legend.none.state')])
      // without colour: no two that say something else have the same line around them
      const lines = await map(page).locator('[data-map-box][data-state]').evaluateAll((all) => Object.fromEntries(all.map((one) => { const { strokeDasharray, strokeWidth } = getComputedStyle(one.querySelector('[data-map-outline]')!); return [(one as SVGElement).dataset.state, `${strokeDasharray} ${strokeWidth}`] })))
      expect(new Set(['matches', 'differs', 'decided', 'not_checked', 'not_written'].map((s) => lines[s])).size).toBe(5)
    })
    await test.step('the signs of the work: one item opens it, several the page of the box', async () => {
      await expect(sign(page, checkout!)).toHaveAttribute('aria-label', m('work.openAll_other', { count: 6, name: 'Checkout service' }))
      await sign(page, checkout!).click()
      await expect(sheet(page)).toHaveAttribute('data-box-tab', 'work')
      await expect(sheet(page).locator('[data-box-work-now="7"] [data-box-work-key]')).toHaveCount(2)
      await page.keyboard.press('Escape')
      await expect(sheet(page)).toHaveCount(0)
    })
    await test.step('with the keys: Tab leads from a box to its sign, an arrow from there to the next box', async () => {
      await box(page, job!).focus()
      await page.keyboard.press('Tab')
      await expect(sign(page, job!)).toBeFocused()
      await page.keyboard.press('ArrowUp')
      await expect(box(page, job!)).not.toBeFocused()
      await expect(map(page).locator('[data-map-box]:focus')).toHaveCount(1)
      await shows(page, 'work').focus()
      await page.keyboard.press('Enter')
      await expect(box(page, job!)).toHaveAttribute('data-state', 'waits')
      await expect(shows(page, 'work')).toBeFocused()
      await shows(page, 'state').press('Space')
      await expect(box(page, job!)).toHaveAttribute('data-state', 'differs')
    })
    await test.step('axe, light and dark, picture and list', async () => {
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        await expectNoSeriousViolations(page)
        await view(page, 'list').click()
        await expect(list(page)).toBeVisible()
        await expectNoSeriousViolations(page)
        await view(page, 'map').click()
      }
      await page.emulateMedia({ colorScheme: 'light' })
    })
    await test.step('nothing is cut and nothing overlaps', async () => {
      for (const [width, height] of [[1280, 720], [1440, 900], [720, 450], [640, 400]] as const) {
        await page.setViewportSize({ width, height })
        await openShown(page, team, shop.url(`?part=${checkout}`), width < 768 ? list(page) : map(page))
        expect(await sideways(page), `${width} list`).toBe(0)
        if (width < 768) await view(page, 'map').click()
        await expect(map(page)).toBeVisible()
        expect(await faults(page), `${width}`).toEqual([])
        expect(await outOfSight(page), `${width}`).toEqual([])
        expect(await sideways(page), `${width}`).toBe(0)
        // the line and the legend are under the picture, not over it
        const [picture, foot] = [(await map(page).boundingBox())!, (await page.locator('.map-foot').boundingBox())!]
        expect(foot.y, `${width}`).toBeGreaterThanOrEqual(picture.y + picture.height - 1)
        expect(picture.height, `${width}`).toBeGreaterThan(150)
      }
    })
    await test.step('on a phone: nothing sideways, and a thumb hits the switch, the items and the buttons', async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() })
      const phone = await context.newPage()
      await phone.route(MAP, (route) => change(route, all))
      for (const width of [390, 320]) {
        await phone.setViewportSize({ width, height: 844 })
        await phone.goto(shop.url(`?part=${checkout}`))
        await expect(row(phone, job!)).toHaveAttribute('data-state', 'differs')
        expect(await sideways(phone), `${width}`).toBe(0)
        const small = await phone.locator('[data-map-legend], [data-map-first], [data-map-row-work]').locator('a, button').evaluateAll((all) => all.flatMap((one) => { const r = one.getBoundingClientRect(); return getComputedStyle(one).display !== 'inline' && (r.height < 43.5 || r.width < 43.5) ? [`${one.textContent}: ${Math.round(r.width)} × ${Math.round(r.height)}`] : [] }))
        expect(small, `${width}`).toEqual([])
        await shows(phone, 'work').tap()
        await expect(row(phone, job!)).toHaveAttribute('data-state', 'waits')
        await expectNoSeriousViolations(phone)
        // the switch stays while the list is scrolled, and what its words mean is at the end of the list
        await phone.locator('[data-map-legend] .map-meanings').scrollIntoViewIfNeeded()
        await expect(phone.locator('[data-map-legend] .map-meanings')).toBeInViewport({ ratio: 1 })
        await expect(shows(phone, 'tests')).toBeInViewport({ ratio: 1 })
        const [rows, means] = [(await list(phone).boundingBox())!, (await phone.locator('[data-map-legend] .map-meanings').boundingBox())!]
        expect(means.y, `${width}`).toBeGreaterThanOrEqual(rows.y + rows.height)
      }
      await context.close()
    })
  })

  test('on paper the legend stands under the map, on the same page', async ({ page, browser, browserName, specsTeam, fakeGithub }) => {
    test.setTimeout(120_000)
    const team = await specsTeam(browser, [])
    const shop = await designShop(team, fakeGithub, 'PRT')
    await openShown(page, team, shop.url(), map(page))
    await page.emulateMedia({ media: 'print' })
    const sheetOf = page.locator('[data-print-sheet="design-map"]')
    await expect(sheetOf.locator('.map-meanings dt')).toHaveText([m('legend.difference'), MATCHES, m('legend.none.state')])
    await expect(page.locator('[data-map-legend]')).toBeHidden()
    // only Chromium writes a PDF for a test
    if (browserName === 'chromium') expect((await page.pdf({ preferCSSPageSize: true })).toString('latin1').match(/\/Type\s*\/Page[^s]/g)).toHaveLength(1)
    await page.emulateMedia({ media: 'screen' })
    await expect(page.locator('[data-map-legend]')).toBeVisible()
  })
})
