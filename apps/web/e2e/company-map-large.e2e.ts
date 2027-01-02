/**
 * GRF-5: a company map with thousands of entries, on the page of a development build that shows it with made-up ones (`/dev/map?sample=20000`, `apps/web/src/dev/MapPage.tsx`): about 10,000
 * boxes and 15,000 lines. What is drawn from which distance: `packages/agent-picture/src/map/__tests__/far.test.ts`. Two people at once, with the real service: `company-map-together.e2e.ts`.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { englishLeft, said } from './support/languages.ts'
import { budgetCounts } from './support/perf.ts'
import { stack } from './support/stack.ts'

test.beforeAll(async ({ request }) => {
  const client = await request.get(`${stack.web}/@vite/client`)
  test.skip(!/javascript/.test(client.headers()['content-type'] ?? ''), 'The page with made-up entries is only in a development build')
})

/** Made-up names, which nobody translates. */
const THEIRS = '[data-map-entry] h2, [data-list-row], [data-stop], [data-area], dd, select, h1'
const open = async (page: Page, query = 'sample=20000'): Promise<void> => {
  await page.goto(`/dev/map?${query}`)
  await expect(page.locator('[data-map-view]')).toBeVisible({ timeout: 20_000 })
}
const picture = (page: Page): Locator => page.locator('[data-map-picture]')
const stops = (page: Page): Locator => page.locator('[data-stop]')
/** It is where it was for 200 ms and for three pictures: a slow browser takes longer than that for the next one while it still flies. */
const rests = async (page: Page): Promise<void> => {
  await page.evaluate(() => new Promise<void>((done) => {
    const where = (): string | undefined => document.querySelector<HTMLElement>('[data-stop]')?.parentElement?.style.transform
    let [last, same, since] = [where(), 0, performance.now()]
    const look = (): void => {
      const now = where()
      if (now === last) same++
      else [last, same, since] = [now, 0, performance.now()]
      if (same >= 3 && performance.now() - since >= 200) done()
      else requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  }))
}
const press = async (page: Page, one: Locator): Promise<void> => {
  const { x, y, width, height } = (await one.boundingBox())!
  await page.mouse.click(x + width / 2, y + height / 2)
  await rests(page)
}
/** A stop that lies in the middle of the picture, where nothing is over it. */
const inMiddle = async (page: Page): Promise<Locator> => {
  const area = (await picture(page).boundingBox())!
  const keys = await stops(page).evaluateAll((all, { x, y }) => all.map((one) => { const at = one.getBoundingClientRect(); return { key: (one as HTMLElement).dataset.stop!, far: Math.hypot(at.x + at.width / 2 - x, at.y + at.height / 2 - y) } }).sort((a, b) => a.far - b.far).map(({ key }) => key), { x: area.x + area.width / 2, y: area.y + area.height / 2 })
  return page.locator(`[data-stop=${JSON.stringify(keys[0])}]`)
}
const find = (page: Page): Locator => page.getByRole('combobox', { name: 'Find an entry' })
const entry = (page: Page): Locator => page.locator('[data-map-entry]')

test('from far the areas with their counts, closer neighbourhoods, closer still the entries, and what is in one', async ({ page }) => {
  await open(page)
  await expect(picture(page)).toHaveAttribute('data-map-far', 'true')
  await expect(stops(page)).toHaveCount(5)
  await expect(page.getByRole('button', { name: /^Finance, 3,\d{3} entries\. Come closer$/ })).toBeVisible()
  // nothing is chosen, and nothing of the groups stands in the address
  expect(new URL(page.url()).searchParams.has('by')).toBe(false)

  // between the two, neighbourhoods with the name of their largest entry
  await press(page, page.locator('[data-stop="group/Finance"]'))
  await expect(page.getByRole('button', { name: /, and \d+ more\. Come closer$/ }).first()).toBeVisible()
  for (let n = 0; n < 4 && await picture(page).getAttribute('data-map-far') !== null; n++) await press(page, await inMiddle(page))
  await expect(picture(page)).not.toHaveAttribute('data-map-far')

  const one = await inMiddle(page)
  const name = (await one.getAttribute('aria-label'))!.split(',')[0]!
  await press(page, one)
  await expect(entry(page).getByRole('heading', { level: 2 })).toHaveText(name)
  // what is in it was not in the first answer
  const key = new URL(page.url()).searchParams.get('entry')!
  if (key.startsWith('object/')) await expect(entry(page).locator('[data-entry-fields]')).toBeVisible()

  // Back closes it, and the picture stays where somebody was
  const at = await stops(page).first().evaluate((stop) => stop.parentElement!.style.transform)
  await page.goBack()
  await expect(entry(page)).toBeHidden()
  expect(await stops(page).first().evaluate((stop) => stop.parentElement!.style.transform)).toBe(at)
  await page.getByRole('button', { name: 'Fit: show everything' }).click()
  await rests(page)
  await expect(stops(page)).toHaveCount(5)
})

test('a field is found by its name, although nobody has been near it, and without groups all of it is there too', async ({ page }) => {
  await open(page)
  await find(page).fill('Machine plan 12')
  await expect(page.locator('[data-map-found] [role="option"]').first()).toContainText('Machine plan 12')
  await find(page).press('Enter')
  await expect(entry(page).getByRole('heading', { level: 2 })).toHaveText('Machine plan 12')
  await rests(page)
  await expect(picture(page)).not.toHaveAttribute('data-map-far')
  await expect(entry(page).locator('[data-entry-fields]')).toBeVisible()
  await expect(page.locator('[data-stop][aria-current="true"]')).toHaveAttribute('aria-label', /^Machine plan 12,/)

  await page.getByLabel('Groups').selectOption({ label: 'No groups' })
  await expect.poll(() => new URL(page.url()).searchParams.get('by')).toBe('none')
  await page.reload()
  await expect(page.getByLabel('Groups')).toHaveValue('')
  await expect(entry(page).getByRole('heading', { level: 2 })).toHaveText('Machine plan 12')
})

test('with the keyboard alone into an area and out again: the focus is never lost', async ({ page }) => {
  await open(page)
  const focused = (): Promise<string | null> => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.stop ?? null)
  await stops(page).first().focus()
  const first = await focused()
  // a button is about as large as it looks, and not as large as a group is in the picture and made small: WebKit then needed 7 seconds for the line around it
  expect(await stops(page).first().evaluate((one) => (one as HTMLElement).offsetWidth)).toBeLessThan(2_000)
  await page.keyboard.press('ArrowRight')
  expect(await focused()).not.toBe(first)
  expect(await focused()).toMatch(/^group\//)
  for (let n = 0; n < 6 && await picture(page).getAttribute('data-map-far') !== null; n++) {
    await page.keyboard.press('Enter')
    await rests(page)
    expect(await focused()).not.toBeNull()
  }
  await expect(picture(page)).not.toHaveAttribute('data-map-far')
  // from box to box, also to those that were not on the screen
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowRight']) {
    await page.keyboard.press(key)
    await rests(page)
    expect(await focused()).not.toBeNull()
  }
  for (let n = 0; n < 12 && await stops(page).count() !== 5; n++) {
    await page.keyboard.press('-')
    await rests(page)
    expect(await focused()).not.toBeNull()
  }
  await page.keyboard.press('0')
  await rests(page)
  expect(await focused()).toMatch(/^group\//)
})

test('5,000 things that nobody has given an area: they stand by source, a press or a key goes into them, and what stands alone is found', async ({ page }) => {
  await open(page, 'sample=no-area')
  const marks = (): Promise<(string | null)[]> => stops(page).evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')))
  await expect.poll(marks).toEqual(['ERP, 4,661 entries. Come closer', 'CRM, 2,331 entries. Come closer'])
  await expect(page.locator('[data-area]')).toHaveCount(0)
  const places = (): Promise<string[]> => stops(page).evaluateAll((many) => many.map((one) => { const { x, y } = one.getBoundingClientRect(); return `${one.getAttribute('data-stop')} ${Math.round(x)} ${Math.round(y)}` }))
  // with a press nothing has the keyboard, so nothing but what somebody went into says where the picture stands
  await press(page, stops(page).first())
  await expect.poll(() => stops(page).count()).toBeGreaterThan(20)
  await rests(page)
  const pressed = await places()
  await open(page, 'sample=no-area')
  await expect.poll(marks).toHaveLength(2)
  await stops(page).first().focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => stops(page).count()).toBeGreaterThan(20)
  await rests(page)
  // a key brings it to the same place: the picture is not drawn away by the one that has the keyboard, which is there whole
  expect(await places()).toEqual(pressed)
  const [at, all] = [(await page.locator('[data-stop]:focus').boundingBox())!, (await picture(page).boundingBox())!]
  expect([at.x >= all.x, at.y >= all.y, at.x + at.width <= all.x + all.width, at.y + at.height <= all.y + all.height]).toEqual([true, true, true, true])

  // chosen from close by: all of what was chosen is there
  for (let n = 0; n < 6; n++) await page.keyboard.press('+')
  await rests(page)
  const box = page.getByRole('checkbox', { name: 'Only what stands alone (3,000)' })
  await box.check()
  await expect.poll(async () => (await marks()).sort()).toEqual(['CRM, 1,000 entries. Come closer', 'ERP, 2,000 entries. Come closer'])
  await rests(page)
  for (const one of await stops(page).all()) {
    const { x, y, width, height } = (await one.boundingBox())!
    expect([x >= all.x, y >= all.y, x + width <= all.x + all.width, y + height <= all.y + all.height]).toEqual([true, true, true, true])
  }
  await expect(box).toBeFocused()
})

test('what cannot be read is said, and the rest goes on', async ({ page, consoleGuard }) => {
  consoleGuard.allow(/made up/)
  await open(page, 'sample=20000&fail=parts')
  await find(page).fill('zzz nothing')
  await expect(page.locator('[data-map-found]').filter({ hasText: 'Only the names were looked through' })).toBeVisible()
  await find(page).fill('Machine plan 12')
  await expect(page.locator('[data-map-found] [role="option"]').first()).toContainText('Machine plan 12')
})

for (const [theme, width] of [['light', 1280], ['dark', 1440], ['light', 390]] as const) {
  test(`everybody can use it: ${theme}, ${width} pixels wide`, async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme: theme, baseURL: stack.web, ...(width < 500 && { hasTouch: true, isMobile: true }) })
    await open(page)
    await expectNoSeriousViolations(page)
    if (width < 500) await page.locator('[data-map-near="false"]').click()
    await page.locator('[data-map-closer]').click()
    await page.locator('[data-map-closer]').click()
    await page.locator('[data-map-closer]').click()
    await rests(page)
    await expectNoSeriousViolations(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    await page.close()
  })
}

test('in German nothing is left in English', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nexgile.web.language', 'de'))
  await open(page)
  await expect(page.locator('html')).toHaveAttribute('lang', 'de', { timeout: 30_000 })
  await expect(page.getByRole('button', { name: new RegExp(`^Finance, 3[.]\\d{3} .*${said('de', 'companyMap.graph.far.label').replace('{{name}}. ', '')}$`) })).toBeVisible()
  expect(await englishLeft(page, 'de', THEIRS)).toEqual([])
  await press(page, page.locator('[data-stop="group/Finance"]'))
  expect(await englishLeft(page, 'de', THEIRS)).toEqual([])
})

test('what somebody else changes is there within two seconds, and the picture does not move', async ({ page }) => {
  await open(page)
  await find(page).fill('Machine plan 12')
  await find(page).press('Enter')
  await rests(page)
  const at = (): Promise<string> => stops(page).first().evaluate((stop) => stop.parentElement!.style.transform)
  const before = await at()
  const key = new URL(page.url()).searchParams.get('entry')!
  const took = await page.evaluate(async (changed) => {
    const sample = window.mapSample!
    const id = changed.slice(changed.indexOf('/') + 1)
    sample.entries = sample.entries.map((one) => (one.id === id ? { ...one, title: 'Renamed by Mia' } : one))
    const started = performance.now()
    sample.tell!(changed)
    while (!document.querySelector('[data-map-entry] h2')?.textContent?.includes('Renamed by Mia')) await new Promise(requestAnimationFrame)
    return Math.round(performance.now() - started)
  }, key)
  console.info(`[company map] 20,000 entries: a change of somebody else is seen after ${took} ms`)
  expect(took).toBeLessThan(2_000)
  expect(await at()).toBe(before)
  await expect(page.locator('[data-stop][aria-current="true"]')).toHaveAttribute('aria-label', /^Renamed by Mia,/)
})

test('@speed 20,000 entries are seen within two seconds, and the picture moves smoothly from every distance', async ({ page, browserName }) => {
  test.setTimeout(120_000)
  const counts = browserName === 'chromium' && test.info().config.workers === 1
  await page.addInitScript(() => {
    const look = (): void => {
      const answer = performance.getEntriesByName('company-map-answer')[0]
      if (answer && document.querySelector('[data-stop], [data-list-row]')) requestAnimationFrame((now) => Object.assign(window, { drawnAfter: Math.round(now - answer.startTime) }))
      else requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })
  const firsts: number[] = []
  for (let n = 0; n < (counts ? 12 : 1); n++) {
    await page.goto('/dev/map?sample=20000')
    firsts.push(await (await page.waitForFunction(() => (window as unknown as { drawnAfter?: number }).drawnAfter)).jsonValue() as number)
  }
  const { x, y, width, height } = (await picture(page).boundingBox())!
  const [cx, cy] = [x + width / 2, y + height / 2]
  const speeds: number[] = []
  for (const closer of [0, 3, 3, 2, 3]) {
    for (let n = 0; n < closer; n++) await page.locator('[data-map-closer]').click()
    await rests(page)
    await page.mouse.move(cx, cy)
    const frames = page.evaluate(() => new Promise<number>((done) => {
      const all: number[] = []
      const next = (now: number): void => { all.push(now); if (now - all[0]! < 1_000) requestAnimationFrame(next); else done(Math.round((1_000 * (all.length - 1)) / (now - all[0]!))) }
      requestAnimationFrame(next)
    }))
    await page.mouse.down()
    for (let n = 0; n < 60; n++) await page.mouse.move(cx + 150 * Math.sin(n / 8), cy + 100 * Math.cos(n / 8))
    await page.mouse.up()
    speeds.push(await frames)
  }
  await page.goto('/dev/map?sample=20000&view=list')
  const list = await (await page.waitForFunction(() => (window as unknown as { drawnAfter?: number }).drawnAfter)).jsonValue() as number
  firsts.sort((a, b) => a - b)
  const p95 = firsts[Math.min(firsts.length - 1, Math.floor(firsts.length * 0.95))]!
  console.info(`[company map] 20,000 entries: first picture p95 ${p95} ms of ${firsts.length}; pictures a second while it moves, from far to near: ${speeds.join(', ')}; as a list: ${list} ms`)
  if (!counts || !(await budgetCounts(page))) return
  expect(p95).toBeLessThan(2_000)
  expect(Math.min(...speeds)).toBeGreaterThanOrEqual(45)
  expect(list).toBeLessThan(2_000)
})
