/**
 * BTN-2, the feedback button in a page of another address (`packages/feedback-button`), on the local stack: the page is a small
 * shop that this test serves itself, the script comes from our address, and the message goes through the public routes of BTN-1.
 *
 * - Two lines in an empty page show the button; what is written, with a picture of the page, arrives as an item. Before the press
 *   only the first file was loaded, nothing moved, nothing was stored. "See it" shows byte for byte what is sent, also after a
 *   part was taken out. A reload and a second tab begin anew. From a computer and from a phone of 390 pixels.
 * - A page with 15 secrets (fields by type, name and label, card numbers in texts, what the customer lists, a component, a frame):
 *   in the picture each is one colour, both drawn and taken by the browser, and with other secrets the drawn one is the same file.
 * - The strictest policy for the page that still lets us work, with Trusted Types; a policy that stops the window; a browser
 *   without `<dialog>`, which gets a link to the form.
 * - No connection, a lost answer, a slow server and two presses, a key that is switched off, too many, a wrong address, and a
 *   picture that does not arrive: the words stay, and trying again makes one item. The longest of everything is taken.
 * - A page with components of its own, frames and 20,000 elements, a dark one, one from right to left; one whose styles are for
 *   everything, that listens for keys and that changed what our script needs.
 * - The keyboard, axe in light and dark, six languages, own words, colour and button, 320 pixels and 200 % zoom.
 * What is collected, how it is cleaned, card numbers, words and sizes are in `packages/feedback-button/src/__tests__/`.
 */
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SETTINGS } from '@nexgile/feedback-button/settings'
import type { FeedbackSender, FeedbackSummary } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signedInRequestContext } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { otherSite, type OtherAnswer } from './support/other-site.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const RELEASED = fileURLToPath(new URL('../../../../packages/feedback-button/released/versions.json', import.meta.url))
const release = (JSON.parse(readFileSync(RELEASED, 'utf8')) as { version: string; files: Record<string, string> }[]).at(-1)!
const FIRST = `feedback-${release.version}.js`
const SCRIPT = `${stack.web}/button/${FIRST}`

/** The first of the two lines, as the guide has it. */
const LINE = `<script src="${SCRIPT}" integrity="${release.files[FIRST]}" crossorigin="anonymous" async></script>`
const element = (key: string, more = '') => `<nexgile-feedback form="${key}" ${more}></nexgile-feedback>`

const STYLE = `body{font:16px/1.5 system-ui,sans-serif;margin:0;color:#1b2424;background:#fff}header{display:flex;justify-content:space-between;padding:16px 32px;border-bottom:1px solid #dde4e4;position:sticky;top:0;background:#fff}
main{padding:24px 32px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:16px}.card{border:1px solid #dde4e4;border-radius:10px;padding:14px}input{font:inherit;display:block;width:260px;box-sizing:border-box}`
const GOODS = ['Rain jacket', 'Trail shoes', 'Tent for two', 'Head lamp'].map((name) => `<div class="card"><h3>${name}</h3><p>34.90</p><button>Put into basket</button></div>`).join('')
/** A page of the shop. `end` stands after it: our two lines, and what the page does. */
const shopPage = (body: string, end: string, more: { style?: string; root?: string } = {}) =>
  `<!doctype html><html ${more.root ?? 'lang="en-GB"'}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Nordwind outdoor</title><style>${STYLE}${more.style ?? ''}</style></head><body><header><b>Nordwind outdoor</b><span>Basket (3)</span></header><main>${body}</main>${end}</body></html>`

interface Shop {
  team: SpecsTeam
  key: string
  origin: string
  sender: FeedbackSender
  items(): Promise<FeedbackSummary[]>
  switchOff(): Promise<void>
}

/** A project with a sender for the site of `pages`, which are made with the sender's key. */
async function shopOf(browser: Browser, specsTeam: SpecsTeamBuilder, key: string, pages: (key: string) => Record<string, () => OtherAnswer>, headers: (path: string) => Record<string, string> = () => ({})): Promise<Shop & { close(): void }> {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: `Storefront ${key}`, key })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  let senderKey = ''
  const site = await otherSite((path) => {
    const page = pages(senderKey)[path.split('?')[0]!]
    return page ? page() : '<!doctype html><title>Nothing</title>'
  }, headers)
  const { request } = await signedInRequestContext(EDITOR)
  const editor = platformClient(request)
  const { sender } = await editor.call('specs.feedbackSenders.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Shop', addresses: [site.origin] } })
  senderKey = sender.key!
  return {
    team,
    key,
    origin: site.origin,
    sender,
    items: async () => (await clientOf(team).call('specs.feedback.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items,
    switchOff: async () => void (await editor.call('specs.feedbackSenders.update', { params: { orgId: team.orgId, senderId: sender.id }, body: { enabled: false } })),
    close: () => {
      site.server.close()
      void request.dispose()
    },
  }
}

const button = (page: Page) => page.locator('nexgile-feedback button')
const windowOf = (page: Page) => page.locator('[data-nexgile-window]')
const words = (page: Page) => windowOf(page).locator('textarea')
const send = (page: Page) => windowOf(page).locator('#send')
const problem = (page: Page) => windowOf(page).locator('[role="alert"]')
const thanks = (page: Page) => windowOf(page).getByRole('status').filter({ hasText: 'Thank you. It arrived.' })

/** A visitor of the shop, without anything of Nexgile in the browser. Keeps what the page itself gives to `fetch`. */
async function visitor(browser: Browser, options: BrowserContextOptions = {}): Promise<{ context: BrowserContext; page: Page; ours: string[]; violations(): Promise<string[]> }> {
  const context = await browser.newContext(options)
  await context.addInitScript(() => {
    const kept = window as unknown as { sent: BodyInit[]; violations: string[] }
    kept.sent = []
    kept.violations = []
    // the icon of the site is what Firefox itself asks for
    document.addEventListener('securitypolicyviolation', (event) => event.blockedURI.endsWith('/favicon.ico') || kept.violations.push(`${event.violatedDirective} ${event.blockedURI}`))
    const { fetch } = window
    window.fetch = ((address, init) => {
      if (init?.body) kept.sent.push(init.body)
      return fetch(address, init)
    }) as typeof fetch
  })
  const page = await context.newPage()
  const ours: string[] = []
  page.on('request', (request) => {
    if (request.url().startsWith(stack.web)) ours.push(`${request.method()} ${new URL(request.url()).pathname.replace(/nfb_[\w-]+/, '<key>').replace(/files\/.+/, 'files/<token>')}`)
  })
  return { context, page, ours, violations: () => page.evaluate(() => (window as unknown as { violations: string[] }).violations) }
}

/** The texts that the page gave to `fetch`, and the picture, as base64. */
const sentTexts = (page: Page) => page.evaluate(() => (window as unknown as { sent: BodyInit[] }).sent.filter((body) => typeof body === 'string'))
const sentPicture = (page: Page) =>
  page.evaluate(async () => {
    const file = (window as unknown as { sent: BodyInit[] }).sent.filter((body) => body instanceof Blob).at(-1) as Blob
    const bytes = new Uint8Array(await file.arrayBuffer())
    let text = ''
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(text)
  })

/** What a PNG shows: its size and its points. Firefox writes a number of its own into each file, in a part named "deBG". */
const pointsOf = (picture: string) => {
  const [file, parts] = [Buffer.from(picture, 'base64'), [] as Buffer[]]
  for (let at = 8; at < file.length; at += 12 + file.readUInt32BE(at)) if (['IHDR', 'IDAT'].includes(file.toString('latin1', at + 4, at + 8))) parts.push(file.subarray(at, at + 12 + file.readUInt32BE(at)))
  return Buffer.concat(parts).toString('base64')
}

async function takePicture(page: Page): Promise<void> {
  await windowOf(page).locator('#picture').click()
  await expect(windowOf(page).locator('#cover')).toBeVisible()
}

interface Place {
  x: number
  y: number
  width: number
  height: number
}
/** The colours of the picture at each place (in pixels of the page). */
const coloursAt = (page: Page, picture: string, places: Place[]) =>
  page.evaluate(
    async ({ picture, places }) => {
      const bytes = Uint8Array.from(atob(picture), (c) => c.charCodeAt(0))
      const image = await createImageBitmap(new Blob([bytes]))
      const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
      const pen = canvas.getContext('2d')!
      pen.drawImage(image, 0, 0)
      const by = image.width / innerWidth
      return places.map((place) => {
        const { data } = pen.getImageData(Math.round(place.x * by), Math.round(place.y * by), Math.max(1, Math.round(place.width * by)), Math.max(1, Math.round(place.height * by)))
        const found = new Set<string>()
        for (let i = 0; i < data.length; i += 4) found.add(`${data[i]},${data[i + 1]},${data[i + 2]}`)
        return [...found].slice(0, 5)
      })
    },
    { picture, places },
  )

/** The words of Chrome and Firefox, and those of Safari. */
const UNDEFINED = /undefinedBasket is not defined|Can't find variable: undefinedBasket/

test('BTN-2: two lines in an empty page show the button; what is written arrives with a picture; "See it" is byte for byte what is sent', async ({ browser, browserName, specsTeam }) => {
  test.setTimeout(180_000)
  const shop = await shopOf(browser, specsTeam, 'BTA', (key) => ({
    '/': () => `${LINE}\n${element(key)}`,
    '/shop/basket': () => shopPage(`<h1>Your basket</h1><div class="grid">${GOODS}</div><p><button onclick="undefinedBasket.total">Order</button></p>`, `${LINE}${element(key, 'version="4.12" person="customer-4711"')}`),
  }))
  const { page, ours, context } = await visitor(browser)
  try {
    await page.goto(`${shop.origin}/`)
    await expect(button(page)).toHaveText('Feedback')
    await expect(button(page)).toBeInViewport({ ratio: 1 })
    await button(page).click()
    await expect(windowOf(page).getByRole('dialog', { name: 'Tell us what happened' })).toBeVisible()
    await expect(words(page)).toBeFocused()
    // our button does not look out from beside the window, and is there again afterwards
    await expect(page.locator('nexgile-feedback')).toHaveCSS('opacity', '0')
    await page.keyboard.type('Two lines are enough.')
    await takePicture(page)
    await send(page).click()
    await expect(thanks(page)).toBeVisible()
    expect((await shop.items()).map((item) => [item.title, item.source])).toEqual([['Two lines are enough.', 'application']])

    // before the press: one file of ours, nothing moved, nothing kept the page busy, nothing is stored
    ours.length = 0
    await page.goto(`${shop.origin}/shop/basket?session=s3cr3t`)
    await expect(button(page)).toBeVisible()
    expect(ours).toEqual([`GET /button/${FIRST}`])
    const quiet = await page.evaluate(
      () =>
        new Promise<{ moved: number; long: number }>((resolve) => {
          const seen = { moved: 0, long: 0 }
          new PerformanceObserver((list) => list.getEntries().forEach((entry) => (seen.moved += (entry as unknown as { value: number }).value))).observe({ type: 'layout-shift', buffered: true })
          new PerformanceObserver((list) => (seen.long += list.getEntries().length)).observe({ type: 'longtask', buffered: true })
          requestAnimationFrame(() => setTimeout(() => resolve(seen)))
        }),
    )
    expect(quiet).toEqual({ moved: 0, long: 0 })

    await page.getByRole('button', { name: 'Order' }).click()
    await button(page).click()
    await words(page).fill('My basket was empty on the laptop.')
    await expect(windowOf(page).getByText('We also send: page /shop/basket,')).toContainText('version 4.12, language en-GB, your number here, 1 error. See it')
    await takePicture(page)
    await expect(windowOf(page).getByText('basket.png')).toBeVisible()
    await windowOf(page).getByRole('textbox', { name: 'Email, if we may ask back' }).fill('ann@shop.test')
    await windowOf(page).getByRole('button', { name: 'See it' }).click()
    await expect(windowOf(page).getByRole('heading', { name: 'This is sent' })).toBeFocused()
    const shown = windowOf(page).locator('pre')
    expect(Object.keys(JSON.parse((await shown.textContent())!))).toEqual(['id', 'text', 'email', 'agreed', 'page', 'device', 'language', 'version', 'person', 'errors', 'picture'])
    await windowOf(page).getByRole('button', { name: 'Take out: Device' }).click()
    await expect(windowOf(page).getByRole('button', { name: 'Put back: Device' })).toBeFocused()
    await windowOf(page).getByRole('button', { name: 'Take out: Language' }).click()
    await windowOf(page).getByRole('button', { name: 'Put back: Language' }).click()
    await expect(windowOf(page).getByRole('img', { name: 'Picture of this page' })).toBeVisible()
    const exactly = await shown.textContent()
    // nothing was asked for but the window, and nothing went out
    expect(ours).toEqual([`GET /button/${FIRST}`, `GET /button/window-${release.version}.js`])
    await windowOf(page).getByRole('button', { name: 'Back', exact: true }).click()
    await expect(windowOf(page).getByRole('button', { name: 'See it' })).toBeFocused()
    await send(page).click()
    await expect(thanks(page)).toBeVisible()
    expect(await sentTexts(page)).toEqual([exactly!])
    expect(ours.filter((call) => call.startsWith('P'))).toEqual(['POST /api/v1/feedback/<key>', 'PUT /api/v1/feedback/<key>/files/<token>'])
    const said = JSON.parse(exactly!)
    expect(said).toMatchObject({ text: 'My basket was empty on the laptop.', email: 'ann@shop.test', agreed: true, page: `${shop.origin}/shop/basket`, language: 'en-GB', version: '4.12', person: 'customer-4711', picture: { name: 'basket.png', contentType: 'image/png' } })
    expect(said.device).toBeUndefined()
    expect(said.errors).toEqual([{ message: expect.stringMatching(UNDEFINED), place: expect.stringMatching(/\/shop\/basket:\d+:\d+$/) }])
    expect(JSON.stringify(said)).not.toContain('s3cr3t')
    expect(await page.evaluate(async () => [document.cookie, localStorage.length, sessionStorage.length, (await indexedDB.databases()).length])).toEqual(['', 0, 0, 0])
    expect(await context.cookies()).toEqual([])

    // it arrived, with the picture, and the page of the item shows it
    const editor = shop.team.people[EDITOR]!.page
    const [item] = await shop.items()
    expect(item!.title).toBe('My basket was empty on the laptop.')
    await openShown(editor, shop.team, `${specsPaths.project(shop.team.orgSlug, shop.key)}/feedback/${item!.key}`, editor.getByText('basket.png').first())
    await expect(editor.getByText('4.12').first()).toBeVisible()
    await expect(editor.getByText(UNDEFINED).first()).toBeVisible()

    // closed, the words stay; loaded again or in a second tab it begins anew
    await windowOf(page).getByRole('button', { name: 'Close' }).click()
    await expect(button(page)).toBeFocused()
    await expect(page.locator('nexgile-feedback')).toHaveCSS('opacity', '1')
    await button(page).click()
    await expect(words(page)).toHaveValue('')
    await words(page).fill('Half a sentence')
    await page.keyboard.press('Escape')
    await expect(windowOf(page)).toHaveCount(0)
    await button(page).click()
    await expect(words(page)).toHaveValue('Half a sentence')
    const second = await context.newPage()
    await second.goto(`${shop.origin}/shop/basket`)
    await button(second).click()
    await expect(words(second)).toHaveValue('')
    await page.reload()
    await expect(windowOf(page)).toHaveCount(0)
    await button(page).click()
    await expect(words(page)).toHaveValue('')

    // from a phone
    const phone = await visitor(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: browserName !== 'firefox', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' })
    await phone.page.goto(`${shop.origin}/shop/basket`)
    await button(phone.page).tap()
    await words(phone.page).fill('From my phone')
    await expect(windowOf(phone.page).getByText('Safari 18 on iPhone, version 4.12')).toBeVisible()
    await takePicture(phone.page)
    await send(phone.page).tap()
    await expect(thanks(phone.page)).toBeVisible()
    await phone.context.close()
    expect((await shop.items()).map((one) => one.title)).toEqual(['From my phone', 'My basket was empty on the laptop.', 'Two lines are enough.'])
  } finally {
    await context.close()
    shop.close()
  }
})

/** 15 things that must not be seen, each `class="s"`, a number in pieces once for each piece. `n` changes what they hold and not how wide they are. */
const secretPage = (n: number) => {
  const card = ['4111 1111 1111 1111', '4012 8888 8888 1881'][n]!
  const word = ['hunter2hunter2', 'letmeinletmein'][n]!
  const code = ['123456', '654321'][n]!
  return `<h1>Pay</h1><p>Your name <input value="Ann Shopper"></p>
  <input class="s" type="password" value="${word}">
  <input class="s" type="text" autocomplete="current-password" value="${word}">
  <input class="s" autocomplete="cc-number" value="${card}">
  <input class="s" name="cardCvc" value="${code.slice(0, 3)}">
  <input class="s" inputmode="numeric" autocomplete="one-time-code" value="${code}">
  <label>PIN of the card<input class="s" value="${code}"></label>
  <input class="s" value="${card}">
  <p>Your saved card: <span class="s" style="font-family:monospace">${card}</span>, until 12/29</p>
  <p style="display:flex;gap:6px;font-family:monospace">${card.split(' ').map((four) => `<span class="s" style="line-height:1">${four}</span>`).join('')}</p>
  <p style="font-family:monospace">${[...card.replaceAll(' ', '')].map((digit) => `<i class="s" style="line-height:1;display:inline-block">${digit}</i>`).join('')}</p>
  <div class="s" data-private style="width:200px;height:24px;position:relative;font-family:monospace">Balance ${code}<b class="s" style="position:absolute;left:260px;top:0;font-family:monospace">${code}</b></div>
  <p class="s salary" style="width:200px;font-family:monospace">Salary ${code}</p>
  <shop-login class="s" style="display:block;width:260px;height:30px"></shop-login>
  <shop-closed class="s" style="display:block;width:260px;height:24px;font-family:monospace"></shop-closed>
  <iframe class="s" title="Card" style="width:260px;height:30px;border:0" srcdoc="<p style='margin:0;font-family:monospace'>${card}</p>"></iframe>
  <script>
    customElements.define('shop-login', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = '<input type="password" value="${word}" style="width:260px;height:30px;box-sizing:border-box">' } })
    customElements.define('shop-closed', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'closed' }).innerHTML = 'Token ${code}' } })
  </script>`
}

test('BTN-2: 15 secrets of a page are covered in its picture, drawn and taken by the browser; what the customer lists wrongly means no picture', async ({ browser, browserName, specsTeam }) => {
  test.setTimeout(180_000)
  const shop = await shopOf(browser, specsTeam, 'BTB', (key) => ({
    '/pay-0': () => shopPage(secretPage(0), `${LINE}${element(key, 'private=".salary, #nothing"')}`),
    '/pay-1': () => shopPage(secretPage(1), `${LINE}${element(key, 'private=".salary, #nothing"')}`),
    '/drawn': () => shopPage(secretPage(0), `${LINE}${element(key, 'private=".salary, #nothing" picture="drawn"')}`),
    '/wrong': () => shopPage(secretPage(0), `${LINE}${element(key, 'private=".salary,, >"')}`),
    '/none': () => shopPage(secretPage(0), `${LINE}${element(key, 'picture="off"')}`),
  }))
  // this browser says yes by itself when a page asks to take a picture of its own tab; Firefox and Safari have no such question
  const agreeing = browserName === 'chromium' && await chromium.launch({ channel: 'chromium', args: ['--auto-accept-this-tab-capture'] })
  const size = { viewport: { width: 1100, height: 1000 } }
  /** Sends a message with a picture; the picture, and how many colours each secret has in it. */
  const sendPay = async (who: Browser, path: string) => {
    const { page, context } = await visitor(who, size)
    await page.goto(`${shop.origin}${path}`)
    await button(page).click()
    await words(page).fill(`Paying fails ${path}`)
    await takePicture(page)
    await send(page).click()
    await expect(thanks(page)).toBeVisible()
    const picture = await sentPicture(page)
    const places = await page.locator('.s').evaluateAll((all) => all.map((one) => (({ x, y, width, height }) => ({ x, y, width, height }))(one.getBoundingClientRect())))
    const name = await page.getByText('Your name').boundingBox()
    const colours = await coloursAt(page, picture, [...places, name!])
    const texts = await sentTexts(page)
    await context.close()
    return { picture, colours: colours.slice(0, -1), name: colours.at(-1)!, texts }
  }
  try {
    const COVER = ['51,64,62']
    // 13 of one place each, a number in 4 pieces, one in 16, and what stands outside the box of its element
    const ALL = Array.from({ length: 34 }, () => COVER)
    const drawn = await sendPay(browser, '/pay-0')
    expect(drawn.colours).toEqual(ALL)
    expect(drawn.name.length).toBeGreaterThan(2)
    expect(pointsOf((await sendPay(browser, '/pay-1')).picture)).toBe(pointsOf(drawn.picture))

    for (const secret of ['4111', 'hunter2', '123456']) expect(JSON.stringify(drawn.texts)).not.toContain(secret)
    if (agreeing) {
      const taken = await sendPay(agreeing, '/pay-0')
      expect(taken.colours).toEqual(ALL)
      expect(taken.name.length).toBeGreaterThan(2)
      expect(taken.picture).not.toBe(drawn.picture)
      for (const secret of ['4111', 'hunter2', '123456']) expect(JSON.stringify(taken.texts)).not.toContain(secret)
      // a customer who does not want the browser's question gets the drawn one
      expect((await sendPay(agreeing, '/drawn')).picture).toBe(drawn.picture)
    }

    const { page, context } = await visitor(browser, size)
    await page.goto(`${shop.origin}/wrong`)
    await button(page).click()
    await windowOf(page).locator('#picture').click()
    await expect(problem(page)).toHaveText('A picture of this page cannot be made here.')
    await words(page).fill('Without a picture')
    await send(page).click()
    await expect(thanks(page)).toBeVisible()
    await page.goto(`${shop.origin}/none`)
    await button(page).click()
    await expect(words(page)).toBeVisible()
    await expect(windowOf(page).locator('#picture')).toHaveCount(0)
    await context.close()
  } finally {
    if (agreeing) await agreeing.close()
    shop.close()
  }
})

test('BTN-2: a strict policy of the page, one that stops the window, and a browser that is too old', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const web = new URL(stack.web).origin
  const policies: Record<string, string> = {
    // the lines of the guide, and nothing else allowed
    '/strict': `default-src 'none'; script-src ${web}/button/; connect-src ${web}; require-trusted-types-for 'script'; trusted-types nexgile-feedback`,
    '/first-only': `default-src 'none'; script-src ${web}/button/${FIRST}; connect-src ${web}`,
    '/first-only-link': `default-src 'none'; script-src ${web}/button/${FIRST}; connect-src ${web}`,
    '/nothing': `default-src 'none'; style-src 'unsafe-inline'`,
  }
  const plain = (key: string, more = '') => `<!doctype html><html lang="en"><title>Strict</title><h1>A strict page</h1><p>Its words</p><svg width="24" height="24"><path d="M2 2h20v20H2z"/></svg>${LINE}${element(key, more)}`
  const shop = await shopOf(
    browser,
    specsTeam,
    'BTC',
    (key) => ({ '/strict': () => plain(key), '/first-only': () => plain(key), '/first-only-link': () => plain(key, `link="${stack.web}/f/form"`), '/nothing': () => plain(key), '/old': () => plain(key, `link="${stack.web}/f/form" label="Tell us"`), '/bad-link': () => plain(key, 'link="javascript:alert(1)"') }),
    (path): Record<string, string> => (policies[path] ? { 'content-security-policy': policies[path] } : {}),
  )
  const { page, context, violations } = await visitor(browser)
  try {
    await page.goto(`${shop.origin}/strict`)
    await button(page).click()
    await words(page).fill('From a strict page')
    await takePicture(page)
    await windowOf(page).locator('#cover').click()
    await windowOf(page).locator('#done').click()
    await windowOf(page).locator('#see').click()
    await windowOf(page).locator('#back').click()
    await send(page).click()
    await expect(thanks(page)).toBeVisible()
    // our styles are there too, though the page allows none
    expect(await windowOf(page).locator('.send').evaluate((one) => getComputedStyle(one).backgroundColor)).toBe('rgb(0, 121, 107)')
    expect(await violations()).toEqual([])
    expect((await shop.items()).map((item) => item.title)).toEqual(['From a strict page'])

    await page.goto(`${shop.origin}/first-only`)
    await button(page).click()
    await expect(page.locator('nexgile-feedback').getByRole('alert')).toHaveText('Cannot be opened now')
    await expect(button(page)).toBeEnabled()
    await page.goto(`${shop.origin}/first-only-link`)
    await button(page).click()
    await expect(page.locator('nexgile-feedback').getByRole('link', { name: 'Feedback' })).toHaveAttribute('href', `${stack.web}/f/form`)
    // where the page does not allow us at all, nothing of ours is there, and the page is as it was
    await page.goto(`${shop.origin}/nothing`)
    await expect(page.getByText('Its words')).toBeVisible()
    expect(await page.locator('nexgile-feedback').evaluate((one) => [one.childNodes.length, Boolean(one.shadowRoot)])).toEqual([0, false])

    const old = await visitor(browser)
    await old.context.addInitScript(() => Reflect.deleteProperty(window, 'HTMLDialogElement'))
    await old.page.goto(`${shop.origin}/old`)
    await expect(old.page.getByRole('link', { name: 'Tell us' })).toHaveAttribute('href', `${stack.web}/f/form`)
    await old.page.goto(`${shop.origin}/bad-link`)
    await expect(old.page.getByText('Its words')).toBeVisible()
    await holds(() => old.page.getByRole('link').count(), 0, 300)
    await old.context.close()
  } finally {
    await context.close()
    shop.close()
  }
})

test('BTN-2: no connection, a lost answer, a slow server, a key that is switched off, too many: the words stay, and trying again makes one item', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const LONG = `/${'very-long-word/'.repeat(300)}`
  const shop = await shopOf(browser, specsTeam, 'BTD', (key) => ({
    '/': () => shopPage(`<h1>Your basket</h1>${GOODS}`, `${LINE}${element(key, `link="${stack.web}/f/form"`)}`),
    [LONG]: () => shopPage('<h1>Long</h1>', `${LINE}${element(key, `version="${'v'.repeat(500)}" person="${'p'.repeat(500)}"`)}<script>onload = () => { for (let i = 0; i < 9; i++) setTimeout(() => { throw new Error(i + ' word'.repeat(2000)) }) }</script>`, { root: `lang="${'x'.repeat(300)}"` }),
  }))
  const { page, context } = await visitor(browser)
  const MESSAGE = '**/api/v1/feedback/*'
  const FILE = '**/api/v1/feedback/*/files/*'
  try {
    await page.goto(`${shop.origin}/`)
    await button(page).click()
    await send(page).click()
    await expect(problem(page)).toHaveText('Write a few words first.')
    await expect(words(page)).toBeFocused()
    await words(page).fill('   \n ')
    // Enter begins a line among the words; with Ctrl it sends, and so does Enter in the last field
    await words(page).press('Enter')
    await expect(words(page)).toHaveValue('   \n \n')
    await words(page).fill('It does not work.')
    const email = windowOf(page).locator('input[type=email]')
    await email.fill('ann at shop')
    await words(page).press('Control+Enter')
    await expect(problem(page)).toHaveText('This is not an email address.')
    await words(page).fill(' ')
    await email.press('Enter')
    await expect(problem(page)).toHaveText('Write a few words first.')
    await words(page).fill('It does not work.')
    await email.press('Enter')
    await expect(problem(page)).toHaveText('This is not an email address.')
    await expect(email).toBeFocused()
    await expect(email).toHaveAttribute('aria-invalid', 'true')
    // one that only the service refuses
    await email.fill('ann@shop.test,bob@shop.test')
    await send(page).click()
    await expect(problem(page)).toHaveText('This is not an email address.')
    await email.fill('')
    expect(await shop.items()).toEqual([])

    await context.setOffline(true)
    await send(page).click()
    await expect(problem(page)).toHaveText('No connection. Your words are still here.')
    await expect(send(page)).toHaveText('Try again')
    await expect(send(page)).toBeFocused()
    await expect(words(page)).toHaveValue('It does not work.')
    await context.setOffline(false)

    // the message arrives and its answer is lost: sent again it is the same one, and then the picture arrives as well
    await takePicture(page)
    await page.route(MESSAGE, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      await route.fetch()
      await route.abort()
    }, { times: 1 })
    await send(page).click()
    await expect(problem(page)).toContainText('Your words are still here.')
    expect((await shop.items()).length).toBe(1)
    await page.unroute(MESSAGE)

    // a slow server and two presses: one message
    let asked = 0
    await page.route(MESSAGE, async (route) => {
      if (route.request().method() === 'POST') asked++
      const answer = await route.fetch()
      await new Promise((done) => setTimeout(done, 3_000))
      await route.fulfill({ response: answer })
    })
    await send(page).click()
    await expect(send(page)).toHaveText('Sending…')
    await expect(windowOf(page).getByRole('status')).toHaveText('Sending…')
    // what is typed now would not be in the message, and would be gone with it: the field waits
    const before = await words(page).inputValue()
    await words(page).press('End')
    await page.keyboard.type(' and one thing more')
    await expect(words(page)).toHaveValue(before)
    await send(page).click({ force: true })
    await page.keyboard.press('Enter')
    await expect(thanks(page)).toBeVisible()
    expect(asked).toBe(1)
    await page.unroute(MESSAGE)
    const [one, ...others] = await shop.items()
    expect(others).toEqual([])
    // the service knows the same message by its id, also after a day without the words' own minute
    const ids = async () => (await sentTexts(page)).map((sent) => (JSON.parse(sent) as { id: string }).id)
    const [offline, lost, slow] = (await ids()).slice(-3)
    expect([lost === slow, offline === lost]).toEqual([true, true])
    const pictureOf = async (itemId: string) => (await clientOf(shop.team).call('specs.feedback.get', { params: { orgId: shop.team.orgId, itemId } })).item.attachments.map((file) => file.name)
    expect(await pictureOf(one!.id)).toEqual(['page.png'])

    // closed while it is on its way, and it does not arrive: the button says so, and the words are there
    await windowOf(page).getByRole('button', { name: 'Close' }).click()
    await button(page).click()
    await words(page).fill('Closed too early')
    await page.route(MESSAGE, async (route) => {
      await new Promise((done) => setTimeout(done, 1_000))
      await route.abort()
    })
    await send(page).click()
    await windowOf(page).getByRole('button', { name: 'Close' }).click()
    await expect(button(page)).toHaveText('Feedback')
    await expect(button(page)).toHaveText('Not sent yet')
    await expect(page.locator('nexgile-feedback').getByRole('alert')).toHaveText('Not sent yet')
    await page.unroute(MESSAGE)
    await button(page).click()
    await expect(problem(page)).toContainText('Your words are still here.')
    await expect(words(page)).toHaveValue('Closed too early')
    await expect(button(page)).toHaveText('Feedback')
    expect(await shop.items()).toHaveLength(1)

    // the words arrive and the picture does not: said, and tried again without a second item
    await windowOf(page).getByRole('button', { name: 'Close' }).click()
    await button(page).click()
    await words(page).fill('Another one')
    await takePicture(page)
    await page.route(FILE, (route) => route.abort(), { times: 1 })
    await send(page).click()
    await expect(problem(page)).toHaveText('Thank you. Your words arrived, the picture did not.')
    await send(page).click()
    await expect(thanks(page)).toBeVisible()
    const items = await shop.items()
    expect(items.map((item) => item.title)).toEqual(['Another one', 'It does not work.'])
    expect(await pictureOf(items[0]!.id)).toEqual(['page.png'])
    // the same, and they send it without the picture then
    await windowOf(page).getByRole('button', { name: 'Close' }).click()
    await button(page).click()
    await words(page).fill('A third one')
    await takePicture(page)
    await page.route(FILE, (route) => route.abort(), { times: 1 })
    await send(page).click()
    await expect(problem(page)).toHaveText('Thank you. Your words arrived, the picture did not.')
    await windowOf(page).getByRole('button', { name: 'Take the picture out' }).click()
    await expect(windowOf(page).locator('#picture')).toBeFocused()
    await send(page).click()
    await expect(thanks(page)).toBeVisible()
    expect((await shop.items()).map((item) => item.title)).toEqual(['A third one', 'Another one', 'It does not work.'])
    const [another, anotherAgain, third, thirdWithout] = (await ids()).slice(-4)
    expect([another === anotherAgain, third === thirdWithout, another === third]).toEqual([true, true, false])

    // closed while the picture is made and opened again: no picture, and nothing hangs
    await windowOf(page).getByRole('button', { name: 'Close' }).click()
    await button(page).click()
    await page.evaluate(() => {
      const element = document.querySelector<HTMLElement & { open(): void; close(): void }>('nexgile-feedback')!
      document.querySelector('[data-nexgile-window]')!.shadowRoot!.querySelector<HTMLElement>('#picture')!.click()
      element.close()
      element.open()
    })
    await expect(windowOf(page).locator('#picture')).not.toHaveAttribute('aria-disabled')
    await expect(windowOf(page).locator('#picture')).toHaveText('Picture of this page')
    await page.keyboard.press('Escape')

    // the longest of everything, and what comes along when something is copied out of a terminal
    await page.goto(`${shop.origin}${LONG}`)
    await button(page).click()
    await words(page).fill('Copied\u001b[31m from \u0007a terminal ' + '🎒'.repeat(3000))
    expect((await words(page).inputValue()).length).toBeLessThanOrEqual(4000)
    await expect(windowOf(page).getByText('5 errors. See it')).toBeVisible()
    await send(page).click()
    await expect(thanks(page)).toBeVisible()
    // Firefox leaves the sign out when it is typed, the others leave it to us
    expect((await shop.items())[0]!.title).toMatch(/^Copied ?\[31m from a terminal/)
    await page.goto(`${shop.origin}/`)
    await button(page).click()
    // characters without a shape are no words
    await words(page).fill('\u200b\u2060 ')
    await send(page).click()
    await expect(problem(page)).toHaveText('Write a few words first.')
    await page.keyboard.press('Escape')

    // too many: when to try again, and the form instead
    await button(page).click()
    await words(page).fill('Once more')
    await page.route(MESSAGE, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 429, headers: { 'retry-after': '754', 'access-control-allow-origin': shop.origin, 'access-control-expose-headers': 'Retry-After' }, json: {} }) : route.fallback()), { times: 1 })
    await send(page).click()
    await expect(problem(page)).toHaveText('Too many messages came from here. Try again in 13 min.')
    await expect(windowOf(page).getByRole('link', { name: 'Use the form instead' })).toHaveAttribute('href', `${stack.web}/f/form`)

    // the key is switched off while the window is open; the browser may read only that our script is there
    await shop.switchOff()
    await send(page).click()
    await expect(problem(page)).toHaveText('Cannot be sent now. Your words are still here.')
    await expect(words(page)).toHaveValue('Once more')
    expect((await shop.items()).length).toBe(4)
  } finally {
    await context.close()
    shop.close()
  }
})

test('BTN-2: pages with components, frames, 20,000 elements, dark, right to left, with styles for everything, and with changed prototypes', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const PASSWORD = '<input class="s" type="password" value="hunter2hunter2">'
  const shop = await shopOf(browser, specsTeam, 'BTE', (key) => {
    const page = (body: string, more: Parameters<typeof shopPage>[2] = {}, before = '') => () => shopPage(`${before}${body}${PASSWORD}`, `${LINE}${element(key)}`, more)
    return {
      '/components': page(`<shop-card><b slot="name">Tent for two</b></shop-card><iframe title="Map" srcdoc="<p>A map</p>"></iframe><script>customElements.define('shop-card', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = '<style>div{background:rgb(255,0,0);width:200px;height:60px}</style><div id="red"><slot name="name"></slot></div>' } })</script>`),
      '/large': page(`<div>${Array.from({ length: 200 }, (_, row) => `<p>${Array.from({ length: 99 }, (_, i) => `<span>${row * i} </span>`).join('')}</p>`).join('')}</div>`),
      '/dark': page(`<div class="grid">${GOODS}</div>`, { style: 'body,header{background:#10181c;color:#e5eef0}' }),
      '/arabic': page(`<h1>سلة التسوق</h1><div class="grid">${GOODS}</div>`, { root: 'lang="ar" dir="rtl"' }),
      '/loud': page(`<div class="grid">${GOODS}</div>`, { style: '*{font-size:40px!important;letter-spacing:9px!important;text-transform:uppercase!important;color:red!important;pointer-events:auto!important}div{display:none!important}button{position:static!important}' }, `<output></output><script>const hear = (event) => { document.querySelector('output').textContent += event.type + ' '; if (event.type === 'keydown') event.preventDefault() }; for (const type of ['keydown', 'click', 'focusin']) document.addEventListener(type, hear); document.addEventListener('keydown', hear, true)</script>`),
      '/query': page('<p>Changed</p>', {}, `<script>Document.prototype.querySelectorAll = () => []</script>`),
      '/rects': page('<p>Changed</p>', {}, `<script>Element.prototype.getClientRects = () => []; Range.prototype.getClientRects = () => []</script>`),
      '/match': page('<p>Changed</p>', {}, `<script>Element.prototype.matches = () => false</script>`),
      '/arrays': page('<p>Changed</p>', {}, `<script>Array.prototype.map = function () { return [] }; String.prototype.replace = function () { return 'changed' }; JSON.stringify = () => '{"text":"changed"}'</script>`),
    }
  })
  const { page, context } = await visitor(browser, { viewport: { width: 1280, height: 800 } })
  const open = async (path: string) => {
    await page.goto(`${shop.origin}${path}`)
    await button(page).click()
    await expect(words(page)).toBeVisible()
  }
  const covered = async () => coloursAt(page, await sentPicture(page), await page.locator('.s').evaluateAll((all) => all.map((one) => (({ x, y, width, height }) => ({ x, y, width, height }))(one.getBoundingClientRect()))))
  const sendWithPicture = async (text: string) => {
    await words(page).fill(text)
    await takePicture(page)
    await send(page).click()
    await expect(windowOf(page).locator('#close')).toBeVisible()
  }
  try {
    await open('/components')
    await sendWithPicture('Components')
    const red = await page.evaluate(() => (({ x, y }) => ({ x: x + 150, y: y + 40, width: 20, height: 10 }))(document.querySelector('shop-card')!.shadowRoot!.querySelector('#red')!.getBoundingClientRect()))
    expect(await coloursAt(page, await sentPicture(page), [red])).toEqual([['255,0,0']])

    await open('/large')
    expect(await page.locator('main *').count()).toBeGreaterThan(20_000)
    // measured in the page: the trace of a run on GitHub writes such a page down before and after each press, which takes longer than the picture
    const took = await windowOf(page).locator('#picture').evaluate(async (press: HTMLButtonElement) => {
      const root = press.getRootNode() as ShadowRoot
      const began = performance.now()
      press.click()
      while (!root.querySelector('#cover')) await new Promise((next) => setTimeout(next, 10))
      return performance.now() - began
    })
    await expect(windowOf(page).locator('#cover')).toBeVisible()
    console.log(`[btn-2] a picture of a page with 20,000 elements: ${Math.round(took)} ms`)
    expect(took).toBeLessThan(5_000)

    await open('/dark')
    expect(await windowOf(page).locator('.panel').evaluate((one) => getComputedStyle(one).backgroundColor)).toBe('rgb(28, 34, 33)')
    await sendWithPicture('Dark')
    expect(await coloursAt(page, await sentPicture(page), [{ x: 700, y: 10, width: 40, height: 10 }])).toEqual([['16,24,28']])

    await page.goto(`${shop.origin}/arabic`)
    expect((await button(page).boundingBox())!.x).toBe(16)
    await open('/arabic')
    await expect(windowOf(page).getByRole('dialog', { name: 'أخبرنا بما حدث' })).toHaveAttribute('dir', 'rtl')
    // the window stands where the button was: at the end of the line, which is the left here
    expect((await windowOf(page).locator('.panel').boundingBox())!.x).toBe(16)
    await sendWithPicture('سلة التسوق فارغة')

    // the page's styles for everything do not reach the window, and its listeners hear nothing of what happens there
    await open('/loud')
    expect(await words(page).evaluate((one) => (({ fontSize, letterSpacing, textTransform, color }) => [fontSize, letterSpacing, textTransform, color])(getComputedStyle(one)))).toEqual(['15px', 'normal', 'none', 'rgb(23, 33, 31)'])
    await page.locator('output').evaluate((one) => (one.textContent = ''))
    await words(page).click()
    await page.keyboard.type('Every key arrives')
    await expect(words(page)).toHaveValue('Every key arrives')
    expect(await page.locator('output').textContent()).toBe('')
    await page.keyboard.press('Escape')
    await expect(windowOf(page)).toHaveCount(0)
    // closed, every key is the page's again
    await page.keyboard.press('s')
    await expect(page.locator('output')).toHaveText(/keydown keydown $/)

    // a page that changed what the covering needs gets no picture; the words can still be sent
    for (const path of ['/query', '/rects', '/match']) {
      await open(path)
      await windowOf(page).locator('#picture').click()
      await expect(problem(page), path).toHaveText('A picture of this page cannot be made here.')
      await words(page).fill(`Changed ${path}`)
      await send(page).click()
      await expect(windowOf(page).locator('#close')).toBeVisible()
    }
    // and one that changed the language itself: at worst it does not work, and no password is in what goes out
    await page.goto(`${shop.origin}/arrays`)
    await expect(button(page)).toBeVisible()
    await button(page).click()
    await holds(async () => JSON.stringify(await sentTexts(page)).includes('hunter2'), false, 500)
    expect(await covered().catch(() => 'no picture')).toBe('no picture')
  } finally {
    await context.close()
    shop.close()
  }
})

test('BTN-2: the keyboard, axe in light and dark, six languages, own words and an own button, 320 pixels and 200 % zoom', async ({ browser, browserName, specsTeam }) => {
  test.setTimeout(180_000)
  const shop = await shopOf(browser, specsTeam, 'BTF', (key) => {
    const basket = `<h1>Your basket</h1><div class="grid">${GOODS}</div>`
    return {
      '/': () => shopPage(basket, `${LINE}${element(key, 'version="4.12"')}`),
      '/dark': () => shopPage(basket, `${LINE}${element(key, 'version="4.12"')}`, { style: 'body,header{background:#10181c;color:#e5eef0}button{color:#fff;background:#246}' }),
      '/own': () => shopPage(`${basket}<p><button id="own" data-nexgile-feedback><i>Report a problem</i></button></p>`, `${LINE}${element(key, 'button="none" heading="What went wrong?" color="#ffd54a" position="left"')}`),
      '/call': () => shopPage(basket, `<script>
        const script = Object.assign(document.createElement('script'), { src: '${SCRIPT}', integrity: '${release.files[FIRST]}', crossOrigin: 'anonymous' })
        script.onload = () => { window.feedback = NexgileFeedback({ form: '${key}', language: 'de', label: 'Rückmeldung', words: { send: 'Ab damit' } }) }
        document.head.append(script)
      </script>`),
    }
  })
  const { page, context, ours } = await visitor(browser, { viewport: { width: 1280, height: 800 } })
  try {
    for (const path of ['/', '/dark']) {
      await page.goto(`${shop.origin}${path}`)
      await expect(button(page)).toBeVisible()
      await expectNoSeriousViolations(page)
      // with the keyboard alone: open, write, a picture, cover a part of it, see it, send
      await button(page).focus()
      await page.keyboard.press('Enter')
      await expect(words(page)).toBeFocused()
      await page.keyboard.type('With the keyboard')
      await expectNoSeriousViolations(page)
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await expect(windowOf(page).locator('#cover')).toBeFocused()
      await expectNoSeriousViolations(page)
      await page.keyboard.press('Enter')
      const paper = windowOf(page).getByRole('application')
      await expect(paper).toBeFocused()
      const colour = () => paper.evaluate((one: HTMLCanvasElement) => [...one.getContext('2d')!.getImageData(one.width * 0.55, one.height * 0.55, 1, 1).data.slice(0, 3)].join())
      const before = await colour()
      await page.keyboard.press('Enter')
      for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown']) await page.keyboard.press(key)
      await page.keyboard.press('Enter')
      expect(await colour()).toBe('51,64,62')
      await expectNoSeriousViolations(page)
      await windowOf(page).locator('#undo').click()
      expect(await colour()).toBe(before)
      // with the mouse: a box, and two corners
      const area = (await paper.boundingBox())!
      const at = (x: number, y: number) => [area.x + area.width * x, area.y + area.height * y] as const
      await page.mouse.move(...at(0.5, 0.5))
      await page.mouse.down()
      await page.mouse.move(...at(0.6, 0.6), { steps: 4 })
      await page.mouse.up()
      expect(await colour()).toBe('51,64,62')
      await windowOf(page).locator('#undo').click()
      await page.mouse.click(...at(0.6, 0.5))
      await page.mouse.click(...at(0.5, 0.6))
      expect(await colour()).toBe('51,64,62')
      await windowOf(page).locator('#done').click()
      await expect(windowOf(page).locator('#cover')).toBeFocused()
      await windowOf(page).locator('#see').click()
      await expectNoSeriousViolations(page)
      await windowOf(page).locator('#back').click()
      // the focus goes round inside the window
      const outside = async () => page.evaluate(() => !document.activeElement || (document.activeElement !== document.body && !document.activeElement.matches('[data-nexgile-window]')))
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press('Tab')
        expect(await outside()).toBe(false)
      }
      await send(page).focus()
      await page.keyboard.press('Enter')
      await expect(thanks(page)).toBeVisible()
      await expectNoSeriousViolations(page)
      const [covers] = await coloursAt(page, await sentPicture(page), [{ x: 1280 * 0.52, y: 800 * 0.52, width: 1280 * 0.06, height: 800 * 0.06 }])
      expect(covers).toEqual(['51,64,62'])
      await page.keyboard.press('Escape')
      await expect(button(page)).toBeFocused()
    }

    // React and Vue give an attribute as a property when the element has one of its name, and would overwrite it
    expect(await page.locator('nexgile-feedback').evaluate((one, names) => names.filter((name) => name in one), SETTINGS as readonly string[])).toEqual([])

    // the page's language, or the one that is said; only that language's words are loaded
    const titles = { en: 'Tell us what happened', de: 'Was ist passiert?', es: 'Cuéntenos qué ha pasado', fr: 'Dites-nous ce qui s’est passé', hi: 'हमें बताएँ कि क्या हुआ', ar: 'أخبرنا بما حدث' }
    await page.goto(`${shop.origin}/`)
    await expect(button(page)).toBeVisible()
    ours.length = 0
    for (const [language, title] of Object.entries(titles)) {
      await page.locator('nexgile-feedback').evaluate((one, language) => one.setAttribute('language', language), language)
      await button(page).click()
      await expect(windowOf(page).getByRole('dialog', { name: title })).toBeVisible()
      await words(page).fill('x')
      await windowOf(page).locator('#see').click()
      await windowOf(page).locator('#back').click()
      await page.keyboard.press('Escape')
      await expect(windowOf(page)).toHaveCount(0)
    }
    expect(ours).toEqual(['window', 'words-de', 'words-es', 'words-fr', 'words-hi', 'words-ar'].map((name) => `GET /button/${name}-${release.version}.js`))

    // what is set later counts at once
    await page.locator('nexgile-feedback').evaluate((one) => (one.setAttribute('label', 'Say it'), one.setAttribute('position', 'left')))
    await expect(button(page)).toHaveText('Say it')
    expect((await button(page).boundingBox())!.x).toBe(16)

    // an own button, heading, colour and side
    await page.goto(`${shop.origin}/own`)
    await expect(page.locator('#own')).toBeVisible()
    await expect(button(page)).toBeHidden()
    await expect(async () => {
      await page.getByText('Report a problem').click()
      await expect(windowOf(page).getByRole('dialog', { name: 'What went wrong?' })).toBeVisible({ timeout: 1_000 })
    }).toPass()
    expect(await send(page).evaluate((one) => (({ backgroundColor, color }) => [backgroundColor, color])(getComputedStyle(one)))).toEqual(['rgb(255, 213, 74)', 'rgb(0, 0, 0)'])
    expect((await windowOf(page).locator('.panel').boundingBox())!.x).toBe(16)
    // a press beside the window closes it
    await page.mouse.click(1200, 100)
    await expect(windowOf(page)).toHaveCount(0)

    // without a line of HTML: a function, for any framework
    await page.goto(`${shop.origin}/call`)
    await expect(button(page)).toHaveText('Rückmeldung')
    await page.evaluate(() => (window as unknown as { feedback: { open(): void } }).feedback.open())
    await expect(send(page)).toHaveText('Ab damit')
    await page.evaluate(() => (window as unknown as { feedback: { remove(): void } }).feedback.remove())
    await expect(windowOf(page)).toHaveCount(0)
    await expect(button(page)).toHaveCount(0)
    await context.close()

    // small windows: nothing scrolls sideways, nothing is cut, and a thumb can hit everything
    for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }, { width: 640, height: 400 }]) {
      const small = await visitor(browser, { viewport: size, hasTouch: true, isMobile: size.width < 600 && browserName !== 'firefox' })
      await small.page.goto(`${shop.origin}/`)
      await button(small.page).tap()
      const fits = async (what: string) => {
        const wrong = await small.page.evaluate(() => {
          const root = document.querySelector('[data-nexgile-window]')!.shadowRoot!
          const panel = root.querySelector('.panel')!
          const found = document.documentElement.scrollWidth > innerWidth ? ['the page'] : []
          if (panel.scrollWidth > panel.clientWidth) found.push('the window')
          const box = panel.getBoundingClientRect()
          // Firefox puts it a hundred-thousandth of a pixel below the edge
          if (box.x < -.1 || box.y < -.1 || box.right > innerWidth + .1 || box.bottom > innerHeight + .1) found.push(`stands out: ${JSON.stringify(box)}`)
          for (const one of root.querySelectorAll('button, input, a')) if (one.getBoundingClientRect().height < (one.matches('.link') ? 24 : 44)) found.push(`${one.id || one.className} is ${one.getBoundingClientRect().height} high`)
          const pen = document.createElement('canvas').getContext('2d')!
          for (const one of root.querySelectorAll('input')) {
            const style = getComputedStyle(one)
            pen.font = style.font
            const around = [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth].reduce((sum, part) => sum + parseFloat(part), 0)
            if (pen.measureText(one.placeholder).width > one.getBoundingClientRect().width - around) found.push(`"${one.placeholder}" is cut`)
          }
          return found
        })
        expect(wrong, `${what} at ${size.width}`).toEqual([])
      }
      await expect(words(small.page)).toBeVisible()
      await fits('the form')
      await words(small.page).fill('Small')
      await takePicture(small.page)
      await fits('the form with a picture')
      await windowOf(small.page).locator('#cover').tap()
      await expect(windowOf(small.page).locator('#done')).toBeInViewport({ ratio: 1 })
      await fits('covering')
      await windowOf(small.page).locator('#done').tap()
      await windowOf(small.page).locator('#see').tap()
      await fits('what is sent')
      await windowOf(small.page).locator('#back').tap()
      await send(small.page).tap()
      await expect(thanks(small.page)).toBeVisible()
      // longer words, and the longer button after a failure
      await small.page.reload()
      await small.context.route('**/api/v1/feedback/*', (route) => route.abort())
      for (const language of Object.keys(titles)) {
        await small.page.locator('nexgile-feedback').evaluate((one, language) => one.setAttribute('language', language), language)
        await button(small.page).tap()
        await words(small.page).fill('x')
        await fits(`the form in ${language}`)
        await send(small.page).tap()
        await expect(problem(small.page)).toBeVisible()
        await fits(`the form in ${language} after a failure`)
        await windowOf(small.page).locator('.plain').first().tap()
        await expect(windowOf(small.page)).toHaveCount(0)
      }
      await small.context.close()
    }
  } finally {
    await context.close().catch(() => undefined)
    shop.close()
  }
})
