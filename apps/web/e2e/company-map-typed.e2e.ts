/**
 * What somebody typed into the page of the company map is never lost (CMP-4, docs/cloud/company-map-entries.md): a reload, a failure of the platform, a line that is gone, a name that is taken,
 * the end of a sign-in, and somebody else who was faster. Then the two things that stand around it: what the audit log says of each step, and the switch.
 */
import { asPerson, begin, card, decide, done, entriesPath, field, hasDecided, openEntries, openEntry, openForm, readEntry, row, rows } from './support/company-map.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { asOwner } from './support/workspace.ts'

const SECOND = 'admin@acme.test'
const EDITOR = 'editor@acme.test'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  await setCompanyMap(page, org, true)
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await setCompanyMap(page, org, false)
})

const WORD = { id: 'takings', title: 'Takings', description: 'What comes in on one day.', source: { kind: 'person', ref: 'Olivia', place: 'takings' } }
const sendWords = async (org: TestOrg, words: ReadonlyArray<Record<string, unknown>>) => expect(await asOwner(org, (client) => client.call('companyMap.drafts', {
  params: { orgId: org.id }, body: { from: 'e2e', owner: 'role:sales-head', entries: words.map((content) => ({ kind: 'word' as const, content })) as never },
}))).toMatchObject({ added: words.length })
const failed = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'req_e2e' } }) }

test('a new entry: a reload, a failure, no connection, a name that is taken, a slow answer and the end of the sign-in lose nothing', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of (?:409|500|401)|net::ERR_/)
  await sendWords(org, [WORD])
  const description = 'What we send without a fee.\nAlso <b>abroad</b> & "مجانا".'
  await begin(page, org, 'word', 'Takings', description)
  const isThere = async (title: string) => {
    await expect(field(page, 'title')).toHaveValue(title)
    await expect(field(page, 'description')).toHaveValue(description)
  }
  await page.reload()
  await isThere('Takings')
  // somebody looks at another entry first, and comes back
  await openEntry(page, org, 'word/takings')
  await openEntries(page, org)
  await page.locator('[data-map-new]').first().click()
  await page.locator('[data-make="word"]').click()
  await isThere('Takings')

  const create = (url: URL) => url.pathname.endsWith('/company-map/entries')
  const save = page.locator('[data-write-save="draft"]')
  // what passes by itself is said for a while, and is no mistake of the form
  const said = page.locator('[data-sonner-toast].web-request-error')
  for (const answer of ['500', 'offline'] as const) {
    await page.route(create, (route) => (route.request().method() !== 'POST' ? route.fallback() : answer === '500' ? route.fulfill(failed) : route.abort()))
    await save.click()
    await expect(said.first()).toBeVisible({ timeout: 60_000 })
    await expect(save).toBeEnabled()
    await isThere('Takings')
    await page.unroute(create)
  }
  // there is one of that name: the page says so and leads to it
  await save.click()
  await expect(page.locator('[data-taken-by="takings"]')).toBeVisible()
  await isThere('Takings')

  // pressed twice while the answer takes its time: one request, one entry
  await field(page, 'title').fill('Free delivery')
  let sent = 0
  let go!: () => void
  const held = new Promise<void>((resolve) => { go = resolve })
  await page.route(create, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent += 1
    await held
    return route.fallback()
  })
  await save.click()
  await save.click({ force: true }).catch(() => undefined)
  await expect.poll(() => sent).toBe(1)
  await isThere('Free delivery')
  go()
  await expect(done(page)).toContainText(en('companyMap.write.saved', { name: 'Free delivery' }))
  expect(sent).toBe(1)
  await page.unroute(create)
  await expect(card(page)).toContainText('Also <b>abroad</b> & "مجانا".')
  expect(await card(page).locator('b', { hasText: 'abroad' }).count()).toBe(0)
  // what was saved does not stand in the next form
  await begin(page, org, 'word', 'Return', description)

  // the sign-in ends: after a new one the words are there again
  await signInEnds(page, save)
  await signInAs(page, org.owner.email, entriesPath(org, 'page=new&make=word'))
  await isThere('Return')
  // the entry is made, and no answer comes back, also not when the page asks again by itself: the same button once more finds it, and makes no second one
  let areLost = true
  const lost: number[] = []
  await page.route(create, async (route) => {
    if (!areLost || route.request().method() !== 'POST') return route.fallback()
    const answer = await route.fetch()
    lost.push(answer.status())
    return route.abort()
  })
  await save.click()
  await expect(said).toBeVisible({ timeout: 60_000 })
  await isThere('Return')
  expect(lost.length).toBeGreaterThan(0)
  expect(lost.every((status) => status === 201)).toBe(true)
  areLost = false
  await save.click()
  await expect(done(page)).toContainText(en('companyMap.write.saved', { name: 'Return' }))
  await openEntries(page, org)
  expect((await rows(page)).sort()).toEqual(['word/free-delivery', 'word/return', 'word/takings'])
})

test('a change and a reason: a reload, and somebody else who was faster, lose nothing', async ({ page, browser, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of (?:409|500|401)|net::ERR_/)
  await addMember(org, SECOND, 'admin')
  await sendWords(org, [WORD])
  await openEntry(page, org, 'word/takings')
  await openForm(page, 'change').click()
  await field(page, 'description').fill('What comes in on one day, in the shop.')
  await page.reload()
  await expect(field(page, 'description')).toHaveValue('What comes in on one day, in the shop.')

  await asPerson(browser, org, SECOND, async (theirs) => {
    await openEntry(theirs, org, 'word/takings')
    await openForm(theirs, 'change').click()
    await field(theirs, 'title').fill('Takings of a day')
    await theirs.locator('[data-write-save="draft"]').click()
    await expect(theirs.getByText(en('studio.map.done.change', { title: 'Takings of a day' })).first()).toBeVisible()
  })
  // what the other one wrote comes into the form by itself, and what was typed stays
  await expect(page.locator('[data-only-theirs]')).toContainText('Name')
  await expect(field(page, 'title')).toHaveValue('Takings of a day')
  await expect(field(page, 'description')).toHaveValue('What comes in on one day, in the shop.')
  await page.locator('[data-write-save="draft"]').click()
  await expect.poll(async () => (await readEntry(page, org, 'word/takings')).content).toMatchObject({ title: 'Takings of a day', description: 'What comes in on one day, in the shop.' })

  // a reason that somebody has begun to write
  await sendWords(org, [{ ...WORD, id: 'basket', title: 'Basket', source: { ...WORD.source, place: 'basket' } }])
  await openEntry(page, org, 'word/basket')
  await openForm(page, 'reject').click()
  const reason = page.getByLabel(en('studio.map.decide.reason'))
  await reason.fill('We say cart.')
  await page.reload()
  await expect(reason).toHaveValue('We say cart.')
  const decides = (url: URL) => url.pathname.endsWith('/entries/word/basket')
  await page.route(decides, (route) => (route.request().method() === 'POST' ? route.fulfill(failed) : route.fallback()))
  await decide(page, 'reject').click()
  await expect(page.locator('[data-sonner-toast].web-request-error').first()).toBeVisible()
  await expect(reason).toHaveValue('We say cart.')
  await page.unroute(decides)
  await decide(page, 'reject').click()
  await hasDecided(page)
  expect((await readEntry(page, org, 'word/basket')).state).toBe('removed')
})

test('the audit log names each step and its person, and with the switch off nothing of the page is there', async ({ page, browser, org, addMember, consoleGuard }) => {
  await addMember(org, SECOND, 'admin')
  await addMember(org, EDITOR, 'editor')
  await begin(page, org, 'word', 'Takings', 'What comes in on one day.')
  await page.locator('[data-write-save="draft"]').click()
  await expect(done(page)).toBeVisible()
  await asPerson(browser, org, EDITOR, async (theirs) => {
    await openEntry(theirs, org, 'word/takings')
    await openForm(theirs, 'change').click()
    await field(theirs, 'description').fill('What comes in on one day, with the tax.')
    await theirs.locator('[data-write-save="draft"]').click()
    await expect(done(theirs)).toBeVisible()
  })
  await asPerson(browser, org, SECOND, async (theirs) => {
    await openEntry(theirs, org, 'word/takings')
    await decide(theirs, 'approve').click()
    await hasDecided(theirs)
    await openEntry(theirs, org, 'word/takings')
    await openForm(theirs, 'take_out').click()
    await theirs.getByLabel(en('studio.map.decide.reason')).fill('Nobody says it.')
    await decide(theirs, 'take_out').click()
    await hasDecided(theirs)
  })
  const steps = async () => (await asOwner(org, (client) => client.call('audit.list', { params: { orgId: org.id }, query: { limit: 100 } }))).items
    .filter(({ action }) => action.startsWith('company_map.entry_')).reverse().map(({ action, actor }) => [action.replace('company_map.entry_', ''), actor.displayName])
  await expect.poll(steps).toEqual([['written', 'Olivia Owner'], ['changed', 'Eddie Editor'], ['approved', 'Adam Admin'], ['taken_out', 'Adam Admin']])

  await setCompanyMap(page, org, false)
  consoleGuard.allow(/status of (?:403|404)/)
  await page.goto(entriesPath(org))
  await expect(page.getByText(en('web.flags.disabled')).first()).toBeVisible()
  await expect(page.locator('[data-company-entries]')).toHaveCount(0)
  await expect(page.getByRole('link', { name: en('web.shell.products.map'), exact: true })).toHaveCount(0)
  const refused = await platformClient(page.request).call('companyMap.list', { params: { orgId: org.id }, query: {} }).then(() => null, (error: { status?: number }) => error.status)
  expect([403, 404]).toContain(refused)
  // what was written is there again when the switch comes back
  await setCompanyMap(page, org, true)
  await openEntry(page, org, 'word/takings')
  await expect(row(page, 'word/takings')).toHaveCount(0)
  expect((await readEntry(page, org, 'word/takings')).state).toBe('removed')
})
