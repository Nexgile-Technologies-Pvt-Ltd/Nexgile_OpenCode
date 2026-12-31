import { expect, test } from './support/bench.ts'
import { settled } from './support/settled.ts'
test.use({ deviceScaleFactor: 2, viewport: { width: 1440, height: 1000 } })
test('pictures', async ({ page, context, bench }) => {
  const tell = (command: string, input: object) => bench.tell('inSystem', { system: 'confluence', command, input }) as Promise<any>
  const title = 'How we handle returns'
  const { page: number } = await tell('page', { space: 'SALES', title, text: 'A lamp can be returned within 14 days.\n\nAfter that it can be exchanged.' })
  await tell('change', { page: title, text: 'A lamp can be returned within 30 days.\n\nAfter that it can be exchanged.\n\nDamaged goods: see the list of cases.' })
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator', 'builder'] })
  const main = page.getByRole('main')
  const at = `${bench.address}/areas/visits/connections/ready/confluence?connection=confluence`
  await page.goto(at)
  await expect(main.getByRole('link', { name: 'Compare two versions of a page', exact: true })).toBeVisible()
  await settled(page)
  await page.screenshot({ path: '/tmp/adk/pic/act5-actions.png', fullPage: true })
  await page.goto(`${at}&action=compare-versions`)
  const form = main.getByRole('region', { name: /^Try it: / })
  await form.getByLabel(/^Number of the page/).first().fill(number)
  await form.getByLabel(/^Number of a version/).first().fill('1')
  await form.getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(main.locator('[data-line-by-line]')).toBeVisible({ timeout: 20_000 })
  await settled(page)
  await page.screenshot({ path: '/tmp/adk/pic/act5-compare.png' })
  await page.goto(`${at}&action=restrict-page`)
  await form.getByLabel(/^Number of the page/).first().fill(number)
  await form.getByRole('button', { name: 'Try it', exact: true }).click()
  await page.waitForTimeout(3_000)
  await settled(page)
  await page.screenshot({ path: '/tmp/adk/pic/act5-restrict.png' })
})
