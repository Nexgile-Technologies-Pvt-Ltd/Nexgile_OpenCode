/**
 * The walk of people without rights through the whole company map (PRV-3, PRV-6), on the local stack: one company in two systems, and the second one is for its owner alone.
 *
 * - Mia may write in the map and ask Support. She opens every page where the other system could show, looks for it by its words, types the addresses of its entries, and asks for its number. All that
 *   the platform sends to her browser on this way is looked through: no name, no id and no table of the other system is in it.
 * - Victor looks at the map and changes nothing: no page has a button for it.
 * - Grace, of another company, finds nothing at any of these addresses, not even the name of the company.
 * - Then Mia leaves the company while she has the map open.
 */
import type { Browser, Page, Request } from '@playwright/test'
import { ask, call, keptInBrowser, noMapTours, openAsk, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { approveAll, card, readEntry, rows, sendDrafts } from './support/company-map.ts'
import { change, readConnection, setDatabases } from './support/databases.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { TURNOVER_IN_ALL, twoSources, type TwoSources } from './support/two-sources.ts'

let sources: TwoSources | undefined
test.beforeEach(() => { test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not') })
test.afterEach(async ({ page, org }) => {
  if (!sources) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await sources.close()
  sources = undefined
})

/** Every page of the map, and every other one on which it shows. */
const PAGES = ['map', 'map/graph', 'map/entries', 'map/sources', 'map/notes', 'map/ask', 'map/drafts', 'map/versions', 'map/quality', 'home', 'agents', 'agents/data', 'settings/databases', 'settings/ai', 'settings']
/** What is hidden, by its address. */
const HIDDEN = ['map/entries?entry=object/invoice', 'map/entries?entry=number/turnover', 'map/graph?entry=object/debtor', 'map/sources/erp', 'map/entries?source=database%20erp', 'map/versions?entry=number/turnover']

async function as(browser: Browser, org: TestOrg, email: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ viewport: WIDE })
  try {
    const page = await context.newPage()
    await signInAs(page, email, '/account')
    if (email.endsWith('@acme.test')) await noMapTours(page, org)
    await use(page)
  } finally {
    await context.close()
  }
}
/** What the platform says to this browser from now on, by its address. What the person wrote themselves comes back in it. */
function listensTo(page: Page): { all: Array<{ url: string; text: string }>; isQuiet(): Promise<void> } {
  const all: Array<{ url: string; text: string }> = []
  const open = new Set<Request>()
  let last = Date.now()
  const counts = (request: Request): boolean => { const { pathname } = new URL(request.url()); return pathname.startsWith('/api/') && !/\/(events|live|stream)$/.test(pathname) }
  const ends = (request: Request) => { if (open.delete(request)) last = Date.now() }
  // on a slow computer a page whose program is still on its way has asked for nothing yet
  let isLeaving = false
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) isLeaving = true
    if (counts(request) || request.resourceType() === 'script') { open.add(request); last = Date.now() }
  })
  // what the page before had asked for ends with it, and the browser does not always say so
  page.on('framenavigated', (frame) => { if (isLeaving && frame === page.mainFrame()) { isLeaving = false; open.clear(); last = Date.now() } })
  page.on('requestfinished', (request) => { if (!counts(request)) ends(request) })
  page.on('requestfailed', ends)
  page.on('response', async (answer) => {
    if (!counts(answer.request())) return
    const { pathname, search } = new URL(answer.url())
    await answer.text().then((text) => all.push({ url: `${answer.status()} ${pathname}${search}`, text }), () => undefined)
    ends(answer.request())
  })
  return { all, isQuiet: async () => { await expect.poll(() => (open.size > 0 || Date.now() - last <= 700 ? ['asked just now', ...[...open].map((one) => `${one.method()} ${one.url()}`)] : []), { timeout: 30_000, message: 'the page goes on asking' }).toEqual([]) } }
}
type Heard = ReturnType<typeof listensTo>
/** The page stands there with all that it asked for. */
async function opens(page: Page, org: TestOrg, heard: Heard, path: string): Promise<string> {
  await page.goto(`/o/${org.slug}/${path}`)
  await expect(page.locator('main')).not.toBeEmpty({ timeout: 60_000 })
  await heard.isQuiet()
  await expect(page.getByText(en('common.loading')).filter({ visible: true })).toHaveCount(0, { timeout: 30_000 })
  await heard.isQuiet()
  return page.locator('body').innerText()
}

/** Two systems and a map over both. The second one is for the owner alone, and its connection has a name that is nowhere else. `signs`: everything by which somebody would know of it. */
async function world(page: Page, org: TestOrg): Promise<{ signs: string[] }> {
  sources = await twoSources(page, org)
  const { id, name } = await readConnection(page.request, org, sources.erp)
  const secret = `Kontor-${id.slice(-6)}`
  await change(page.request, org, id, { name: secret, about: `Books of ${secret}.`, audience: { of: 'people', people: [org.owner.userId] } })
  const { entries } = await platformClient(page.request).call('companyMap.list', { params: { orgId: org.id }, query: {} })
  expect(entries.map(({ kind, id: one }) => `${kind}/${one}`)).toEqual(expect.arrayContaining(['object/invoice', 'number/turnover', 'thing/customer', 'object/account']))
  return { signs: [name, secret, id, 'erp', 'sales.invoices', 'sales.debtors', 'object/invoice', 'object/debtor', 'number/turnover', 'Invoice', 'Debtor', 'Turnover', 'customer_no', 'amount'] }
}
const IS = (sign: string) => new RegExp(`(?<![A-Za-z0-9])${sign.replaceAll(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![A-Za-z0-9])`)
const found = (signs: readonly string[], text: string): string[] => signs.filter((sign) => IS(sign).test(text))
const around = (text: string, sign: string): string => text.slice(Math.max(0, text.search(IS(sign)) - 80), text.search(IS(sign)) + 80)
/** What of `signs` came to this browser, with the words around it. */
const came = (heard: Heard, signs: readonly string[]): string[] => heard.all.flatMap(({ url, text }) => { const all = found(signs, text); return all.length === 0 ? [] : [`${url}: ${all.join(', ')} … ${around(text, all[0]!)}`] })

test('somebody who may ask one of two systems hears nothing of the other one, on any page and in no answer of the platform', async ({ page, org, addMember, browser, scriptedModel }) => {
  test.setTimeout(300_000)
  const { signs } = await world(page, org)
  await useModel(org, await scriptedModel(() => call('count_with_map', { query: TURNOVER_IN_ALL, check_query: TURNOVER_IN_ALL, row: 'last', unit: 'EUR', checked_how: 'The same' })))
  await addMember(org, 'editor@acme.test', 'editor')
  const seen: string[] = []
  await as(browser, org, 'editor@acme.test', async (mia) => {
    const heard = listensTo(mia)
    for (const path of PAGES) {
      const text = await opens(mia, org, heard, path)
      if (found(signs, text).length > 0) seen.push(`on the page ${path}: ${found(signs, text).join(', ')}`)
      if (['map/graph', 'map/entries', 'map/sources'].includes(path)) await shot(mia, `walk-mia-${path.split('/')[1]}`)
      // what is for her is there: an empty page would hide everything
      if (path === 'map/entries') expect((await rows(mia)).sort()).toEqual(['link/complaint-account', 'object/account', 'object/complaint', 'thing/customer'])
    }
    for (const path of HIDDEN) await opens(mia, org, heard, path)
    await shot(mia, 'walk-mia-hidden')
    await opens(mia, org, heard, 'map/entries')
    await mia.getByRole('searchbox').first().fill('Turnover')
    await expect(mia.locator('[data-map-row]')).toHaveCount(0)
    await openAsk(mia, org)
    await expect(mia.locator('main')).toContainText('Support')
    const one = await ask(mia, 'What is our turnover?')
    await expect(one).toHaveAttribute('data-asked-state', /^(none|no|failed)$/, { timeout: 60_000 })
    await expect(one.locator('[data-answer-number]')).toHaveCount(0)
    await shot(mia, 'walk-mia-ask')
    await inBothThemes(mia)
    await heard.isQuiet()
    expect(heard.all.length).toBeGreaterThan(100)
    expect([...seen, ...came(heard, signs)]).toEqual([])
  })
})

/** What somebody can press or write into on this page, by its name, without the tabs. */
const pressable = (page: Page): Promise<string[]> => page.locator('main').locator('button, a, input, textarea, select, [role="button"], [role="menuitem"]').filter({ visible: true }).evaluateAll((them) =>
  them.filter((one) => !one.closest('[role="tablist"], nav')).map((one) => (one.getAttribute('aria-label') ?? (one.textContent || (one as HTMLInputElement).placeholder || '')).trim()))
/** How the name of a button begins that changes something, or that asks a model or a source for something. */
const CHANGES = /^(?:New|Add|Change|Edit|Save|Approve|Reject|Take out|Take away|Give|Let|Not right|Bring|Connect|Measure|Upload|Send|Ask|Begin|Join|Separate|Stop|Start)\b/
const WORD = { id: 'big-customer', title: 'Big customer', description: 'One of the ten that buy most.', source: { kind: 'person', ref: 'Olivia Owner' } }

test('a viewer reads what was approved and finds nothing on any page that changes the map, and the platform refuses them every change', async ({ page, org, addMember, browser }) => {
  test.setTimeout(300_000)
  const { signs } = await world(page, org)
  await sendDrafts(page, org, [{ kind: 'word', content: WORD }])
  await approveAll(page, org, ['word/big-customer'])
  await addMember(org, 'viewer@acme.test', 'viewer')
  const pages = [...PAGES.filter((one) => one.startsWith('map')), 'map/entries?entry=word/big-customer', 'map/graph?entry=word/big-customer', 'map/versions?entry=word/big-customer', 'map/sources/support', 'map/entries?entry=thing/customer']
  // the same page for the owner has what changes it: the list below would see it
  const owner = listensTo(page)
  await opens(page, org, owner, 'map/entries?entry=word/big-customer')
  const changes = async (): Promise<string[]> => (await pressable(page)).filter((name) => CHANGES.test(name))
  await expect.poll(changes, { timeout: 30_000 }).toEqual(expect.arrayContaining(['New entry', 'Let the agent draft', 'Change', 'Take out', 'Give to somebody else']))
  const changing = await changes()
  await as(browser, org, 'viewer@acme.test', async (victor) => {
    const heard = listensTo(victor)
    const wrote: string[] = []
    // where somebody is in the graph is no change of the map
    victor.on('request', (request) => { const { pathname } = new URL(request.url()); if (request.method() !== 'GET' && /\/compan(y-map|ies)/.test(pathname) && !pathname.endsWith('/graph/here')) wrote.push(`${request.method()} ${pathname}`) })
    const there = new Map<string, string[]>()
    for (const path of pages) {
      const text = await opens(victor, org, heard, path)
      there.set(path, await pressable(victor))
      expect(text, path).not.toContain(en('companyMap.sources.refused.notAllowed'))
      if (path === 'map/entries') expect(await rows(victor)).toEqual(['word/big-customer'])
      await shot(victor, `walk-victor-${path.replaceAll(/[^a-z]+/g, '-')}`)
    }
    expect([...there].flatMap(([path, names]) => names.filter((name) => CHANGES.test(name) || changing.includes(name)).map((name) => `${path}: ${name}`))).toEqual([])
    expect(wrote).toEqual([])
    expect(came(heard, [...signs, 'Support', 'sales.accounts'])).toEqual([])
    const client = platformClient(victor.request)
    const entry = await readEntry(page, org, 'word/big-customer')
    const at = { params: { orgId: org.id, kind: 'word' as const, entryId: WORD.id } }
    const refused = (trying: Promise<unknown>): Promise<unknown> => trying.then(() => 'done', (error: { status?: number }) => error.status)
    expect(await Promise.all([
      refused(client.call('companyMap.decide', { ...at, body: { decision: 'approve', seen: entry.digest, revision: entry.revision } })),
      refused(client.call('companyMap.decide', { ...at, body: { decision: 'take_out', revision: entry.revision } })),
      refused(sendDrafts(victor, org, [{ kind: 'word', content: { ...WORD, id: 'mine' } }])),
      refused(client.call('companySources.list', { params: { orgId: org.id }, query: {} })),
    ])).toEqual([403, 403, 403, 403])
    expect(await readEntry(page, org, 'word/big-customer')).toEqual(entry)
  })
})

test('a person of another company finds nothing at any address of the map, not even the name of the company', async ({ page, org, browser }) => {
  test.setTimeout(300_000)
  const { signs } = await world(page, org)
  await as(browser, org, 'owner@globex.test', async (grace) => {
    const heard = listensTo(grace)
    const all = [org.name, org.id, 'Support', 'sales.accounts', 'object/account', 'Complaint', ...signs]
    for (const path of [...PAGES, ...HIDDEN, 'map/entries?entry=object/account', 'map/sources/support']) expect(found(all, await opens(grace, org, heard, path)), path).toEqual([])
    await shot(grace, 'walk-grace')
    // her own address of the organisation comes back in what she asked with
    expect(came(heard, all)).toEqual([])
    const ways = ['company-map', 'company-map/graph', 'company-map/sources', 'company-map/versions', 'company-map/entries/object/account', 'company-map/files', 'company-map/ask/start', 'company-map/quality']
    const answers = await Promise.all(ways.map((way) => grace.request.get(`/api/v1/orgs/${org.id}/${way}`).then(async (answer) => [answer.status(), found(all, await answer.text())])))
    expect(answers).toEqual(ways.map(() => [404, []]))
  })
})

test('somebody leaves the company while the map is open: nothing of it comes any more, and nothing stays in the browser', async ({ page, org, addMember, browser }) => {
  test.setTimeout(300_000)
  await world(page, org)
  const userId = await addMember(org, 'editor@acme.test', 'editor')
  await as(browser, org, 'editor@acme.test', async (mia) => {
    const heard = listensTo(mia)
    await opens(mia, org, heard, 'map/entries?entry=object/complaint')
    await expect(card(mia)).toContainText('What a customer complained about.')
    await platformClient(page.request).call('orgs.members.remove', { params: { orgId: org.id, userId: String(userId) } })
    await heard.isQuiet()
    heard.all.length = 0
    // the page mostly hears of it by itself and is closed already; who is faster presses on, and gets the same
    const main = mia.locator('main')
    await mia.locator('[data-map-row="object/account"]').click({ timeout: 2_000 }).catch(() => undefined)
    await heard.isQuiet()
    await expect(main).toContainText(org.name)
    await shot(mia, 'walk-mia-left')
    const ofMap = ['Complaint', 'Account', 'Customer', 'Support', 'sales.complaints', 'object/complaint']
    expect(found(ofMap, await main.innerText())).toEqual([])
    expect(came(heard, ofMap)).toEqual([])
    expect(heard.all.filter(({ url }) => url.includes('/company-map') && !url.startsWith('404'))).toEqual([])
    expect(await platformClient(mia.request).call('companyMap.list', { params: { orgId: org.id }, query: {} }).then(() => 'read', (error: { status?: number }) => error.status)).toBe(404)
    // what the browser keeps for the next time holds no word of the map either
    expect(found(ofMap, await keptInBrowser(mia))).toEqual([])
    for (const path of ['map/entries', 'map/graph', 'map/sources/support']) expect(found(ofMap, await opens(mia, org, heard, path)), path).toEqual([])
  })
})
