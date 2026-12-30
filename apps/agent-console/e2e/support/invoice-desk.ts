/** The invoice desk of company E (docs/agents/acceptance.md) as people set it up, and what the tests of it need: the papers of a supplier, and the systems around the Runtime. */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Locator, Page } from '@playwright/test'
import { type InvoiceCase, invoicePage } from '../../../../infra/acceptance/invoice-papers.ts'
import { type Company, expect, type Person, REPOSITORY, type Step } from './company.ts'
import { settled } from './settled.ts'

export const FINANCE = '/areas/finance'
export const main = (page: Page): Locator => page.getByRole('main')
/** A press that comes sooner after the form does not count: it may have been meant for what stood there before. */
export const NOT_BY_ACCIDENT_MS = 800

export interface Paper { name: string; mimeType: string; buffer: Buffer }
/** An invoice as the finance system has it. */
export interface Booked { number: string; total: string; currency: string; supplier: string; cancelled: boolean }
/** A message of the bot in Slack. */
export interface Shown { id: string; words: string; buttons: string[] }

/** Draws the papers as a supplier sends them: a PDF, a scan of a sheet, or a photo that somebody has taken from beside. */
export async function papersOf(page: Page, company: Company, one: Pick<InvoiceCase, 'mark' | 'invoice' | 'says' | 'turned' | 'paper'>): Promise<Paper[]> {
  const name = one.invoice.number
  const [width, height] = [1240, 1000]
  await page.setViewportSize({ width, height })
  await page.setContent(invoicePage(one))
  const pdf = async (): Promise<Paper> => ({ name: `${name}.pdf`, mimeType: 'application/pdf', buffer: await printed() })
  // Playwright prints with Chromium only. In another browser the same words stand on plain pages
  const printed = async (): Promise<Buffer> => {
    if (page.context().browser()?.browserType().name() === 'chromium') return page.pdf({ format: 'A4', margin: { top: '12mm', bottom: '12mm' } })
    return Buffer.from((await company.tell('pdf', { text: await page.locator('main').innerText() })).base64, 'base64')
  }
  switch (one.paper) {
    case 'pdf': return [await pdf()]
    case 'scan': return [{ name: `${name}.png`, mimeType: 'image/png', buffer: await page.screenshot({ fullPage: true }) }]
    case 'photo': return [{ name: `${name}.jpg`, mimeType: 'image/jpeg', buffer: await page.screenshot({ fullPage: true, type: 'jpeg', quality: 82 }) }]
    case 'unreadable': {
      await page.addStyleTag({ content: 'main { filter: blur(7px) contrast(0.35); }' })
      return [{ name: `${name}.jpg`, mimeType: 'image/jpeg', buffer: await page.screenshot({ fullPage: true, type: 'jpeg', quality: 40 }) }]
    }
    case 'archive': {
      const invoice = await pdf()
      const { base64 } = await company.tell('zip', { files: { [invoice.name]: invoice.buffer.toString('base64'), 'delivery note.txt': Buffer.from('Everything has come. The driver came at ten.').toString('base64') } })
      return [{ name: `${name}.zip`, mimeType: 'application/zip', buffer: Buffer.from(base64, 'base64') }]
    }
  }
}

/** The messages of the bot to this person in Slack, the newest last. */
export const inSlack = async (company: Company, person: string): Promise<Shown[]> => (await company.tell('there', { person })).shown

/** Somebody writes to the bot, opens the link that it sends, says there that both are them, and writes the number of the page into Slack. */
export async function linkSlack(company: Company, { page }: Person, person: string, account: string): Promise<void> {
  const say = (text: string) => company.tell('app', { service: 'slack', command: 'say', input: { person, text } })
  const hears = (words: RegExp): Promise<void> => expect.poll(async () => (await inSlack(company, person)).map((one) => one.words), { timeout: 30_000 }).toContainEqual(expect.stringMatching(words))
  await say('Hello')
  await hears(/First we have to know who you are/)
  // the address is behind the button of the message, where a person does not read it
  const slack = JSON.stringify(await company.tell('apps', { service: 'slack' }))
  await page.goto([...slack.matchAll(/"(https?:[^"]*\/channel-link\?[^"]*)"/g)].at(-1)![1]!)
  // whoever links an account signs in for it once more
  await page.getByRole('button', { name: account }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Is this you?' })).toBeVisible()
  await page.waitForTimeout(NOT_BY_ACCIDENT_MS)
  await page.getByRole('button', { name: 'Yes, link both' }).click()
  await say(await page.getByText(/^\d{3} \d{3}$/).innerText())
  await hears(/You are linked with the account of/)
}

/** Opens what waits for this person in the Inbox. */
export async function openRequest({ page }: Person, company: Company, words: string | RegExp): Promise<void> {
  const waits = main(page).getByRole('listitem').filter({ hasText: words })
  await expect.poll(async () => { await page.goto(`${company.world.address}${FINANCE}/inbox`); await settled(page); return waits.count() }, { timeout: 60_000 }).toBeGreaterThan(0)
  await waits.getByRole('link').first().click()
  await settled(page)
}

/** Chooses an answer of the question that is open, and sends it. */
export async function answerWith({ page }: Person, words: string | RegExp): Promise<void> {
  await main(page).getByRole('radio', { name: words }).check()
  await settled(page)
  const send = main(page).getByRole('button', { name: 'Send the answer' })
  await send.click()
  // until then, whoever leaves the page may leave before the answer is there
  await expect(send).toHaveCount(0)
}

export interface Wait { id: string; about: 'question' | 'approval' | null; role: string }
export interface Stand {
  state: string
  /** The word with which its workflow ended, such as "booked". */
  result: string | null
  waitsFor: Wait[]
  error: { code: string; step: string } | null
}

export interface Desk {
  /** Where a run stands, as Adam sees it. */
  stand(run: string, by?: Person): Promise<Stand>

  olivia: Person
  adam: Person
  mia: Person
  /** What is in the finance system now. */
  books(): Promise<Booked[]>
  /** What lies in the archive: folders, names and digests. */
  archived(): Promise<Array<{ folder: string; name: string; sha256: string }>>
}

/** Adam tests and signs the package, Olivia starts the Runtime with his key, and both make it ready for work, each of them on the pages. */
export async function openDesk(browser: Browser, company: Company, step: Step): Promise<Desk> {
  const { world } = company
  const { area, secrets } = world.invoices!
  const home = join(world.folder, 'adam')
  const desk = join(home, 'invoices-desk')
  const ok = async (args: string[], env: Record<string, string> = {}): Promise<string> => {
    const { exit, said } = await company.command(args, desk, env)
    expect(exit, said).toBe(0)
    return said
  }
  const release = await step('Adam, engineer', 'tests the package, and signs it', async () => {
    mkdirSync(home)
    cpSync(join(REPOSITORY, 'infra/acceptance/invoices-desk'), desk, { recursive: true })
    await ok(['check', '.'])
    writeFileSync(join(desk, '.nexgile-dev.yaml'), JSON.stringify({
      features: ['files', 'memory', 'connections', 'flows'], connections: area.connections, content: area.content,
      models: { connections: { played: { kind: 'openai-compatible', address: world.model, key: 'none' } }, roles: { main: { connection: 'played', model: 'scripted', prices: { input: '0', output: '0' } } } },
    }))
    const tested = await ok(['test', '.', '--report', '../report.json', '--by', 'person:adam@acme.test', '--database', 'TEST_DATABASE_URL', '--program', join(REPOSITORY, 'apps/agent-runtime/src/main.ts')], { ...company.testing(), ...secrets })
    expect(tested).toContain('invoices-desk 0.1.0 may be released')
    await ok(['keygen', '../adam.pem'])
    const said = await ok(['sign', '.', '--released-by', 'person:adam@acme.test', '--key-file', '../adam.pem', '--report', '../report.json'])
    return said.split('\n').find((line) => line.trim().endsWith('.release.tar.gz'))!.trim()
  })
  await step('Olivia, administrator', 'trusts the key of the engineer and starts the Runtime, and Slack hears where it is', async () => {
    await company.tell('start', { publicKey: readFileSync(join(home, 'adam.pem.pub'), 'utf8') })
    await company.tell('nameTheBot')
  })
  const [olivia, adam, mia] = await step('Olivia, Adam and Mia', 'sign in', async () => {
    const all: Person[] = []
    for (const name of ['Olivia Owner', 'Adam Admin', 'Mia Member']) all.push(await company.signIn(browser, name))
    return all as [Person, Person, Person]
  })
  await step('Adam, operator', 'installs the release on the page, and activates it', async () => {
    const { page } = adam
    await page.goto(`${world.address}${FINANCE}/releases`)
    const install = main(page).getByRole('region', { name: 'Install a release from a file' })
    await install.getByLabel('A signed release, such as').setInputFiles(join(desk, release))
    await settled(page)
    await install.getByRole('button', { name: 'Install' }).click()
    await install.getByRole('link', { name: 'See what is different, and activate it' }).click()
    await main(page).getByRole('button', { name: 'Activate 0.1.0' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').first().fill('The first version')
    await dialog.getByRole('button', { name: 'Activate now' }).click()
    await expect(main(page).getByRole('button', { name: /^Activate/ })).toHaveCount(0)
  })
  await step('Olivia, administrator', 'allows that two suppliers are asked by email, and that the email says an amount', async () => {
    const { page } = olivia
    await page.goto(`${world.address}${FINANCE}/outside`)
    const dialog = page.getByRole('dialog')
    for (const domain of ['voss.test', 'kern.test']) {
      await page.getByRole('button', { name: 'Allow a domain' }).click()
      await dialog.getByLabel('Domain').fill(domain)
      await dialog.getByLabel(/Reason/).fill('We ask them about their invoices.')
      await page.waitForTimeout(NOT_BY_ACCIDENT_MS)
      await dialog.getByRole('button', { name: 'Allow it' }).click()
      await expect(dialog).toHaveCount(0)
    }
    await expect(main(page).getByRole('region', { name: 'Who outside may be asked' }).getByRole('listitem')).toHaveCount(2)
  })
  return {
    olivia, adam, mia,
    async stand(run, by = adam) {
      const { state, waitsFor, error } = await by.call('GET', `${FINANCE}/runs/${run}`)
      if (state !== 'done') return { state, result: null, waitsFor, error }
      let result: string | null = null
      for (let after = 0; ;) {
        const { events } = (await by.call('GET', `${FINANCE}/runs/${run}/events?limit=200&after=${after}`)) as { events: Array<{ number: number; event: { type: string; output?: { result?: unknown } } }> }
        if (events.length === 0) return { state, result, waitsFor, error }
        for (const { event: { type, output } } of events) if (type === 'step.finished' && typeof output?.result === 'string') ({ result } = output as { result: string })
        after = events.at(-1)!.number
      }
    },
    async books() {
      const { invoices } = (await company.tell('apps', { service: 'sap' })) as { invoices: Array<Record<string, string | boolean>> }
      return invoices.filter(({ IsReversal }) => !IsReversal).map((row) => ({ number: String(row.SupplierInvoiceIDByInvcgParty), total: String(row.InvoiceGrossAmount), currency: String(row.DocumentCurrency), supplier: String(row.InvoicingParty), cancelled: row.IsReversed === true }))
    },
    async archived() {
      const { filely } = (await (await fetch(`${world.business}/_dev/state`)).json()) as { filely: { files: Array<{ folder: string; name: string; sha256: string }> } }
      return filely.files.map(({ folder, name, sha256 }) => ({ folder, name, sha256 }))
    },
  }
}

/** Somebody hands the papers over on the page, and is brought to the page of the run. Gives its number. */
export async function begin({ page }: Person, company: Company, mark: string, papers: Paper[], look?: (page: Page) => Promise<void>): Promise<string> {
  await page.goto(`${company.world.address}${FINANCE}/starts`)
  await main(page).getByRole('link', { name: 'Hand over an invoice' }).click()
  await main(page).getByLabel('The number on our stamp').fill(mark)
  await main(page).locator('[data-chooser]').setInputFiles(papers)
  for (const { name } of papers) await expect(page.getByRole('listitem').filter({ hasText: name })).toContainText(/\d (?:kB|B|MB)/)
  await settled(page)
  const send = main(page).getByRole('button', { name: 'Send', exact: true })
  await expect(send).toBeEnabled()
  await look?.(page)
  await send.click()
  await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/)
  return page.url().split('/').at(-1)!
}

/** Somebody hands the papers over as a program would: the files first, and then the run with their numbers. */
export async function handOver(company: Company, { page }: Person, mark: string, papers: Paper[]): Promise<string> {
  const { address } = company.world
  const headers = { origin: address }
  const files: string[] = []
  for (const { name, buffer } of papers) {
    const sent = await page.request.post(`${address}/api/v1${FINANCE}/files?${new URLSearchParams({ name })}`, { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: buffer })
    if (!sent.ok()) throw new Error(`${name}: ${sent.status()} ${await sent.text()}`)
    files.push(((await sent.json()) as { id: string }).id)
  }
  const begun = await page.request.post(`${address}/api/v1${FINANCE}/workflows/supplier-invoice/runs`, { headers, data: { input: { mark, papers: files } } })
  if (!begun.ok()) throw new Error(`${mark}: ${begun.status()} ${await begun.text()}`)
  return ((await begun.json()) as { runId: string }).runId
}
