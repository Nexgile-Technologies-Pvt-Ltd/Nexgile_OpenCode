/**
 * The settings of an organisation and of an account: what stands on the page stays in its place while the answers of the page come one after the other, as over a slow
 * line (`shell/use-fills-from-above.ts`). Chromium measures what moves. Pages of Specs: `specs/specs-jumps.e2e.ts`.
 */
import { expect, signInAs, test } from './support/fixtures.ts'
import { moves } from './support/moves.ts'

const WINDOWS = [
  { window: 'on a computer', size: { width: 1440, height: 900 } },
  { window: 'on a phone', size: { width: 390, height: 844 } },
]

for (const { window, size } of WINDOWS) {
  test(`${window} the parts of the settings stay in their place while the answers of the page come one after the other`, async ({ browserName, page, org }) => {
    test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
    test.setTimeout(240_000)
    const found: string[] = []
    await page.setViewportSize(size)
    await signInAs(page, 'owner@acme.test')
    for (const path of [`/o/${org.slug}/settings/general`, `/o/${org.slug}/settings/members`, `/o/${org.slug}/settings/ai`, `/o/${org.slug}/settings/network`, '/account/profile', '/account/notifications']) {
      for (const order of [7, 8]) await test.step(`${path}, order ${order}`, async () => found.push(...(await moves(page, path, order))))
    }
    expect(found).toEqual([])
  })
}
