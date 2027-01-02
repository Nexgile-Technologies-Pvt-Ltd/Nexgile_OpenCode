/**
 * An email that never arrives (#2215). Ben has left, or the sign-in service gives an old address for him: what waits for him stands in an inbox that nobody opens.
 * Whoever looks at it reads whom no email reaches, the operators hear it at once, and when the address is right it goes out again.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { answerOf, invoice, talking } from './support/talk.ts'

const AREA = 'envoy'
const PHONE = { width: 390, height: 844 }
/** The Runtime sends within ten seconds. */
const SENT = { timeout: 25_000 }

test('whom no email reaches stands beside what waits for them and on the page Problems, until their address is right', async ({ browser, context, bench }) => {
  const some = crypto.randomUUID().slice(0, 8)
  const [role, old, otto] = [`keeper-${some}`, `ben-${some}@acme.test`, `otto-${some}@acme.test`]
  const theirs = await browser.newContext()
  const { id: ben } = await bench.signInAs(theirs, 'Ben Brandt', { [AREA]: [role] }, { email: old })
  // somebody else has his address by now, so no email for him goes there
  await bench.tell('person', { name: 'Nora New', roles: {}, email: old })
  await bench.signInAs(context, 'Otto Operator', { [AREA]: ['operator', 'administrator'] }, { email: otto })
  const approval = await bench.tell('ask', { area: AREA, role, title: 'Send the letter', amount: null })
  const question = await bench.tell('question', { area: AREA, role })

  const page = await context.newPage()
  const main = page.getByRole('main')
  for (const { id } of [approval, question]) {
    await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
    await expect(main.getByText('No email about this reaches Ben Brandt')).toBeVisible(SENT)
    await expect(main.getByText('It stands only in their inbox. Tell them yourself when it cannot wait.')).toBeVisible()
  }
  await expectAccessible(page)
  // nobody else can answer it, so the operators hear it at once and not when the time is over
  await expect.poll(async () => (await bench.tell('mails', { to: otto, words: 'no email reaches enough of the people' })).texts.join(), SENT).toContain('The page Problems says who they are.')

  await main.getByRole('link', { name: 'What is wrong with the address' }).click()
  const entry = main.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Emails do not arrive: Ben Brandt' }) })
  await expect(entry).toContainText('The sign-in service gives no email address for them')
  await expect(entry.getByRole('link', { name: 'To people and keys' })).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)

  // he opens it himself, without an email
  const his = await theirs.newPage()
  await his.setViewportSize(PHONE)
  await his.goto(`${bench.address}/areas/${AREA}/inbox/${question.id}`)
  await expect(his.getByRole('main').getByText('No email about this reaches you')).toBeVisible()
  await expect(his.getByRole('main').getByRole('link', { name: 'What is wrong with the address' })).toHaveCount(0)
  await expectAccessible(his)
  await fits(his)
  await his.getByLabel('Language').selectOption('de')
  await expect(his.getByRole('main').getByText('Keine E-Mail dazu erreicht Sie')).toBeVisible()
  await fits(his)

  const right = `ben.brandt-${some}@acme.test`
  await bench.tell('newAddress', { person: ben, email: right })
  await expect.poll(async () => (await bench.tell('mails', { to: right, words: 'for you' })).texts.join(), SENT).toContain(`/inbox`)
  await expect(his.getByRole('main').getByText('Keine E-Mail dazu erreicht Sie')).toHaveCount(0, SENT)
  await page.reload()
  await expect(main.getByRole('heading', { name: 'Problems' })).toBeVisible()
  await expect(entry).toHaveCount(0)
  await theirs.close()
})

test('whoever waits for the answer of somebody else in a conversation reads that no email has reached anybody', async ({ bench, context }) => {
  const number = invoice()
  const area = 'talk-three'
  // she has the role, and is asked
  await bench.tell('person', { name: 'Lena', roles: { [area]: ['finance-lead'] } })
  const talk = await talking(bench, context, `Please pay 500.07 back for ${number}.`, { area, invoices: { [number]: '500.07' } })
  const card = talk.card('Book a large refund')
  const words = 'No email about it has reached anybody so far. It stands only in their inbox, so tell them yourself when it cannot wait.'
  await expect(card).toContainText('Waits for “finance lead”')
  await expect(card).not.toContainText(words)
  const { id } = (await answerOf(talk, 1)).parts.find(({ kind }: { kind: string }) => kind === 'approval')
  await bench.tell('reachedNobody', { area, id })
  // the page hears it by itself
  await expect(card).toContainText(words, SENT)
  await expectAccessible(talk.page)
  await talk.page.setViewportSize(PHONE)
  await fits(talk.page)
})
