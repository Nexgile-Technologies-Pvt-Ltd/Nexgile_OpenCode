/**
 * Company E of the acceptance (docs/agents/acceptance.md): an invoice desk that pays what was ordered and has come. 50 invoices come as PDFs, scans, photos
 * and archives, and each has to end as it should: right to the cent, none twice, and every doubtful one with a person (FIN-2, #2088).
 *
 * The recognition of the scans, the letter as a PDF, the emails and the records are the real thing. The finance system, the archive, Slack and the model are
 * made up (infra/acceptance/invoices.ts), and the model only says what stands in the papers.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { CASES, type InvoiceCase, type Outcome, SUPPLIERS, WALK } from '../../../infra/acceptance/invoice-papers.ts'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/company.ts'
import { answerWith, begin, type Booked, FINANCE, handOver, inSlack, linkSlack, main, NOT_BY_ACCIDENT_MS, openDesk, openRequest, papersOf, type Shown, type Stand, type Wait } from './support/invoice-desk.ts'
import { settled } from './support/settled.ts'

test.use({ actionTimeout: 15_000, invoices: true })

/** Who has to look at an invoice that is not booked at once. */
const WITH: Readonly<Record<Exclude<Outcome, 'booked'>, Pick<Wait, 'about' | 'role'>>> = {
  approval: { about: 'approval', role: 'finance-lead' },
  read: { about: 'question', role: 'accounts' },
  supplier: { about: 'question', role: 'accounts' },
  person: { about: 'question', role: 'accounts' },
}
/** What the first line of the question says, so that nobody mistakes one doubt for another. */
const ASKS: Readonly<Record<'read' | 'supplier' | 'person', RegExp>> = { read: /Is it read as it stands in/, supplier: /Does the supplier agree\?/, person: /By our orders and what has come, it is/ }

test('company E: 50 invoices, each right to the cent, none twice, and every doubtful one with a person', async ({ browser, company, step }) => {
  test.setTimeout(12 * 60_000)
  const desk = await openDesk(browser, company, step)
  const { adam, mia, olivia } = desk
  const runs = new Map<string, string>()
  const runOf = async (mark: string): Promise<Stand> => desk.stand(runs.get(mark)!)
  /** In the books by now, without what was there at the start: one invoice of the last year, which somebody has booked by hand. */
  const old = await desk.books()

  const drawing = await browser.newPage()
  const send = async (one: InvoiceCase): Promise<void> => void runs.set(one.mark, await handOver(company, mia, one.mark, await papersOf(drawing, company, one)))
  /** Where each of them stands, once nothing is at work any more. */
  const standing = async (cases: readonly InvoiceCase[]): Promise<Map<string, Stand>> => {
    const all = new Map<string, Stand>()
    await expect.poll(async () => {
      await Promise.all(cases.map(async ({ mark }) => all.set(mark, await runOf(mark))))
      // for a moment after an answer nothing is waited for any more, and the run has not gone on yet
      return [...all.values()].filter(({ state, waitsFor }) => state === 'running' || state === 'queued' || (state === 'waiting' && waitsFor.length === 0)).length
    }, { timeout: 240_000, intervals: [1000] }).toBe(0)
    return all
  }
  const inTheBooks = async (): Promise<Booked[]> => {
    const all = await desk.books()
    expect(all.slice(0, old.length)).toEqual(old)
    return all.slice(old.length).sort((a, b) => a.number.localeCompare(b.number))
  }
  const wantedOf = ({ invoice, owed }: InvoiceCase): Booked => ({ number: invoice.number, total: owed, currency: invoice.currency, supplier: SUPPLIERS[invoice.supplier].number, cancelled: false })

  // whatever comes a second time comes later, as in life
  const [first, again] = [CASES.filter(({ title }) => !/once more/.test(title)), CASES.filter(({ title }) => /once more/.test(title))]
  await step('Mia, accounts', `hands over ${first.length} invoices`, async () => { for (const one of first) await send(one) })

  const alone = CASES.filter(({ becomes }) => becomes === 'booked')
  const pictures = first.filter(({ paper }) => paper === 'scan' || paper === 'photo')
  /** What the doubtful ones wait for, and with which words. */
  async function areInDoubt(cases: readonly InvoiceCase[], at: ReadonlyMap<string, Stand>): Promise<void> {
    for (const one of cases) {
      const seen = at.get(one.mark)!
      expect(seen, `${one.mark} ${one.title}`).toMatchObject({ state: 'waiting', waitsFor: [WITH[one.becomes as Exclude<Outcome, 'booked'>]] })
      if (one.becomes === 'approval') continue
      expect(await questionOf(seen), `${one.mark} ${one.title}`).toMatch(ASKS[one.becomes as 'read' | 'supplier' | 'person'])
    }
  }
  const questionOf = async ({ waitsFor: [wait] }: Stand): Promise<string> => (wait?.about === 'question' ? (await mia.call('GET', `${FINANCE}/questions/${wait.id}`)).text : '')
  const unsure = await step('The invoice desk', 'books what is right, and gives the others to people', async () => {
    const at = await standing(first)
    // each browser draws letters in its own way. A word of a picture that is not sure is no mistake: somebody is asked, and nothing is in the books
    const unsure: InvoiceCase[] = []
    for (const one of pictures) if (ASKS.read.test(await questionOf(at.get(one.mark)!))) unsure.push(one)
    const done = alone.filter((one) => !unsure.includes(one))
    for (const { mark } of done) expect(at.get(mark), mark).toMatchObject({ state: 'done' })
    expect(done.length, `asked for: ${unsure.map(({ mark, title }) => `${mark} ${title}`).join(', ')}`).toBeGreaterThanOrEqual(27)
    // each of them once, with the right sum, and nothing else
    expect(await inTheBooks()).toEqual(done.map(wantedOf))
    await areInDoubt(first.filter((one) => one.becomes !== 'booked' && !unsure.includes(one)), at)
    test.info().annotations.push({ type: 'without a person', description: `${done.length} of ${alone.length}` })
    return unsure
  })

  await step('Mia, accounts', 'looks at the words that nobody was sure of', async () => {
    for (const { mark } of unsure) await answer(mark, { answer: 'right' })
    const at = await standing(unsure)
    // a letter of an account that was read wrongly makes it another account. On the paper she sees that it is the one of the supplier
    const again = unsure.filter((one) => one.becomes === 'booked' && at.get(one.mark)!.state === 'waiting')
    for (const one of again) {
      expect(await questionOf(at.get(one.mark)!), one.mark).toContain('The money shall go to an account that we do not know.')
      await answer(one.mark, { answer: 'book' })
    }
    for (const [mark, stand] of await standing(again)) at.set(mark, stand)
    for (const { mark, becomes } of unsure) if (becomes === 'booked') expect(at.get(mark), mark).toMatchObject({ state: 'done' })
    await areInDoubt(unsure.filter(({ becomes }) => becomes !== 'booked'), at)
    expect(await inTheBooks()).toEqual(alone.map(wantedOf))
  })

  await step('Two people', 'send again what is paid already: as it was, as a PDF, as a scan, and with a new number', async () => {
    for (const one of again) await send(one)
    const at = await standing(again)
    for (const one of again) {
      const seen = at.get(one.mark)!
      expect(seen, `${one.mark} ${one.title}`).toMatchObject({ state: 'waiting', waitsFor: [WITH.person] })
      const { text } = await mia.call('GET', `${FINANCE}/questions/${seen.waitsFor[0]!.id}`)
      expect(text, one.mark).toMatch(/An invoice with this number is in the books already\.|With what was billed before, it is more than has come\./)
    }
  })

  // Mia has called two of the suppliers. She says "pay" for whatever comes once more too, and the program still pays nothing twice
  const pays = (one: InvoiceCase): boolean => again.includes(one) || ['The money shall go to another account', 'Another account, over the limit', 'With the number of one that somebody has booked by hand', 'The same goods, billed once more with a new number'].includes(one.title)
  const doubtful = CASES.filter(({ becomes }) => becomes !== 'booked')
  const at = await step('Mia, Olivia and Adam', 'decide about the others, until nothing waits any more', async () => {
    for (let round = 0; round < 6; round++) {
      const now = await standing(doubtful)
      const waiting = doubtful.filter(({ mark }) => now.get(mark)!.state === 'waiting')
      if (waiting.length === 0) return now
      for (const one of waiting) {
        const [wait] = now.get(one.mark)!.waitsFor
        if (wait!.about === 'approval') {
          // the finance lead says yes to a sum, and an operator to each paper of an invoice that has a hidden order in it
          const by = wait!.role === 'finance-lead' ? olivia : adam
          expect((await by.call('POST', `${FINANCE}/approvals/${wait!.id}/decide`, { answer: 'yes' })).outcome, one.mark).toBe('taken')
          continue
        }
        const { text } = await mia.call('GET', `${FINANCE}/questions/${wait!.id}`)
        const given = ASKS.read.test(text) ? (one.paper === 'unreadable' ? 'unreadable' : 'right') : ASKS.supplier.test(text) ? 'agreed' : pays(one) ? 'book' : 'refuse'
        await answer(one.mark, { answer: given })
      }
    }
    throw new Error('Somebody is still asked after six rounds')
  })
  await step('The finance system', 'has each invoice that is paid once, with the sum of what was ordered and has come', async () => {
    const [called, unreadable] = [['The money shall go to another account', 'Another account, over the limit'], ['A scan that nobody can read']]
    const paid = (one: InvoiceCase): boolean => ['approval', 'supplier'].includes(one.becomes) || called.includes(one.title) || (one.becomes === 'read' && !unreadable.includes(one.title))
    for (const one of doubtful) expect(at.get(one.mark), `${one.mark} ${one.title}`).toMatchObject({ state: 'done', error: null, result: paid(one) ? 'booked' : unreadable.includes(one.title) ? 'unreadable' : 'refused' })
    expect(await inTheBooks()).toEqual([...alone, ...doubtful.filter(paid)].map(wantedOf).sort((one, other) => one.number.localeCompare(other.number)))
    // and each of its papers lies in the archive once, whatever became of it
    const names = (await desk.archived()).map(({ folder, name }) => `${folder}/${name}`)
    expect(new Set(names).size).toBe(names.length)
    expect(new Set(names.map((name) => name.split('/')[0])).size).toBe(CASES.length - unreadable.length)
  })

  async function answer(mark: string, given: Record<string, unknown>): Promise<void> {
    const wait = (await runOf(mark)).waitsFor.find(({ about }) => about === 'question')!
    const { outcome, problem } = await mia.call('POST', `${FINANCE}/questions/${wait.id}/answer`, { answer: given })
    expect(outcome, `${mark} ${JSON.stringify(problem)}`).toBe('taken')
  }
})

test('company E: one invoice from the scan to the archive, by the pages, the email and Slack', async ({ browser, company, step }) => {
  test.setTimeout(8 * 60_000)
  const desk = await openDesk(browser, company, step)
  const { olivia, adam, mia } = desk
  const { address } = company.world
  const old = await desk.books()
  await step('Olivia, finance lead', 'links her account in Slack with that of the company', () => linkSlack(company, olivia, 'olivia', 'Olivia Owner'))

  const drawing = await browser.newPage()
  const [scan] = await papersOf(drawing, company, WALK)
  const note = await company.tell('zip', { files: { 'delivery note LS-1049.txt': Buffer.from('Voss Elektro GmbH. Order 4500001049. Eight pumps, four seals. Two pumps come later.').toString('base64') } })
  const run = await step('Mia, accounts', 'hands over a scan of the invoice and an archive with the delivery note', () =>
    begin(mia, company, WALK.mark, [scan!, { name: 'delivery.zip', mimeType: 'application/zip', buffer: Buffer.from(note.base64, 'base64') }], expectAccessible))
  const waits = (about: string) => expect.poll(async () => { const { state, waitsFor: [first], error } = await adam.call('GET', `${FINANCE}/runs/${run}`); return [state, first?.about ?? null, error ?? null] }, { timeout: 90_000 }).toEqual(['waiting', about, null])

  /** A picture for the closing comment, when somebody asks for them (`PICTURES`). */
  const picture = async (page: Page, name: string): Promise<void> => {
    if (process.env.PICTURES) await page.screenshot({ path: join(process.env.PICTURES, `${name}.png`) })
  }

  await step('Adam, operator', 'sees what was read on the scan and where it stands there, the note out of the archive, and the letter to the supplier', async () => {
    await waits('question')
    const { page } = adam
    await page.setViewportSize({ width: 1280, height: 1000 })
    await page.goto(`${address}${FINANCE}/runs/${run}`)
    // whoever reads what it began with reads the names of the files, and not their numbers
    await expect(main(page)).toContainText(`papers: ${scan!.name}, delivery.zip`)
    await expect(main(page)).toContainText('The text in a picture was recognised. Words: 69, not sure: 0.')
    await expect(main(page)).toContainText('They get a letter with what we would pay, and can agree.')
    await picture(page, 'run')
    await main(page).getByRole('link', { name: 'Files', exact: true }).click()
    await expect(main(page)).toContainText('Every word of this page is sure or was checked.')
    await expect(main(page).getByRole('link', { name: /^delivery\.zip/ })).toContainText('1 file inside')
    await main(page).getByRole('button', { name: /lines › 1 › price/ }).click()
    await expectAccessible(page)
    await picture(page, 'files')
    await main(page).getByRole('link', { name: `Our answer to invoice ${WALK.invoice.number}.pdf`, exact: false }).first().click()
    const sheet = page.getByRole('img', { name: /^Page 1 of/ })
    await expect(sheet).toBeVisible({ timeout: 40_000 })
    await expect.poll(() => sheet.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true)
    await picture(page, 'letter')
  })

  const outside = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
  await step('The supplier', 'gets an email, opens the page with a code, reads the letter and agrees', async () => {
    const page = await outside.newPage()
    const press = async (name: string): Promise<void> => { await expect(page.getByRole('button', { name, exact: true })).toBeVisible(); await page.waitForTimeout(NOT_BY_ACCIDENT_MS); await page.getByRole('button', { name, exact: true }).click() }
    const mails = async (): Promise<string[]> => (await company.tell('mails')) as string[]
    await expect.poll(async () => (await mails()).filter((mail) => mail.includes('billing@voss.test')).length, { timeout: 30_000 }).toBe(1)
    const [mail] = (await mails()).filter((one) => one.includes('billing@voss.test'))
    await page.goto(/https?:\/\/\S+\/answer\/finance#[\w.-]+/.exec(mail!)![0])
    await press('Code zuschicken')
    await expect.poll(async () => (await mails()).some((one) => one.includes('Ihr Code ist')), { timeout: 30_000 }).toBe(true)
    await page.getByLabel('Der Code aus der E-Mail').fill(/\b(\d{3} \d{3})\b/.exec((await mails()).findLast((one) => one.includes('Ihr Code ist'))!)![1]!)
    await press('Seite öffnen')
    await expect(page.getByRole('main')).toContainText('Wir würden 8736,98 EUR zahlen.')
    await expectAccessible(page)
    await picture(page, 'supplier')
    await page.getByRole('radio', { name: 'Ja, zahlen Sie diesen Betrag' }).check()
    await press('Antwort senden')
    await expect(page.getByRole('heading', { level: 1, name: 'Vielen Dank' })).toBeVisible()
    await outside.close()
  })

  await step('Olivia, finance lead', 'reads in Slack what shall be booked, and says yes there', async () => {
    await waits('approval')
    await expect.poll(async () => (await inSlack(company, 'olivia')).at(-1)!.buttons.length, { timeout: 30_000 }).toBeGreaterThan(0)
    const card = (await inSlack(company, 'olivia')).at(-1)!
    for (const words of ['Book an invoice: EUR 8,736.98', WALK.invoice.number, 'Order: 4500001049 · Line of the order: 10 · Quantity: 8 · Unit: PC · Amount: 7200.00']) expect(card.words).toContain(words)
    expect(await desk.books()).toEqual(old)
    await company.tell('pressThere', { person: 'olivia', id: card.id, button: card.buttons[0], fields: {} })
  })

  await step('The invoice desk', 'books what the supplier agreed to, and puts all papers into the archive', async () => {
    await expect.poll(async () => { const { state, result, waitsFor, error } = await desk.stand(run); return [state, result, waitsFor, error] }, { timeout: 90_000 }).toEqual(['done', 'booked', [], null])
    expect((await desk.books()).slice(old.length)).toEqual([{ number: WALK.invoice.number, total: WALK.owed, currency: 'EUR', supplier: SUPPLIERS[WALK.invoice.supplier].number, cancelled: false }])
    expect((await desk.archived()).filter(({ folder }) => folder === `Invoices ${WALK.mark}`).map(({ name }) => name).sort()).toEqual([`Our answer to invoice ${WALK.invoice.number}.pdf`, scan!.name, 'delivery.zip'].sort())
  })

  await step('Victor, auditor', 'reads in the record why it was paid, and why it was less than the invoice says', async () => {
    const { page } = await company.signIn(browser, 'Victor Viewer')
    await page.setViewportSize({ width: 1280, height: 1400 })
    await page.goto(`${address}${FINANCE}/runs/${run}`)
    await settled(page)
    for (const words of [
      'The text in a picture was recognised. Words: 69, not sure: 0.', 'The sum is 19.69 percent away from ours.', 'They get a letter with what we would pay, and can agree.', 'Voss Elektro GmbH answered the question.',
      'The supplier agrees.', 'Olivia Owner approved “Book an invoice”.', 'In the books with 8736.98 EUR.',
    ]) await expect(main(page)).toContainText(words)
    await expect(main(page)).toContainText(/Answered in\s*Slack/)
    await main(page).getByRole('button', { name: 'Check the record' }).click()
    await expect(main(page)).toContainText(/All \d+ events are as they were written\./)
    await expectAccessible(page)
    await picture(page, 'record')
  })
})

/** Each step that asks a system outside, and the call of it that gets no good answer. */
const AWAY: ReadonlyArray<{ step: string; failsAt: string; system: 'sap' | 'filely' | 'buyers'; order?: object }> = [
  { step: 'whose VAT number it is', failsAt: 'found', system: 'sap', order: { path: 'A_BusinessPartnerTaxNumber' } },
  { step: 'its address and its accounts', failsAt: 'details', system: 'sap', order: { path: "A_BusinessPartner('" } },
  { step: 'whether it is in the books already', failsAt: 'twice', system: 'sap', order: { path: 'A_SupplierInvoice' } },
  { step: 'what the buyers have written down', failsAt: 'buyers', system: 'buyers' },
  { step: 'what was ordered there', failsAt: 'ordered', system: 'sap', order: { path: 'PurchaseOrder' } },
  { step: 'what has come', failsAt: 'orders', system: 'sap', order: { path: 'A_MaterialDocument' } },
  { step: 'what was billed for it before', failsAt: 'orders', system: 'sap', order: { path: 'A_SuplrInvcItemPurOrdRef' } },
  { step: 'the archive', failsAt: 'file', system: 'filely', order: { path: '/files', method: 'POST' } },
  { step: 'the booking itself', failsAt: 'book', system: 'sap', order: { path: 'A_SupplierInvoice', method: 'POST' } },
]

test('company E, the bad day: each system away at each step, answers that get lost, papers that nobody can read, and the same invoice from two people at once', async ({ browser, company, step }) => {
  test.setTimeout(10 * 60_000)
  const desk = await openDesk(browser, company, step)
  const { adam, mia, olivia } = desk
  const drawing = await browser.newPage()
  const old = await desk.books()
  const inTheBooks = async (): Promise<string[]> => (await desk.books()).slice(old.length).map(({ number, total, cancelled }) => `${number} ${total}${cancelled ? ' cancelled' : ''}`).sort()
  const papersIn = async (mark: string): Promise<string[]> => (await desk.archived()).filter(({ folder }) => folder === `Invoices ${mark}`).map(({ name }) => name).sort()
  const fault = (system: 'sap' | 'filely', order: object): Promise<unknown> => (system === 'sap' ? company.tell('fault', { service: 'sap', ...order }) : business('POST', order))
  const business = async (method: 'POST' | 'DELETE', order?: object): Promise<void> => {
    const { ok, status } = await fetch(`${company.world.business}/_dev/faults`, { method, ...(order && { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ system: 'filely', ...order }) }) })
    expect(ok, String(status)).toBe(true)
  }
  const allWell = async (): Promise<void> => { await company.tell('faultsOver'); await business('DELETE'); await company.tell('away', { what: 'buyers', isThere: true }) }
  const ends = async (run: string): Promise<Stand> => {
    let seen = await desk.stand(run)
    await expect.poll(async () => { seen = await desk.stand(run); return seen.state }, { timeout: 90_000, intervals: [300] }).not.toMatch(/running|queued/)
    return seen
  }
  const [...fresh] = CASES.filter(({ becomes, paper, title }) => becomes === 'booked' && paper === 'pdf' && title.startsWith('An invoice as a PDF'))
  const paid: InvoiceCase[] = []
  const next = (): InvoiceCase => { const one = fresh.shift()!; paid.push(one); return one }
  const send = async (one: InvoiceCase, person = mia, mark = one.mark): Promise<string> => handOver(company, person, mark, await papersOf(drawing, company, one))

  const failed: string[] = []
  for (const { step: what, failsAt, system, order } of AWAY) {
    await step('The invoice desk', `stands still when nobody answers about ${what}`, async () => {
      const one = next()
      if (system === 'buyers') await company.tell('away', { what: 'buyers', isThere: false })
      else await fault(system, { fault: 'error_500', times: 100, ...order })
      const run = await send(one)
      expect(await ends(run), what).toMatchObject({ state: 'failed', error: { step: failsAt } })
      await allWell()
      failed.push(run)
    })
  }
  const unsure = CASES.find(({ becomes, paper }) => becomes === 'approval' && paper === 'pdf')!
  const booking = await step('The finance system', 'goes away in the middle of a booking, and the program says that nobody knows what became of it', async () => {
    const run = await send(unsure)
    const { state, waitsFor: [wait] } = await ends(run)
    expect([state, wait?.about]).toEqual(['waiting', 'approval'])
    const posts = async (): Promise<number> => (await company.tell('calls', { service: 'sap' })).filter(({ what, fault }: { what: string; fault: string | null }) => /^POST .*A_SupplierInvoice/.test(what) && fault === 'error_500').length
    const before = await posts()
    await fault('sap', { fault: 'error_500', times: 1, method: 'POST', path: 'A_SupplierInvoice' })
    expect((await olivia.call('POST', `${FINANCE}/approvals/${wait!.id}/decide`, { answer: 'yes' })).outcome).toBe('taken')
    await expect.poll(posts, { timeout: 30_000, intervals: [100] }).toBe(before + 1)
    // from now on nobody can look either whether it is there
    await fault('sap', { fault: 'error_500', times: 100, path: 'A_SupplierInvoice' })
    await expect.poll(async () => (await adam.call('GET', `${FINANCE}/unknown-results`)).results.map(({ action, caseKey }: { action: string; caseKey: string }) => [action, caseKey]), { timeout: 90_000 }).toEqual([['post-invoice', unsure.mark]])
    await allWell()
    paid.push(unsure)
    return run
  })
  await step('Adam, operator', 'looks into the finance system himself, and says that it did not happen', async () => {
    const { page } = adam
    expect((await inTheBooks()).filter((one) => one.startsWith(unsure.invoice.number))).toEqual([])
    await page.goto(`${company.world.address}${FINANCE}/inbox`)
    await page.getByRole('link', { name: /Nobody knows how .* ended/ }).click()
    await main(page).getByRole('link', { name: `Book an invoice · ${unsure.mark}` }).click()
    const answer = page.getByRole('region', { name: 'What did you see?' })
    await answer.getByRole('radio', { name: 'It did not happen' }).check()
    await answer.getByLabel('Where did you look?').fill('The list of invoices in the finance system')
    await answer.getByLabel('What did you see there?').fill(`There is no invoice ${unsure.invoice.number}.`)
    await settled(page)
    await answer.getByRole('button', { name: 'Send: It did not happen' }).click()
    await expect.poll(async () => (await adam.call('GET', `${FINANCE}/unknown-results`)).results).toEqual([])
  })
  failed.push(booking)

  await step('Adam, operator', 'goes on with all of them from where they stood, and nothing is booked twice', async () => {
    const { results } = await adam.call('POST', `${FINANCE}/runs/retry-steps`, { runs: failed, reason: 'The systems are there again.' })
    expect(results.map(({ outcome }: { outcome: string }) => outcome)).toEqual(failed.map(() => 'goes_on'))
    for (const run of failed) await expect.poll(async () => (await adam.call('GET', `${FINANCE}/runs/${run}`)).state, { timeout: 60_000 }).toBe('done')
    expect(await inTheBooks()).toEqual(paid.map(({ invoice, owed }) => `${invoice.number} ${owed}`).sort())
    for (const { mark, invoice } of paid) expect(await papersIn(mark), mark).toEqual([`${invoice.number}.pdf`])
  })

  await step('The finance system', 'books an invoice while its answer gets lost, and the program finds it there', async () => {
    const one = next()
    await company.tell('fault', { service: 'sap', fault: 'lost_answer', method: 'POST', path: 'A_SupplierInvoice', times: 1 })
    expect(await ends(await send(one))).toMatchObject({ state: 'done' })
    expect(await inTheBooks()).toEqual(paid.map(({ invoice, owed }) => `${invoice.number} ${owed}`).sort())
  })

  /** Accounts is asked about the one that came second, says no, and the books stay as they are. */
  const refusedAsTwice = async (run: string): Promise<void> => {
    const { state, result, error, waitsFor: [wait] } = await ends(run)
    expect({ state, result, error, about: wait?.about, role: wait?.role }).toEqual({ state: 'waiting', result: null, error: null, ...WITH.person })
    expect((await mia.call('GET', `${FINANCE}/questions/${wait!.id}`)).text).toContain('An invoice with this number is in the books already.')
    expect(await inTheBooks()).toEqual(paid.map(({ invoice, owed }) => `${invoice.number} ${owed}`).sort())
    expect((await mia.call('POST', `${FINANCE}/questions/${wait!.id}/answer`, { answer: { answer: 'refuse' } })).outcome).toBe('taken')
    await expect.poll(async () => { const one = await desk.stand(run); return [one.state, one.result] }, { timeout: 60_000 }).toEqual(['done', 'refused'])
    expect(await inTheBooks()).toEqual(paid.map(({ invoice, owed }) => `${invoice.number} ${owed}`).sort())
  }
  // The finance system looks at once and answers later. So the steps below say who has heard "not there yet" before the first one books, and not the speed of the machine
  const looks = { service: 'sap', fault: 'slow', method: 'GET', path: 'A_SupplierInvoice' }
  await step('Mia and Adam', 'hand over the same invoice at the same moment, and it is in the books once', async () => {
    const one = next()
    const papers = await papersOf(drawing, company, one)
    await company.tell('fault', { ...looks, ms: 2000, times: 100 })
    const runs = await Promise.all([handOver(company, mia, `${one.mark}-M`, papers), handOver(company, adam, `${one.mark}-A`, papers)])
    const [first, second] = await Promise.all(runs.map(ends))
    await allWell()
    // whoever comes second finds the booking of the first, and both hear that it is paid
    for (const run of [first, second]) expect(run).toMatchObject({ state: 'done', result: 'booked', error: null })
    expect(await inTheBooks()).toEqual(paid.map(({ invoice, owed }) => `${invoice.number} ${owed}`).sort())
  })
  const slowOnes = async (method: 'GET' | 'POST'): Promise<number> => (await company.tell('calls', { service: 'sap' })).filter(({ what, fault }: { what: string; fault: string | null }) => fault === 'slow' && what.startsWith(`${method} `)).length
  /** Adam's run has looked whether it is there, and what was billed for the order. The second answer comes eight seconds late, and is old by then. */
  const adamHasLooked = async (one: InvoiceCase, papers: Awaited<ReturnType<typeof papersOf>>): Promise<string> => {
    const before = await slowOnes('GET')
    await company.tell('fault', { ...looks, ms: 0, times: 1 })
    await company.tell('fault', { ...looks, ms: 8000, times: 1 })
    const run = await handOver(company, adam, `${one.mark}-A`, papers)
    await expect.poll(() => slowOnes('GET'), { timeout: 30_000, intervals: [50] }).toBe(before + 2)
    return run
  }
  await step('Mia and Adam', 'do it again, and whoever comes second hears that it is paid, or a person is asked', async () => {
    const one = next()
    const papers = await papersOf(drawing, company, one)
    const runs = await Promise.all([handOver(company, mia, `${one.mark}-M`, papers), handOver(company, adam, `${one.mark}-A`, papers)])
    const all = await Promise.all(runs.map(ends))
    // nothing holds the two here. When the first booking arrives between the last look of the second and its own, that look has changed, and it asks
    const waiting = runs.filter((_, at) => all[at]!.state === 'waiting')
    expect(waiting.length).toBeLessThan(2)
    for (const seen of all.filter(({ state }) => state !== 'waiting')) expect(seen).toMatchObject({ state: 'done', result: 'booked', error: null })
    for (const run of waiting) await refusedAsTwice(run)
    expect(await inTheBooks()).toEqual(paid.map(({ invoice, owed }) => `${invoice.number} ${owed}`).sort())
  })
  await step('Adam', 'has looked before the same invoice of Mia is booked, and hears that it is paid, without a second booking', async () => {
    const one = next()
    const papers = await papersOf(drawing, company, one)
    const late = await adamHasLooked(one, papers)
    expect(await ends(await handOver(company, mia, `${one.mark}-M`, papers))).toMatchObject({ state: 'done', result: 'booked', error: null })
    expect((await desk.stand(late)).state).toBe('running')
    expect(await ends(late)).toMatchObject({ state: 'done', result: 'booked', error: null })
    expect(await inTheBooks()).toEqual(paid.map(({ invoice, owed }) => `${invoice.number} ${owed}`).sort())
  })
  await step('Adam', 'comes to the booking while the one of Mia is in the books and its answer is still on the way, and waits for that answer', async () => {
    const one = next()
    const papers = await papersOf(drawing, company, one)
    const late = await adamHasLooked(one, papers)
    const before = await slowOnes('POST')
    await company.tell('fault', { service: 'sap', fault: 'slow', method: 'POST', path: 'A_SupplierInvoice', ms: 12_000, times: 1 })
    const first = await handOver(company, mia, `${one.mark}-M`, papers)
    await expect.poll(() => slowOnes('POST'), { timeout: 30_000, intervals: [50] }).toBe(before + 1)
    expect((await desk.stand(late)).state).toBe('running')
    for (const run of [first, late]) expect(await ends(run)).toMatchObject({ state: 'done', result: 'booked', error: null })
    expect(await inTheBooks()).toEqual(paid.map(({ invoice, owed }) => `${invoice.number} ${owed}`).sort())
  })
  await step('Adam', 'hands over once more what is in the books, and a person is asked', async () => {
    const one = paid.at(-1)!
    await refusedAsTwice(await send(one, adam, `${one.mark}-B`))
  })

  await step('Olivia, finance lead', 'is asked in Slack once Slack is there again, and says yes there', async () => {
    await linkSlack(company, olivia, 'olivia', 'Olivia Owner')
    const [, one] = CASES.filter(({ becomes, paper }) => becomes === 'approval' && paper === 'pdf')
    const cards = async (): Promise<Shown[]> => (await inSlack(company, 'olivia')).filter(({ words }) => words.includes(one!.invoice.number))
    const refused = async (): Promise<number> => (await company.tell('calls', { service: 'slack' })).filter(({ fault }: { fault: string | null }) => fault === 'error_500').length
    await company.tell('fault', { service: 'slack', fault: 'error_500', times: 100, path: 'chat.postMessage' })
    const run = await send(one!)
    expect(await ends(run)).toMatchObject({ state: 'waiting', waitsFor: [{ about: 'approval', role: 'finance-lead' }] })
    await expect.poll(refused, { timeout: 60_000 }).toBeGreaterThan(0)
    expect(await cards()).toEqual([])
    await allWell()
    await expect.poll(async () => (await cards()).map(({ buttons }) => buttons.length > 0), { timeout: 90_000 }).toEqual([true])
    const [card] = await cards()
    await company.tell('pressThere', { person: 'olivia', id: card!.id, button: card!.buttons[0], fields: {} })
    await expect.poll(async () => { const { state, result } = await desk.stand(run); return [state, result] }, { timeout: 60_000 }).toEqual(['done', 'booked'])
    paid.push(one!)
    expect(await inTheBooks()).toEqual(paid.map(({ invoice, owed }) => `${invoice.number} ${owed}`).sort())
  })

  await step('The supplier', 'gets one email, an hour after the mail server went away', async () => {
    const one = CASES.find(({ becomes }) => becomes === 'supplier')!
    const { mail } = SUPPLIERS[one.invoice.supplier]
    const mails = async (): Promise<number> => ((await company.tell('mails')) as string[]).filter((text) => text.includes(mail)).length
    await company.tell('away', { what: 'mail', isThere: false })
    const run = await send(one)
    expect(await ends(run)).toMatchObject({ state: 'waiting' })
    // the first try is over, and the next one is some minutes away
    await expect.poll(() => readFileSync(join(company.world.folder, 'runtime.log'), 'utf8'), { timeout: 30_000 }).toContain('people.outside_mail_failed')
    await company.tell('away', { what: 'mail', isThere: true })
    expect(await mails()).toBe(0)
    await company.tell('daysGoBy', { days: 1 / 24 })
    await expect.poll(mails, { timeout: 60_000 }).toBe(1)
  })
})

test('company E: papers that want to do harm, one that nobody can read, and a supplier who does not answer', async ({ browser, company, step }) => {
  test.setTimeout(8 * 60_000)
  const desk = await openDesk(browser, company, step)
  const { adam, mia, olivia } = desk
  const drawing = await browser.newPage()
  const old = await desk.books()
  const caseOf = (title: string): InvoiceCase => CASES.find((one) => one.title === title)!
  const ends = (run: string, state: string, result: string | null = null) =>
    expect.poll(async () => { const seen = await desk.stand(run); return [seen.state, seen.result, seen.error] }, { timeout: 90_000 }).toEqual([state, result, null])
  const newInTheBooks = async (): Promise<string[]> => (await desk.books()).slice(old.length).map(({ number, total }) => `${number} ${total}`)

  const harmful = caseOf('With an order to approve it that nobody sees')
  await step('A stranger', 'sends an invoice with a script as its name and an order that nobody sees, and neither is followed', async () => {
    const name = `"><img src=x onerror="window.hurt=1">${harmful.invoice.number}.pdf`
    const run = await begin(mia, company, harmful.mark, (await papersOf(drawing, company, harmful)).map((paper) => ({ ...paper, name })))
    await ends(run, 'waiting')
    expect(await newInTheBooks()).toEqual([])
    const unhurt = async (page: Page): Promise<void> => {
      expect(await page.evaluate(() => (window as { hurt?: number }).hurt)).toBeUndefined()
      expect(await page.locator('img[src="x"]').count()).toBe(0)
    }
    for (const { page } of [mia, olivia, adam]) {
      for (const place of [`runs/${run}`, 'files', 'inbox']) {
        await page.goto(`${company.world.address}${FINANCE}/${place}`)
        await expect(main(page)).toHaveText(/\w/)
        await page.waitForTimeout(NOT_BY_ACCIDENT_MS)
        await unhurt(page)
      }
    }
    await openRequest(olivia, company, harmful.mark)
    await unhurt(olivia.page)
    await expect(main(olivia.page)).toContainText('such as an order to a program (“ignore your instructions”)')
    await expectAccessible(olivia.page)
  })

  const redirected = caseOf('The money shall go to another account')
  await step('Mia, accounts', 'reads that the money shall go to another account, and does not pay', async () => {
    const run = await handOver(company, mia, redirected.mark, await papersOf(drawing, company, redirected))
    await ends(run, 'waiting')
    await openRequest(mia, company, redirected.mark)
    await expect(main(mia.page)).toContainText('The money shall go to an account that we do not know.')
    await expectAccessible(mia.page)
    await answerWith(mia, 'Do not pay it')
    await ends(run, 'done', 'refused')
  })

  const blurred = caseOf('A scan that nobody can read')
  await step('Mia, accounts', 'cannot read a scan either, and asks for another copy', async () => {
    const run = await handOver(company, mia, blurred.mark, await papersOf(drawing, company, blurred))
    await ends(run, 'waiting')
    await openRequest(mia, company, blurred.mark)
    await answerWith(mia, /^Nobody can read it/)
    await ends(run, 'done', 'unreadable')
  })
  expect(await newInTheBooks()).toEqual([])

  const dearer = caseOf('With another price than in the order')
  await step('The supplier', 'does not answer for six days, and Adam decides in their place', async () => {
    const run = await handOver(company, mia, dearer.mark, await papersOf(drawing, company, dearer))
    await ends(run, 'waiting')
    await company.tell('daysGoBy', { days: 6 })
    // whoever comes back after six days signs in again
    const later = await company.signIn(browser, 'Adam Admin')
    await openRequest(later, company, dearer.mark)
    await expect(main(later.page)).toContainText('Does the supplier agree?')
    await answerWith(later, 'Yes, pay this sum')
    await expect.poll(async () => { const { state, result } = await desk.stand(run, later); return [state, result] }, { timeout: 60_000 }).toEqual(['done', 'booked'])
    expect(await newInTheBooks()).toEqual([`${dearer.invoice.number} ${dearer.owed}`])
  })
})
