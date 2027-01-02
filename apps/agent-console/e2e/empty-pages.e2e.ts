/**
 * Somebody reads far down a list while others go on working (#1979): what stood on their page is decided, deleted or taken back, or the list ended
 * with the page before. The page may then say nothing about the whole list, such as "No draft waits", and it leads back.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { BASE_AREA, madeBase, rule } from './support/bases.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { FACT_AREA, KINDS, PLANT, PLANT_FACTS } from './support/facts.ts'

const main = (page: Page) => page.getByRole('main')
const NOTHING = 'There is nothing on this page. Go back to the beginning of the list.'
const EVERY_ROLE = ['administrator', 'operator', 'auditor', 'builder', 'approver']
/** Where a page begins. Nobody has such an entry: the answer is made of the one of the first page. */
const PLACE = '2027-01-04T08:00:00.000Z~0198b3c2-7f10-7a44-9d1e-3b1f0c5a2e11'

interface List {
  /** Its page. */
  area: string
  path: string
  /** What its address says of the place. */
  place: Record<string, string>
  /** What else stands in its address. Where the charts of runs are on, the page shows them first. */
  show?: string
  /** The field of the answer that has its entries, or the one of the two that it has. */
  of: string | readonly string[]
  /** What stands there, when it is not `NOTHING`. */
  says?: string
  /** The way back. */
  back: string
}

/** The list of before, and the one that comes with the charts. */
const RUNS = ['runs', 'rows']

/** Lists whose pages stand in the address, by the page on which they are. */
const LISTS: readonly List[] = [
  { area: 'finance', path: 'agents', place: { from: '50' }, of: 'agents', back: 'The ones before' },
  { area: 'finance', path: 'releases', place: { before: PLACE }, of: 'releases', back: 'The newest ones' },
  { area: 'finance', path: 'access', place: { after: 'somebody' }, of: 'people', back: 'To the first' },
  { area: 'finance', path: 'access', place: { before: PLACE }, of: 'keys', back: 'The newest ones' },
  { area: 'finance', path: 'access/roles', place: { after: PLACE }, of: 'times', back: 'To the first' },
  { area: 'finance', path: 'inbox', place: { after: PLACE }, of: 'entries', back: 'To the first' },
  { area: 'finance', path: 'runs', show: 'list', place: { before: PLACE }, of: RUNS, back: 'To the newest' },
  { area: 'vista', path: 'runs', place: { before: PLACE }, of: RUNS, back: 'To the newest' },
  { area: 'thaler', path: 'alerts/told', place: { after: PLACE }, of: 'entries', back: 'The newest ones' },
  { area: 'silo', path: 'files', place: { before: PLACE }, of: 'files', says: 'There are no older files.', back: 'To the newest' },
  { area: 'lagoon', path: 'channels', place: { after: PLACE }, of: 'links', back: 'To the first' },
  { area: 'sundial', path: 'starts/clock', place: { after: 'refunds.refund.nightly' }, of: 'schedules', back: 'Back to the first ones' },
  { area: 'keyhole', path: 'starts/systems', place: { after: 'orders.returns.desk' }, of: 'addresses', back: 'Back to the first ones' },
  { area: 'beacon', path: 'programs/calls', place: { before: PLACE }, of: 'calls', back: 'The newest ones' },
  { area: 'ropewalk', path: 'changes', place: { before: '7' }, of: 'changes', back: 'The newest ones' },
  { area: 'chronicle', path: 'evidence', place: { before: '2027-01-04T08:00:00.000Z~faults/3/0198b3c2-7f10-7a44-9d1e-3b1f0c5a2e11' }, of: 'exceptions', back: 'The newest ones' },
  { area: 'chronicle', path: 'evidence', place: { changesBefore: '2027-01-04T08:00:00.000Z~7' }, of: 'changes', back: 'The newest ones' },
  { area: 'annals', path: 'memory', place: { after: PLACE }, of: 'memories', back: 'The newest ones' },
  { area: 'annals', path: 'memory/waiting', place: { after: PLACE }, of: 'proposals', says: 'There is nothing more here. Go back to the newest ones.', back: 'The newest ones' },
  { area: 'mailroom', path: 'memory/values', place: { after: PLACE }, of: 'values', back: 'The newest ones' },
]

/** Whoever asks for a page behind the first one gets an answer without entries, as after the work of others. */
async function emptyBehindTheFirst(page: Page, of: string | readonly string[]): Promise<void> {
  await page.route(
    (url) => url.pathname.includes('/api/v1/areas/') && !url.pathname.endsWith('/events') && ['after', 'before', 'from'].some((name) => url.searchParams.has(name)),
    async (route) => {
      const url = new URL(route.request().url())
      for (const name of ['after', 'before', 'from']) url.searchParams.delete(name)
      const response = await route.fetch({ url: url.toString() })
      const answer = await response.json()
      const field = [of].flat().find((one) => Array.isArray(answer[one]))
      await route.fulfill({ response, json: field === undefined ? answer : { ...answer, [field]: [], next: null, ...('more' in answer && { more: false }) } })
    },
  )
}

async function opened(bench: Bench, context: BrowserContext, { area, path, show, place, of }: List): Promise<Page> {
  await bench.signInAs(context, 'Ada of the lists', { [area]: EVERY_ROLE })
  const page = await context.newPage()
  await emptyBehindTheFirst(page, of)
  await page.goto(`${bench.address}/areas/${area}/${path}?${new URLSearchParams({ ...(show && { show }), ...place })}`)
  return page
}

for (const list of LISTS) {
  test(`${list.path} of ${list.area}, by ${Object.keys(list.place).join()}: an empty page behind the first one says nothing about the list, and leads back`, async ({ context, bench }) => {
    const page = await opened(bench, context, list)
    await expect(main(page).getByText(list.says ?? NOTHING)).toHaveCount(1)
    await main(page).getByRole('button', { name: list.back, exact: true }).click()
    await expect(main(page).getByText(list.says ?? NOTHING)).toHaveCount(0)
    await expect.poll(() => Object.keys(list.place).filter((name) => new URL(page.url()).searchParams.has(name))).toEqual([])
    // the button is gone. The keyboard goes on at the heading of the list or of the page
    await expect(page.locator(':focus')).toHaveRole('heading')
  })
}

test('what stands on the pages of a knowledge base', async ({ context, bench }) => {
  const id = await madeBase(bench, { area: FACT_AREA, title: 'The plant', changes: [PLANT] })
  await bench.tell('facts', { area: FACT_AREA, base: id, ...KINDS, facts: PLANT_FACTS, isWaiting: true })
  const at = `knowledge-bases/${id}`
  const uuid = '0198b3c2-7f10-7a44-9d1e-3b1f0c5a2e11'
  for (const [path, place, of, back] of [
    [at, 'canteen', 'documents', 'To the beginning'], [`${at}/test/questions`, uuid, 'questions', 'To the newest'], [`${at}/test/questions?state=draft`, uuid, 'questions', 'To the newest'],
    [`${at}/facts/waiting`, `7~${uuid}`, 'documents', 'To the beginning'], [`${at}/facts/names`, '1~2', 'pairs', 'To the beginning'],
  ] as const) {
    const [address, query = ''] = path.split('?')
    const page = await opened(bench, context, { area: FACT_AREA, path: address!, place: { ...Object.fromEntries(new URLSearchParams(query)), after: place }, of, back })
    await expect(main(page).getByText(NOTHING), path).toHaveCount(1)
    if (path.endsWith('draft')) await expectAccessible(page)
    await main(page).getByRole('button', { name: back, exact: true }).click()
    await expect(main(page).getByText(NOTHING), path).toHaveCount(0)
    await expect.poll(() => new URL(page.url()).searchParams.has('after')).toBe(false)
    await expect(page.locator(':focus'), path).toHaveRole('heading')
    await page.close()
  }
})

test('the drafts of a model: a colleague decides the last ones of the second page while somebody reads them', async ({ page, context, bench }) => {
  const id = await madeBase(bench, { title: 'Rules', changes: [[rule('late')]] })
  await bench.signInAs(context, 'Ada of the drafts', { [BASE_AREA]: ['administrator', 'support'] })
  const api = `${bench.address}/api/v1/areas/${BASE_AREA}/knowledge-bases/${id}/questions`
  const headers = { origin: new URL(bench.address).origin }
  for (let number = 1; number <= 51; number++) expect((await page.request.post(api, { headers, data: { question: `Question ${number}?`, right: [] } })).ok()).toBe(true)
  await page.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${id}/test/questions`)
  const cards = main(page).locator('[data-question]')
  await expect(cards).toHaveCount(50)
  await main(page).getByRole('button', { name: 'Next questions', exact: true }).click()
  await expect(cards).toHaveCount(1)
  await expect(cards).toContainText('Question 1?')
  const [first] = (await (await page.request.get(`${api}?limit=1&search=${encodeURIComponent('Question 1?')}`)).json()).questions
  expect((await page.request.post(`${api}/remove`, { headers, data: { questions: [first.id] } })).ok()).toBe(true)
  await page.reload()
  await expect(main(page)).toContainText(NOTHING)
  await expect(main(page)).not.toContainText('There is no known question yet.')
  await main(page).getByRole('button', { name: 'To the newest', exact: true }).click()
  await expect(cards).toHaveCount(50)
  // fifty are left. The list ends with its page, and does not lead to an empty one
  await expect(main(page).getByRole('button', { name: 'Next questions', exact: true })).toHaveCount(0)
})
