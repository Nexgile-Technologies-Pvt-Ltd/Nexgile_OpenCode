/**
 * Ways around the page of the company map (CMP-4, PRV-3; docs/security/company-map.md), each tried in the browser on the local stack:
 *
 * - O4: a name or a sentence with markup, a link or signs that turn a line around is text, and does nothing where it is shown.
 * - C3: what was shown is what is approved. Somebody changed it in the same second: nothing is approved, and the page shows what is there now.
 * - A draft that somebody has typed is in no address and no title, and whoever signs in next in the same browser does not find it.
 * - With the keyboard, "New entry" goes on at the kinds, and a kind at the first field of its form.
 *
 * Who sees what, and that the routes behind a button refuse it too: `company-map.e2e.ts`.
 */
import type { Page } from '@playwright/test'
import { asPerson, begin, card, decide, entriesPath, field, openEntries, openEntry, openForm, readEntry, row } from './support/company-map.ts'
import { noMapTours, setCompanyMap } from './support/company-map-ask.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { asOwner } from './support/workspace.ts'

const SECOND = 'admin@acme.test'
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setCompanyMap(page, org, true)
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await setCompanyMap(page, org, false)
})

const source = { kind: 'person', ref: 'Olivia' }
const sent = (org: TestOrg, words: ReadonlyArray<Record<string, unknown> & { id: string }>) => asOwner(org, (client) => client.call('companyMap.drafts', {
  params: { orgId: org.id }, body: { from: 'e2e', owner: 'role:sales-head', valid: { from: '2027-01-01', until: null }, entries: words.map((content) => ({ kind: 'word' as const, content: { source: { ...source, place: content.id }, ...content } })) as never },
}))
const send = async (...[org, words]: Parameters<typeof sent>) => expect(await sent(org, words)).toMatchObject({ added: words.length, notReadable: 0 })
/** Nothing of what somebody wrote became a part of the page. */
const nothingRan = async (page: Page) => expect(await page.evaluate(() => ({ ran: Reflect.get(window, 'ran') ?? null, pictures: document.querySelectorAll('main img, main script, main iframe, main a[href*="evil"], main [onerror]').length }))).toEqual({ ran: null, pictures: 0 })

test('markup, links and signs that turn a line around are text in the list, on the page of an entry, in the form and among the sure ones', async ({ page, org }) => {
  const markup = '<img src=x onerror="window.ran=1"><b>Net</b> [press](https://evil.test) <script>window.ran=2</script>'
  await send(org, [{ id: 'markup', title: markup, description: `${markup}\n![x](https://evil.test/x.png)` }])
  // a sign that turns a line around gets into no entry
  const turned = 'Paid \u202Eevorppa\u202C back'
  expect(await sent(org, [{ id: 'turned', title: turned, description: 'A line that is read from the other side.' }])).toMatchObject({ added: 0, notReadable: 1 })
  await openEntries(page, org)
  await expect(row(page, 'word/markup')).toContainText('<b>Net</b> [press](https://evil.test)')
  await nothingRan(page)
  await openEntry(page, org, 'word/markup')
  await expect(card(page).getByRole('heading', { level: 2 })).toContainText('<img src=x onerror="window.ran=1">')
  await expect(page.locator('[data-entry-description]')).toContainText('![x](https://evil.test/x.png)')
  await nothingRan(page)
  await openForm(page, 'change').click()
  await expect(field(page, 'title')).toHaveValue(markup)
  await nothingRan(page)
  // typed or pasted into the form, the signs are left out of what is saved
  await begin(page, org, 'word', turned, 'A line that is read from the other side.')
  await page.locator('[data-write-save="draft"]').click()
  await expect(card(page).getByRole('heading', { level: 2 })).toHaveText('Paid evorppa back')
  expect((await readEntry(page, org, new URL(page.url()).searchParams.get('entry')!)).content.title).toBe('Paid evorppa back')
})

test('what was shown is what is approved: somebody changes it in the same second, and nothing is approved', async ({ page, browser, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, SECOND, 'admin')
  await send(org, [{ id: 'takings', title: 'Takings', description: 'What comes in on one day.' }, { id: 'deposit', title: 'Deposit', description: 'What a bottle brings back.' }])
  const change = async (entryId: string, description: string) => {
    const before = await readEntry(page, org, `word/${entryId}`)
    await platformClient(page.request).call('companyMap.decide', { params: { orgId: org.id, kind: 'word', entryId }, body: { decision: 'change', revision: before.revision, content: { ...before.content, description } } })
  }
  await asPerson(browser, org, SECOND, async (theirs) => {
    // a page that did not hear of the change, because its line for that is cut, still shows the old words
    await theirs.route((url) => url.pathname.endsWith('/company-map/events'), (route) => route.abort())
    await openEntry(theirs, org, 'word/deposit')
    await change('deposit', 'What a crate brings back.')
    await expect(card(theirs)).toContainText('What a bottle brings back.')
    await decide(theirs, 'approve').click()
    await expect(card(theirs)).toContainText('What a crate brings back.')
    expect(await readEntry(theirs, org, 'word/deposit')).toMatchObject({ state: 'draft', counts: false })

    await openEntry(theirs, org, 'word/takings')
    await expect(card(theirs)).toContainText('What comes in on one day.')
    // the change is saved while the press is on its way, so this page cannot have shown it
    const approves = (url: URL) => url.pathname.endsWith('/entries/word/takings')
    let isChanged = false
    await theirs.route(approves, async (route) => {
      if (!isChanged && route.request().method() === 'POST' && route.request().postDataJSON()?.decision === 'approve') {
        isChanged = true
        await change('takings', 'What comes in, and what goes out.')
      }
      await route.continue()
    })
    await decide(theirs, 'approve').click()
    await expect(card(theirs)).toContainText('What comes in, and what goes out.')
    await expect(theirs.locator('[data-entry-problem], [role="alert"]').filter({ hasText: /\S/ }).first()).toBeVisible()
    expect(await readEntry(theirs, org, 'word/takings')).toMatchObject({ state: 'draft', counts: false })
    // what stands there now can be approved
    await decide(theirs, 'approve').click()
    await expect.poll(async () => (await readEntry(theirs, org, 'word/takings')).state).toBe('approved')
  })
})

test('what somebody has typed is in no address and no title, and whoever signs in next in the same browser does not find it', async ({ page, org, addMember }) => {
  await addMember(org, SECOND, 'admin')
  const secret = 'Only I know this word'
  await begin(page, org, 'word', secret, 'Nobody else has read it yet.')
  await page.reload()
  await expect(field(page, 'title')).toHaveValue(secret)
  expect(decodeURIComponent(page.url())).not.toContain('Only')
  expect(await page.title()).not.toContain('Only')
  // no sign-out: the next person signs in over the session of the first one
  await signInAs(page, SECOND, '/account')
  await noMapTours(page, org)
  await page.goto(entriesPath(org, 'page=new&make=word'))
  await expect(page.locator('[data-new-entry="word"]')).toBeVisible({ timeout: 60_000 })
  await expect(field(page, 'title')).toHaveValue('')
  await expect(page.getByRole('main')).not.toContainText(secret)
  await expect(page.getByText(en('studio.map.change.olderText'))).toHaveCount(0)
})

test('with the keyboard, "New entry" goes on at the kinds and not behind the list, and a kind at its first field', async ({ page, org }) => {
  await send(org, [{ id: 'net', title: 'Net', description: 'Without tax.' }])
  await openEntries(page, org)
  await expect(row(page, 'word/net')).toBeVisible()
  await page.locator('[data-map-new]').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: en('companyMap.write.choose') })).toBeFocused()
  await page.keyboard.press('Tab')
  const first = page.locator('[data-make]').first()
  await expect(first).toBeFocused()
  await page.locator('[data-make="word"]').focus()
  await page.keyboard.press('Enter')
  await expect(field(page, 'title')).toBeFocused()
  // whoever opened the address is not led past the top of the page
  await page.goto(entriesPath(org, 'page=new'))
  await expect(first).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('heading', { name: en('companyMap.write.choose') })).not.toBeFocused()
})
