/**
 * What goes wrong with the pages of the knowledge bases in daily work (KBS-3, #1996): two tabs, a second press, a Runtime that is slow or answers with a mistake, a
 * thumb on a phone, the nights in which the clocks change, and a base that is not for this person.
 */
import type { Page } from '@playwright/test'
import { BASE_AREA as AREA, madeBase, rule } from './support/bases.ts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const at = (bench: Bench, path = '', area = AREA): string => `${bench.address}/areas/${area}/knowledge-bases${path}`

test('one change for two presses and an Enter, and the other tab shows it too', async ({ page, context, bench }) => {
  const id = await madeBase(bench, { changes: [[rule('late'), rule('lost'), rule('broken')]] })
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator'] })
  const other = await context.newPage()
  for (const tab of [page, other]) await tab.goto(at(bench, `/${id}`))
  await expect(main(other).locator('[data-document]')).toHaveCount(3)

  let sent = 0
  await page.route(/\/changes\?/, async (route) => {
    sent++
    await new Promise((done) => setTimeout(done, 1_000))
    await route.fallback()
  })
  await main(page).getByRole('checkbox', { name: 'Choose Rule for lost' }).check()
  await main(page).getByRole('button', { name: 'Take out' }).click()
  const go = dialog(page).getByRole('button', { name: 'Take out now' })
  await go.dblclick()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page).locator('[data-document]')).toHaveCount(2)
  expect(sent).toBe(1)
  await other.bringToFront()
  await expect(main(other).locator('[data-document]')).toHaveCount(2, { timeout: 30_000 })
  const { latest } = await (await context.request.get(`${bench.address}/api/v1/areas/${AREA}/knowledge-bases/${id}`)).json()
  expect(latest).toBe(2)

  // back, forward and a new load show the same
  await main(page).getByRole('link', { name: 'Versions' }).click()
  await expect(main(page)).toContainText('“Rule for lost” taken out')
  await page.goBack()
  await expect(main(page).locator('[data-document]')).toHaveCount(2)
  await page.goForward()
  await expect(main(page)).toContainText('“Rule for lost” taken out')
  await page.reload()
  await expect(main(page)).toContainText('“Rule for lost” taken out')
})

test('without a base the page says what to do first, and one document is one', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { parchment: ['administrator'], [AREA]: ['administrator'] })
  await page.goto(at(bench, '', 'parchment'))
  await expect(main(page)).toContainText('There is no knowledge base yet')
  await expect(main(page)).toContainText('Make the first one')
  const id = await madeBase(bench)
  await page.goto(at(bench, `/${id}`))
  await expect(main(page).getByRole('button', { name: 'Add files' })).toBeVisible()
  const one = await madeBase(bench, { changes: [[rule('late')]] })
  await page.goto(at(bench, `/${one}`))
  await expect(main(page)).toContainText('1 document')
  await expect(main(page)).not.toContainText('1 documents')
})

test('whoever has one base finds nothing of another one, neither on a page nor by its address', async ({ page, context, bench }) => {
  const [own, theirs] = [await madeBase(bench, { title: 'Ours', owner: 'librarian', searchers: [], changes: [[rule('late')]] }), await madeBase(bench, { title: 'Quite another one', owner: 'desk', searchers: [], changes: [[rule('hidden')]] })]
  await bench.signInAs(context, 'Lena Librarian', { [AREA]: ['librarian'] })
  await page.goto(at(bench))
  await expect(main(page).getByRole('link', { name: 'Ours' }).first()).toBeVisible()
  await expect(main(page)).not.toContainText('Quite another one')
  await page.goto(at(bench, `/${own}`))
  await expect(main(page).locator('[data-document]')).toHaveCount(1)
  for (const path of ['', '/how', '/who', '/versions', '/document?name=hidden']) {
    await page.goto(at(bench, `/${theirs}${path}`))
    await expect(main(page)).toContainText(/or it is not for you\.|or you may not read it\./)
    await expect(main(page)).not.toContainText(/Quite another one|Rule for hidden/)
  }
  for (const path of ['', '/documents', '/document?name=hidden', '/versions', '/changes', '/unreadable', '/settings', '/compare?from=0&to=1']) {
    const answer = await context.request.get(`${bench.address}/api/v1/areas/${AREA}/knowledge-bases/${theirs}${path}`)
    expect([path, answer.status()]).toEqual([path, 404])
  }
})

const PAGES = { 'the list': '', 'the documents': '/ID', 'how it searches': '/ID/how', 'who may': '/ID/who', 'the versions': '/ID/versions', 'one document': '/ID/document?name=late' }
for (const [name, path] of Object.entries(PAGES)) {
  test(`${name}: slow or broken, it says so and goes on`, async ({ page, context, bench }) => {
    const id = await madeBase(bench, { title: 'Travel rules', changes: [[rule('late')]] })
    await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator', 'librarian'] })
    const [address, asked] = [at(bench, path.replace('ID', id)), /\/api\/v1\/areas\/[^/]+\/knowledge-bases/]
    const isThere = main(page).getByText(path === '' ? 'Travel rules' : 'late', { exact: false }).first()

    await page.route(asked, async (route) => {
      await new Promise((done) => setTimeout(done, 5_000))
      await route.fallback()
    })
    await page.goto(address)
    await expect(page.getByText('Loading', { exact: false }).first()).toBeVisible()
    await page.unrouteAll({ behavior: 'ignoreErrors' })

    await page.route(asked, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No.', requestId: 'r-9' } } }))
    await page.goto(address)
    const again = main(page).getByRole('button', { name: 'Try again' }).first()
    await expect(again).toBeVisible()
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await again.click()
    await expect(main(page).getByRole('button', { name: 'Try again' })).toHaveCount(0)
    await expect(main(page).getByRole('heading', { level: 1 })).not.toBeEmpty()
    if (path === '' || path === '/ID') await expect(isThere).toBeVisible()
  })

  test(`${name}: a thumb hits every button on a phone, and nothing slides for whoever wants less movement`, async ({ browser, bench }) => {
    const id = await madeBase(bench, { title: 'Travel rules', changes: [[rule('late'), rule('lost')], [rule('late', 30)]] })
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
    await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator', 'librarian'] })
    const page = await context.newPage()
    await page.goto(at(bench, path.replace('ID', id)))
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await page.waitForLoadState('networkidle')
      const small = await main(page).evaluate((element) => [...element.querySelectorAll<HTMLElement>('button, select, input, [role=switch], [role=tab]')].flatMap((one) => {
        // what belongs to a field can be pressed at its name too
        const area = (one.matches('input[type=checkbox], input[type=radio]') ? one.closest('label') ?? one : one).getBoundingClientRect()
        return area.height === 0 || (area.height >= 44 && area.width >= 44) || one.matches('[type=range], .sr-only') ? [] : [`${one.tagName} ${one.getAttribute('aria-label') ?? one.textContent} ${Math.round(area.width)}x${Math.round(area.height)}`]
      }))
      expect({ width, small }).toEqual({ width, small: [] })
      expect(await page.evaluate(() => document.getAnimations().filter(({ playState }) => playState === 'running').length)).toBe(0)
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    }
    await context.close()
  })
}

test('the line is gone while a page is open: what is there stays, and it goes on by itself', async ({ page, context, bench }) => {
  test.slow()
  const id = await madeBase(bench, { changes: [[rule('late')]] })
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator'] })
  await page.goto(at(bench, `/${id}`))
  await expect(main(page).locator('[data-document]')).toHaveCount(1)
  await page.route(/\/api\//, (route) => route.abort())
  // an open page asks every half a minute
  await expect(page.getByText('The Runtime has not answered since').first()).toBeVisible({ timeout: 45_000 })
  await expect(main(page).locator('[data-document]')).toHaveCount(1)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await expect(page.getByText('The Runtime has not answered since')).toHaveCount(0, { timeout: 45_000 })
})

test('times stand in the zone of the area, also in the two nights in which its clocks change', async ({ page, context, bench }) => {
  const id = await madeBase(bench, { changes: [[rule('a')], [rule('b')], [rule('c')], [rule('d')]] })
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator'] })
  const TIMES = ['2027-03-28T00:59:00Z', '2027-03-28T01:01:00Z', '2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z']
  // the areas of the bench are in Tokyo, where no clock changes: here this one is in Berlin
  const timeZone = 'Europe/Berlin'
  await page.route(/\/api\/.*\/knowledge-bases\/[^/]+(\/versions)?(\?|$)/, async (route) => {
    const answer = await route.fetch()
    const json = await answer.json()
    if (json.versions) json.versions.forEach((version: { at: string }, i: number) => (version.at = TIMES[i]!))
    else json.timeZone = timeZone
    await route.fulfill({ response: answer, json })
  })
  await page.goto(at(bench, `/${id}/versions`))
  for (const shown of ['28 March 2027 at 01:59', '28 March 2027 at 03:01', '25 October 2026 at 02:30']) await expect(main(page)).toContainText(shown)
  await expect(main(page).getByText('25 October 2026 at 02:30')).toHaveCount(2)
})

test('a base whose index is missing or being built says since when it is slow and how far that is, to everybody who searches in it', async ({ page, context, bench }) => {
  const id = await madeBase(bench, { changes: [[{ key: 'hotel', title: 'Hotels', text: '# Hotels\n\nA hotel may cost up to 120 euros a night.' }]] })
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['support'] })
  let slow: { since: string; isBuilding: boolean; percent: number | null } | null = { since: '2027-03-28T01:01:00Z', isBuilding: false, percent: null }
  await page.route(/\/api\/.*\/knowledge-bases\/[^/]+(\?|$)/, async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...(await answer.json()), timeZone: 'Europe/Berlin', slow } })
  })
  const notice = main(page).locator('[data-slow]')
  await page.goto(at(bench, `/${id}`))
  await expect(notice).toHaveAttribute('data-slow', 'missing')
  await expect(notice).toContainText('The search by meaning is slow in this base since 28 March 2027 at 03:01.')
  await expect(notice).toContainText('The database has no index for so many parts.')
  await expectAccessible(page)
  // on every tab, and the other tabs do not say it twice
  await main(page).getByRole('link', { name: 'Test a search' }).click()
  await expect(notice).toHaveCount(1)

  slow = { ...slow, isBuilding: true, percent: 0 }
  await page.reload()
  await expect(notice).toContainText('The database is building the index that it needs. So far, 0 % is read. Until it is there, each question is compared with all parts.')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  slow = { ...slow, percent: null }
  await page.reload()
  await expect(notice).toHaveAttribute('data-slow', 'building')
  await expect(notice).not.toContainText('%')

  slow = null
  await page.reload()
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  await expect(notice).toHaveCount(0)
})
