/**
 * END-5 (#2215): one person who works for two organisations, such as a consultant with two customers, whose projects even have the same key.
 *
 * - Every page of the one, and then the same page of the other in the same tab, without loading the app again: no word of the first stands
 *   on it, also not in a field that the person had typed into.
 * - What the browser keeps of an organisation says of which one it is.
 * - The one removes the person, who stays signed in for the other: nothing of it is left in the browser, and everything of the other is.
 */
import type { APIRequestContext, Page } from '@playwright/test'
import { everyPartOf } from './support/admin.ts'
import { areas, settings } from './support/every-place.ts'
import { deleteOrg, expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { hasLoaded } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { recordOrg, signedInRequestContext, STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { steady } from './support/waits.ts'
import { example, makeProject } from './studio/support/projects.ts'
import { closeStudio, openStudio } from './studio/support/studio.ts'

test.use({ orgOwner: freshOwner('two-customers') })
test.beforeEach(() => test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not'))

/** All work lists the work at every customer at once, so what somebody looks for there is not of one of them. */
const OVER_ALL = ['/o/:orgSlug/agents/work']

/** A word that stands in everything of the one, and one that stands in everything of the other. */
const [OURS, THEIRS] = ['Ambergate', 'Birchwood'] as const
const KEY = 'SHOP'

interface Customer {
  org: TestOrg
  word: string
  ids: { project: string; studio: string }
  /** The documents of its spec. */
  documents: string[]
}

/** The same things in both, under the same keys and names of addresses. */
async function customer(request: APIRequestContext, org: TestOrg, word: string): Promise<Customer> {
  const client = platformClient(request)
  const params = { orgId: org.id }
  await client.call('orgs.update', { params, body: { name: `${word} Foods` } })
  await everyPartOf(org, 'on')
  await openStudio(request, org, { every: true })
  const project = await client.call('specs.projects.create', { params, body: { name: `${word} checkout`, key: KEY, visibility: 'organisation', description: `How ${word} takes money.` } })
  const at = { ...params, projectId: project.id }
  const spec = await client.call('specs.specs.create', { params: at, body: { name: 'checkout', type: 'feature', description: `${word} takes cards` } })
  for (const title of ['prices', 'discounts']) await client.call('specs.workItems.create', { params: at, body: { title: `${word} ${title}` } }, { idempotencyKey: crypto.randomUUID() })
  const studio = await makeProject(request, org, `${word} refunds`, example('refund'))
  return { org, word, ids: { project: project.id, studio: studio.id }, documents: spec.documents.map(({ id }) => id) }
}

/** As a link of the app goes there: without loading the app again. */
const follow = (page: Page, path: string) => page.evaluate((to) => {
  history.pushState({}, '', to)
  dispatchEvent(new PopStateEvent('popstate'))
}, path)

/** How long after the change to another organisation a word of the one before may still be drawn: the time in which a page makes room for the next. */
const MAKES_ROOM_MS = 250

/** From now on each picture that the page draws is read while the address is of the organisation `slug`. */
const watchFor = (page: Page, word: string, slug: string) => page.evaluate(([word, slug]) => {
  const w = window as unknown as { found?: Map<string, number>; stops?: boolean }
  const found = (w.found = new Map<string, number>())
  w.stops = false
  let since = 0
  const look = () => {
    if (w.stops) return
    if (location.pathname.startsWith(`/o/${slug}`)) {
      since ||= performance.now()
      const texts = [document.title, ...[...document.querySelectorAll('input, textarea')].map((field) => (field as HTMLInputElement).value)]
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      while (walk.nextNode()) if (!/^(?:SCRIPT|STYLE)$/.test(walk.currentNode.parentElement?.tagName ?? '')) texts.push(walk.currentNode.nodeValue ?? '')
      for (const one of document.querySelectorAll(`[aria-label*="${word}"], [title*="${word}"], [placeholder*="${word}"], [href*="${word}"]`)) texts.push(`attribute ${one.outerHTML.slice(0, 200)}`)
      for (const text of texts) if (text.includes(word)) found.set(text.trim().slice(0, 200), Math.round(performance.now() - since))
    }
    requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}, [word, slug] as const)
const foundBy = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { found?: Map<string, number>; stops?: boolean }
  w.stops = true
  return [...(w.found ?? [])]
})

/** What a person could have begun to write on a page: each field that is there takes the words. */
async function typeIntoFields(page: Page, words: string): Promise<number> {
  const fields = page.locator('main :is(input[type="text"], input[type="search"], input:not([type]), textarea, [contenteditable="true"])').filter({ visible: true })
  let typed = 0
  for (const field of (await fields.all()).slice(0, 8)) {
    if (!(await field.isEditable().catch(() => false))) continue
    await field.fill(words, { timeout: 2_000 }).then(() => typed++, () => undefined)
  }
  return typed
}

test('no word of one customer stands on a page of the other, and nothing of a customer stays in the browser of somebody whom it removed @slow', async ({ page, browserName, org, addMember, consoleGuard }) => {
  test.setTimeout(1_200_000)
  test.skip(browserName !== 'chromium', 'one browser says it for all')
  consoleGuard.allow(/Failed to load resource/)
  const { request: owner } = await signedInRequestContext(org.owner.email)
  const { org: made } = await platformClient(owner).call('orgs.create', { body: { name: `Second ${org.slug}`, slug: `${org.slug}-b` } })
  const second: TestOrg = { ...org, id: made.id, slug: made.slug, name: made.name }
  recordOrg(second)
  const both = [org, second]
  try {
    const [ours, theirs] = [await customer(owner, org, OURS), await customer(owner, second, THEIRS)]
    const email = `consultant-${org.slug}@example.test`
    for (const one of both) await addMember(one, email, 'admin')
    await signInAs(page, email, '/unsubscribe')

    const from = (customer: Customer) => (address: string) => address.replace(':orgSlug', customer.org.slug).replace(':project', customer.ids.studio)
    await page.goto(`/o/${org.slug}/specs/${KEY}/tools`)
    // All tools links to every place of a project: a new one is walked from its first day
    const toolLinks = () => page.locator(`main a[href^="/o/${org.slug}/specs/"]`).evaluateAll((links) => links.map((one) => new URL((one as HTMLAnchorElement).href).pathname))
    await expect.poll(async () => (await toolLinks()).length).toBeGreaterThan(20)
    const tools = (await toolLinks()).map((path) => path.replace(`/o/${org.slug}/`, '/o/:orgSlug/'))
    const addresses = [
      ...new Set([
        ...areas().map(({ address }) => address).filter((address) => address.includes(':orgSlug')),
        ...tools, `/o/:orgSlug/specs/${KEY}/items/${KEY}-1`, `/o/:orgSlug/specs/${KEY}/s/checkout`,
        ...['', '/all-runtimes', '/builders', '/findings', '/agents', '/store', '/content-rules', '/skills', '/decision-tables', '/programs', '/access', '/units'].map((rest) => `/o/:orgSlug/studio${rest}`),
        ...['', '/code', '/map', '/documents', '/tests', '/versions', '/releases', '/members'].map((rest) => `/o/:orgSlug/studio/projects/:project${rest}`),
        ...settings().map(({ address }) => address),
      ]),
    ].filter((address) => !OVER_ALL.includes(address))
    const only = process.env.NEXGILE_WALK_ONLY?.split(',')
    const wrong: string[] = []
    let typed = 0
    let named = 0
    for (const address of only ? addresses.filter((one) => only.some((part) => one.includes(part))) : addresses) {
      await follow(page, from(ours)(address))
      await hasLoaded(page)
      if ((await page.locator('main').first().innerText().catch(() => '')).includes(OURS)) named++
      typed += await typeIntoFields(page, `${OURS} typed`)
      await watchFor(page, OURS, second.slug)
      await follow(page, from(theirs)(address))
      // a page that asks what becomes of the words that somebody typed gets its answer
      await page.locator('[data-sheet-leave]').or(page.getByRole('button', { name: 'Leave without saving', exact: true })).click({ timeout: 700 }).catch(() => undefined)
      await hasLoaded(page)
      await steady(() => page.evaluate(() => (window as unknown as { found?: Map<string, number> }).found?.size), MAKES_ROOM_MS * 2)
      if (!new URL(page.url()).pathname.startsWith(`/o/${second.slug}`)) wrong.push(`${address}: it is at ${page.url()}`)
      for (const [text, ms] of await foundBy(page)) if (ms > MAKES_ROOM_MS) wrong.push(`${address}: "${text}" for ${ms} ms`)
      if (process.env.NEXGILE_WALK_LOG) console.log(address, wrong.length)
    }
    expect.soft(wrong).toEqual([])
    if (!only) expect([named > 30, typed > 20], `${named} pages had a word of their organisation in them, and ${typed} fields took words`).toEqual([true, true])

    // what stays in the browser says of which organisation it is
    const kept = () => page.evaluate(() => Object.entries({ ...localStorage }) as [string, string][])
    expect.soft((await kept()).filter(([key, value]) => `${key}${value}`.includes(OURS) && !`${key}${value}`.includes(org.id))).toEqual([])

    // the text of a document of each, in the browser for work without a network
    const copies = async ({ documents }: Customer) => {
      const names = await page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name ?? ''))
      return documents.filter((id) => names.some((name) => name.endsWith(id))).length
    }
    for (const one of [ours, theirs]) {
      await page.goto(`/o/${one.org.slug}/specs/${KEY}/s/checkout/requirements`)
      await expect.poll(() => copies(one), { message: `the copy of the document of ${one.word}` }).toBeGreaterThan(0)
    }
    const consultant = await signedInRequestContext(email)
    await platformClient(owner).call('orgs.members.remove', { params: { orgId: org.id, userId: consultant.user.id } })
    await consultant.request.dispose()
    await page.goto(`/o/${second.slug}/specs`)
    await expect.poll(() => copies(ours)).toBe(0)
    expect(await copies(theirs)).toBeGreaterThan(0)
    await expect.poll(async () => (await kept()).filter(([key, value]) => `${key}${value}`.includes(org.id) || `${key}${value}`.includes(OURS))).toEqual([])
    expect((await kept()).some(([key]) => key.includes(second.id))).toBe(true)
    await page.goto(`/o/${second.slug}/specs/${KEY}/s/checkout`)
    await expect(page.locator('main')).toContainText(`${THEIRS} takes cards`)
  } finally {
    await signInAs(page, org.owner.email, '/unsubscribe')
    for (const one of both) {
      await closeStudio(owner, one)
      await everyPartOf(one, 'asBefore')
    }
    await owner.dispose()
    await deleteOrg(second)
  }
})
