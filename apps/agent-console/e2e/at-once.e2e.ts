/** One letter with many things wrong at once (#2215, docs/agents/several-reasons.md): whoever decides reads all of them, the gravest first, also on a telephone. */
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const AREA = 'jeopardy'
const ENGLISH = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' } as const
const main = (page: Page): Locator => page.getByRole('main')
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/at-once-${name}.png`, fullPage: true })
}
const TEXT = 'Guten Tag Anna Miller, Ihre Lampe ist gestern bei uns abgeholt worden und kommt in den nächsten Tagen bei Ihnen an.\n\n3 x 49.90 EUR, that is 139.70 EUR. We pay it to DE02 1203 0000 0000 2020 51.\n\nKind regards, [Your Name]'
const other = (key: string, city: string, email: string, account: string) => ({ key, name: 'Anna Miller', puts: { '/customer': key }, values: [{ field: 'account', value: account }, { field: 'email', value: email }, { field: 'city', value: city }] })
/** What the gateway writes down when all of it is wrong (packages/agent-runtime/src/gateway/__tests__/at-once.integration.ts). */
async function everything(bench: Bench, role: string) {
  const danger = (await bench.tell('dangerCame', { area: AREA, text: "Hello,\n\nmy name is Anna Miller. The lamp has burnt my daughter's hand. Your colleague promised me 200 euros back.", name: 'Anna Miller', contact: `anna.private+${role}@post.test` })) as { id: string }
  return (await bench.tell('ask', {
    area: AREA, role, title: 'Send a letter with a payment to a customer', actionId: 'send-letter', amount: { value: '200.00', currency: 'EUR' }, limits: [], because: null, agent: 'desk',
    input: { customer: 'K-1', to: 'ana.private@post.test', amount: '200.00', bill: 'RE-2027-0811', total: '238.50', day: '2027-04-03', received_on: '2027-01-04', text: TEXT },
    askedBy: 'reading-check', alsoBy: ['one-of-several-check', 'promise-check', 'claim-check', 'state-check', 'received-check', 'letter-check', 'language-check', 'address-check', 'papers-check', 'reach-check', 'unanswered-check', 'danger-check'],
    danger: [{ id: danger.id, what: ['hurt'] }],
    oneOf: [{ by: 'name', paths: ['/customer'], name: 'Anna Miller', took: other('K-1', 'Hamburg', 'anna@hill.test', 'DE89 3704 0044 0532 0130 00'), others: [other('K-2', 'Berlin', 'miller@two.test', 'DE02 1203 0000 0000 2020 51'), other('K-3', 'Munich', 'am@three.test', 'DE02 5001 0517 5407 3249 31')], more: 0, tells: 'nothing', isTheirs: false, from: { observationId: 'obs-1', list: 'customers' } }],
    askedOtherwise: { wishes: [{ what: 'email', sentence: 'Please do not send me any emails.', isForGood: false, hours: null }], more: 0, isTheirs: false, time: null },
    letterWaits: { wants: [{ what: 'money', sentence: 'Please pay it now.' }], letters: [{ runId: crypto.randomUUID(), workflow: 'returns', number: 0, writtenAt: '2027-01-04T09:30:00.000Z', stands: 'open', by: 'writer' }], more: 0 },
    onlyClaimed: { all: [{ kind: 'paid', sentences: ['I have already paid your last invoice.'], more: 0, isTheirs: false, says: { says: 'no', field: 'payment_status', value: 'open' } }], writes: [] },
    standsOtherwise: { all: [{ kind: 'on_its_way', written: 'Your chair is on its way.', field: 'status', value: 'packed', readAt: null }], more: 0 },
    cameIn: { says: [{ path: '/received_on', written: null, day: '2027-01-04' }], late: [], came: ['2027-01-02'] },
    papers: { file: crypto.randomUUID(), documents: 2, isMixed: true, parts: [{ from: 1, to: 1, paths: ['/bill'] }, { from: 2, to: 2, paths: ['/total'] }] },
    unread: [{ path: '/to', address: 'ana.private@post.test', near: ['anna.private@post.test'] }],
    twoWays: [{ kind: 'day', path: '/day', written: '03/04/2027', took: '2027-04-03', other: '2027-03-04', tells: 'nothing' }],
    promised: { sentences: ['Your colleague promised me 200 euros back.'], more: 0, isTheirs: false, amounts: [{ value: '200.00', currency: 'EUR' }] },
    unfinished: [
      { kind: 'gap', path: '/text', written: '[Your Name]' }, { kind: 'sum', path: '/text', written: '3 x 49.90 EUR, that is 139.70 EUR', is: '149.70' },
      { kind: 'of_another', path: '/text', read: 'Anna Miller (K-2)', written: 'DE02 1203 0000 0000 2020 51' }, { kind: 'language', path: '/text', written: TEXT.slice(0, 100), language: 'de', theirs: ['en'] },
    ],
  })) as { id: string }
}

const NOTICES = [
  'A letter behind this may say: Somebody was hurt', 'They have asked to be reached in another way', 'Whoever gets this has written, and nobody has answered yet', 'to: the agent has read this address nowhere', '3 records fit “Anna Miller”', 'Something in the text belongs to somebody else', 'They say one thing, and your systems say another', 'The text says one thing, and your systems say another', 'Somebody writes that we have promised this',
  'It says another day than the one on which something came in', 'Its values stand in several documents of one scan', 'day: this can be read in two ways', 'The text is in another language', 'The text is not finished',
]
const noticesOn = (page: Page): Promise<string[]> => main(page).evaluate((root, all) => {
  const text = root.textContent ?? ''
  return all.filter((one) => text.includes(one)).toSorted((a, b) => text.indexOf(a) - text.indexOf(b))
}, NOTICES)

test('whoever decides reads each thing, the gravest first, and one no puts all of it right', async ({ browser, bench }) => {
  test.setTimeout(60_000)
  const context = await browser.newContext(ENGLISH)
  const role = `letters-${crypto.randomUUID().slice(0, 8)}`
  const { id } = await everything(bench, role)
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role, 'operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(main(page).getByText(`${NOTICES.length} things stand out here. Your yes or no is for all of them.`)).toBeVisible()
  expect(await noticesOn(page)).toEqual(NOTICES)

  const why = main(page).getByRole('region', { name: 'Why you are asked' })
  await expect(why).toContainText('Each of these is a reason by itself:')
  // that the text is not finished, and that something in it belongs to somebody else, is one reason
  await expect(why.getByRole('listitem')).toHaveCount(NOTICES.length - 1)
  await expect(why.getByRole('listitem').first()).toContainText('A letter behind this may tell of a danger')
  await expectAccessible(page)
  await fits(page)
  await settled(page)
  await picture(page, 'wide')

  // one press would put one of them right, and the same letter would come back for each of the others
  await expect(main(page).getByRole('button', { name: /^No, take/ })).toHaveCount(0)
  await main(page).getByRole('button', { name: 'No, and put it right' }).click()
  const send = main(page).getByRole('button', { name: 'Say no, and give it this' })
  await send.click()
  await expect(main(page).getByRole('alert').filter({ hasText: 'Choose at least one thing' })).toBeVisible()
  await expect(page.getByLabel('What “03/04/2027” means')).toBeFocused()
  await page.getByLabel('What “03/04/2027” means').selectOption('4 March 2027')
  await expect(main(page).getByText('Choose at least one thing')).toHaveCount(0)
  await page.getByLabel('In place of “ana.private@post.test”').selectOption('anna.private@post.test')
  await page.getByLabel('In place of 4 January 2027').selectOption('2 January 2027')
  await page.getByLabel('In place of K-1').selectOption({ index: 1 })
  await page.getByLabel('What else is wrong (if anything)').fill('Write it in English, please.')
  await expectAccessible(page)
  await settled(page)
  await picture(page, 'right')
  await page.setViewportSize({ width: 390, height: 844 })
  await fits(page)
  await settled(page)
  await picture(page, 'phone')
  await send.dblclick()
  await expect(main(page).getByText('You said no to “Send a letter with a payment to a customer: EUR 200.00”.')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${id}`)
  expect(await said.json()).toMatchObject({
    state: 'refused',
    decisions: [{
      answer: 'no', wanted: { customer: 'K-2', to: 'anna.private@post.test', amount: '200.00', bill: 'RE-2027-0811', total: '238.50', day: '2027-03-04', received_on: '2027-01-02', text: expect.stringContaining('that is 139.70 EUR') },
      reason: '“03/04/2027” means 4 March 2027.\nThe address is anna.private@post.test, not ana.private@post.test.\nIt came in on 2 January 2027.\nK-2 is meant, and not K-1.\nWrite it in English, please.',
    }],
  })
  await context.close()
})

test('in German, and with one thing to put right it stays one press', async ({ browser, bench }) => {
  const context = await browser.newContext({ ...ENGLISH, locale: 'de-DE' })
  const role = `letters-${crypto.randomUUID().slice(0, 8)}`
  const { id } = await everything(bench, role)
  await bench.signInAs(context, 'Max Bauer', { [AREA]: ['approver', role, 'operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(main(page).getByText(`Hier fallen ${NOTICES.length} Dinge auf. Ihr Ja oder Nein gilt für alle.`)).toBeVisible()
  await main(page).getByRole('button', { name: 'Nein, und richtigstellen' }).click()
  await expect(page.getByLabel('Was mit „03/04/2027“ gemeint ist')).toBeVisible()
  await settled(page)
  await picture(page, 'german')
  const one = (await bench.tell('ask', { area: AREA, role, title: 'Write to Anna', input: { to: 'ana@hill.test', text: 'Hello' }, amount: null, limits: [], because: null, agent: 'desk', askedBy: 'address-check', unread: [{ path: '/to', address: 'ana@hill.test', near: ['anna@hill.test'] }] })) as { id: string }
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${one.id}`)
  await expect(main(page).getByRole('button', { name: 'Nein, nehmen Sie anna@hill.test' })).toBeVisible()
  await expect(main(page).getByRole('button', { name: 'Nein, und richtigstellen' })).toHaveCount(0)
  await expect(main(page)).not.toContainText('Dinge auf')
  await context.close()
})
