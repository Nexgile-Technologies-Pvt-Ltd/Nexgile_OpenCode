/** The first page of an area: what its rules for texts are, and what nobody looks at (SHP-3). */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'

test('what is looked for in texts, and what not', async ({ browser, bench }) => {
  for (const { locale, title, nobody, limit, card } of [
    { locale: 'en-GB', title: 'What is looked for in texts', nobody: 'Nobody looks for this', limit: 'Sound and video, and the text of pictures that no program has read.', card: 'Hidden everywhere' },
    { locale: 'de-DE', title: 'Wonach in Texten gesucht wird', nobody: 'Danach sucht niemand', limit: 'Ton und Video, und der Text von Bildern, die kein Programm gelesen hat.', card: 'Überall verborgen' },
  ]) {
    const context = await browser.newContext({ locale, viewport: { width: 320, height: 700 } })
    await bench.signInAs(context, 'Ada', { finance: ['approver'] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/finance/overview`)
    const section = page.getByRole('region', { name: title })
    await expect(section.getByRole('heading', { name: nobody })).toBeVisible()
    await expect(section.getByRole('listitem').filter({ hasText: limit })).toBeVisible()
    // six rules, three servers of the company and three services of clouds that the settings of the tests name, and the one that they do not
    await expect(section.getByRole('term')).toHaveCount(13)
    await expect(section.getByRole('definition').filter({ hasText: card })).toHaveText([card])
    await expect(section.getByRole('table').getByRole('row').nth(1)).toContainText(card)
    // nothing is cut off on a narrow page
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await expectAccessible(page)
    await context.close()
  }
})

test('the new parts that are switched on in an area stand on its first page, for everybody in it, and nowhere else', async ({ browser, bench }) => {
  for (const { locale, title, parts, where } of [
    { locale: 'en-GB', title: 'New parts that are switched on here', parts: ['Chat', 'Sealed box'], where: 'An administrator switches them on and off in the settings of the Runtime, for each area on its own.' },
    { locale: 'de-DE', title: 'Neue Teile, die hier eingeschaltet sind', parts: ['Chat', 'Abgeschlossene Box'], where: 'Ein Administrator schaltet sie in den Einstellungen der Runtime ein und aus, für jeden Bereich einzeln.' },
  ]) {
    const context = await browser.newContext({ locale, viewport: { width: 320, height: 700 } })
    await bench.signInAs(context, 'Ada', { finance: ['approver'], marketing: ['approver'] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/marketing/overview`)
    const section = page.getByRole('region', { name: title })
    await expect(section.getByRole('term')).toHaveText(parts)
    await expect(section.getByText(where)).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await expectAccessible(page)
    // An area without them says nothing about them
    await page.goto(`${bench.address}/areas/finance/overview`)
    await expect(page.getByRole('region')).not.toHaveCount(0)
    await expect(page.getByRole('region', { name: title })).toHaveCount(0)
    await context.close()
  }
})
