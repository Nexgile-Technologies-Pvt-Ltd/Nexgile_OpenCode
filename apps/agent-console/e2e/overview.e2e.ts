/** The first page of an area: what its rules for texts are, and what nobody looks at (SHP-3). */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'

test('what is looked for in texts, and what not', async ({ browser, bench }) => {
  for (const { locale, title, nobody, limit, card } of [
    { locale: 'en-GB', title: 'What is looked for in texts', nobody: 'Nobody looks for this', limit: 'Text in pictures, scans, sound and video.', card: 'Hidden everywhere' },
    { locale: 'de-DE', title: 'Wonach in Texten gesucht wird', nobody: 'Danach sucht niemand', limit: 'Text in Bildern, Scans, Ton und Video.', card: 'Überall verborgen' },
  ]) {
    const context = await browser.newContext({ locale, viewport: { width: 320, height: 700 } })
    await bench.signInAs(context, 'Ada', { finance: ['approver'] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/finance/overview`)
    const section = page.getByRole('region', { name: title })
    await expect(section.getByRole('heading', { name: nobody })).toBeVisible()
    await expect(section.getByRole('listitem').filter({ hasText: limit })).toBeVisible()
    await expect(section.getByRole('term')).toHaveCount(11)
    await expect(section.getByRole('definition').first()).toHaveText(card)
    // nothing is cut off on a narrow page
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await expectAccessible(page)
    await context.close()
  }
})
