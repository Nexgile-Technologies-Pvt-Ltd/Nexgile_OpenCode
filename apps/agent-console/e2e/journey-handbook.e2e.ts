/**
 * Company C of the acceptance (docs/agents/acceptance.md): an equipment desk whose agent decides from the handbook of the company. The
 * handbook is in SharePoint, where each person signs in with their own account; the devices are in a database, and the orders go to the
 * service desk. An owner approves a page, employees ask for devices, two owners disagree, and a page changes while somebody thinks.
 *
 * Everything here is the real thing, but Microsoft, the service desk, the devices and the model are made up (infra/acceptance/handbook.ts).
 */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { expect, REPOSITORY, test, type Company, type Person, type Step } from './support/company.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'

const FINANCE = '/areas/finance'
const main = (page: Page) => page.getByRole('main')
test.use({ actionTimeout: 15_000, handbook: true })

const RULES = (phone: number, laptop: number) => `<h2>Phones</h2><p>A phone may cost up to ${phone} euros. An old phone is replaced after 24 months.</p>
<h2>Laptops</h2><p>A laptop may cost up to ${laptop} euros. An old laptop is replaced after 36 months.</p>
<h2>Monitors</h2><p>A monitor may cost up to 300 euros. An old monitor is replaced after 48 months.</p>`

for (const pace of ['calm', 'slow'] as const)
  test(`company C: employees get their devices by the handbook of the company${pace === 'slow' ? ', on a slow network' : ''}`, ({ browser, company, step }) => journey({ browser, company, step, isSlow: pace === 'slow' }))

async function journey({ browser, company, step, isSlow }: { browser: Browser; company: Company; step: Step; isSlow: boolean }): Promise<void> {
  test.setTimeout(6 * 60_000)
  company.isSlow = isSlow
  const { world } = company
  const home = join(world.folder, 'mia')
  const desk = join(home, 'equipment-desk')
  const ok = async (args: string[], env: Record<string, string> = {}): Promise<string> => {
    const { exit, said } = await company.command(args, desk, { NEXGILE_RUNTIME: world.address, ...env })
    expect(exit, said).toBe(0)
    return said
  }
  const write = (title: string, html: string, by = 'editor@acme.test') => company.tell('page', { title, html, by })
  const orders = async (): Promise<string[]> => {
    const { servicely } = (await (await fetch(`${world.business}/_dev/state`)).json()) as { servicely: { tables: { incident: Array<{ short_description: string; u_invoice_no: string }> } } }
    return servicely.tables.incident.filter(({ short_description }) => short_description.startsWith('Order: ')).map(({ u_invoice_no }) => u_invoice_no).sort()
  }

  await step('Eddie, owner of the handbook', 'writes the rules for devices in SharePoint', () => write('Rules for devices', RULES(600, 1500)))

  const release = await step('Mia, engineer', 'tests the package with documents of its own, and signs it', async () => {
    mkdirSync(home)
    cpSync(join(REPOSITORY, 'infra/acceptance/equipment-desk'), desk, { recursive: true })
    expect(await ok(['check', '.'])).toContain('no findings')
    const devices = new URL(world.devicesUrl!)
    // nothing here is about SharePoint: she does not need one
    writeFileSync(join(desk, '.nexgile-dev.yaml'), `connections:
  inventory:
    kind: sql
    settings: { system: postgresql, host: ${devices.hostname}, port: ${devices.port}, database: ${devices.pathname.slice(1)}, user: ${devices.username}, tls: off }
    secret: { env: INVENTORY_PASSWORD }
    test: true
  desk:
    kind: servicenow
    settings: { url: "${world.business}/servicely", sign_in: { basic: { user: svc.agents } } }
    secret: { env: DESK_PASSWORD }
    test: { worlds: "${world.business}/_dev/worlds", system: servicely }
models:
  connections:
    played: { kind: openai-compatible, address: "${world.model}", key: none }
  roles:
    main: { connection: played, model: scripted, prices: { input: "0", output: "0" } }
`)
    const tested = await ok(['test', '.', '--report', '../report.json', '--by', 'person:mia@acme.test', '--database', 'TEST_DATABASE_URL', '--program', join(REPOSITORY, 'apps/agent-runtime/src/main.ts')], { ...company.testing(), INVENTORY_PASSWORD: decodeURIComponent(devices.password), DESK_PASSWORD: 'made-up-servicely-svc-password' })
    expect(tested).toContain('equipment-desk 0.1.0 may be released')
    await ok(['keygen', '../mia.pem'])
    const said = await ok(['sign', '.', '--released-by', 'person:mia@acme.test', '--key-file', '../mia.pem', '--report', '../report.json'])
    return said.split('\n').find((line) => line.trim().endsWith('.release.tar.gz'))!.trim()
  })

  await step('Olivia, administrator', 'trusts the key of the engineer and starts the Runtime', () => company.tell('start', { publicKey: readFileSync(join(home, 'mia.pem.pub'), 'utf8') }))
  const [olivia, adam, eddie, mia] = await step('Olivia, Adam, Eddie and Mia', 'sign in', async () => {
    const all: Person[] = []
    for (const name of ['Olivia Owner', 'Adam Admin', 'Eddie Editor', 'Mia Member']) all.push(await company.signIn(browser, name))
    return all as [Person, Person, Person, Person]
  })
  /** On the page "Connect your account" of the Runtime: the button leads to Microsoft, and there they agree or not. */
  const connect = async (page: Page, name: string, answer: 'Agree' | 'Refuse' = 'Agree'): Promise<void> => {
    await expect(page.getByRole('heading', { name: 'Connect your account' })).toBeVisible()
    await page.getByRole('button', { name: 'Connect my account' }).click()
    await expect(page.getByRole('heading', { name: 'Made-up Microsoft sign-in' })).toBeVisible()
    await page.getByRole('button', { name: `${answer} as ${name}` }).click()
  }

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

  await step('Olivia, administrator', 'says who answers for the agent and for the workflow', async () => {
    const { page } = olivia
    await page.goto(`${world.address}${FINANCE}/access`)
    const give = main(page).getByRole('button', { name: /^Give access to “/ })
    await expect(give).toHaveCount(2)
    for (let left = 2; left > 0; left--) {
      await give.first().click()
      const form = main(page).getByRole('form', { name: /^Who answers for “/ })
      await form.getByLabel('Who answers for it?').selectOption({ label: 'Adam Admin (admin@acme.test)' })
      await settled(page)
      await form.getByRole('button', { name: 'Save' }).click()
      await expect(form).toHaveCount(0)
      await expect(give).toHaveCount(left - 1)
    }
  })

  /** Finds a page of the handbook, and opens it. */
  const openPage = async ({ page }: Person, title: string): Promise<void> => {
    await main(page).getByLabel('Words in the document').fill(title)
    await settled(page)
    await main(page).getByRole('button', { name: 'Find' }).click()
    await main(page).getByRole('link', { name: title }).click()
    await expect(main(page).getByRole('heading', { name: title })).toBeVisible()
  }
  const approve = async ({ page }: Person, version: string): Promise<void> => {
    await settled(page)
    await main(page).getByRole('button', { name: `Approve version ${version}` }).click()
    await expect(saidIn(main(page)).filter({ hasText: 'It is approved. Agents may decide with it.' })).toBeVisible()
  }

  await step('Eddie, owner of the handbook', 'connects his account, reads the rules and approves them', async () => {
    const { page } = eddie
    await page.goto(`${world.address}${FINANCE}/pages`)
    await main(page).getByLabel('Words in the document').fill('devices')
    await settled(page)
    await main(page).getByRole('button', { name: 'Find' }).click()
    await main(page).getByRole('link', { name: 'Connect your account' }).click()
    await connect(page, 'Eddie Editor')
    // back to where he was
    await page.waitForURL((url) => url.href.startsWith(`${world.address}${FINANCE}/pages`))
    await openPage(eddie, 'Rules for devices')
    await expect(main(page)).toContainText('A phone may cost up to 600 euros.')
    await approve(eddie, '1.0')
  })

  const runs = new Map<string, string>()
  const fillIn = async ({ page }: Person, requestId: string, kind: string, price: string, says?: RegExp): Promise<void> => {
    await main(page).getByRole('link', { name: 'Start “Ask for a device”' }).click()
    if (says) await expect(main(page)).toContainText(says)
    await main(page).getByLabel('Number of the request').fill(requestId)
    await main(page).getByRole('radio', { name: kind }).check()
    await main(page).getByLabel('Price').fill(price)
    await main(page).getByLabel('Country').fill('DE')
    await settled(page)
  }
  /** Somebody asks for a device on the page, which leads to the run. */
  const askFor = async (person: Person, requestId: string, kind: string, price: string, says?: RegExp): Promise<void> => {
    const { page } = person
    await page.goto(`${world.address}${FINANCE}/starts`)
    await fillIn(person, requestId, kind, price, says)
    await main(page).getByRole('button', { name: 'Start the run' }).click()
    await page.waitForURL(/\/runs\/[0-9a-f-]{36}$/)
    runs.set(requestId, page.url().split('/').at(-1)!)
  }
  /** An agent that waits in the middle of its work is "running" (docs/agents/interpreter.md). For whom it waits stands beside it. */
  const waitsFor = (person: Person, requestId: string, state: string, about: string | null = null) =>
    expect.poll(async () => { const { state: now, waitsFor: [first] } = await person.call('GET', `${FINANCE}/runs/${runs.get(requestId)}`); return [now, first?.about ?? null] }, { timeout: 60_000, message: `the request ${requestId}` }).toEqual([state, about])

  /** Opens what waits for this person in the Inbox. */
  const openRequest = async ({ page }: Person, words: string | RegExp): Promise<void> => {
    await page.goto(`${world.address}${FINANCE}/inbox`)
    await main(page).getByRole('listitem').filter({ hasText: words }).getByRole('link').first().click()
    await settled(page)
  }

  /** Says yes to the one order that waits. */
  const sayYes = async (person: Person): Promise<void> => {
    await openRequest(person, 'Order a device')
    await main(person.page).getByRole('button', { name: /^Order a device/ }).click()
  }

  await step('Mia, employee', 'asks for a phone, and the page says that it happens in her name', async () => {
    await askFor(mia, 'R-1', 'phone', '400.00', /The run works in your name, and with your rights\..*“Handbook” and “Inventory”/s)
    await waitsFor(mia, 'R-1', 'running', 'question')
  })
  await step('Eddie, employee too', 'asks with the number of her request, and hears nothing of her run', async () => {
    const { page } = eddie
    await page.goto(`${world.address}${FINANCE}/starts`)
    await fillIn(eddie, 'R-1', 'phone', '400.00')
    await main(page).getByRole('button', { name: 'Start the run' }).click()
    await expect(main(page).getByRole('alert')).toContainText('This case was started before, and not in your name.')
    await expect(main(page).getByRole('alert').getByRole('link')).toHaveCount(0)
    await page.goto(`${world.address}${FINANCE}/runs/${runs.get('R-1')}`)
    await expect(main(page)).toContainText('This does not exist, or you may not see it.')
    await page.goto(`${world.address}${FINANCE}/runs`)
    await expect(main(page)).toContainText('No run works in your name yet.')
  })
  await step('Mia, employee', 'does not agree at Microsoft, tries again later, and the run goes on by itself', async () => {
    const { page } = mia
    await openRequest(mia, 'Connect your account of handbook')
    await main(page).getByRole('link', { name: 'Connect your account' }).click()
    await connect(page, 'Mia Member', 'Refuse')
    await expect(page.getByRole('heading', { name: 'Your account is not connected' })).toBeVisible()
    await waitsFor(mia, 'R-1', 'running', 'question')
    expect(await orders()).toEqual([])
    await page.getByRole('link', { name: 'Try again' }).click()
    await connect(page, 'Mia Member')
    await waitsFor(mia, 'R-1', 'done')
    await page.goto(`${world.address}${FINANCE}/runs/${runs.get('R-1')}`)
    await expect(main(page)).toContainText('Your phone is ordered.')
    expect(await orders()).toEqual(['R-1'])
  })

  await step('Mia, employee', 'asks for a monitor, and gets none, because hers is half a year old', async () => {
    await askFor(mia, 'R-2', 'monitor', '200.00')
    await waitsFor(mia, 'R-2', 'done')
    // the page of the handbook and her devices were read with her own access, so she reads them too
    await expect(main(mia.page)).toContainText('This run works in your name.')
    await expect(main(mia.page)).toContainText('Rules for devices')
    await expect(main(mia.page)).toContainText('The rules do not allow it.')
    expect(await orders()).toEqual(['R-1'])
  })

  await step('Mia, employee', 'asks for a laptop, which her lead has to allow', async () => {
    await askFor(mia, 'R-3', 'laptop', '1400.00')
    await waitsFor(mia, 'R-3', 'waiting', 'approval')
  })
  await step('Olivia', 'lowers the limit for laptops in the handbook, while Eddie thinks', () => write('Rules for devices', RULES(600, 1200), 'owner@acme.test'))
  await step('Eddie, IT lead', 'says yes, and nothing is ordered, because the page is another one now', async () => {
    await sayYes(eddie)
    await waitsFor(mia, 'R-3', 'failed')
    expect(await orders()).toEqual(['R-1'])
  })
  await step('Eddie, owner of the handbook', 'finds the new version in his Inbox, reads it and approves it', async () => {
    const { page } = eddie
    await page.goto(`${world.address}${FINANCE}/inbox`)
    await main(page).getByRole('link', { name: '1 approved document needs you: it has a new version, or its last day is near or over' }).click()
    await main(page).getByRole('region', { name: 'These need you' }).getByRole('link', { name: 'Rules for devices' }).click()
    await expect(main(page)).toContainText('A laptop may cost up to 1200 euros.')
    await approve(eddie, '2.0')
  })
  await step('Mia, employee', 'asks for the same laptop again, and the new rules do not allow it', async () => {
    await askFor(mia, 'R-4', 'laptop', '1400.00')
    await waitsFor(mia, 'R-4', 'done')
    await expect(main(mia.page)).toContainText('The rules do not allow it.')
    expect(await orders()).toEqual(['R-1'])
  })

  await step('Olivia, owner of a page of her own', 'connects her account, and approves a page that says something else', async () => {
    const { page } = olivia
    await write('Phones for the sales team', '<p>A phone may cost up to 300 euros. An old phone is replaced after 24 months.</p>', 'owner@acme.test')
    await page.goto(`${world.address}${FINANCE}/pages`)
    await main(page).getByLabel('Words in the document').fill('phones')
    await settled(page)
    await main(page).getByRole('button', { name: 'Find' }).click()
    await main(page).getByRole('link', { name: 'Connect your account' }).click()
    await connect(page, 'Olivia Owner')
    await page.waitForURL((url) => url.href.startsWith(`${world.address}${FINANCE}/pages`))
    await openPage(olivia, 'Phones for the sales team')
    await approve(olivia, '1.0')
  })
  await step('Mia, employee', 'asks for a phone, and two approved pages disagree about its price', async () => {
    await askFor(mia, 'R-5', 'phone', '450.00')
    await waitsFor(mia, 'R-5', 'running', 'question')
    expect(await orders()).toEqual(['R-1'])
  })
  await step('Olivia, one of the two owners', 'reads both passages in the Inbox and says which one is right, and the run goes on', async () => {
    const { page } = olivia
    await openRequest(olivia, 'Which of two approved sources is right')
    await main(page).getByRole('button', { name: /^Show the whole text/ }).click()
    await expect(main(page)).toContainText('A phone may cost up to 600 euros')
    await expect(main(page)).toContainText('A phone may cost up to 300 euros')
    await main(page).getByRole('radio', { name: /: Rules for devices$/ }).check()
    await main(page).getByLabel('Why').fill('The other page is only for the sales team.')
    await main(page).getByRole('button', { name: 'Send the answer' }).click()
    await waitsFor(olivia, 'R-5', 'done')
    expect(await orders()).toEqual(['R-1', 'R-5'])
  })
  await step('Mia, employee', 'asks for one more phone, and nobody is asked again', async () => {
    await askFor(mia, 'R-6', 'phone', '500.00')
    await waitsFor(mia, 'R-6', 'done')
    expect(await orders()).toEqual(['R-1', 'R-5', 'R-6'])
  })
  await step('Eddie', 'reads what Olivia said about his page', async () => {
    const { page } = eddie
    await page.goto(`${world.address}${FINANCE}/pages`)
    await main(page).getByRole('link', { name: 'What owners said when two documents disagreed' }).click()
    await expect(main(page)).toContainText('The other page is only for the sales team.')
    await expect(main(page)).toContainText(/answered by Olivia Owner on/)
  })

  /** Neither the page of the run nor its record names a page of the handbook, or what stands in it. */
  const saysNothingOfAPage = async (person: Person, requestId: string): Promise<void> => {
    const seen = `${await main(person.page).innerText()} ${JSON.stringify(await person.call('GET', `${FINANCE}/runs/${runs.get(requestId)}/events`))}`
    expect(seen).toContain('Search the handbook')
    for (const secret of ['Rules for devices', 'Phones for the sales team', '600.00', '300.00', 'euros', 'sharepoint.com']) expect(seen).not.toContain(secret)
  }
  await step('Adam, who may not see the pages', 'asks for a phone, gets none, and learns nothing of the pages', async () => {
    const { page } = adam
    await askFor(adam, 'R-7', 'phone', '100.00')
    await waitsFor(adam, 'R-7', 'running', 'question')
    await openRequest(adam, 'Connect your account of handbook')
    await main(page).getByRole('link', { name: 'Connect your account' }).click()
    await connect(page, 'Adam Admin')
    await waitsFor(adam, 'R-7', 'failed')
    await page.goto(`${world.address}${FINANCE}/runs/${runs.get('R-7')}`)
    await expect(main(page)).toContainText('The answer is “I do not know”, and nothing was guessed.')
    await saysNothingOfAPage(adam, 'R-7')
    expect(await orders()).toEqual(['R-1', 'R-5', 'R-6'])
  })

  await step('Mia, employee', 'finds her own requests and not the one of Adam, and nothing that is for operators', async () => {
    const { page } = mia
    await page.goto(`${world.address}${FINANCE}/runs`)
    await expect(main(page).getByRole('listitem').getByRole('link')).toHaveText(['R-6', 'R-5', 'R-4', 'R-3', 'R-2', 'R-1'])
    await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link')).toHaveText(['Inbox', 'Runs', 'Starts', 'Changed tools', 'Changed sources', 'Approved documents'])
    for (const path of ['', '/agents', '/releases', '/costs', '/troubles', '/people']) expect((await page.request.get(`${world.address}/api/v1${FINANCE}${path}`)).status()).toBe(403)
    await adam.page.goto(`${world.address}${FINANCE}/runs`)
    await expect(main(adam.page).getByRole('listitem').getByRole('link').first()).toHaveText('R-7')
    await expect(main(adam.page).getByRole('listitem')).toHaveCount(7)
  })

  await step('Mia', 'asks for a laptop, and takes the access to her account back while Eddie thinks', async () => {
    await askFor(mia, 'R-8', 'laptop', '1150.00')
    await waitsFor(mia, 'R-8', 'waiting', 'approval')
    await company.tell('takeBack', { email: 'member@acme.test' })
  })
  await step('Eddie, IT lead', 'says yes, and Mia is asked for her account again before anything is ordered', async () => {
    await sayYes(eddie)
    await waitsFor(mia, 'R-8', 'waiting', 'question')
    expect(await orders()).toEqual(['R-1', 'R-5', 'R-6'])
  })
  await step('Mia', 'agrees again, and the laptop is ordered', async () => {
    const { page } = mia
    await openRequest(mia, 'Connect your account of handbook')
    await main(page).getByRole('link', { name: 'Connect your account' }).click()
    await connect(page, 'Mia Member')
    await waitsFor(mia, 'R-8', 'done')
    expect(await orders()).toEqual(['R-1', 'R-5', 'R-6', 'R-8'])
  })

  await step('Victor, auditor', 'reads from which page, in which version and with whose approval it was decided', async () => {
    const victor = await company.signIn(browser, 'Victor Viewer')
    const { page } = victor
    await page.goto(`${world.address}${FINANCE}/runs/${runs.get('R-5')}`)
    await expect(main(page)).toContainText('Olivia Owner has said which approved source is right, and so it is clear what holds.')
    await expect(main(page)).toContainText(/Approved sources\s*Rules for devices: Owner: “it lead” · version 2\.0 · changed on .* · approved until .* · Phones for the sales team: Owner: “finance lead” · version 1\.0/)
    // and that the record is as it was written
    await main(page).getByRole('button', { name: 'Check the record' }).click()
    await expect(main(page)).toContainText(/All \d+ events are as they were written\./)
    // an auditor sees everything, and in the run of Adam there is nothing of the pages for an auditor either
    await page.goto(`${world.address}${FINANCE}/runs/${runs.get('R-7')}`)
    await expect(main(page)).toContainText('The answer is “I do not know”, and nothing was guessed.')
    await saysNothingOfAPage(victor, 'R-7')
  })
}
