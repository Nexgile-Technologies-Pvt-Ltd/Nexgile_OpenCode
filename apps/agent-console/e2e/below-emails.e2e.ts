/**
 * What the company has below each email (docs/agents/below-emails.md): whoever is asked about an email sees it, with its lines, and the overview says what stands there, in which languages, who gets
 * emails without it, and whether the organisation has written it.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 320, height: 800 }
const AREA = 'finance'
const GERMAN = 'Example GmbH, Sitz: Musterstadt\nAmtsgericht Musterstadt, HRB 12345\nGeschäftsführung: Erika Beispiel'
const ENGLISH = 'Example GmbH, Musterstadt, Germany\nCommercial register: Musterstadt, HRB 12345\nManaging director: Erika Beispiel'

test('whoever is asked about an email sees what stands below it, line by line', async ({ context, bench }) => {
  const role = `below-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Guten Tag Frau Weber,\n\nIhre Lampe kommt morgen zwischen neun und zwölf Uhr.\n\nMit freundlichen Grüßen'
  const { id } = await bench.tell('ask', { role, caseKey: 'N-7', title: 'Write to the customer', input: { to: 'eva@weber.test', subject: 'Ihre Lampe', text }, amount: null, limits: [], because: null, shows: { parts: [], facts: [{ kind: 'below', value: GERMAN }] } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  const goesOut = (name: string) => page.getByRole('region', { name })
  await expect(goesOut('What goes out')).toContainText('Below the email stands')
  await expect(goesOut('What goes out').getByText('Example GmbH')).toHaveText(GERMAN, { useInnerText: true })
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/below-approval.png`, fullPage: true })
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(goesOut('Was hinausgeht')).toContainText('Unter der E-Mail steht')
  await fits(page)
})

const WORDS = {
  'en-GB': { title: 'What stands below each email', all: 'Emails in every language', german: 'German', others: 'Every other language', left: 'Emails to these go out without it: example.com, kim@partner.test.', organization: 'Organization' },
  'de-DE': { title: 'Was unter jeder E-Mail steht', all: 'E-Mails in jeder Sprache', german: 'Deutsch', others: 'Jede andere Sprache', left: 'E-Mails an diese gehen ohne sie hinaus: example.com, kim@partner.test.', organization: 'Organisation' },
} as const
for (const [locale, words] of Object.entries(WORDS)) {
  test(`the overview says what stands below each email, and who has written it: ${locale}`, async ({ browser, bench }) => {
    const context = await browser.newContext({ locale, viewport: PHONE, reducedMotion: 'reduce' })
    await bench.signInAs(context, 'Ada', { [AREA]: ['auditor'] })
    const page = await context.newPage()
    const open = () => page.goto(`${bench.address}/areas/${AREA}/overview`)
    const title = page.getByRole('heading', { name: words.title })
    await open()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(title).toHaveCount(0)
    let belowEmails: object = { text: { any: ENGLISH }, except: [] }
    await context.route(`**/api/v1/areas/${AREA}`, async (route) => {
      const answer = await route.fetch()
      const area = await answer.json()
      return route.fulfill({ response: answer, json: { ...area, content: { ...area.content, belowEmails, organization: { name: 'Acme', number: 3, from: ['belowEmails'], harm: null, leftOut: { readable: [], shownToPeople: [] } } } } })
    })
    await open()
    await expect(title).toContainText(words.organization)
    const list = title.locator('xpath=following-sibling::dl[1]')
    await expect(list.locator('dt')).toHaveText([words.all])
    await expect(list.locator('dd')).toHaveText(ENGLISH, { useInnerText: true })
    await fits(page)
    await expectAccessible(page)
    belowEmails = { text: { any: ENGLISH, de: GERMAN }, except: ['example.com', 'kim@partner.test'] }
    await open()
    await expect(list.locator('dt')).toHaveText([words.german, words.others])
    await expect(list.locator('dd')).toHaveText([GERMAN, ENGLISH], { useInnerText: true })
    await expect(page.getByText(words.left)).toBeVisible()
    await fits(page)
    if (process.env.PICTURES) await list.screenshot({ path: `${process.env.PICTURES}/below-overview-${locale}.png` })
    await context.close()
  })
}
