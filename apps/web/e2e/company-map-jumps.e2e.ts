/**
 * What somebody reads in the company map stays where it is, also when its answers come one after the other, as over a slow line (#2516, #2481): what stands below a part
 * that waits for its answer is not seen before it (`@nexgile/ui/from-above`). Chromium measures what moves.
 */
import type { Page } from '@playwright/test'
import { asPerson, entriesPath, openEntry, readEntry, sendDrafts } from './support/company-map.ts'
import { ask, askable, counted, ended, openAsk, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { card, words } from './support/company-map-drafts.ts'
import { deliveries, makeWatch } from './support/company-map-watched.ts'
import { closeShop } from './support/databases.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { moves } from './support/moves.ts'
import { platformClient } from './support/platform.ts'

// each has its organisation, and opens pages one after the other for a minute or two
test.describe.configure({ mode: 'parallel' })

/** `order`: in which the answers come, another one in each. */
const WINDOWS = [{ window: 'on a computer', size: { width: 1440, height: 900 }, isPhone: false, order: 7 }, { window: 'on a phone', size: { width: 390, height: 844 }, isPhone: true, order: 8 }]
/** Each page of the map, without the page of one entry. */
const PAGES = ['graph', 'entries', 'entries?page=new', 'watched', 'sources', 'sources/company', 'notes', 'ask', 'drafts', 'drafts/new', 'versions', 'quality']
const movesIn = async (page: Page, org: TestOrg, paths: readonly string[], order: number): Promise<string[]> => {
  const found: string[] = []
  for (const path of paths) await test.step(path, async () => found.push(...(await moves(page, `/o/${org.slug}/map/${path}`, order))))
  return found
}

for (const { window, size, isPhone, order } of WINDOWS) {
  // a finger needs a larger button, so the head of the page is higher
  test.describe(window, () => {
    test.use({ viewport: size, hasTouch: isPhone })
    test(`${window} nothing moves away on any page of a map with entries, questions and a draft`, async ({ browserName, page, org, scriptedModel }) => {
      test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
      test.setTimeout(240_000)
      const source = await deliveries(page, org)
      const { shop } = await askable(page, org)
      try {
        await makeWatch(page, org)
        await useModel(org, await scriptedModel(() => counted()))
        await openAsk(page, org)
        const question = await ask(page, 'How many customers do we have?')
        await ended(question, 'card')
        const asked = await question.getAttribute('data-asked')
        await page.goto(`/o/${org.slug}/map/drafts/new`)
        await page.locator('[data-draft-model]').selectOption({ label: words('form.noModel') })
        await page.locator('[data-begin-draft]').click()
        // while the agent drafts, new proposals come into the map, and the page shows them
        await expect(card(page).locator('[data-run-state]')).toHaveAttribute('data-run-state', /^(asking|done)$/, { timeout: 60_000 })
        const run = new URL(page.url()).pathname.split('/map/')[1]!
        expect(await movesIn(page, org, [...PAGES, 'sources/erp', `ask?question=${asked}`, run], order)).toEqual([])
      } finally {
        await Promise.all([source.close(), closeShop(shop)])
      }
    })

    test(`${window} nothing moves away in a map that is empty, for its owner and for somebody who only reads`, async ({ browserName, browser, page, org, addMember }) => {
      test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
      test.setTimeout(240_000)
      await setCompanyMap(page, org, true)
      await addMember(org, 'viewer@acme.test', 'viewer')
      expect(await movesIn(page, org, PAGES, order)).toEqual([])
      await asPerson(browser, org, 'viewer@acme.test', async (theirs) => {
        await theirs.setViewportSize(size)
        expect(await movesIn(theirs, org, PAGES, order)).toEqual([])
      })
    })
  })

  test(`${window} the page of an entry fills from the top down, and nothing on it moves away`, async ({ browserName, page, org }) => {
    test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
    test.setTimeout(240_000)
    const source = await deliveries(page, org)
    try {
      await sendDrafts(page, org, [{ kind: 'word', content: { source: { kind: 'person', ref: 'Olivia', place: 'takings' }, id: 'takings', title: 'Takings', description: 'What comes in.' } }])
      await page.setViewportSize(size)
      const found: string[] = []
      for (const entry of ['number/on-time', 'object/delivery', 'word/takings']) {
        for (const turn of [7, 8]) await test.step(`${entry}, order ${turn}`, async () => found.push(...(await moves(page, entriesPath(org, `entry=${entry}`), turn, { part: '[data-uses]' }))))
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
