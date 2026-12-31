import { expect, test } from './support/bench.ts'
test('pictures of the parts', async ({ bench, browser }) => {
  test.setTimeout(110_000)
  for (const [name, options] of [['light', { viewport: { width: 1440, height: 900 } }], ['dark', { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }], ['phone', { viewport: { width: 390, height: 844 }, hasTouch: true }]] as const) {
    const context = await browser.newContext({ ...options, deviceScaleFactor: 2 })
    await bench.signInAs(context, 'Adam Admin', { panorama: ['administrator'] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/panorama/new-parts`)
    await expect(page.getByRole('heading', { level: 1, name: 'New parts' })).toBeVisible()
    await page.waitForTimeout(900)
    await page.screenshot({ path: `/tmp/rdy2/shot-${name}.png` })
    if (name === 'phone') {
      await page.getByRole('button', { name: /All pages$/ }).click()
      await page.waitForTimeout(500)
      await page.screenshot({ path: '/tmp/rdy2/shot-menu.png' })
      console.log('links', await page.getByRole('navigation', { name: 'Pages' }).getByRole('link').count())
    }
    await context.close()
  }
})
