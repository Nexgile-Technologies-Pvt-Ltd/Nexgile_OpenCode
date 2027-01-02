/**
 * A test writes to a real customer (#2215, docs/agents/only-a-test.md): whoever is asked in an area for tests reads who would get it for real, and has it sent to
 * themselves with one press. An administrator names who knows that it is a test.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'rehearsal'
/** The settings of this one can be changed on the pages. */
const STAGE = 'stage-door'
const ANNA = 'anna.miller@lampworld.com'
const INPUT = { to: [ANNA, 'mia@acme.test'], subject: 'Your lamps', text: 'They are on their way.' }
const WHY = (who: string) => ({ check: 'a test for real people', reason: `This is an area for tests, and somebody outside of the company would get this for real: ${who}. A person decides.` })
const LETTER = { area: AREA, title: 'Send the letter', input: INPUT, amount: null, limits: [], agent: 'desk', askedBy: 'test-check', because: null, checks: [WHY('“to/0”')] }

test('whoever is asked reads who would get it for real, and has it sent to themselves', async ({ browser, bench }) => {
  const role = `letters-${crypto.randomUUID().slice(0, 8)}`
  const [first, answer] = [
    await bench.tell('ask', { ...LETTER, role, caseKey: 'L-1' }),
    await bench.tell('ask', { ...LETTER, role, caseKey: 'L-2', title: 'Answer the ticket', input: { ticket: '35', text: 'They are on their way.' }, checks: [WHY('whoever is answered')] }),
  ]
  const email = `tessa-${crypto.randomUUID().slice(0, 8)}@acme.test`
  const context = await browser.newContext()
  await bench.signInAs(context, 'Tessa Tries', { [AREA]: ['approver', role] }, { email })
  const page = await context.newPage()
  const main = page.getByRole('main')
  const said = async (id: unknown) => (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${id}`)).json()
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${first.id}`)
  const who = main.getByText(`This area is for tests. But this would go to: ${ANNA}`, { exact: true })
  await expect(main.getByText('After a yes this goes out for real', { exact: true })).toBeVisible()
  await expect(who).toBeVisible()
  await expect(main.getByText('This area is for tests, not for real work.')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('This is an area for tests, and somebody outside of the company would get this for real. So a person decides.')
  const toMe = main.getByRole('button', { name: `No, send it to me (${email})`, exact: true })
  expect((await who.boundingBox())!.y).toBeLessThan((await toMe.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/only-a-test-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText(`Dieser Bereich ist für Tests da. Aber das ginge an: ${ANNA}`)).toBeVisible()
  await expect(main.getByRole('button', { name: `Nein, an mich senden (${email})` })).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/only-a-test-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')
  await toMe.click()
  await expect(page.getByText('the agent has your text').or(page.getByText('You said no')).first()).toBeVisible()
  expect(await said(first.id)).toMatchObject({
    state: 'refused', decisions: [{ answer: 'no', reason: `This is only a test. Send it to ${email}, and to nobody outside of the company.`, wanted: { ...INPUT, to: [email, 'mia@acme.test'] } }],
  })

  // of an answer only the other system knows who gets it, so there is nothing to put in its place
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${answer.id}`)
  await expect(main.getByText('But this would go to: whoever is answered')).toBeVisible()
  await expect(main.getByRole('button', { name: /^No, send it to me/ })).toHaveCount(0)
  await context.close()
})

test('an administrator names who knows that it is a test, and connections through which nobody gets anything for real', async ({ context, bench }) => {
  await bench.signInAs(context, 'Ada of the tests', { [STAGE]: ['administrator'], sandman: ['administrator'] })
  const page = await context.newPage()
  const part = (name = 'Tests and real people') => page.getByRole('region', { name, exact: true })
  await page.goto(`${bench.address}/areas/${STAGE}/access`)
  const people = part().getByLabel('These people know that it is a test')
  await expect(people).toHaveValue('')
  await people.fill('tester@agency.com\ngmail.com')
  await part().getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(part()).toContainText('Everybody can get an address at gmail.com, and customers have theirs there too. Name each address.')
  await expect(people).toBeFocused()
  await people.fill('tester@agency.com\n0170 1234567')
  await expect(part()).toContainText('“0170 1234567” is no email address, no telephone number with its country, such as +49 170 1234567, and no domain.')
  await people.fill('tester@agency.com\n+49 170 1234567')
  const tick = part().getByRole('checkbox', { name: 'sms', exact: true })
  await tick.check()
  await part().scrollIntoViewIfNeeded()
  await looksRight(page)
  await expectAccessible(page)
  if (process.env.PICTURES) await part().screenshot({ path: `${process.env.PICTURES}/only-a-test-setting.png` })
  await part().getByRole('button', { name: 'Save', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('They test with us')
  for (const line of ['These people know that it is a test: tester@agency.com; +49 170 1234567, before none', 'Through these connections nobody gets anything for real: sms, before none'])
    await expect(dialog.getByRole('listitem').filter({ hasText: line })).toHaveCount(1)
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(part()).toContainText('Who may get something from tests is changed.')
  await page.reload()
  await expect(people).toHaveValue('tester@agency.com\n+49 170 1234567')
  await expect(tick).toBeChecked()
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(part('Tests und echte Menschen')).toContainText('Diese Menschen wissen, dass es ein Test ist')
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')

  // an area for real work has no such part
  await page.goto(`${bench.address}/areas/sandman/access`)
  await expect(page.getByRole('region', { name: 'Who answers for agents', exact: false }).first()).toBeVisible()
  await expect(part()).toHaveCount(0)
})
