/**
 * A company turns on one part, looks at it, and turns on the next one a week later (#2215). So each part stands alone here, with the parts under it and no other:
 * its pages are there, nothing that they ask for is refused, no link leads to a page of a part that is off, and whoever finds no button reads what is missing.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { AREA_PART_NAMES, type AreaPartName, partsUnder } from '@nexgile/agent-spec/parts'
import { PAGES } from '../src/pages/index.ts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const AREA = 'solitaire'
const WHY = 'Pages may not change settings in this area, so nothing can be set up here. An administrator turns the part “Changing settings” on, on the page “New parts”.'

const main = (page: Page) => page.getByRole('main')
const menu = (page: Page) => page.getByRole('navigation', { name: 'Pages' })
const only = (bench: Bench, ...parts: AreaPartName[]) => bench.tell('onlyParts', { area: AREA, parts: [...new Set(parts.flatMap((part) => [...partsUnder(part), part]))] })
const partsOf = ({ feature, or, forAll }: (typeof PAGES)[number]): readonly string[] => [feature ?? [], or?.feature ?? [], forAll ?? []].flat(2)

async function open(bench: Bench, context: BrowserContext, roles: string[], name = 'Adam Admin') {
  await bench.tell('helpDesk', { area: AREA })
  await bench.signInAs(context, name, { [AREA]: roles })
  return context.newPage()
}
async function to(page: Page, bench: Bench, path: string) {
  await page.goto(`${bench.address}/areas/${AREA}/${path}`)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  await expect(main(page).locator('[data-not-yet]')).toHaveCount(0)
}

for (const [at, half] of [AREA_PART_NAMES.slice(0, 19), AREA_PART_NAMES.slice(19)].entries())
  test(`each part alone: its pages stand, nothing is refused, and no link leads to a part that is off (${at + 1} of 2)`, async ({ context, bench }) => {
    test.setTimeout(300_000)
    const page = await open(bench, context, ['administrator', 'operator', 'builder'])
    let refused: string[] = []
    page.on('response', (answer) => {
      if (answer.status() >= 400) refused.push(`${answer.status()} ${answer.request().method()} ${new URL(answer.url()).pathname}`)
    })
    for (const part of half)
      await test.step(part, async () => {
        await only(bench, part)
        const on = new Set<string>([part, ...partsUnder(part)])
        const isOff = (path: string) => PAGES.some((one) => one.path === path && one.feature !== undefined && !partsOf(one).some((name) => on.has(name)))
        for (const { path } of PAGES.filter((one) => one.path === 'overview' || partsOf(one).includes(part))) {
          refused = []
          await to(page, bench, path)
          await expect.soft(page.getByRole('alert'), `${part}: ${path}`).toHaveCount(0)
          const links = await page.locator('a[href]').evaluateAll((all) => all.map((one) => one.getAttribute('href') ?? ''))
          expect.soft(links.filter((href) => isOff(/\/areas\/[^/]+\/([^/?#]+)/.exec(href)?.[1] ?? '')), `${part}: ${path} leads to what is off`).toEqual([])
          expect.soft(refused, `${part}: ${path}`).toEqual([])
        }
      })
  })

/** Where something is set up with "Changing settings", and the part that an administrator has turned on for it. `path`: the page. */
const SET_UP: ReadonlyArray<readonly [part: AreaPartName, path: string, button: string | RegExp]> = [
  ['alerts', 'alerts', /New alert/], ['budgets', 'limits', 'New limit'], ['files', 'page-reading', 'Change'], ['quality', 'quality/judged', /^Judge/],
  ['sealed_box', 'sealed-box', 'Use E2B'], ['computers', 'sealed-box', 'Use Browserbase'], ['usage', 'cost', 'Report: make a new one'],
]
test('whoever turned on a part and may not set it up yet reads why, and comes to the page where "Changing settings" is turned on', async ({ context, browser, bench }) => {
  test.setTimeout(180_000)
  const page = await open(bench, context, ['administrator'])
  const other = await browser.newContext()
  const auditor = await open(bench, other, ['auditor'], 'Nora Auditor')
  const says = (shown: Page) => main(shown).locator('[data-settings-off]')
  for (const [part, path, button] of [...SET_UP, ['files', 'files', ''] as const, ['chat', 'overview', ''] as const, ['memory', 'memory/where', ''] as const])
    await test.step(`${part}: ${path}`, async () => {
      await only(bench, part)
      await to(page, bench, path)
      await expect(says(page)).toHaveCount(1)
      await expect(says(page)).toContainText(WHY)
      await expect(says(page).getByRole('link', { name: 'New parts' })).toHaveAttribute('href', new RegExp(`/areas/${AREA}/new-parts$`))
      if (button) await expect(main(page).getByRole('button', { name: button })).toHaveCount(0)
      await to(auditor, bench, path)
      await expect(says(auditor), 'an auditor changes nothing anyway').toHaveCount(0)
      await only(bench, part, 'settings')
      await to(page, bench, path)
      await expect(says(page)).toHaveCount(0)
      if (button) await expect(main(page).getByRole('button', { name: button }).or(main(page).getByRole('link', { name: button })).first()).toBeVisible()
    })
  await other.close()

  await only(bench, 'files')
  await to(page, bench, 'files')
  await expectAccessible(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await fits(page)
  await says(page).getByRole('link', { name: 'New parts' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'New parts' })).toBeFocused()
})

/** Pages below another page that stays: each belongs to a part of its own. `stays`: the part that keeps the page above. */
const BELOW: ReadonlyArray<readonly [part: AreaPartName, path: string, stays: AreaPartName | null]> = [
  ['memory', 'memory/waiting', null], ['memory', 'memory/values', null], ['connections', 'connections/new-connection', 'mcp'], ['connections', 'connections/ready/jira', 'a2a'],
  ['a2a', 'connections/new-a2a', 'mcp'], ['changes_overview', 'changes/print', 'settings'],
]
test('whoever reads a page below another one while its part is turned off reads that, and the page comes back. An address of a part that was never on leads nowhere', async ({ context, bench }) => {
  test.setTimeout(120_000)
  const page = await open(bench, context, ['administrator', 'operator'])
  let refused: string[] = []
  page.on('response', (answer) => {
    if (answer.status() >= 400) refused.push(`${answer.status()} ${answer.request().method()} ${new URL(answer.url()).pathname}`)
  })
  await page.clock.install()
  const title = (name: string) => main(page).getByRole('heading', { level: 1, name })
  const off = title('This page is turned off at the moment')
  for (const [part, path, stays] of BELOW)
    await test.step(`${part}: ${path}`, async () => {
      const left = stays === null ? [] : [stays]
      await only(bench, ...left)
      refused = []
      await to(page, bench, path)
      await expect(title('There is no such page')).toBeVisible()
      await only(bench, ...left, part)
      await to(page, bench, path)
      await expect(title('There is no such page')).toHaveCount(0)
      const there = await main(page).getByRole('heading', { level: 1 }).innerText()
      await only(bench, ...left)
      await page.clock.fastForward(61_000)
      await expect(off).toBeVisible()
      await only(bench, ...left, part)
      await page.clock.fastForward(61_000)
      await expect(title(there)).toBeVisible()
      // while it was off, the page may have asked once more before it heard of it
      expect(refused.filter((one) => !one.startsWith('404 GET'))).toEqual([])
    })
})

test('the settings of a chat program ask for nothing that is not there without "Changing settings"', async ({ context, bench }) => {
  const page = await open(bench, context, ['administrator'])
  await only(bench, 'channels')
  const refused: string[] = []
  page.on('response', (answer) => {
    if (answer.status() >= 400) refused.push(`${answer.status()} ${new URL(answer.url()).pathname}`)
  })
  await to(page, bench, 'channels?open=slack')
  await expect(main(page).getByRole('heading', { level: 2, name: /Slack/ })).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(refused).toEqual([])
})
