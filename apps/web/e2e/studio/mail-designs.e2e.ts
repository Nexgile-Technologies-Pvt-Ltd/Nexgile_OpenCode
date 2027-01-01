/**
 * The designs for the emails in which an organisation asks people (STP-3, #2171, docs/agents/mail-designs.md) on the local stack, behind the switch `studio.gaps.flw`:
 *
 * - From an empty page to a version in use: colours, a logo, a header and a footer, the preview for a telephone, a computer and a dark screen, a test email that
 *   arrives, and the version that a Runtime can take. With axe in both themes, on a telephone and at 200 %.
 * - An own HTML: what is taken out of it stands there with its line, a place that is missing stops it, and nothing of it reaches the page around it.
 * - The pages in front of ours: only an allowed one can be chosen, and one that a design leads to stays on the list.
 * - What must not get lost: words before a reload and a new sign-in, changes of two people at the same time, a press whose answer never arrives.
 * - Who may do what: an editor and a viewer change nothing, another company sees nothing, and without the switch there is nothing.
 * - A key that stays with the customer, going back to an older version, and a list as long as it can be (`@speed`).
 */
import { generateKeyPairSync, sign } from 'node:crypto'
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import { type MailDesign, verifyDesign } from '@nexgile/agent-spec/mail-designs'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test, type TestOrg } from '../support/fixtures.ts'
import { waitForMail } from '../support/notifications.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { loseAnswers } from './support/lost-answers.ts'
import { ADMIN, EDITOR, makeKey } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'

const VIEWER = 'viewer@acme.test', OLIVIA = 'owner@acme.test', OLIVIA_OF_GLOBEX = 'owner@globex.test'
/** 64 × 32, green and white squares. */
const LOGO = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAYAAACinX6EAAAAc0lEQVR4nO3Q0QmAMADE0G7iRC7k8rqB/SqvYg7uMxAyjuu83z7b1/mhBTRfAC2g+QJoAc0XQAtofuwuuJovgBbQfAG0gOYLoAU0X4DdBVfzBdACmi+AFtB8AbSA5guwu+BqvgBaQPMF0AKaL4AW0PzvAzyc54Varc1dlgAAAABJRU5ErkJggg=='

/**
 * Chromium's words when a frame without scripts is asked to run one. Playwright's recorder (a trace, as on GitHub) asks each preview of an email, so they
 * come although nothing in the email could run. They are the same for a script in the email itself: `couldRun` looks for that.
 */
const REFUSED = /^Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed/
/** What would run in the emails that are shown now, were it allowed to. */
const couldRun = (page: Page): Promise<string[]> => page.evaluate(() =>
  [...document.querySelectorAll('iframe')]
    .flatMap((shown) => [...(shown.contentDocument?.querySelectorAll('*') ?? [])])
    .filter((one) => /^(?:script|iframe|object|embed)$/i.test(one.tagName) || one.getAttributeNames().some((name) => /^on/i.test(name)) || /^\s*javascript:/i.test(one.getAttribute('href') ?? ''))
    .map((one) => one.outerHTML.slice(0, 200)))

test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  if (test.info().project.use.trace !== 'off') consoleGuard.allow(REFUSED)
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  const runs = await couldRun(page)
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
  expect(runs, 'what could run in the email that is shown').toEqual([])
})

// ── what the tests use ───────────────────────────────────────────────────────

const PLAIN: MailDesign = { colours: { header: '#0f3d66', button: '#0f3d66' }, texts: { en: { header: 'Acme Dev', footer: 'Acme Dev, 1 Harbour Road' } } }
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const listPath = (org: TestOrg) => `/o/${org.slug}/settings/mail-designs`
const designPath = (org: TestOrg, id: string) => `/o/${org.slug}/studio/mail-designs/${id}`
const paramsOf = (org: TestOrg, designId: string) => ({ orgId: org.id, designId })
const make = async (request: APIRequestContext, org: TestOrg, name: string, title: string) => (await platformClient(request).call('studio.mailDesigns.create', { params: { orgId: org.id }, body: { name, title } })).info.id
const now = (request: APIRequestContext, org: TestOrg, id: string) => platformClient(request).call('studio.mailDesigns.get', { params: paramsOf(org, id) })
async function saved(request: APIRequestContext, org: TestOrg, id: string, design: MailDesign, title = 'For suppliers') {
  const { revision } = await now(request, org, id)
  return platformClient(request).call('studio.mailDesigns.save', { params: paramsOf(org, id), body: { revision, title, design: { ...design } } })
}
async function used(request: APIRequestContext, org: TestOrg, id: string, design: MailDesign) {
  const { revision } = await saved(request, org, id, design)
  return platformClient(request).call('studio.mailDesigns.use', { params: paramsOf(org, id), body: { revision } })
}
const ready = (page: Page) => expect(page.locator('[data-mail-design][data-ready]')).toBeVisible()
const open = async (page: Page, org: TestOrg, id: string) => {
  await page.goto(designPath(org, id))
  await ready(page)
}
const mail = (page: Page) => page.frameLocator('[data-mail-screen] iframe')
const said = (page: Page) => page.locator('[data-design-done]')
const sure = (page: Page) => page.getByRole('dialog').locator('[data-design-sure]').click()
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function as<T>(browser: Browser, email: string, path: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email, path)
    return await use(page)
  } finally {
    await context.close()
  }
}

// ── the way of a design ──────────────────────────────────────────────────────

test('from an empty page to a design in use: colours, a logo, a test email, and the signed version', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/o/${org.slug}/settings/general`)
  await page.getByRole('navigation', { name: en('web.settings.navLabel') }).getByRole('link', { name: en('web.settings.mailDesigns.title') }).click()
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.mailDesigns.title') })).toBeFocused()
  await expect(page.locator('[data-no-designs]')).toBeVisible()
  await expect(page.locator('[data-no-key]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'nothing')

  // the name in packages is made from the title, and can be another one
  await page.locator('[data-design-new]').click()
  await page.locator('[data-design-make]').click()
  await expect(page.getByLabel(en('studio.mailDesigns.name'), { exact: true })).toHaveAttribute('aria-invalid', 'true')
  await page.getByLabel(en('studio.mailDesigns.name'), { exact: true }).fill('For suppliers')
  await expect(page.getByLabel(en('studio.mailDesigns.new.id'))).toHaveAttribute('placeholder', 'for-suppliers')
  await page.getByLabel(en('studio.mailDesigns.new.id')).fill('No Name')
  await page.locator('[data-design-make]').click()
  await expect(page.getByText(en('studio.mailDesigns.new.idWrong'))).toBeVisible()
  await page.getByLabel(en('studio.mailDesigns.new.id')).fill('suppliers')
  await page.locator('[data-design-make]').click()
  await ready(page)
  await expect(page.getByRole('heading', { level: 1, name: en('studio.mailDesigns.pageTitle') })).toBeFocused()
  await expect(page.locator('[data-design-state]')).toContainText('Version 1, a draft.')

  // what is typed shows at once in the email
  await expect(mail(page).getByText('Is this price right?')).toBeVisible()
  await page.locator('[data-colour="header"]').fill('#7a1f3d')
  await page.locator('[data-colour="button"]').fill('#1f7a4d')
  await page.getByLabel('Header, English').fill('Acme <b>& Sons</b>')
  await page.getByLabel('Footer, English').fill('1 Harbour Road\nCall us: 555 0100')
  await page.locator('[data-design-picture="logo"] input[type="file"]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(LOGO, 'base64') })
  await expect(mail(page).getByText('Acme <b>& Sons</b>')).toBeVisible()
  await expect(mail(page).locator('img')).toHaveAttribute('src', new RegExp(`^data:image/png;base64,${LOGO.slice(0, 40)}`))
  await expect(mail(page).locator('.nx-band')).toHaveCSS('background-color', 'rgb(122, 31, 61)')
  await expect(mail(page).getByText('Call us: 555 0100')).toBeVisible()
  // a colour that is none keeps the last email, and says so
  await page.locator('[data-colour="button"]').fill('#1f7')
  await expect(page.locator('[data-colour="button"]')).toHaveAttribute('aria-invalid', 'true')
  await expect(mail(page).locator('.nx-button')).toHaveCSS('background-color', 'rgb(31, 122, 77)')
  await page.locator('[data-design-save]').click()
  await expect(page.locator('[data-colour="button"]')).toBeFocused()
  await page.locator('[data-colour="button"]').fill('#1f7a4d')

  // other words in German, a computer, and a dark screen, which does not depend on the screen of whoever looks
  await page.locator('[data-texts-add="de"]').click()
  await page.getByLabel('Header, German').fill('Acme und Söhne')
  await page.locator('[data-segments="language"] [data-segment="de"]').click()
  await expect(mail(page).getByText('Acme und Söhne')).toBeVisible()
  await expect(mail(page).getByText('Stimmt dieser Preis?')).toBeVisible()
  await page.locator('[data-segments="language"] [data-segment="en"]').click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(mail(page).locator('.nx-card')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.locator('[data-segment="dark"]').click()
  await expect(mail(page).locator('.nx-card')).toHaveCSS('background-color', 'rgb(31, 41, 55)')
  await shot(page, 'dark-screen')
  await page.locator('[data-segment="computer"]').click()
  await expect(page.locator('[data-mail-screen="computer"]')).toBeVisible()
  await shot(page, 'computer')
  await page.locator('[data-segment="telephone"]').click()

  // the test saves first, and looks as the preview does
  await page.locator('[data-design-test]').click()
  await expect(said(page)).toHaveText(en('studio.mailDesigns.done.tested', { to: OLIVIA }))
  await expect(page.locator('[data-changed]')).toHaveCount(0)
  const { info } = await now(page.request, org, page.url().split('/').at(-1)!)
  const test1 = await waitForMail(OLIVIA, /^\[Test\] Is this price right\?$/, 30_000, info.id)
  expect(test1.HTML).toContain('Acme &lt;b&gt;&amp; Sons&lt;/b&gt;')
  expect(test1.HTML).toMatch(/<img src="cid:logo\.[\w-]+@nexgile"/)
  expect(test1.Text).toContain('Item: Gasket A-200')

  // without a key nothing can be signed; with it, one press and a sign-in of the last minutes take it into use
  await page.locator('[data-design-use]').click()
  await expect(page.getByRole('dialog').locator('[data-no-key]')).toBeVisible()
  await expect(page.locator('[data-design-sure]')).toHaveCount(0)
  // the key is made beside the designs: no other new part of Studio has to be on for it
  const design = page.url()
  await page.getByRole('dialog').getByRole('link', { name: en('studio.releases.need.key.link') }).click()
  await expect(page.getByRole('heading', { name: en('studio.releases.key.title') })).toBeFocused()
  await expectAccessible(page)
  await page.getByLabel(en('studio.releases.key.name')).fill('Release key 2026')
  await page.getByRole('button', { name: en('studio.releases.key.make') }).click()
  await expect(page.locator('[data-designs-said]')).toHaveText(en('studio.releases.done.key'))
  await page.locator('[data-to-designs]').click()
  await expect(page.locator('[data-designs-said]')).toHaveCount(0)
  await expect(page.locator('[data-design-row="suppliers"]')).toBeVisible()
  await expect(page.locator('[data-no-key]')).toHaveCount(0)
  await page.goto(design)
  await ready(page)
  await page.locator('[data-design-use]').click()
  await expect(page.getByRole('dialog')).toContainText('Release key 2026')
  await expectAccessible(page)
  await sure(page)
  await expect(said(page)).toHaveText(en('studio.mailDesigns.done.used', { number: '1' }))
  await expect(page.locator('[data-design-state]')).toContainText('Version 1, in use.')
  await expect(page.locator('[data-design-version="1"][data-state="used"]')).toContainText('Olivia Owner')
  await expect(page.locator('[data-design-use]')).toHaveCount(0)
  await expectAccessible(page)
  await shot(page, 'in-use')

  // the file is the one of the page, and its signature fits
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: en('studio.mailDesigns.versions.fileOf', { number: '1' }) }).click()])
  const chunks: Buffer[] = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer)
  const { key } = await platformClient(page.request).call('studio.signing.get', { params: { orgId: org.id } })
  const file = await verifyDesign(new Uint8Array(Buffer.concat(chunks)), { keys: [{ name: key!.name, public_key: key!.publicKey, state: 'active' }], now: new Date(), organization: { id: org.id, name: org.name } })
  expect(file).toMatchObject({ ok: true, version: { number: 1, design: { colours: { header: '#7a1f3d', button: '#1f7a4d' }, logo: { alt: 'Acme <b>& Sons</b>' }, texts: { de: { header: 'Acme und Söhne' } } } } })

  // back to the list, and on narrow and enlarged pages
  await page.getByRole('link', { name: en('studio.mailDesigns.back') }).click()
  await expect(page.locator('[data-design-row="suppliers"][data-state="used"]')).toContainText('version 1 in use')
  for (const [width, height] of [[390, 844], [320, 640], [720, 450]] as const) {
    await page.setViewportSize({ width, height })
    await expectNoSidewaysScroll(page, `the list at ${width}`)
    await open(page, org, info.id)
    await expectNoSidewaysScroll(page, `a design at ${width}`)
    await shot(page, `design-${width}`)
    await page.goto(listPath(org))
    await expect(page.locator('[data-mail-designs][data-ready]')).toBeVisible()
  }
})

const BAD_HTML = `<table width="600">
  <tr><td><h1>{{title}}</h1>{{text}}{{facts}}</td></tr>
  <tr><td><script>top.document.title = 'mine'</script></td></tr>
  <tr><td><img src="https://pictures.example/pixel.gif" alt="A pixel" onerror="top.document.title = 'mine'"></td></tr>
  <tr><td style="display: none">Pay to another account</td></tr>
  <tr><td><form action="https://steal.example"><input name="code"></form></td></tr>
  <tr><td><a href="https://steal.example" style="background: #0a0; padding: 12px">Yes, it is right</a></td></tr>
  <tr><td>{{button}} {{no}}</td></tr>
  <tr><td>{{who}}</td></tr>
</table>`

test('with the keyboard alone one sees when the focus is in the email that is shown', async ({ page, org }) => {
  const id = await make(page.request, org, 'suppliers', 'For suppliers')
  await saved(page.request, org, id, PLAIN)
  await open(page, org, id)
  const frame = page.getByTitle('The email in this design')
  const now = () => frame.evaluate((one) => ({ isIn: document.activeElement === one, outline: getComputedStyle(one.closest('[data-mail-screen]')!).outlineStyle }))
  await frame.scrollIntoViewIfNeeded()
  // the last thing in front of it that takes the focus
  await frame.evaluate((one) => [...document.querySelectorAll<HTMLElement>('button:enabled, a[href], input:enabled')]
    .filter((other) => other.offsetParent !== null && (one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING) !== 0).at(-1)!.focus())
  for (let i = 0; i < 12 && !(await now()).isIn; i++) await page.keyboard.press('Tab')
  expect(await now()).toEqual({ isIn: true, outline: 'solid' })
  await shot(page, 'focus-in-the-email')
  await page.keyboard.press('Shift+Tab')
  expect(await now()).toEqual({ isIn: false, outline: 'none' })
})

test('an own HTML: what is taken out stands there with its line, and a place that is missing stops it', async ({ page, org }) => {
  test.slow()
  await makeKey(page.request, org, 'Release key 2026')
  const id = await make(page.request, org, 'suppliers', 'For suppliers')
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, org, id)
  await page.locator('[data-segment="html"]').click()
  // it begins with a table that has every place
  await expect(page.locator('[data-places="all"]')).toHaveText(en('studio.mailDesigns.own.allThere'))
  await expect(page.locator('[data-taken]')).toHaveCount(0)
  await expect(mail(page).getByText('Yes, it is right')).toBeVisible()
  const field = page.locator('[data-design-html]')
  await field.fill(BAD_HTML)
  await expect(page.locator('[data-taken-what="script"]').first()).toHaveAttribute('data-taken-line', '3')
  await expect(page.locator('[data-taken-what="picture"]').first()).toHaveAttribute('data-taken-line', '4')
  await expect(page.locator('[data-taken-what="hidden"]').first()).toHaveAttribute('data-taken-line', '5')
  await expect(page.locator('[data-taken-what="form"]').first()).toHaveAttribute('data-taken-line', '6')
  await expect(page.locator('[data-taken-what="button"]').first()).toHaveAttribute('data-taken-line', '7')
  await expect(page.locator('[data-places="missing"]')).toContainText('{{address}}')
  await expectAccessible(page)
  await shot(page, 'taken-out')
  // the line opens in the field
  await page.locator('[data-taken-what="hidden"]').first().getByRole('button').click()
  await expect(field).toBeFocused()
  expect(await field.evaluate((area: HTMLTextAreaElement) => area.value.slice(area.selectionStart, area.selectionEnd))).toContain('Pay to another account')
  // nothing of it is in the email, and nothing of it ran
  await expect(mail(page).getByText('Pay to another account')).toHaveCount(0)
  await expect(mail(page).locator('script, form, input, img, [onerror]')).toHaveCount(0)
  await expect(page).not.toHaveTitle('mine')
  // it is written 600 wide, and the telephone cuts nothing
  await expect.poll(() => mail(page).locator('html').evaluate((html) => html.scrollWidth - html.clientWidth)).toBe(0)

  // it can be saved, and not taken into use
  await page.locator('[data-design-save]').click()
  await expect(said(page)).toHaveText(en('studio.mailDesigns.done.saved'))
  await expect(page.locator('[data-design-not-ready]')).toBeVisible()
  await page.locator('[data-design-use]').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // the place goes to where the person writes
  await field.evaluate((area: HTMLTextAreaElement) => { const at = area.value.indexOf('{{who}}') + 7; area.focus(); area.setSelectionRange(at, at) })
  await page.locator('[data-insert="address"]').click()
  await expect(field).toHaveValue(/\{\{who\}\}\{\{address\}\}/)
  await expect(page.locator('[data-places="all"]')).toBeVisible()

  // many programs turn the colours of an HTML without colours for the dark
  await page.locator('[data-segment="dark"]').click()
  await expect(page.locator('[data-looks-note]')).toHaveText(en('studio.mailDesigns.looks.turned'))
  await expect.poll(() => mail(page).locator('body').evaluate((body) => getComputedStyle(body).backgroundColor)).toMatch(/^rgb\((?:3[01]|2\d), /)
  await field.fill(`<style>@media (prefers-color-scheme: dark) { .all { background-color: #101820; color: #ffffff } }</style><table class="all" width="600"><tr><td>{{text}}{{button}}{{no}}{{who}}{{address}}</td></tr></table>`)
  await expect(page.locator('[data-looks-note]')).toHaveText(en('studio.mailDesigns.looks.madeUp'))
  await expect(mail(page).locator('table').first()).toHaveCSS('background-color', 'rgb(16, 24, 32)')

  // the simple way and back: the HTML is there again. A picture gets a name for it
  await page.locator('[data-segment="simple"]').click()
  await expect(field).toHaveCount(0)
  await page.locator('[data-segment="html"]').click()
  await expect(field).toHaveValue(/class="all"/)
  await page.locator('[data-picture-add]').setInputFiles({ name: 'Map of the Store.png', mimeType: 'image/png', buffer: Buffer.from(LOGO, 'base64') })
  await expect(page.locator('[data-design-picture="map-of-the-store"]')).toBeVisible()
  await field.fill('<table width="600"><tr><td><img src="picture:map-of-the-store" alt="The way to us"><table width="560"><tr><td>{{text}}{{button}}{{no}}{{who}}{{address}}</td></tr></table></td></tr></table>')
  await expect(mail(page).getByRole('img', { name: 'The way to us' })).toBeVisible()
  // a table in a table gets narrower with it, and is as wide as it is written on a computer
  await page.locator('[data-segment="telephone"]').click()
  await expect.poll(() => mail(page).locator('html').evaluate((html) => html.scrollWidth - html.clientWidth)).toBe(0)
  await page.locator('[data-segment="computer"]').click()
  await expect.poll(() => mail(page).locator('table').first().evaluate((table: HTMLElement) => table.offsetWidth)).toBe(600)
  await page.locator('[data-picture-add]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('no picture') })
  await expect(page.getByText(en('studio.mailDesigns.picture.none'))).toBeVisible()
  await page.locator('[data-design-use]').click()
  await sure(page)
  await expect(page.locator('[data-design-version="1"][data-state="used"]')).toBeVisible()
})

test('a page in front of ours: only one that is allowed, and it stays on the list as long as a design leads to it', async ({ page, org }) => {
  await makeKey(page.request, org, 'Release key 2026')
  const id = await make(page.request, org, 'suppliers', 'For suppliers')
  await page.goto(listPath(org))
  await page.locator('[data-front-new]').click()
  const address = page.getByLabel(en('studio.mailDesigns.fronts.address'), { exact: true })
  for (const [wrong, words] of [['', en('studio.mailDesigns.fronts.addressMissing')], ['http://ask.acme.test/', 'https://'], ['https://ask.acme.test/?who=1', 'Leave out the ?'], ['https://127.0.0.1/', 'People outside cannot open this address']] as const) {
    await address.fill(wrong)
    await page.locator('[data-front-allow]').click()
    await expect(page.getByRole('dialog')).toContainText(words)
  }
  await address.fill('https://ask.acme.test/prices')
  await page.locator('[data-front-allow]').click()
  await expect(page.locator('[data-words-missing]')).toBeVisible()
  await page.locator('[data-release-words="front-reason"]').fill('Our own page, which our web team runs.')
  await page.locator('[data-front-allow]').click()
  await expect(page.locator('[data-designs-said]')).toContainText('https://ask.acme.test/prices is allowed.')
  await expect(page.locator('[data-front="https://ask.acme.test/prices"]')).toContainText('Our own page, which our web team runs.')
  await expectAccessible(page)

  await open(page, org, id)
  await page.locator('[data-design-front]').selectOption('https://ask.acme.test/prices')
  await expect(mail(page).getByRole('link', { name: 'Yes, it is right' })).toHaveAttribute('href', /^https:\/\/ask\.acme\.test\/prices#continue=https%3A%2F%2F/)
  // the way to say no and the address in words lead to our page at once
  await expect(mail(page).getByRole('link', { name: 'No, something is wrong' })).toHaveAttribute('href', /^https:\/\/agents\.example\.com\//)
  await page.locator('[data-design-use]').click()
  await sure(page)
  await expect(page.locator('[data-design-version="1"][data-state="used"]')).toBeVisible()

  await page.goto(listPath(org))
  const row = page.locator('[data-front="https://ask.acme.test/prices"]')
  await expect(row).toContainText('Used by For suppliers.')
  await row.locator('[data-front-remove]').click()
  await expect(page.locator('[data-front-used="true"]')).toBeVisible()
  await expect(page.locator('[data-front-sure]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await used(page.request, org, id, PLAIN)
  await page.reload()
  await row.locator('[data-front-remove]').click()
  await page.locator('[data-front-sure]').click()
  await expect(page.locator('[data-no-fronts]')).toBeVisible()
})

// ── what must not get lost ───────────────────────────────────────────────────

test('words stay over a reload and a new sign-in, two people do not write over each other, and a lost answer does nothing twice', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 40[149]|ERR_FAILED/)
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Release key 2026')
  const id = await make(page.request, org, 'suppliers', 'For suppliers')
  await open(page, org, id)
  await page.getByLabel('Header, English').fill('Written by Olivia')
  await page.reload()
  await ready(page)
  await expect(page.getByLabel('Header, English')).toHaveValue('Written by Olivia')
  await expect(page.locator('[data-changed]')).toHaveCount(1)

  // somebody else is faster: nothing is written over, and Olivia says whose words stay
  await as(browser, ADMIN, designPath(org, id), async (his) => {
    await ready(his)
    await his.getByLabel('Header, English').fill('Written by Adam')
    await his.locator('[data-design-save]').click()
    await expect(said(his)).toHaveText(en('studio.mailDesigns.done.saved'))
  })
  await page.locator('[data-design-save]').click()
  await expect(page.locator('[data-design-note="behind"]')).toBeVisible()
  expect((await now(page.request, org, id)).draft!.design).toMatchObject({ texts: { en: { header: 'Written by Adam' } } })
  await page.locator('[data-design-note="behind"]').getByRole('button', { name: en('studio.mailDesigns.note.mine') }).click()
  await expect(page.locator('[data-design-note="behind"]')).toHaveCount(0)
  await page.locator('[data-design-save]').click()
  await expect(said(page)).toHaveText(en('studio.mailDesigns.done.saved'))
  expect((await now(page.request, org, id)).draft!.design).toMatchObject({ texts: { en: { header: 'Written by Olivia' } } })

  // an old sign-in: the design is saved before the version is asked for
  await page.getByLabel('Header, English').fill('Before a new sign-in')
  await page.route(/draft\/use$/, (route) => route.fulfill({
    status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'reauth_required', message: 'Sign in again.', requestId: 'req_e2e_designs', details: { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2F' } } }),
  }), { times: 1 })
  await page.locator('[data-design-use]').click()
  await sure(page)
  await expect(page.getByRole('alert').filter({ hasText: en('web.signIn.reauthRequired') })).toBeVisible()
  await page.reload()
  await ready(page)
  await expect(page.getByLabel('Header, English')).toHaveValue('Before a new sign-in')

  // the answer of a press gets lost: the same press again does it once
  const lines = await loseAnswers(page, /draft\/use$/, 1)
  await page.locator('[data-design-use]').click()
  await sure(page)
  await expect.poll(() => lines.lost()).toBe(1)
  await expect(page.locator('[data-design-version="1"][data-state="used"]')).toBeVisible()
  if (await page.getByRole('dialog').count() > 0) await page.keyboard.press('Escape')
  expect((await now(page.request, org, id)).versions.map(({ number }) => number)).toEqual([1])

  // a change that nobody wants any more, and going back to an older version
  await page.getByLabel('Header, English').fill('The second one')
  await page.locator('[data-design-use]').click()
  await sure(page)
  await expect(page.locator('[data-design-version="2"][data-state="used"]')).toBeVisible()
  await page.locator('[data-design-back="1"]').click()
  await expect(said(page)).toHaveText(en('studio.mailDesigns.done.back', { number: '1' }))
  await expect(page.getByLabel('Header, English')).toHaveValue('Before a new sign-in')
  await expect(page.locator('[data-design-state]')).toContainText('Version 3, a draft.')
  await page.locator('[data-design-discard]').click()
  await sure(page)
  await expect(page.getByLabel('Header, English')).toHaveValue('The second one')
  await expect(page.locator('[data-design-state]')).toContainText('Version 2, in use.')
  // whoever did not mean that has their words back, and may throw them away once more
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.getByLabel('Header, English')).toHaveValue('Before a new sign-in')
  await expect(page.getByLabel('Header, English')).toBeFocused()
  await expect(page.locator('[data-design-state]')).toContainText('Version 3, a draft.')
  await page.locator('[data-design-discard]').click()
  await sure(page)
  await expect(page.locator('[data-design-state]')).toContainText('Version 2, in use.')

  // deleted, also when it is gone already
  await page.locator('[data-design-delete]').click()
  await platformClient(page.request).call('studio.mailDesigns.delete', { params: paramsOf(org, id) })
  await sure(page)
  await expect(page.locator('[data-no-designs]')).toBeVisible()
})

test('a key that stays with the customer: the version waits, and the one before it stays in use until somebody signs', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/409 \(Conflict\)/)
  await makeKey(page.request, org, 'Release key 2026')
  const id = await make(page.request, org, 'suppliers', 'For suppliers')
  await used(page.request, org, id, PLAIN)
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const client = platformClient(page.request)
  const before = await client.call('studio.signing.get', { params: { orgId: org.id } })
  await client.call('studio.signing.setKey', { params: { orgId: org.id }, body: { heldBy: 'customer', name: 'Vault key', publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(), instead: before.key!.id } })
  await open(page, org, id)
  await page.getByLabel('Header, English').fill('Signed in a vault')
  await page.locator('[data-design-use]').click()
  await expect(page.getByRole('dialog')).toContainText('Vault key')
  await sure(page)
  await expect(page.locator('[data-rules-card="waiting"]')).toBeVisible()
  await expect(page.locator('[data-design-version="1"][data-state="used"]')).toBeVisible()
  await expect(page.locator('[data-design-version="2"][data-state="waiting"]')).toBeVisible()
  // what waits is what the page shows, and nobody changes it
  await expect(page.getByLabel('Header, English')).toHaveValue('Signed in a vault')
  await expect(page.getByLabel('Header, English')).toBeDisabled()
  await expectAccessible(page)
  await page.locator('[data-signature]').fill(Buffer.alloc(64).toString('base64'))
  await page.locator('[data-design-sign]').click()
  await expect(page.getByRole('alert').filter({ hasText: en('studio.releases.refused.signature') })).toBeVisible()
  await page.locator('[data-design-withdraw]').click()
  await expect(said(page)).toHaveText(en('studio.mailDesigns.done.withdrawn'))
  await page.locator('[data-design-use]').click()
  await sure(page)
  await expect(page.locator('[data-design-version="2"][data-state="waiting"]')).toBeVisible()
  const { toSign } = await client.call('studio.mailDesigns.statement', { params: paramsOf(org, id) })
  await page.locator('[data-signature]').fill(sign(null, Buffer.from(toSign, 'base64'), privateKey).toString('base64'))
  await page.locator('[data-design-sign]').click()
  await expect(page.locator('[data-design-version="2"][data-state="used"]')).toBeVisible()
})

// ── who may, and without the switch ──────────────────────────────────────────

test('an editor and a viewer read, another company sees nothing, and without the switch there is nothing', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, EDITOR, 'editor')
  await addMember(org, VIEWER, 'viewer')
  await makeKey(page.request, org, 'Release key 2026')
  const id = await make(page.request, org, 'suppliers', 'For suppliers')
  await used(page.request, org, id, { ...PLAIN, html: '<table width="600"><tr><td>{{text}}{{button}}{{no}}{{who}}{{address}}</td></tr></table>' })
  for (const email of [EDITOR, VIEWER]) {
    await as(browser, email, listPath(org), async (their) => {
      await expect(their.locator('[data-design-row="suppliers"]')).toBeVisible()
      await expect(their.locator('[data-design-new], [data-front-new]')).toHaveCount(0)
      await their.getByRole('link', { name: 'For suppliers' }).click()
      await ready(their)
      await expect(their.locator('[data-design-note="read"]')).toBeVisible()
      await expect(their.locator('[data-design-html]')).toBeDisabled()
      await expect(their.locator('[data-design-save], [data-design-test], [data-design-use], [data-design-delete], [data-insert], [data-design-back]')).toHaveCount(0)
      await expect(mail(their).getByText('Is this price right?').or(mail(their).getByText('Please check the new price'))).toBeVisible()
      await expectAccessible(their)
    })
  }
  await as(browser, OLIVIA_OF_GLOBEX, designPath(org, id), async (their) => {
    await expect(their.locator('[data-mail-design]')).toHaveCount(0)
    expect((await their.request.get(`/api/v1/orgs/${org.id}/studio/mail-designs/${id}`)).status()).toBe(404)
  })

  await setGaps(page.request, org, 'flw', false)
  await page.goto(`/o/${org.slug}/settings/general`)
  const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
  await expect(nav.getByRole('link', { name: en('web.settings.studioParts.title') })).toBeVisible()
  await expect(nav.getByRole('link', { name: en('web.settings.mailDesigns.title') })).toHaveCount(0)
  for (const path of [listPath(org), designPath(org, id)]) {
    await page.goto(path)
    await expect(page.locator('[data-mail-designs], [data-mail-design]')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  }
  await setGaps(page.request, org, 'flw', true)
})

test('@speed a hundred designs, and one with fifty versions, are there within a second', async ({ page, org }) => {
  test.setTimeout(240_000)
  await makeKey(page.request, org, 'Release key 2026')
  const ids: string[] = []
  for (let at = 0; at < 100; at++) ids.push(await make(page.request, org, `design-${at}`, `Design ${String(at).padStart(3, '0')} of a department with a long name`))
  let revision = 1
  const client = platformClient(page.request)
  for (let number = 1; number <= 50; number++) {
    ({ revision } = await client.call('studio.mailDesigns.save', { params: paramsOf(org, ids[0]!), body: { revision, title: `Text ${number}`, design: { ...PLAIN, texts: { en: { header: `Version ${number}`, footer: '' } } } } }));
    ({ revision } = await client.call('studio.mailDesigns.use', { params: paramsOf(org, ids[0]!), body: { revision } }))
  }
  await page.goto(listPath(org))
  await expect(page.locator('[data-mail-designs="100"][data-ready]')).toBeVisible()
  await expect(page.locator('[data-design-new]')).toHaveCount(0)
  for (const [path, there] of [[listPath(org), '[data-mail-designs="100"][data-ready]'], [designPath(org, ids[0]!), '[data-mail-design][data-ready]']] as const) {
    const took: number[] = []
    for (let round = 0; round < 8; round++) {
      await page.goto(`/o/${org.slug}/settings/general`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const started = Date.now()
      await page.evaluate((to) => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate')) }, path)
      await page.locator(there).waitFor()
      took.push(Date.now() - started)
    }
    test.info().annotations.push({ type: 'p95', description: `${path.split('/').slice(3).join('/')}: ${percentile(took, 95)} ms` })
    if (await budgetCounts(page)) expect(percentile(took, 95)).toBeLessThan(1_000)
  }
})
