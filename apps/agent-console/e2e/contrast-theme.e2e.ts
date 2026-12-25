/** The Console with a contrast theme of the system (#1351; the high-contrast mode of Windows), where the browser leaves out backgrounds and shadows. */
import { expect, test } from './support/bench.ts'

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
