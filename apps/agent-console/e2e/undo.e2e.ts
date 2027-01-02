/** An operator takes back what a run did, in the Console with the real Runtime (GTW-1). What counts is what stands in Ledgerly at the end. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'

interface Refund {
  run: string
  receipt: string
  invoice: string
}

const main = (page: Page) => page.getByRole('main')
const h1 = (page: Page) => page.getByRole('heading', { level: 1 })
const button = (page: Page) => main(page).getByRole('button', { name: 'Take it back: Cancel a refund' })
const standing = (page: Page) => saidIn(main(page))
const runAt = (bench: Bench, { run }: Refund) => `${bench.address}/areas/finance/runs/${run}`
const actionAt = (bench: Bench, refund: Refund) => `${runAt(bench, refund)}/actions/${refund.receipt}`
const inLedgerly = (bench: Bench, { invoice }: Refund): Promise<string[]> => bench.tell('refundsOf', { invoice })

async function open(bench: Bench, context: BrowserContext, refund: Refund, name = 'Otto', roles = ['operator']): Promise<Page> {
  await bench.signInAs(context, name, { finance: roles })
  const page = await context.newPage()
  await page.goto(actionAt(bench, refund))
  return page
}

test('from the sentence about the action to the end: what was done, what takes it back, and a double click takes it back once', async ({ context, bench }) => {
  const refund: Refund = await bench.tell('refund')
  await bench.signInAs(context, 'Otto Meyer', { finance: ['operator'] })
  const page = await context.newPage()
  await page.goto(runAt(bench, refund))
  await expect(main(page).getByText(`Receipt: ${refund.receipt}.`)).toBeVisible()
  await main(page).getByRole('link', { name: 'Can this be taken back?' }).click()

  await expect(page).toHaveURL(actionAt(bench, refund))
  await expect(h1(page)).toHaveText('Take back: Book a refund')
  await expect(standing(page)).toHaveText('It can be taken back. Nobody has done so yet.')
  await expect(main(page).getByRole('figure', { name: 'Values for “Book a refund”' })).toContainText(/invoiceId\s*inv-.*amount\s*EUR\s40\.00.*reason\s*late/s)
  await expect(main(page).getByRole('figure', { name: 'What the system answered' })).toContainText(/id\s*re/s)
  await expect(main(page).getByRole('figure', { name: 'Values for “Cancel a refund”' })).toContainText(refund.invoice)
  await expectAccessible(page)
  expect(await inLedgerly(bench, refund)).toEqual(['booked'])

  await settled(page)
  await button(page).dblclick()
  await expect(standing(page)).toHaveText(/^Otto Meyer took it back on /)
  await expect(button(page)).toHaveCount(0)
  await expect(main(page).getByRole('heading', { name: 'What takes it back' })).toHaveCount(0)
  expect(await inLedgerly(bench, refund)).toEqual(['cancelled'])
  await expectAccessible(page)

  // the run tells it, and does not ask again whether it can be taken back
  await main(page).getByRole('link', { name: 'Back to the run' }).click()
  await expect(main(page).getByText(`Otto Meyer took back “Book a refund” (${refund.receipt}) with “Cancel a refund”.`)).toHaveCount(1)
  await expect(main(page).getByRole('link', { name: 'Can this be taken back?' })).toHaveCount(0)
})

test('with the keyboard alone on a small screen in German; on paper there is no link', async ({ browser, bench }) => {
  const refund: Refund = await bench.tell('refund')
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  await bench.signInAs(context, 'Otto', { finance: ['operator'] })
  const page = await context.newPage()
  await page.goto(runAt(bench, refund))
  await page.getByRole('link', { name: 'Lässt sich das zurücknehmen?' }).focus()
  await fits(page)
  await page.keyboard.press('Enter')
  await expect(h1(page)).toHaveText('Zurücknehmen: Book a refund')
  await expect(standing(page)).toHaveText('Es lässt sich zurücknehmen. Bisher hat das niemand getan.')
  await fits(page)
  await expectAccessible(page)
  const undo = page.getByRole('button', { name: 'Zurücknehmen: Cancel a refund' })
  await settled(page)
  for (let tabs = 0; tabs < 30 && !(await undo.evaluate((one) => one === document.activeElement)); tabs++) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(standing(page)).toHaveText(/^Otto hat es am .* zurückgenommen$/)
  await fits(page)
  const other: Refund = await bench.tell('refund')
  await page.goto(`${runAt(bench, other)}/print`)
  await expect(page.getByText(`Beleg: ${other.receipt}.`)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Lässt sich das zurücknehmen?' })).toHaveCount(0)
  await context.close()
})

test('over the limit of the package: another person says yes in the inbox, and then the operator does it', async ({ context, browser, bench }) => {
  const refund: Refund = await bench.tell('refund', { amount: '1200.00' })
  const page = await open(bench, context, refund)
  await settled(page)
  await button(page).click()
  await expect(standing(page)).toContainText('Another person has to say yes first')
  await expect(button(page)).toHaveCount(0)
  await expectAccessible(page)
  expect(await inLedgerly(bench, refund)).toEqual(['booked'])

  const others = await browser.newContext()
  await bench.signInAs(others, 'Hana', { finance: ['approver', 'finance-head'] })
  const inbox = await others.newPage()
  await inbox.goto((await main(page).getByRole('link', { name: 'Open the approval' }).evaluate((link: HTMLAnchorElement) => link.href)))
  await expect(main(inbox).getByText('An operator wants to take back what was done before.')).toBeVisible()
  await settled(inbox)
  await main(inbox).getByRole('button', { name: /^Cancel a refund/ }).click()
  await expect(main(inbox).getByText('Nothing else waits for you.')).toBeVisible()
  await inbox.goBack()
  await expect(main(inbox).getByText('The operator who asked can take it back now.')).toBeVisible()
  await others.close()

  // the page of the operator hears it by itself, and nothing has happened yet
  await expect(standing(page)).toContainText('Another person said yes')
  expect(await inLedgerly(bench, refund)).toEqual(['booked'])
  await button(page).click()
  await expect(standing(page)).toHaveText(/^Otto took it back on /)
  expect(await inLedgerly(bench, refund)).toEqual(['cancelled'])
})

test('another run asks for the same after it was taken back: who decides reads who took it back and when, in both languages, and with their yes it is booked once more', async ({ context, browser, bench }) => {
  const refund: Refund = await bench.tell('refund')
  const page = await open(bench, context, refund, 'Otto Meyer')
  await settled(page)
  await button(page).click()
  await expect(standing(page)).toHaveText(/^Otto Meyer took it back on /)

  const again = { invoice: refund.invoice, amount: '45.00' }
  const { run, result } = await bench.tell('refundAgain', again)
  expect(result.kind).toBe('waiting')
  const english = await browser.newContext({ viewport: { width: 320, height: 640 } })
  const german = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  for (const [who, title, yes, why] of [
    [english, /^This was done before, and Otto Meyer took it back \(.*20\d\d.*\)\.$/, 'If you say yes, it is done once more. Look first at why it was taken back.', 'A person has to say whether this is done once more, because it was taken back before.'],
    [german, /^Das wurde schon einmal ausgeführt, und Otto Meyer hat es zurückgenommen \(.*20\d\d.*\)\.$/, 'Wenn Sie zustimmen, geschieht es noch einmal. Klären Sie zuerst, warum es zurückgenommen wurde.', 'Ein Mensch muss entscheiden, ob das noch einmal geschieht, weil es schon einmal zurückgenommen wurde.'],
  ] as const) {
    await bench.signInAs(who, 'Lena', { finance: ['approver', 'finance-lead'] })
    const inbox = await who.newPage()
    await inbox.goto(`${bench.address}/areas/finance/inbox/${result.approvalId}`)
    await expect(main(inbox).getByText(title)).toBeVisible()
    await expect(main(inbox).getByText(yes)).toBeVisible()
    await expect(main(inbox).getByText(why)).toBeVisible()
    await fits(inbox)
    await expectAccessible(inbox)
    if (who === english) continue
    expect(await inLedgerly(bench, refund)).toEqual(['cancelled'])
    await settled(inbox)
    await main(inbox).getByRole('button', { name: /^Book a refund/ }).click()
    await expect.poll(async () => (await bench.tell('refundAgain', { ...again, run, approval: result.approvalId })).result.kind).toBe('done')
    expect(await inLedgerly(bench, refund)).toEqual(['cancelled', 'booked'])
  }
  await Promise.all([english.close(), german.close()])
})

test('the number of the refund in the other system leads here: which action, who said yes, and that it was taken back since, in both languages', async ({ context, browser, bench }) => {
  const refund: Refund = await bench.tell('refund', { amount: '1200.00' })
  const page = await open(bench, context, refund, 'Otto Meyer')
  const answer = await page.request.get(`${bench.address}/api/v1/areas/finance/actions/${refund.receipt}`)
  const { id } = (await answer.json()).output as { id: string }
  const found = (at: Page) => main(at).getByRole('region', { name: id })

  // as somebody types it who reads it off another screen
  await page.goto(`${bench.address}/areas/finance/runs`)
  await page.getByRole('searchbox', { name: 'Case or a number' }).fill(` ${id.toUpperCase()} `)
  await page.keyboard.press('Enter')
  await expect(found(page).getByRole('listitem')).toHaveCount(1)
  await expect(found(page)).toContainText(/Book a refund · Done.*Approved by lead, /)
  await expect(found(page)).not.toContainText('Taken back since')
  // its run stands in the list below, which is a table where the runs have numbers and filters
  if (ALL_ON) await expect(main(page).getByRole('rowheader')).toHaveCount(1)
  else await expect(main(page).locator('ul > li').filter({ has: page.getByRole('link') })).toHaveCount(2)
  await expectAccessible(page)
  await fits(page)
  await found(page).getByRole('link', { name: 'What was sent and answered' }).click()
  await expect(page).toHaveURL(actionAt(bench, refund))
  await settled(page)
  await button(page).click()
  // so much needs the yes of another person, also on the way back
  const approval = (await main(page).getByRole('link', { name: 'Open the approval' }).getAttribute('href'))!.split('/').at(-1)
  const other = await browser.newContext()
  const { id: person } = await bench.signInAs(other, 'Hana', { finance: ['finance-head'] })
  expect(await bench.tell('decide', { approval, person, answer: 'yes' })).toMatchObject({ kind: 'taken' })
  await other.close()
  await expect(standing(page)).toContainText('Another person said yes')
  await button(page).click()
  await expect(standing(page)).toHaveText(/^Otto Meyer took it back on /)

  // what took it back stands above it
  await page.goto(`${bench.address}/areas/finance/runs?search=${id}`)
  await expect(found(page).getByRole('listitem')).toHaveCount(2)
  await expect(found(page).getByRole('listitem').first()).toContainText(/Cancel a refund · Done.*Approved by Hana, /)
  await expect(found(page).getByRole('listitem').last()).toContainText('Book a refund · Done · Taken back since')
  await found(page).getByRole('link', { name: /^Run: / }).last().click()
  await expect(page).toHaveURL(runAt(bench, refund))

  // somebody who reads no values has no link to them, and a number that nobody has shows nothing
  const german = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  await bench.signInAs(german, 'Berta', { finance: ['builder'] })
  const hers = await german.newPage()
  await hers.goto(`${bench.address}/areas/finance/runs?search=${id}`)
  await expect(found(hers)).toContainText(/In anderen Systemen unter „.+“ getan.*Freigegeben von lead, .*Lauf: /)
  await expect(found(hers).getByRole('link', { name: 'Was gesendet und geantwortet wurde' })).toHaveCount(0)
  await fits(hers)
  await expectAccessible(hers)
  await hers.goto(`${bench.address}/areas/finance/runs?search=${id}0`)
  await expect(main(hers).getByText(/^Kein Lauf passt/)).toBeVisible()
  await expect(main(hers).getByText(/^(?:Kein Lauf passt\. )?Die Suche findet .* die ganze Nummer eines Auftrags/)).toBeVisible()
  await expect(found(hers)).toHaveCount(0)
  await german.close()
})

test('a no holds, and the page says so in place of a button', async ({ context, bench }) => {
  const refund: Refund = await bench.tell('refund', { amount: '1200.00' })
  const page = await open(bench, context, refund)
  await settled(page)
  await button(page).click()
  const link = main(page).getByRole('link', { name: 'Open the approval' })
  const approval = (await link.getAttribute('href'))!.split('/').at(-1)
  const { id: person } = await bench.tell('person', { name: 'Hana', roles: { finance: ['finance-head'] } })
  await bench.tell('decide', { approval, person, answer: 'no', reason: 'The customer has the money.' })
  await expect(standing(page)).toContainText('Another person said no to taking it back')
  await expect(button(page)).toHaveCount(0)
  expect(await inLedgerly(bench, refund)).toEqual(['booked'])
})

test('refused by a stop: why stands there, nothing happened, and later it works. Meanwhile somebody else can be faster', async ({ context, bench }) => {
  const refund: Refund = await bench.tell('refund')
  const page = await open(bench, context, refund)
  await settled(page)
  await bench.tell('stopArea', { isOn: true })
  try {
    await button(page).click()
    await expect(main(page).getByRole('alert')).toHaveText(/^It was not taken back\s*A stop covers it\.$/)
    await expectAccessible(page)
    await expect(standing(page)).toHaveText('It can be taken back. Nobody has done so yet.')
    expect(await inLedgerly(bench, refund)).toEqual(['booked'])
  } finally {
    await bench.tell('stopArea', { isOn: false })
  }

  // Olga does it, while the page of Otto sleeps
  let isAsleep = true
  await page.route(`**/actions/${refund.receipt}`, (route) => (isAsleep ? route.abort() : route.continue()))
  const other = await context.browser()!.newContext()
  const faster = await open(bench, other, refund, 'Olga')
  await settled(faster)
  await button(faster).click()
  await expect(standing(faster)).toHaveText(/^Olga took it back on /)
  await other.close()
  isAsleep = false
  await button(page).click()
  await expect(standing(page)).toHaveText(/^Olga took it back on /)
  await expect(main(page).getByRole('alert')).toHaveCount(0)
  expect(await inLedgerly(bench, refund)).toEqual(['cancelled'])
})

test('the connection breaks after the click: the page asks what holds, and does not let anybody send before it knows', async ({ context, bench }) => {
  const refund: Refund = await bench.tell('refund')
  const page = await open(bench, context, refund)
  let isCut = false
  await page.route('**/undo', async (route) => {
    isCut = true
    await route.fetch()
    await route.abort()
  })
  await page.route('**/api/v1/**', (route) => (isCut && !route.request().url().endsWith('/undo') ? route.abort() : route.fallback()))
  await settled(page)
  await button(page).click()
  await expect(main(page).getByText('nobody knows yet whether it was taken back')).toBeVisible()
  await expect(button(page)).toBeDisabled()
  isCut = false
  await expect(standing(page)).toHaveText(/^Otto took it back on /, { timeout: 40_000 })
  expect(await inLedgerly(bench, refund)).toEqual(['cancelled'])
})

test('the system gives no clear answer and does it later: the page says that it goes on, and then that it is done', async ({ context, bench }) => {
  const refund: Refund = await bench.tell('refund')
  const page = await open(bench, context, refund)
  await bench.tell('cancelFault', { fault: 'late', after_ms: 600_000 })
  await settled(page)
  await button(page).click()
  await expect(standing(page)).toContainText('Otto is taking it back at this moment')
  await expect(button(page)).toHaveCount(0)
  expect(await inLedgerly(bench, refund)).toEqual(['booked'])
  await bench.tell('settle')
  await expect(standing(page)).toHaveText(/^Otto took it back on /, { timeout: 50_000 })
  expect(await inLedgerly(bench, refund)).toEqual(['cancelled'])
})

test('the request never arrives: the page says so, and it can be sent again', async ({ context, bench }) => {
  const refund: Refund = await bench.tell('refund')
  const page = await open(bench, context, refund)
  let isLost = true
  await page.route('**/undo', (route) => (isLost ? route.abort() : route.continue()))
  await settled(page)
  await button(page).click()
  await expect(main(page).getByText('the Runtime knows nothing of a request to take it back')).toBeVisible({ timeout: 20_000 })
  expect(await inLedgerly(bench, refund)).toEqual(['booked'])
  isLost = false
  await button(page).click()
  await expect(standing(page)).toHaveText(/^Otto took it back on /)
  expect(await inLedgerly(bench, refund)).toEqual(['cancelled'])
})

test('an auditor looks and has no button; a final action has no link, and its page says why', async ({ context, bench }) => {
  const refund: Refund = await bench.tell('refund')
  const page = await open(bench, context, refund, 'Rita', ['auditor'])
  await expect(main(page).getByText('An operator of this area can take it back.')).toBeVisible()
  await expect(main(page).getByRole('button')).toHaveCount(0)
  await expectAccessible(page)

  const final: Refund = await bench.tell('refund', { isFinal: true })
  await page.goto(runAt(bench, final))
  await expect(main(page).getByText(`Receipt: ${final.receipt}.`)).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Can this be taken back?' })).toHaveCount(0)
  await page.goto(actionAt(bench, final))
  await expect(standing(page)).toContainText(/It cannot be taken back.*The package says that this action is final\./s)
  await expect(main(page).getByRole('heading', { name: 'What takes it back' })).toHaveCount(0)

  await page.goto(`${runAt(bench, final)}/actions/no-such-one`)
  await expect(main(page).getByRole('alert')).toBeVisible()

  // whoever may open the run and not the action has no way there
  const builder = await context.browser()!.newContext()
  await bench.signInAs(builder, 'Bob', { finance: ['builder'] })
  const his = await builder.newPage()
  await his.goto(runAt(bench, refund))
  await expect(main(his).getByText(`Receipt: ${refund.receipt}.`)).toBeVisible()
  await expect(main(his).getByRole('link', { name: 'Can this be taken back?' })).toHaveCount(0)
  await builder.close()
})
