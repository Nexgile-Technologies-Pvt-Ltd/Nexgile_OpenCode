/**
 * What a visitor sees when it does not go on (#2177, docs/agents/public-agents.md): the Runtime or the model is away, the agent is closed or at its limit.
 * It never stands still without a word, and it says how else the company is reached.
 */
import { expectAccessible } from './support/axe.ts'
import { answer, expect, fromNewNetwork, inWindow, opener, test, write } from './support/visitors.ts'

const OTHER_WAY = 'Write to help@shop.test, or call 030 1234567 from Monday to Friday.'

test('the Runtime is away: the window says so with the other way, and Try again goes on', async ({ page, bench }) => {
  await page.goto(`${bench.shop}/lamps`)
  await expect(opener(page)).toBeVisible()
  await bench.tell('stop')
  try {
    await opener(page).click()
    const box = page.getByRole('dialog', { name: 'Help for the shop' })
    await expect(box.getByRole('alert')).toBeVisible({ timeout: 20_000 })
    await expect(box.getByText(OTHER_WAY)).toBeVisible()
    await expect(box.getByRole('link', { name: 'Open it as a page' })).toHaveAttribute('href', `${bench.address}/talk/finance/help`)
  } finally {
    await bench.tell('start')
  }
  await page.getByRole('button', { name: 'Try again' }).click()
  await write(inWindow(page), 'There you are')
  await expect(answer(inWindow(page))).toHaveText('You said: There you are')
})

test('the Runtime goes away in the middle: what was typed is still there, and goes once', async ({ page, bench }) => {
  await page.goto(`${bench.address}/talk/finance/help`)
  await write(page, 'the first one')
  await expect(answer(page)).toHaveText('You said: the first one')
  await bench.tell('stop')
  try {
    await write(page, 'while nobody is there')
    await expect(page.getByRole('alert')).toContainText('There is no connection at the moment. What you have written is still there.')
    await expect(page.getByRole('alert')).toContainText(OTHER_WAY)
    await expect(page.getByLabel('Your message')).toHaveValue('while nobody is there')
  } finally {
    await bench.tell('start')
  }
  await page.getByRole('alert').getByRole('button', { name: 'Try again' }).click()
  await expect(answer(page)).toHaveText('You said: while nobody is there')
  await expect(page.locator('.said')).toHaveText(['You: the first one', 'You: while nobody is there'])
  await expect(page.getByLabel('Your message')).toHaveValue('')
})

test('a filter of the visitor\'s network answers with a page of its own: nothing is called deleted that is still there', async ({ page, bench }) => {
  await page.goto(`${bench.address}/talk/finance/help`)
  await write(page, 'keep this')
  await expect(answer(page)).toHaveText('You said: keep this')
  await page.route('**/visitor?**', (route) => route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html><title>Blocked</title>' }))
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('button', { name: 'Delete what I have written' }).click()
  await page.getByRole('button', { name: 'Delete it now' }).click()
  await expect(page.getByRole('alert')).toContainText('There is no connection at the moment.')
  await expect(page.locator('.said')).toHaveText(['You: keep this'])
  // once it gets through, it is deleted, and only then the window says so
  await page.unroute('**/visitor?**')
  await page.getByRole('alert').getByRole('button', { name: 'Try again' }).click()
  await page.getByRole('button', { name: 'Delete it now' }).click()
  await expect(page.getByText('Everything is deleted.')).toBeVisible()
  await expect(page.locator('.said')).toHaveCount(0)
})

test('something on the way keeps the stream to itself: the page asks instead, and the answer is there', async ({ page, bench }) => {
  // no head and no word of it comes, as behind a server that waits until an answer has ended
  await page.route('**/events?*', () => {})
  await page.goto(`${bench.address}/talk/finance/help`)
  await write(page, 'slowly')
  await expect(answer(page)).toHaveText('You said: slowly')
  await expect(page.getByRole('main')).toHaveAttribute('aria-busy', 'false')
  await expect(page.getByText('There is no connection at the moment.')).toHaveCount(0)
})

test('a browser that does not understand the page reads after 15 seconds what to do', async ({ page, bench }) => {
  await page.route('**/assets/*.js', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }))
  await page.goto(`${bench.address}/talk/finance/help`)
  const slow = page.getByText('This page is taking long to start. Load it again.')
  await expect(slow).toBeAttached()
  await expect(slow).toBeHidden()
  await page.evaluate(() => document.getAnimations().forEach((one) => one.finish()))
  await expect(slow).toBeVisible()
  await expect(page.getByText('Diese Seite braucht lange zum Starten.')).toBeVisible()
})

test('the Runtime was replaced while the window was open, and answers with words that the window has no text for: it goes on without them', async ({ page, bench }) => {
  await page.goto(`${bench.address}/talk/finance/help`)
  await write(page, 'the first one')
  await expect(answer(page)).toHaveText('You said: the first one')
  await page.route('**/talks/*', async (route) => {
    const now = await route.fetch().then((response) => response.text()).catch(() => null)
    // it was on its way when the page was loaded again, so nobody waits for it
    if (now === null) return
    await route.fulfill({ contentType: 'application/json', body: now.replaceAll('"state":"answered"', '"state":"newer_word"') })
  })
  await write(page, 'the second one')
  await expect(answer(page)).toHaveText('You said: the second one')
  await page.reload()
  await expect(answer(page)).toHaveText('You said: the second one')
  await expect(page.locator('.said')).toHaveText(['You: the first one', 'You: the second one'])

  await page.route('**/proofs/*', (route) => route.fulfill({ contentType: 'application/json', body: '{"result":"newer_word"}' }))
  await write(page, 'Where is my parcel P-7?')
  await page.getByLabel('Your customer number').fill('K-5512')
  await page.getByLabel('Your customer number').press('Enter')
  await expect(page.getByText('That does not work any more. Ask your question once more.')).toBeVisible()
  await write(page, 'one more')
  await expect(answer(page)).toHaveText('You said: one more')
  await expect(page.locator('main')).not.toContainText('newer_word')
})

test('the model is away: the turn says so, and the same goes once more', async ({ page, bench }) => {
  await page.goto(`${bench.address}/talk/finance/help`)
  await bench.tell('model', { isDown: true })
  try {
    await write(page, 'Is somebody there?')
    await expect(page.locator('.turns').getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 45_000 })
    await expect(page.locator('.turns').getByText(/^If you tell the company about it, this number helps: [0-9a-f-]{36}$/)).toBeVisible()
  } finally {
    await bench.tell('model', { isDown: false })
  }
  await page.locator('.turns').getByRole('button', { name: 'Try again' }).click()
  await expect(answer(page)).toHaveText('You said: Is somebody there?')
  await expect(page.getByText('This answer did not come.')).toHaveCount(0)
  await expect(page.getByText('this number helps')).toHaveCount(0)
  await expect(page.locator('.said')).toHaveCount(1)
})

test('the Runtime answers with a mistake of its own: the window has the number that its log has, and a page of something in between has none', async ({ page, bench }) => {
  await page.goto(`${bench.address}/talk/finance/help`)
  const number = '0199d2c4-86f2-72d7-a570-02086e4cc8fe'
  await page.route('**/messages?*', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong in the Runtime.', requestId: number } } }))
  await write(page, 'Is somebody there?')
  await expect(page.getByRole('alert')).toContainText(`If you tell the company about it, this number helps: ${number}`)
  await expectAccessible(page)
  await page.unroute('**/messages?*')
  await page.route('**/messages?*', (route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<title>Bad gateway</title>' }))
  await page.getByRole('alert').getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('alert')).toContainText('There is no connection at the moment.')
  await expect(page.getByText('this number helps')).toHaveCount(0)
})

test('at the limit of the day: no new talk, with the sentence of the company', async ({ page, bench }) => {
  await bench.open({ dayUsd: '1.00' })
  await page.goto(`${bench.shop}/lamps`)
  await bench.tell('used', { usd: '1.00' })
  try {
    await opener(page).click()
    const talk = inWindow(page)
    await expect(talk.getByRole('alert')).toContainText('We have answered many questions today. Tomorrow we are here again.')
    await expect(talk.getByRole('alert')).toContainText(OTHER_WAY)
    await expect(talk.getByLabel('Your message')).toBeHidden()
    // a person of the company is still there
    await expect(talk.getByRole('button', { name: 'Talk with a person' })).toBeVisible()
    await expectAccessible(page.frames().at(-1) as never)
  } finally {
    await bench.tell('used', { usd: '0' })
  }
})

test('closed by an administrator: whoever comes now finds no button, and an open window says so', async ({ page, browser, bench }) => {
  await page.goto(`${bench.shop}/lamps`)
  await opener(page).click()
  const talk = inWindow(page)
  await write(talk, 'Hello')
  await expect(answer(talk)).toHaveText('You said: Hello')
  await bench.tell('close')
  const fresh = await browser.newPage()
  try {
    await write(talk, 'Still there?')
    await expect(talk.getByRole('alert')).toContainText('This agent is not here any more.')
    // whoever walks through the page with a screen reader does not read that it still writes
    await expect(talk.getByRole('status')).not.toContainText('The program writes.')
    await expect(talk.getByRole('alert')).toContainText(OTHER_WAY)
    // a browser that has the script keeps it for a minute, and its window says the same
    await fresh.goto(`${bench.shop}/lamps`)
    await fresh.waitForLoadState('load')
    expect((await fresh.request.get(`${bench.address}/talk/finance/help/window.js`)).status()).toBe(404)
    await expect(opener(fresh)).toHaveCount(0)
  } finally {
    await fresh.close()
    await bench.open()
  }
})

test('one visitor at the limit of the day, and many who write too fast from one place', async ({ page, context, bench }) => {
  await bench.open({ perVisitor: 2 })
  await page.goto(`${bench.address}/talk/finance/help`)
  for (const text of ['one', 'two']) {
    await write(page, text)
    await expect(answer(page)).toHaveText(`You said: ${text}`)
  }
  await write(page, 'three')
  await expect(page.getByRole('alert')).toContainText('That is all for today. Come back tomorrow.')
  await expect(page.getByLabel('Your message')).toHaveValue('three')
  // somebody else is not held up by it
  await fromNewNetwork(context)
  const other = await context.browser()!.newContext()
  await fromNewNetwork(other)
  const page2 = await other.newPage()
  await page2.goto(`${bench.address}/talk/finance/help`)
  await write(page2, 'hello')
  await expect(answer(page2)).toHaveText('You said: hello')
  await other.close()
})

test('the page stands there without the part that draws an answer: then each word is there as it was written', async ({ page, bench, quiet }) => {
  // the browser says for itself that it did not get it
  quiet.allows = /Failed to load resource/
  await page.route(/\/assets\/answer-[^/]*\.js$/, (route) => route.abort())
  await page.goto(`${bench.address}/talk/finance/help`)
  await write(page, 'something dangerous')
  await expect(answer(page)).toContainText('**bold**')
  await expect(answer(page)).toContainText('| Reading lamp | 39.90 |')
  await expect(answer(page).locator('img, script, a')).toHaveCount(0)
})
