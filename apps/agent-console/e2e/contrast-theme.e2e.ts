/** The Console with a contrast theme of the system (#1351; the high-contrast mode of Windows), where the browser leaves out backgrounds and shadows. */
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { expect, test } from './support/bench.ts'
import { BUTTONS } from './support/buttons.ts'
import { settled } from './support/settled.ts'

for (const colorScheme of ['dark', 'light'] as const) {
  test(`with a ${colorScheme} contrast theme it is seen which page is open, where the focus is and what a button is`, async ({ page, context, bench, browserName }) => {
    test.skip(browserName === 'webkit', 'Safari has no such mode')
    await bench.tell('document', { owners: ['returns-lead'], title: 'Returns', text: 'A customer can send goods back within 14 days.' })
    await bench.signInAs(context, 'Lena', { finance: ['returns-lead'] })
    await page.emulateMedia({ forcedColors: 'active', colorScheme })
    await page.goto(`${bench.address}/areas/finance/pages`)
    await expect(page.getByRole('heading', { name: 'Approved documents' })).toBeVisible()
    const system = await page.evaluate(() => {
      const probe = document.createElement('i')
      const of = (color: string) => { probe.style.color = color; return getComputedStyle(probe).color }
      probe.style.setProperty('forced-color-adjust', 'none')
      document.body.append(probe)
      const all = { page: of('Canvas'), chosen: of('Highlight'), onChosen: of('HighlightText'), words: of('CanvasText') }
      probe.remove()
      return all
    })
    expect(new Set([system.page, system.chosen, system.words]).size).toBe(3)

    // The open page is filled, with the words in the colour that belongs to it, and no other link is
    const links = page.getByRole('navigation').getByRole('link')
    const open = links.and(page.locator('[aria-current="page"]'))
    await expect(open.first()).toHaveCSS('background-color', system.chosen)
    await expect(open.first()).toHaveCSS('color', system.onChosen)
    const filled = await links.evaluateAll((all, color) => all.filter((link) => getComputedStyle(link).backgroundColor === color).length, system.chosen)
    expect(filled).toBe(await open.count())

    // Each stop of the Tab key has a line
    for (let stop = 0; stop < 12; stop += 1) {
      await page.keyboard.press('Tab')
      const line = await page.evaluate((ofPage) => {
        const element = document.activeElement!
        const { outlineStyle, outlineWidth, outlineOffset, outlineColor, backgroundColor } = getComputedStyle(element)
        return { name: element.textContent!.trim().slice(0, 40), isBody: element === document.body, outlineStyle, width: Number.parseFloat(outlineWidth), isSeen: outlineColor !== (outlineOffset.startsWith('-') ? backgroundColor : ofPage) }
      }, system.page)
      if (line.isBody) break
      expect(line, line.name).toMatchObject({ outlineStyle: 'solid', isSeen: true })
      expect(line.width, line.name).toBeGreaterThanOrEqual(2)
    }

    // The button that comes first is filled and has an edge
    const find = page.getByRole('button', { name: 'Find' })
    await expect(find).toHaveCSS('border-top-width', '2px')
    await expect(find).toHaveCSS('border-top-color', system.words)
  })
}

test('with a contrast theme no page of the navigation loses a mark, what is chosen, a word or where the focus is', async ({ page, context, bench, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari has no such mode')
  test.slow()
  await bench.signInAs(context, 'Adam Admin', { finance: ['administrator', 'approver', 'operator'] })
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'light' })
  await page.goto(`${bench.address}/areas/finance/overview`)
  const links = page.getByRole('navigation', { name: 'Pages' }).getByRole('link')
  await expect(links.first()).toBeVisible()
  const addresses = await links.evaluateAll((all) => [...new Set(all.map((link) => (link as HTMLAnchorElement).href))])
  expect(addresses.length).toBeGreaterThan(12)
  const lost: string[] = []
  for (const address of addresses) {
    await page.goto(address)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('main [aria-busy="true"], main .animate-pulse')).toHaveCount(0)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ forcedColors: 'active', colorScheme })
      lost.push(...(await lostInHighContrast(page, { stops: colorScheme === 'dark' ? 0 : 12 })).map((one) => `${new URL(address).pathname}, ${colorScheme}: ${one}`))
    }
  }
  expect(lost).toEqual([])
})

// they stand only on pages with data, where the walk over the navigation does not come by
for (const [what, place] of [['the cursor of a terminal', 'a workbench that is given back'], ['the two colours of a design for emails', 'the design of the emails of an area']] as const)
  test(`with a contrast theme ${what} can still be seen`, async ({ context, bench, browserName }) => {
    test.skip(browserName === 'webkit', 'Safari has no such mode')
    const { page } = await BUTTONS[place]!.open(bench, context)
    await settled(page)
    expect(await lostInHighContrast(page, { stops: 0 })).toEqual([])
  })

test('with a contrast theme both parts of the bar of a budget can still be seen', async ({ context, bench, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari has no such mode')
  const { page } = await BUTTONS['a limit that gets another amount']!.open(bench, context)
  // what a run at work has set aside it soon gives back, so here the answer says that a third of each limit is
  await page.route(/\/budgets$/, async (route) => {
    const answer = await route.fetch()
    const json = await answer.json()
    for (const { all } of json.budgets) if (all) Object.assign(all, { used: String(Number(all.limit) / 3), held: String(Number(all.limit) / 3) })
    await route.fulfill({ response: answer, json })
  })
  await page.reload()
  await settled(page)
  const [used, aside] = await page.locator('main [aria-hidden].h-2').first().locator('div').evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect().width))
  expect(Math.min(used!, aside!)).toBeGreaterThan(3)
  expect(await lostInHighContrast(page, { stops: 0 })).toEqual([])
})
