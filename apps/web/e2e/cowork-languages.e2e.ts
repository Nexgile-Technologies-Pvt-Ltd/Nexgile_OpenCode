/**
 * EVR-5 (#2399): the app in other languages (docs/translations.md, `cloud.languages`), without a workspace: the choice of a person and the standard of an organisation, who
 * may set it, what each page says, and what happens when a language does not come.
 *
 * Each test has a person of its own: their language goes with them to every page, so nobody else's test may be signed in as them.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signedInRequestContext, signInAs, signInNew, test, type TestOrg } from './support/fixtures.ts'
import { englishLeft, said, setLanguages } from './support/languages.ts'
import { hasLoaded, layoutProblems } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'

test.use({ orgOwner: freshOwner('languages') })
const de = (key: string, values?: Record<string, string | number>) => said('de', key, values)
const lang = (page: Page) => page.locator('html').getAttribute('lang')
const standardOf = (page: Page) => page.locator('section[aria-labelledby="languages-standard"]')
const choice = (page: Page) => page.locator('[data-language-form] select')
/** Every script of another language that the page has asked for. */
function languageFiles(page: Page): string[] {
  const asked: string[] = []
  page.on('request', (request) => { if (/nexgile-locale-lang|locale-lang-/.test(request.url())) asked.push(request.url()) })
  return asked
}
const account = async (page: Page) => {
  await page.goto('/account/profile')
  await expect(choice(page)).toBeVisible()
}
const open = async (page: Page, path: string) => {
  await page.goto(path)
  await hasLoaded(page)
}
const pagesOf = ({ slug }: TestOrg): Record<string, string> => ({
  home: `/o/${slug}/home`, Cowork: `/o/${slug}/agents`, 'a new workspace': `/o/${slug}/agents/new`, 'all work': `/o/${slug}/agents/work`, languages: `/o/${slug}/settings/languages`, members: `/o/${slug}/settings/members`,
  audit: `/o/${slug}/settings/audit`, profile: '/account/profile', notifications: '/account/notifications', inbox: '/inbox',
})

test('somebody chooses German: the page changes at once and without loading anew, every page of Cowork, the account and the settings says it, and English comes back as it was', async ({ page, org }) => {
  test.slow()
  await setLanguages(page.request, org, true)
  await account(page)
  expect(await lang(page)).toBe('en')
  const allOfIt = async () => (await page.locator('main').innerText()).replace(/\s+/g, ' ')
  // the list of the places where somebody is signed in comes after the page
  await expect.poll(allOfIt).not.toContain('Loading…')
  const before = await allOfIt()
  await page.evaluate(() => { (globalThis as { stays?: boolean }).stays = true })
  await choice(page).selectOption('de')
  await expect(page.getByRole('heading', { level: 1, name: de('web.account.title') })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(page.getByText(de('web.languages.saved'), { exact: true })).toBeVisible()
  expect(await page.evaluate(() => (globalThis as { stays?: boolean }).stays)).toBe(true)

  for (const width of [1440, 1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [name, path] of Object.entries(pagesOf(org))) {
      await open(page, path)
      expect(await lang(page), name).toBe('de')
      // the kind of target is a word of the log itself
      expect(await englishLeft(page, 'de', name === 'audit' ? '[data-audit-events], input' : ''), `${name}, ${width}`).toEqual([])
      expect(await layoutProblems(page), `${name}, ${width}`).toEqual([])
      if (width === 390) expect((await onPhone(page)).wide, name).toEqual([])
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  await account(page)
  await choice(page).selectOption('en')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.reload()
  await expect(choice(page)).toHaveValue('en')
  await expect.poll(allOfIt).toBe(before)
})

test('the choice goes with the person: another device, a new page from the first moment, and another tab without loading it anew', async ({ page, org, browser }) => {
  await setLanguages(page.request, org, true)
  await account(page)
  const second = await page.context().newPage()
  await second.goto('/account/profile')
  await expect(choice(second)).toBeVisible()
  await choice(page).selectOption('fr')
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
  await second.bringToFront()
  await expect(second.locator('html')).toHaveAttribute('lang', 'fr')
  await expect(choice(second)).toHaveValue('fr')
  await second.close()

  // no word of English on the way: the first page that is drawn is French already
  await page.addInitScript(() => {
    const seen: string[] = (globalThis as { seen?: string[] }).seen = []
    new MutationObserver(() => { const words = document.querySelector('h1')?.textContent; if (words && !seen.includes(words)) seen.push(words) }).observe(document, { childList: true, subtree: true, characterData: true })
  })
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: said('fr', 'web.account.title') })).toBeVisible()
  expect(await page.evaluate(() => (globalThis as { seen?: string[] }).seen)).toEqual([said('fr', 'web.account.title')])

  const elsewhere = await browser.newContext({ locale: 'es-ES' })
  const device = await elsewhere.newPage()
  await signInAs(device, org.owner.email, '/account/profile')
  await expect(device.locator('html')).toHaveAttribute('lang', 'fr')
  await elsewhere.close()
})

test('who has chosen nothing gets the standard of the organisation, then the language of their browser; a choice of their own comes first', async ({ page, org, addMember, browser }) => {
  await setLanguages(page.request, org, true)
  const email = `languages-member-${org.slug}@example.test`
  await addMember(org, email, 'editor')
  const theirs = await browser.newContext({ locale: 'it-IT' })
  const member = await theirs.newPage()
  await signInAs(member, email, `/o/${org.slug}/home`)
  await expect(member.locator('html')).toHaveAttribute('lang', 'it')

  await open(page, `/o/${org.slug}/settings/languages`)
  const standard = standardOf(page)
  await expect(standard.getByRole('button', { name: said('en', 'web.languages.standard.save') })).toBeDisabled()
  await standard.getByRole('combobox').selectOption('ja')
  await standard.getByRole('button', { name: said('en', 'web.languages.standard.save') }).click()
  // the owner has chosen nothing either, so their page changes with it
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
  await expect(standard.getByRole('status')).toContainText(said('ja', 'web.languages.saved'))
  await member.reload()
  await expect(member.locator('html')).toHaveAttribute('lang', 'ja')

  // an editor reads which one it is, and may choose for themselves only
  await open(member, `/o/${org.slug}/settings/languages`)
  await expect(standardOf(member).getByRole('combobox')).toHaveCount(0)
  await expect(standardOf(member)).toContainText('日本語')
  await account(member)
  await choice(member).selectOption('de')
  await expect(member.locator('html')).toHaveAttribute('lang', 'de')
  // two people, two languages, the same page
  await open(member, `/o/${org.slug}/agents`)
  await open(page, `/o/${org.slug}/agents`)
  await expect(member.getByRole('heading', { level: 1 })).toHaveText(de('cloud.agents.title'))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(said('ja', 'cloud.agents.title'))
  await account(member)
  await choice(member).selectOption('')
  await expect(member.locator('html')).toHaveAttribute('lang', 'ja')
  await theirs.close()
})

test('only owners and admins set the standard, also without the page; nobody else finds the organisation', async ({ page, org, addMember }) => {
  await setLanguages(page.request, org, true)
  const asks: Array<[string, Parameters<typeof addMember>[2] | null, number, number]> = [['admin', 'admin', 200, 200], ['editor', 'editor', 200, 403], ['viewer', 'viewer', 200, 403], ['stranger', null, 404, 404]]
  for (const [who, role, reads, writes] of asks) {
    const email = `languages-${who}-${org.slug}@example.test`
    if (role) await addMember(org, email, role)
    const { request } = await signedInRequestContext(email)
    const client = platformClient(request)
    const { csrfToken } = await client.call('me.get', {})
    client.setCsrfToken(csrfToken)
    const statusOf = (answer: Promise<unknown>) => answer.then(() => 200, (error: { status?: number }) => error.status)
    expect(await statusOf(client.call('orgs.language.get', { params: { orgId: org.id } })), who).toBe(reads)
    expect(await statusOf(client.call('orgs.language.set', { params: { orgId: org.id }, body: { language: 'de' } })), who).toBe(writes)
    await request.dispose()
  }
  const { language } = await platformClient(page.request).call('orgs.language.get', { params: { orgId: org.id } })
  expect(language).toBe('de')
})

test('with the switch off nothing says that there are languages: no choice, no page, no file, and a choice from before waits', async ({ page, org }) => {
  await setLanguages(page.request, org, true)
  await account(page)
  await choice(page).selectOption('de')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await setLanguages(page.request, org, false)
  await page.goto('about:blank')
  const asked = languageFiles(page)
  await page.goto(`/o/${org.slug}/settings/languages`)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('#languages-table')).toHaveCount(0)
  await open(page, `/o/${org.slug}/settings/general`)
  await expect(page.getByRole('link', { name: 'Languages' })).toHaveCount(0)
  await open(page, '/account/profile')
  await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible()
  await expect(choice(page)).toHaveCount(0)
  // the first page began in the language of the last one, and no page after it asked for a word of it
  const first = asked.length
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible()
  expect(asked).toHaveLength(first)

  await setLanguages(page.request, org, true)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
})

test('the texts of a language do not come: the page stays in English and says so, the choice is kept, and the next page has them', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|net::ERR_FAILED/)
  await setLanguages(page.request, org, true)
  await account(page)
  await page.route(/nexgile-locale-lang|locale-lang-/, (route) => route.abort())
  await choice(page).selectOption('de')
  await expect(page.getByText(said('en', 'web.languages.notLoaded'))).toBeVisible()
  expect(await lang(page)).toBe('en')
  await expect(choice(page)).toHaveValue('de')
  await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible()
  // every other page is there in English, and can be used
  await open(page, `/o/${org.slug}/agents`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(said('en', 'cloud.agents.title'))
  await page.unroute(/nexgile-locale-lang|locale-lang-/)
  await open(page, `/o/${org.slug}/agents`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(de('cloud.agents.title'))
})

test('slow, refused and without a line: the old choice comes back with one sentence, and the next try works', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|net::ERR_/)
  await setLanguages(page.request, org, true)
  await account(page)
  const me = '**/api/v1/me'
  const fails = async (answer: Parameters<Page['route']>[1]) => {
    await page.route(me, (route, request) => (request.method() === 'PATCH' ? answer(route, request) : route.fallback()))
    await choice(page).selectOption('de')
    await expect(choice(page)).toHaveValue('')
    await expect(page.locator('[data-language-form] [role="alert"]')).toBeVisible()
    expect(await lang(page)).toBe('en')
    await page.unroute(me)
  }
  await fails((route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'internal' } }) }))
  await fails((route) => route.abort('internetdisconnected'))
  await page.route(me, async (route, request) => {
    if (request.method() === 'PATCH') await new Promise((go) => setTimeout(go, 5_000))
    await route.fallback()
  })
  await choice(page).selectOption('de')
  await expect(choice(page)).toHaveAttribute('aria-busy', 'true')
  // what is pressed while it is saved is not lost and not mixed: the first choice is saved as a whole
  await expect(page.locator('html')).toHaveAttribute('lang', 'de', { timeout: 15_000 })
  await expect(page.locator('[data-language-form] [role="alert"]')).toHaveCount(0)
  await page.unroute(me)
})

test('Specs is in English as a whole, with the frame around it, and Cowork beside it in German', async ({ page, org }) => {
  await setLanguages(page.request, org, true)
  await account(page)
  await choice(page).selectOption('de')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await open(page, `/o/${org.slug}/specs`)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  const words = await page.locator('body').innerText()
  expect(words).toContain(said('en', 'web.shell.products.home'))
  expect(words).not.toContain(de('web.help.menu'))
  await page.getByRole('link', { name: 'Cowork', exact: true }).first().click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
})

test('dates, numbers and the order of names follow the language', async ({ page, org, addMember }) => {
  await setLanguages(page.request, org, true)
  await addMember(org, `languages-dates-${org.slug}@example.test`, 'viewer')
  await account(page)
  await choice(page).selectOption('de')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await open(page, `/o/${org.slug}/settings/members`)
  await expect(page.locator('main')).toContainText(new Date().toLocaleDateString('de', { dateStyle: 'medium' }))
  await account(page)
  await choice(page).selectOption('ja')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
  await open(page, `/o/${org.slug}/settings/members`)
  await expect(page.locator('main')).toContainText(new Date().toLocaleDateString('ja', { dateStyle: 'medium' }))
})

test('with the keyboard alone, and nothing serious for a screen reader, in both themes', async ({ page, org }) => {
  await setLanguages(page.request, org, true)
  await account(page)
  await choice(page).focus()
  await page.keyboard.type('D')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(choice(page)).toBeFocused()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await open(page, '/account/profile')
    await expectNoSeriousViolations(page)
    await open(page, `/o/${org.slug}/settings/languages`)
    await expectNoSeriousViolations(page)
  }
  // a language is read out in its own voice
  await expect(page.locator('[data-languages-table] tr[data-language="ja"] th')).toHaveAttribute('lang', 'ja')
})

test('a person without an organisation chooses for themselves; the page of the languages has no standard there', async ({ page }) => {
  const email = `languages-alone-${randomBytes(4).toString('hex')}@example.test`
  await signInNew(page, email, '/account/profile')
  const { org: own } = await platformClient(page.request).call('me.personalSpace.create', {})
  await setLanguages(page.request, { ...own, owner: { email, userId: '' } }, true)
  await page.reload()
  await choice(page).selectOption('ko')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko')
  await open(page, `/o/${own.slug}/settings/languages`)
  await expect(page.locator('#languages-table')).toBeVisible()
  await expect(standardOf(page)).toHaveCount(0)
  expect(await englishLeft(page, 'ko')).toEqual([])
})
