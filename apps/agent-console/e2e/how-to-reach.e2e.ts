/** "Please do not call me, I am at work" (#2215): whoever decides about a call reads the sentence above everything else, and says no with one press. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'baldric'
const SENTENCE = 'Please do not call me, I am at work. You can always write to me.'
test.use({ deviceScaleFactor: process.env.PICTURES ? 2 : 1 })

test('whoever is asked reads how somebody wants to be reached, and sends the agent another way', async ({ context, bench }) => {
  const role = `callers-${crypto.randomUUID().slice(0, 8)}`
  const first = { area: AREA, role, amount: null, limits: [], agent: 'desk', askedBy: 'reach-check', because: null }
  const wish = { what: 'call', sentence: SENTENCE, isForGood: false, hours: null }
  const input = { to: '+49 30 5550111', text: 'Hello Anna Miller, we bring you the new lamp on Friday.' }
  const asked = { wishes: [wish], more: 0, isTheirs: false, time: null }
  const call = await bench.tell('ask', { ...first, caseKey: 'L-8001', title: 'Call Anna Miller', input, askedOtherwise: asked })
  const later = await bench.tell('ask', { ...first, caseKey: 'L-8002', title: 'Call Ben Weber', input, askedOtherwise: { ...asked, time: '14:05', wishes: [{ ...wish, what: 'hours', sentence: 'You can only call me after 5 pm.', hours: { from: '17:00', until: '00:00', isNot: false } }] } })
  const never = await bench.tell('ask', { ...first, caseKey: 'L-8003', title: 'Call Rosa Lamont', input, askedOtherwise: { ...asked, wishes: [{ ...wish, sentence: 'Never call me again!', isForGood: true }] } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role, 'operator'] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${call.id}`)
  const title = main.getByText('They have asked to be reached in another way', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.locator('blockquote').filter({ hasText: SENTENCE })).toBeVisible()
  await expect(main.getByText('This would call them.', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('Whoever this reaches has written that they want to be reached in another way. So a person decides.')
  // it stands above the buttons, and nobody says yes before it is there
  expect((await title.boundingBox())!.y).toBeLessThan((await main.getByRole('button', { name: 'Call Anna Miller' }).boundingBox())!.y)
  await expect(main.getByText('An event from outside started')).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/reach-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Es gibt den Wunsch, auf anderem Weg erreicht zu werden', { exact: true })).toBeVisible()
  await expect(main.getByText('Das wäre ein Anruf.', { exact: true })).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/reach-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')

  // another hour: what the clock shows there, and that the yes can wait
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${later.id}`)
  await expect(main.getByText('They can be called from 17:00 to 24:00, by the clock where they are.')).toBeVisible()
  await expect(main.getByText('It was 14:05 there when you were asked.')).toBeVisible()
  await expect(main.getByText('So you can also wait with your yes until they can be called.')).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/reach-hours.png`, fullPage: true })

  // for good: the way leads to the list of those who have said no
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${never.id}`)
  await expect(main.getByText('They mean it for good, and your answer counts only here.')).toBeVisible()
  await fits(page)
  await settled(page)
  await main.getByRole('link', { name: 'Open this list' }).click()
  await expect(page).toHaveURL(new RegExp(`/areas/${AREA}/requests/said-no$`))
  await expect(page.getByRole('heading', { name: 'Who has said no to agents' })).toBeVisible()
})
