/**
 * The walk over the epic "Talking with agents" (#2121), the part of a stranger: on a telephone, in German, on the website of the shop. They ask, prove who
 * they are and want a person, whom they reach in the Console. The others are `walk-talking.e2e.ts` and `ready-code.e2e.ts`.
 */
import type { Frame, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { fits } from './support/fits.ts'
import { phone } from './support/phone.ts'
import { answer, expect, fromNewNetwork, inWindow, opener, test, write } from './support/visitors.ts'

const frameOf = (page: Page): Page => page.frames().find((frame: Frame) => frame.url().includes('/talk/')) as unknown as Page

test('a stranger with a telephone asks in German, proves that an order is theirs and wants a person; somebody of the shop answers them, and nobody else gets anything', async ({ browser, browserName, bench }) => {
  test.setTimeout(90_000)
  const context = await browser.newContext({ ...phone(browserName), viewport: { width: 390, height: 740 }, locale: 'de-DE' })
  await fromNewNetwork(context)
  const page = await context.newPage()
  await page.goto(`${bench.shop}/lampen?lang=de`)
  await opener(page, 'Hilfe im Laden').tap()
  const talk = inWindow(page, 'Hilfe im Laden')
  await expect(talk.getByText('Ein Programm antwortet. Es kann sich irren.')).toBeVisible()
  await talk.getByRole('button', { name: 'Wie wechsle ich eine Birne?' }).tap()
  await expect(answer(talk)).toContainText('Drehen Sie die Birne nach links.')

  await write(talk, 'Wo ist meine Bestellung L-1001?')
  const code = talk.getByLabel('Code aus der E-Mail')
  await code.fill('111111')
  await talk.getByRole('button', { name: 'Weiter' }).tap()
  await expect(talk.getByText('Das stimmt nicht. Versuche übrig: 4')).toBeVisible()
  await expect(talk.locator('main')).not.toContainText(/4\.? Janua/)
  await fits(frameOf(page))
  await expectAccessible(frameOf(page))
  await code.fill((await bench.tell('code', { to: 'nora@visitor.test' })).code)
  await talk.getByRole('button', { name: 'Weiter' }).tap()
  await expect(answer(talk)).toHaveText('Ihre Bestellung L-1001 kommt am 4. Januar 2027.')

  const wish = `Der Schirm ist verbeult. ${Date.now()}`
  await talk.getByRole('button', { name: 'Mit einem Menschen sprechen' }).tap()
  await talk.getByLabel('Wie erreichen wir Sie?').fill('030 5550 1234')
  await talk.getByLabel('Worum geht es?').fill(wish)
  await fits(frameOf(page))
  await expectAccessible(frameOf(page))
  await talk.getByRole('button', { name: 'Senden' }).tap()
  await expect(talk.getByText('Ihre Nachricht ist bei der Firma. Ein Mensch antwortet Ihnen: 030 5550 1234')).toBeVisible()

  // the one who looks after such wishes finds it in the inbox, with what was said before
  const shop = await browser.newContext({ locale: 'de-DE' })
  await shop.addCookies([(await bench.tell('person', { name: 'Sigrid Service', roles: { finance: ['service'] } })).cookie])
  const desk = await shop.newPage()
  desk.setDefaultTimeout(8_000)
  await desk.goto(`${bench.address}/areas/finance/inbox`)
  const main = desk.getByRole('main')
  // the wishes of the other tests may wait there too: this one came last, so it is due last
  const waiting = main.getByRole('link', { name: 'Answer them' })
  await expect(waiting.first()).toBeVisible()
  const before = await waiting.count()
  await waiting.last().click()
  // and what was said before, so that nobody has to say it twice
  await expect(main).toContainText('Besucher: Wo ist meine Bestellung L-1001?')
  await expect(main).toContainText('Agent: Ihre Bestellung L-1001 kommt am 4. Januar 2027.')
  await expect(main).toContainText('030 5550 1234')
  await expect(main).toContainText(wish)
  await main.getByRole('radio', { name: 'I have answered' }).check()
  // a press just after the page has come counts for nothing: it could have been meant for the page before
  await desk.waitForTimeout(800)
  await main.getByRole('button', { name: 'Antwort senden' }).click()
  await expect(main).toContainText('Ihre Antwort auf „Answer them“ ist da.')
  await desk.goto(`${bench.address}/areas/finance/inbox`)
  await expect(main).toContainText(/Nichts wartet auf Sie|warten auf Sie|wartet auf Sie/)
  await expect(waiting).toHaveCount(before - 1)

  // a stranger on another telephone, and a program with nothing but the address, get none of it
  const stranger = await browser.newContext({ ...phone(browserName), locale: 'de-DE' })
  await fromNewNetwork(stranger)
  const their = await stranger.newPage()
  await their.goto(`${bench.address}/talk/finance/help`)
  await write(their, 'Hallo')
  await expect(answer(their)).toHaveText('You said: Hallo')
  await expect(their.getByText(/L-1001|Schirm|Januar/)).toHaveCount(0)
  for (const path of ['public-agents', 'runs', 'inbox', 'conversations', 'people']) {
    expect([path, (await stranger.request.get(`${bench.address}/api/v1/areas/finance/${path}`)).status()]).toEqual([path, 401])
  }
  await their.goto(`${bench.address}/areas/finance/inbox`)
  await expect(their.getByText(/Schirm|030 5550/)).toHaveCount(0)
  // somebody of the company without a role in the area has no page of it either
  const nobody = await browser.newContext()
  await nobody.addCookies([(await bench.tell('person', { name: 'Nobody', roles: {} })).cookie])
  for (const path of ['public-agents', 'runs', 'inbox']) expect([path, (await nobody.request.get(`${bench.address}/api/v1/areas/finance/${path}`)).status()]).toEqual([path, 404])
  for (const one of [nobody, stranger, shop, context]) await one.close()
})
