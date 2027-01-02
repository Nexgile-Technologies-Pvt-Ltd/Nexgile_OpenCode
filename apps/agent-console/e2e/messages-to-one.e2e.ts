/**
 * Seven agents write to the same customer on one day (docs/agents/messages-to-one.md): whoever is asked reads how many messages this person has had and from
 * which packages, in their language, and the overview says what the area and the organisation have written about it.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 320, height: 800 }
const AREA = 'finance'
const REASON = 'Somebody who gets this has had 7 messages from agents within 24 hours (deliveries: 3, bills: 2, a: 1, others: 1). From no. 4 on, a person decides.'

test('whoever is asked reads how many messages this person has had today, and from which packages', async ({ context, bench }) => {
  const role = `letters-${crypto.randomUUID().slice(0, 8)}`
  const { id } = await bench.tell('ask', { role, caseKey: 'N-1', title: 'Ask for a review', input: { to: 'eva@weber.test', text: 'How was your order?' }, amount: null, limits: [], askedBy: 'many-messages', because: null, checks: [{ check: 'many messages', reason: REASON }] })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  const main = page.getByRole('main')
  const why = (name: string) => page.getByRole('region', { name })
  await expect(why('Why you are asked')).toContainText('Somebody who gets this has had many messages from agents within 24 hours.')
  await expect(main).toContainText(REASON)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(why('Warum Sie gefragt werden')).toContainText('Jemand, der das bekommt, hat in 24 Stunden schon viele Nachrichten von Agenten bekommen.')
  await expect(main).toContainText('Eine Person, die das hier bekommt, hat in 24 Stunden schon 7 Nachrichten von Agenten bekommen (deliveries: 3, bills: 2, a: 1, andere: 1). Ab Nr. 4 entscheidet ein Mensch.')
  await expect(main).not.toContainText('Somebody who gets this')
  await fits(page)
})

const WORDS = {
  'en-GB': { title: 'Messages of agents to one person', one: 'All agents of the area together send one person at most 1 message within 24 hours. The next one does not go out.', more: 'at most 3 messages within 24 hours. From the next one on, a person decides whether it goes out.', left: 'Not counted: example.com, +49 30 1234567.', organization: 'Organization' },
  'de-DE': { title: 'Nachrichten von Agenten an eine Person', one: 'Alle Agenten des Bereichs zusammen schicken einer Person in 24 Stunden höchstens 1 Nachricht. Die nächste geht nicht hinaus.', more: 'höchstens 3 Nachrichten. Ab der nächsten entscheidet ein Mensch, ob sie hinausgeht.', left: 'Nicht gezählt: example.com, +49 30 1234567.', organization: 'Organisation' },
} as const
for (const [locale, words] of Object.entries(WORDS)) {
  test(`the overview says how many messages one person gets, and who has written that: ${locale}`, async ({ browser, bench }) => {
    const context = await browser.newContext({ locale, viewport: PHONE, reducedMotion: 'reduce' })
    await bench.signInAs(context, 'Ada', { [AREA]: ['auditor'] })
    const page = await context.newPage()
    const open = () => page.goto(`${bench.address}/areas/${AREA}/overview`)
    const title = page.getByRole('heading', { name: words.title })
    await open()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(title).toHaveCount(0)
    let rule: object = { most: 1, over: 'refuse', except: [] }
    await context.route(`**/api/v1/areas/${AREA}`, async (route) => {
      const answer = await route.fetch()
      const area = await answer.json()
      return route.fulfill({ response: answer, json: { ...area, content: { ...area.content, messagesToOne: rule, organization: { name: 'Acme', number: 3, from: ['messagesToOne'], harm: null, leftOut: { readable: [], shownToPeople: [] } } } } })
    })
    await open()
    await expect(title).toContainText(words.organization)
    await expect(title.locator('xpath=following-sibling::p[1]')).toHaveText(words.one)
    await fits(page)
    await expectAccessible(page)
    rule = { most: 3, over: 'ask', except: ['example.com', '+49 30 1234567'] }
    await open()
    await expect(title.locator('xpath=following-sibling::p[1]')).toContainText(`${words.more} ${words.left}`)
    await fits(page)
    await context.close()
  })
}
