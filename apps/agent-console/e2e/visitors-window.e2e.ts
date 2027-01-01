/**
 * The window for people without an account where things are not as usual (#2177, docs/agents/public-agents.md): what the website around it does, what the
 * browser refuses, what the visitor does twice, and what happens when something behind it is away.
 */
import { expectAccessible } from './support/axe.ts'
import { answer, expect, inWindow, opener, test, write } from './support/visitors.ts'

test.describe('the website around it', () => {
  test('nothing is asked before somebody presses, and the website learns nothing of the talk', async ({ page, bench }) => {
    const asked: string[] = []
    page.on('request', (request) => asked.push(new URL(request.url()).pathname))
    await page.goto(`${bench.shop}/lamps`)
    await expect(opener(page)).toBeVisible()
    expect(asked.filter((path) => path.startsWith('/agents'))).toEqual(['/agents/talk/finance/help/window.js'])
    expect(await page.evaluate(() => [Object.keys(localStorage), document.cookie, document.body.querySelectorAll('iframe,script').length])).toEqual([[], '', 0])
    await opener(page).click()
    await write(inWindow(page), 'a secret of mine')
    await expect(answer(inWindow(page))).toHaveText('You said: a secret of mine')
    // neither what is written nor a sign of the visitor stands on the website
    expect(await page.evaluate(() => [Object.keys(localStorage), document.cookie, document.documentElement.outerHTML.includes('secret of mine')])).toEqual([[], '', false])
    expect(await page.context().cookies()).toEqual([])
  })

  test('two windows on one page: each has its own talk, one is open at a time, and the same line twice is one button', async ({ page, bench }) => {
    await bench.open({ agent: 'bulbs' })
    await page.goto(`${bench.shop}/lamps?names=help,bulbs,help`)
    await expect(opener(page)).toHaveCount(1)
    const [help, bulbs] = [opener(page), opener(page, 'All about bulbs')]
    const [one, other] = [await help.boundingBox(), await bulbs.boundingBox()]
    expect(one!.y + one!.height <= other!.y || other!.y + other!.height <= one!.y).toBe(true)
    await help.click()
    await write(inWindow(page), 'Hello help')
    await expect(answer(inWindow(page))).toHaveText('You said: Hello help')
    await bulbs.click()
    await expect(help).toHaveAttribute('aria-expanded', 'false')
    const talk = inWindow(page, 'All about bulbs')
    await expect(talk.getByLabel('Your message')).toBeVisible()
    await expect(talk.getByText('Hello help')).toHaveCount(0)
    await write(talk, 'Hello light')
    await expect(answer(talk)).toHaveText('You said: Hello light')
    await help.click()
    await expect(answer(inWindow(page))).toHaveText('You said: Hello help')
  })

  test('a website that nobody allowed shows no button, and says why where a developer looks', async ({ page, bench }) => {
    const said: string[] = []
    page.on('console', (message) => said.push(message.text()))
    await page.goto(`${bench.other}/lamps`)
    await expect.poll(() => said).toEqual([`"Help for the shop" does not open on ${bench.other}. An administrator names the websites that may show it.`])
    await expect(opener(page)).toHaveCount(0)
  })

  test('a browser that is too old for the talk shows no button, and the website stays as it is', async ({ page, bench }) => {
    const said: string[] = []
    page.on('console', (message) => said.push(message.text()))
    await page.addInitScript(() => Reflect.deleteProperty(Document.prototype, 'adoptedStyleSheets'))
    await page.goto(`${bench.shop}/lamps`)
    await expect.poll(() => said).toEqual(['"Help for the shop" does not open here: this browser is too old.'])
    await expect(opener(page)).toHaveCount(0)
  })

  test('a browser of two years ago: the buttons have their names, and the talk goes on where no stream comes through', async ({ page, bench }) => {
    await page.addInitScript(() => {
      for (const name of ['role', 'ariaLabel', 'ariaExpanded', 'ariaBusy']) Reflect.deleteProperty(Element.prototype, name)
      Reflect.deleteProperty(AbortSignal, 'any')
    })
    // a server on the way keeps the stream to itself, so the page asks instead
    await page.route('**/events?*', () => {})
    await page.goto(`${bench.shop}/lamps`)
    await expect(opener(page)).toHaveAttribute('aria-expanded', 'false')
    await opener(page).click()
    await expect(page.getByRole('dialog', { name: 'Help for the shop' })).toBeVisible()
    const talk = inWindow(page)
    await expect(talk.getByRole('button', { name: 'More' })).toHaveAttribute('aria-expanded', 'false')
    await write(talk, 'slowly')
    await expect(answer(talk)).toHaveText('You said: slowly')
    await expect(talk.getByRole('main', { name: 'Talk' })).toHaveAttribute('aria-busy', 'false')
  })

  test('the page changes under the window: the talk is still there', async ({ page, bench }) => {
    await page.goto(`${bench.shop}/lamps`)
    await opener(page).click()
    const talk = inWindow(page)
    await write(talk, 'before the page changed')
    await expect(answer(talk)).toHaveText('You said: before the page changed')
    await page.evaluate(() => document.getElementById('next')!.click())
    await expect(page.getByRole('heading', { name: 'Floor lamps' })).toBeVisible()
    await expect(answer(talk)).toHaveText('You said: before the page changed')
    await write(talk, 'and after it')
    await expect(answer(talk)).toHaveText('You said: and after it')
  })

  test('a visitor comes back on another page of the website, and finds the talk', async ({ page, bench }) => {
    await page.goto(`${bench.shop}/lamps`)
    await opener(page).click()
    await write(inWindow(page), 'Remember this')
    await expect(answer(inWindow(page))).toHaveText('You said: Remember this')
    await page.goto(`${bench.shop}/chairs`)
    await opener(page).click()
    await expect(answer(inWindow(page))).toHaveText('You said: Remember this')
    await write(inWindow(page), 'And that')
    await expect(answer(inWindow(page))).toHaveText('You said: And that')
    await page.goBack()
    await opener(page).click()
    await expect(inWindow(page).locator('.said')).toHaveText(['You: Remember this', 'You: And that'])
  })

  test('its language is that of the website, or the one of the line of script', async ({ page, bench }) => {
    await page.goto(`${bench.shop}/lampen?lang=de-AT`)
    await opener(page, 'Hilfe im Laden').click()
    const talk = inWindow(page, 'Hilfe im Laden')
    await expect(talk.getByText('Ein Programm antwortet.')).toBeVisible()
    await expect(talk.locator('html')).toHaveAttribute('lang', 'de')
    await expectAccessible(page)
    // a language that the package does not have: the first one that the browser wants
    await page.goto(`${bench.shop}/lamps?lang=ar&attributes=left`)
    const box = await opener(page).boundingBox()
    expect(box!.x).toBeLessThan(40)
    await opener(page).click()
    await expect(inWindow(page).locator('html')).toHaveAttribute('lang', 'en')
  })
})

test.describe('the visitor', () => {
  test('a browser that keeps nothing: the talk works, and is gone with the page', async ({ page, bench }) => {
    // as with "block all cookies": already the look at the place where they are kept fails
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get: () => { throw new DOMException('denied', 'SecurityError') } }))
    await page.goto(`${bench.shop}/lamps`)
    await opener(page).click()
    const talk = inWindow(page)
    await write(talk, 'Nobody keeps this')
    await expect(answer(talk)).toHaveText('You said: Nobody keeps this')
    await write(talk, 'the second one')
    await expect(talk.locator('.said')).toHaveCount(2)
    await page.reload()
    await opener(page).click()
    await expect(talk.getByRole('button', { name: 'Where is my order?' })).toBeVisible()
    await expect(talk.locator('.said')).toHaveCount(0)
  })

  test('writes in Arabic, with signs that a page could take for its own', async ({ page, bench }) => {
    await page.goto(`${bench.shop}/lamps`)
    await opener(page).click()
    const talk = inWindow(page)
    await write(talk, 'كيف أغيّر المصباح؟')
    await expect(answer(talk)).toHaveText('أطفئ المصباح أولاً.')
    expect(await talk.locator('.said').evaluate((one) => getComputedStyle(one).direction)).toBe('rtl')
    expect(await answer(talk).locator('p').evaluate((one) => getComputedStyle(one).direction)).toBe('rtl')
    const strange = `<b>${'ä'.repeat(120)}</b> 👩‍👩‍👧 "&amp;" ${'x'.repeat(200)}`
    await write(talk, strange)
    await expect(talk.locator('.said').last()).toHaveText(`You: ${strange}`)
    expect(await talk.locator('html').evaluate((one) => one.scrollWidth > innerWidth)).toBe(false)
  })

  test('what the agent says is only text: no picture, no link that goes elsewhere, no letters that turn a name around', async ({ page, bench }) => {
    const asked: string[] = []
    page.on('request', (request) => asked.push(request.url()))
    await page.goto(`${bench.address}/talk/finance/help`)
    await write(page, 'something dangerous')
    const said = answer(page)
    await expect(said).toContainText('<img src=x onerror=alert(1)>')
    await expect(said.locator('a, img, script, iframe')).toHaveCount(0)
    await expect(said).toContainText('https://evil.example/win')
    await expect(said.locator('strong')).toHaveText('bold')
    await expect(said.getByRole('cell', { name: '39.90' })).toBeVisible()
    expect(await said.innerText()).not.toMatch(/[\u202a-\u202e\u2066-\u2069]/)
    expect(asked.filter((url) => !url.startsWith(bench.address))).toEqual([])
    await expectAccessible(page)
  })

  test('presses twice and presses Enter while it works: it is said once', async ({ page, bench }) => {
    await page.goto(`${bench.address}/talk/finance/help`)
    await page.getByRole('button', { name: 'How do I change a bulb?' }).dblclick()
    const field = page.getByLabel('Your message')
    await field.fill('one more')
    await field.press('Enter')
    await field.press('Enter')
    await expect(answer(page)).toContainText('Turn the bulb to the left.')
    await expect(page.locator('.said')).toHaveCount(1)
    // what was typed while it worked is still there, and goes now
    await expect(field).toHaveValue('one more')
    await field.press('Enter')
    await field.press('Enter')
    await expect(answer(page)).toHaveText('You said: one more')
    await expect(page.locator('.said')).toHaveCount(2)
  })

  test('has the page in two tabs: both show the same, and deleting in one empties the other', async ({ page, context, bench }) => {
    await page.goto(`${bench.address}/talk/finance/help`)
    await write(page, 'from the first tab')
    await expect(answer(page)).toHaveText('You said: from the first tab')
    const second = await context.newPage()
    await second.goto(`${bench.address}/talk/finance/help`)
    await expect(answer(second)).toHaveText('You said: from the first tab')
    await write(second, 'from the second tab')
    await expect(answer(second)).toHaveText('You said: from the second tab')
    await expect(answer(page)).toHaveText('You said: from the second tab')
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('button', { name: 'Delete what I have written' }).click()
    await page.getByRole('button', { name: 'Delete it now' }).click()
    await expect(page.getByText('Everything is deleted.')).toBeVisible()
    await expect(second.locator('.said')).toHaveCount(0)
  })

  test('stops an answer, reloads in the middle of one, and it comes to its end', async ({ page, bench }) => {
    await page.goto(`${bench.address}/talk/finance/help`)
    await write(page, 'wait for me, one')
    await expect(answer(page)).toHaveText('This comes first.')
    await page.getByRole('button', { name: 'Stop the answer' }).click()
    await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
    await bench.tell('goOn')
    await write(page, 'wait for me, two')
    await expect(answer(page)).toHaveText('This comes first.')
    await page.reload()
    await expect(answer(page)).toHaveText('This comes first.')
    await bench.tell('goOn')
    await expect(answer(page)).toHaveText('This comes first. And this at the end.')
    await expect(page.locator('.said')).toHaveCount(2)
  })

  test('proves with a number of the customer, and another code can be asked for', async ({ page, bench }) => {
    await page.goto(`${bench.address}/talk/finance/help`)
    await write(page, 'Where is my parcel P-7?')
    const number = page.getByLabel('Your customer number')
    await number.fill('K-0000')
    await number.press('Enter')
    await expect(page.getByText('That is not right. Tries left: 4')).toBeVisible()
    await number.fill('k-5512')
    await number.press('Enter')
    await expect(answer(page)).toHaveText('Your parcel P-7 is in Hall 4 in Leipzig.')
    // a number that nobody has gets the same field, so nobody learns which orders exist
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('button', { name: 'Begin a new talk' }).click()
    await write(page, 'Where is my order L-9999?')
    await expect(page.getByLabel('Code from the email')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Another code can be sent in \d+ seconds\.$/ })).toBeDisabled()
  })
})

test('a talk of 200 messages: the last messages are there at once, earlier ones when they are wanted, and at its end a new one begins', { tag: '@speed' }, async ({ page, bench }) => {
  test.setTimeout(180_000)
  await bench.open({ agent: 'bulbs' })
  await page.goto(`${bench.address}/talk/finance/bulbs`)
  const field = page.getByLabel('Your message')
  for (let n = 1; n <= 100; n++) {
    // nobody writes more than six in a minute. A Runtime that has just begun has not counted any
    if (n % 6 === 1 && n > 1) (await bench.tell('stop'), await bench.tell('start'))
    await write(page, `message ${n} of many words`)
    await expect(answer(page)).toHaveText(`You said: message ${n} of many words`)
  }
  const took: number[] = []
  for (let n = 0; n < 5; n++) {
    const began = performance.now()
    await page.reload()
    await expect(answer(page)).toHaveText('You said: message 100 of many words')
    took.push(performance.now() - began)
  }
  console.log(`a talk of 200 messages: ${took.map(Math.round).join(', ')} ms`)
  expect(Math.max(...took)).toBeLessThan(1000)
  await expect(answer(page)).toBeInViewport()

  const shown = await page.locator('.said').count()
  expect(shown).toBeLessThan(100)
  await page.getByRole('button', { name: 'Earlier messages' }).click()
  await expect(page.locator('.said').first()).toHaveText('You: message 1 of many words')
  await expect(page.locator('.said')).toHaveCount(100)
  await expect(page.getByRole('button', { name: 'Earlier messages' })).toBeHidden()

  await write(page, 'one too many')
  await expect(page.getByRole('alert')).toContainText('This talk is over. Begin a new one.')
  await expect(field).toHaveValue('one too many')
  await page.getByRole('alert').getByRole('button', { name: 'Begin a new talk' }).click()
  await expect(page.locator('.said')).toHaveCount(0)
  await field.press('Enter')
  await expect(answer(page)).toHaveText('You said: one too many')
})
