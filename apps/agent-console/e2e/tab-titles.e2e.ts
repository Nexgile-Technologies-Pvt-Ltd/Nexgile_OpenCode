/**
 * The title of the tab (#2215): who has several parts of a page open, or looks into the history of the browser, can tell them apart. It names what
 * is open first, then the page. The first part of a page is the page itself. For somebody with several areas it names the area too.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { BASE_AREA, madeBase } from './support/bases.ts'
import { expect, test, type Bench } from './support/bench.ts'

const EVERY_ROLE = ['administrator', 'operator', 'auditor', 'builder', 'approver']
const visitor = async (context: BrowserContext, bench: Bench, ...areas: string[]): Promise<Page> => {
  await bench.signInAs(context, 'Tilda Titles', Object.fromEntries(areas.map((area) => [area, EVERY_ROLE])))
  return await context.newPage()
}
/** Each part has a title of its own, and it begins with the words on its tab. */
async function titled(page: Page, address: string, parts: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, title] of Object.entries(parts)) {
    await page.goto(`${address}${path}`)
    await expect(page, path).toHaveTitle(title)
  }
}

test('the parts of Memory and of Starts have a title of their own', async ({ context, bench }) => {
  const page = await visitor(context, bench, 'annals', 'sundial', 'keyhole')
  await titled(page, `${bench.address}/areas/annals/memory`, {
    '': 'Memory · Annals · Nexgile Console', '/repair': 'To repair · Memory · Annals', '/activity': 'Activity · Memory · Annals', '/try': 'Try it · Memory · Annals', '/waiting': 'Waits for a yes · Memory · Annals',
  })
  await titled(page, `${bench.address}/areas`, { '/sundial/starts/clock': 'By the clock · Starts · Sundial', '/keyhole/starts/systems': 'By other systems · Starts · Keyhole' })
})

test('the parts of a run and of a knowledge base name the run and the base', async ({ context, bench }) => {
  const { id } = await bench.tell('run', { caseKey: 'INV-titles', events: [{ type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'person-1' }, input: { invoiceId: 'INV-1', customer: 'Ada Example' } }] })
  const page = await visitor(context, bench, 'finance', BASE_AREA)
  await titled(page, `${bench.address}/areas/finance/runs/${id}`, { '': 'INV-titles · Finance · Nexgile Console', '/steps': 'Steps · INV-titles · Finance', '/events': 'Everything · INV-titles · Finance' })
  const base = await madeBase(bench, { title: 'House rules' })
  await titled(page, `${bench.address}/areas/${BASE_AREA}/knowledge-bases/${base}`, { '': 'House rules · Knowledge bases · Scriptorium', '/versions': 'Versions · House rules · Scriptorium' })
})

test('with one area the title does not name it', async ({ context, bench }) => {
  const page = await visitor(context, bench, 'annals')
  await titled(page, `${bench.address}/areas/annals/memory`, { '': 'Memory · Nexgile Console', '/repair': 'To repair · Memory' })
})
