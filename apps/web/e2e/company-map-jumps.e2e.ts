/**
 * What somebody reads on the page of an entry stays where it is, also when its answers come one after the other, as over a slow line (#2516): what stands below a part
 * that waits for its answer is not seen before it (`@nexgile/ui/from-above`). Chromium measures what moves.
 */
import { entriesPath, openEntry, readEntry, sendDrafts } from './support/company-map.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { deliveries } from './support/company-map-watched.ts'
import { expect, test } from './support/fixtures.ts'
import { moves } from './support/moves.ts'
import { platformClient } from './support/platform.ts'

for (const { window, size } of [{ window: 'on a computer', size: { width: 1440, height: 900 } }, { window: 'on a phone', size: { width: 390, height: 844 } }]) {
  test(`${window} the page of an entry fills from the top down, and nothing on it moves away`, async ({ browserName, page, org }) => {
    test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
    test.setTimeout(240_000)
    const source = await deliveries(page, org)
    try {
      await sendDrafts(page, org, [{ kind: 'word', content: { source: { kind: 'person', ref: 'Olivia', place: 'takings' }, id: 'takings', title: 'Takings', description: 'What comes in.' } }])
      await page.setViewportSize(size)
      const found: string[] = []
      for (const entry of ['number/on-time', 'object/delivery', 'word/takings']) {
        for (const order of [7, 8]) await test.step(`${entry}, order ${order}`, async () => found.push(...(await moves(page, entriesPath(org, `entry=${entry}`), order, { part: '[data-uses]' }))))
      }
      expect(found).toEqual([])
    } finally {
      await source.close()
    }
  })
}

test('an entry that was taken out says who uses it still, and waits for nothing', async ({ page, org }) => {
  await setCompanyMap(page, org, true)
  await sendDrafts(page, org, [{ kind: 'word', content: { source: { kind: 'person', ref: 'Olivia', place: 'takings' }, id: 'takings', title: 'Takings', description: 'What comes in.' } }])
  const { revision } = await readEntry(page, org, 'word/takings')
  await platformClient(page.request).call('companyMap.decide', { params: { orgId: org.id, kind: 'word', entryId: 'takings' }, body: { decision: 'take_out', revision } })
  await openEntry(page, org, 'word/takings')
  await expect(page.locator('[data-map-pane] [data-uses]')).toBeVisible()
  await expect(page.locator('[data-map-pane] [data-answer-waits]')).toHaveCount(0)
})
