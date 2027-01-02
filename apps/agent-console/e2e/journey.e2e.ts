/**
 * Company B of the acceptance (SHP-6, docs/agents/acceptance.md): an engineer takes types from a database, writes a package with two
 * helpers and a function of the company, signs it and installs it. Studio is nowhere. Then the cases come: one is booked, one is refused,
 * one waits for a person, one gets lost on the way to the finance system, and an agent of another kit works through the same gateway.
 *
 * Everything here is the real thing, but the model, the finance system and the warehouse are made up (infra/acceptance/world.ts).
 */
import { randomUUID } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { devices, type Browser, type Locator, type Page } from '@playwright/test'
import { expect, REPOSITORY, test, type Company, type Person, type Step } from './support/company.ts'
import { settled } from './support/settled.ts'

const EXAMPLE = join(REPOSITORY, 'packages/adk/examples/returned-goods')
const FINANCE = '/areas/finance'
const main = (page: Page) => page.getByRole('main')
/** A button that is not there is a mistake at once, and not after the whole time of the journey. */
test.use({ actionTimeout: 15_000 })

for (const pace of ['calm', 'slow'] as const)
  test(`company B: from the database to cases that are decided, without Studio${pace === 'slow' ? ', on a slow network, and two people decide at the same moment' : ''}`, ({ browser, company, step }) => journey({ browser, company, step, isSlow: pace === 'slow' }))

async function journey({ browser, company, step, isSlow }: { browser: Browser; company: Company; step: Step; isSlow: boolean }): Promise<void> {
  test.setTimeout((isSlow ? 10 : 6) * 60_000)
  company.isSlow = isSlow
  const { world } = company
  const home = join(world.folder, 'mia')
  const project = join(home, 'returned-goods')
  const env = { STOCKLY_URL: world.stocklyUrl, NEXGILE_RUNTIME: world.address }
  const ok = async (args: string[], cwd = home): Promise<string> => {
    const { exit, said } = await company.command(args, cwd, env)
    expect(exit, said).toBe(0)
    return said
  }

  await step('Mia, engineer', 'drafts the map from the tables of the warehouse', async () => {
    mkdirSync(home)
    await ok(['init', 'map'])
    const drafted = await ok(['map', 'draft', 'map', '--from-sql', 'STOCKLY_URL', '--name', 'stockly', '--choose', 'public.returns', '--choose', 'public.shipments', '--choose', 'public.products', '--owner', 'role:warehouse-head', '--from-day', '2026-01-01'])
    expect(drafted).toContain('5 new drafts')
    await ok(['map', 'check', 'map', '--from-sql', 'STOCKLY_URL', '--name', 'stockly'])
  })

  await step('Mia, engineer', 'reads and approves the three objects and two links', async () => {
    await ok(['keygen', 'mia.pem'])
    const { exit, said } = await company.tell('terminal', {
      command: ['node', world.commandLine, 'map', 'approve', 'map', '--by', 'person:mia@acme.test', '--key-file', 'mia.pem'],
      cwd: home, asks: 'as it is:$', answers: ['product', 'return', 'shipment', 'return-product', 'return-shipment'],
    })
    expect(exit, said).toBe(0)
    await ok(['map', 'approvals', 'map', '--public-key', 'mia.pem.pub'])
  })

  await step('Mia, engineer', 'takes the types into the package, and the compiler agrees', async () => {
    cpSync(EXAMPLE, project, { recursive: true, filter: (path) => !/[\\/](node_modules|\.nexgile)$/.test(path) })
    // the kit is not on npm yet, so the project finds it in the repository
    mkdirSync(join(project, 'node_modules/@nexgile'), { recursive: true })
    symlinkSync(join(REPOSITORY, 'packages/adk'), join(project, 'node_modules/@nexgile/adk'))
    // she has written the first four tests so far
    const entry = join(project, 'src/index.ts')
    const whole = readFileSync(entry, 'utf8')
    expect(whole).toContain('lostAnswer, ...tenMore]')
    writeFileSync(entry, whole.replace('lostAnswer, ...tenMore]', 'lostAnswer]'))
    await ok(['map', 'types', '../../map', '--typescript', 'business-map.ts'], join(project, 'src'))
    expect(readFileSync(join(project, 'src/business-map.ts'), 'utf8')).toBe(readFileSync(join(EXAMPLE, 'src/business-map.ts'), 'utf8').replaceAll('../map', '../../map'))
    const compiled = await company.run('node', [join(REPOSITORY, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--skipLibCheck', '--target', 'esnext', '--module', 'esnext', '--moduleResolution', 'bundler', '--allowImportingTsExtensions', '--types', 'bun', '--typeRoots', join(REPOSITORY, 'node_modules/@types'), 'src/value-of-return.ts'], project)
    expect(compiled, compiled.said).toMatchObject({ exit: 0 })
  })

  await step('Mia, engineer', 'tests the package with the function of the company, each case three times', async () => {
    expect(await ok(['check', '.'], project)).toContain('no findings')
    const warehouse = new URL(world.stocklyUrl)
    writeFileSync(join(project, '.nexgile-dev.yaml'), `connections:
  stockly:
    kind: sql
    settings: { system: postgresql, host: ${warehouse.hostname}, port: ${warehouse.port}, database: ${warehouse.pathname.slice(1)}, user: ${warehouse.username}, tls: off }
    secret: { env: STOCKLY_PASSWORD }
    test: true
  ledgerly:
    kind: http
    settings: { url: "${world.business}/ledgerly", sign_in: { header: X-Api-Key } }
    secret: { env: LEDGERLY_KEY }
    test: { worlds: "${world.business}/_dev/worlds", system: ledgerly }
  return-desk-code: { kind: worker, test: true }
testWorkers:
  return-desk-code: { command: [bun, src/worker.ts] }
models:
  connections:
    played: { kind: openai-compatible, address: "${world.model}", key: none }
  roles:
    main: { connection: played, model: scripted, prices: { input: "0", output: "0" } }
  exchangeRates: { EUR: "1.10" }
`)
    const tested = await company.command(['test', '.', '--report', '../report.json', '--by', 'person:mia@acme.test', '--database', 'TEST_DATABASE_URL', '--program', join(REPOSITORY, 'apps/agent-runtime/src/main.ts')], project, { ...env, ...company.testing(), LEDGERLY_KEY: 'made-up-ledgerly-key', STOCKLY_PASSWORD: decodeURIComponent(warehouse.password) })
    // Every case is right. But four are too few to say that a desk with two helpers is better than one agent alone
    expect(tested.said).toContain('4 tests, each 3 times: 4 passed, 0 failed, 0 could not run.')
    expect(tested.said.match(/^ +\w+ NO: /gm)).toEqual(['    better_than_one_agent NO: '])
    expect(tested.exit).toBe(1)
  })

  const release = await step('Mia, engineer', 'signs the release with the report in it, and answers for the team with a reason and a last day', async () => {
    const until = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10)
    const said = await ok(['sign', '.', '--released-by', 'person:mia@acme.test', '--key-file', '../mia.pem', '--report', '../report.json', '--allow', 'better_than_one_agent', '--reason', 'Four cases are too few to compare. Ten more follow.', '--until', until], project)
    return said.split('\n').find((line) => line.trim().endsWith('.release.tar.gz'))!.trim()
  })

  await step('Olivia, administrator', 'trusts the key of the engineer and starts the Runtime', () => company.tell('start', { publicKey: readFileSync(join(home, 'mia.pem.pub'), 'utf8') }))

  const [olivia, adam] = await step('Olivia and Adam', 'sign in', async () => [await company.signIn(browser, 'Olivia Owner'), await company.signIn(browser, 'Adam Admin')] as const)

  /** Olivia makes a key on the page "People and keys" and puts it where the program finds it. `choose`: what the key is for. */
  const keyOf = async (name: string, role: string, choose: (form: Locator) => Promise<unknown> = async () => {}): Promise<string> => {
    const { page } = olivia
    await page.goto(`${world.address}${FINANCE}/access`)
    await main(page).getByRole('button', { name: 'Make an access key' }).click()
    const form = main(page).getByRole('form', { name: 'Make an access key' })
    await form.getByLabel('What is the program called?').fill(name)
    await form.getByRole('radio', { name: role }).check()
    await choose(form)
    await settled(page)
    await form.getByRole('button', { name: 'Make the key' }).click()
    const made = main(page).getByRole('region', { name: `The key of “${name}”` })
    const file = join(world.folder, `${randomUUID()}.key`)
    writeFileSync(file, (await made.locator('code').textContent())!, { mode: 0o600 })
    await made.getByRole('button', { name: 'I have kept the key' }).click()
    return file
  }

  await step('Adam, operator', 'installs the release from the command line, and activates it in the Console', async () => {
    const installs = await keyOf('The build server', 'Operator')
    await ok(['install', release, '--access-key-file', installs], project)
    await adam.page.goto(`${world.address}${FINANCE}/releases`)
    await main(adam.page).getByRole('region', { name: 'All that are installed' }).getByRole('link').click()
    // an exception is there, and he reads who made it and why
    await expect(main(adam.page)).toContainText('Passed with an exception that a person allowed')
    await main(adam.page).getByRole('button', { name: 'Show the report' }).click()
    await expect(main(adam.page).getByRole('region', { name: 'The report of its tests' }).last()).toContainText(/person:mia@acme\.test allows it until .*Four cases are too few to compare\. Ten more follow\./)
    await main(adam.page).getByRole('button', { name: 'Activate 1.0.0' }).click()
    const dialog = adam.page.getByRole('dialog')
    await dialog.getByRole('textbox').first().fill('The first version')
    await dialog.getByRole('button', { name: 'Activate now' }).click()
    await expect(main(adam.page).getByRole('button', { name: /^Activate/ })).toHaveCount(0)
  })

  await step('Olivia, administrator', 'says who answers for each agent and each workflow, and which systems it may use', async () => {
    const { page } = olivia
    await page.goto(`${world.address}${FINANCE}/access`)
    const give = main(page).getByRole('button', { name: /^Give access to “/ })
    // the desk, its two helpers, the clerk, and the workflow that looks and books by itself
    await expect(give).toHaveCount(5)
    for (let left = 5; left > 0; left--) {
      await give.first().click()
      const form = main(page).getByRole('form', { name: /^Who answers for “/ })
      await form.getByLabel('Who answers for it?').selectOption({ label: 'Adam Admin (admin@acme.test)' })
      await settled(page)
      await form.getByRole('button', { name: 'Save' }).click()
      await expect(form).toHaveCount(0)
      await expect(give).toHaveCount(left - 1)
    }
  })

  await step('Mia, engineer', 'starts the worker with the function of the company', async () => {
    const key = await keyOf('The code of the return desk', 'Action worker', async (form) => {
      await form.getByLabel('For which connection?').selectOption('return-desk-code')
      // the package that Adam has activated calls it
      await form.getByRole('checkbox', { name: /^valueOfReturn/ }).check()
    })
    const said = company.begin('bun', ['src/worker.ts'], project, { NEXGILE_RUNTIME: world.address, NEXGILE_WORKER_KEY_FILE: key })
    await expect.poll(said).toContain('The worker begins.')
  })

  const mia = await company.signIn(browser, 'Mia Member')
  const runs = new Map<number, string>()
  /** Mia starts it on the page, which leads to the run. */
  const send = async (returnId: number, letter: string): Promise<void> => {
    const { page } = mia
    await page.goto(`${world.address}${FINANCE}/starts`)
    await main(page).getByRole('region', { name: 'Goods that came back · returned-goods' }).getByRole('link', { name: /^Start “/ }).click()
    await main(page).getByLabel('Number of the return').fill(String(returnId))
    await main(page).getByLabel('letter').fill(letter)
    await settled(page)
    await main(page).getByRole('button', { name: 'Start the run' }).click()
    await page.waitForURL(/\/runs\/[0-9a-f-]{36}$/)
    runs.set(returnId, page.url().split('/').at(-1)!)
  }
  const run = async (returnId: number) => mia.call('GET', `${FINANCE}/runs/${runs.get(returnId)}`)
  const waitsFor = (returnId: number, state: string, about: string | null = null) =>
    expect.poll(async () => { const { state: now, waitsFor: [first] } = await run(returnId); return [now, first?.about ?? null] }, { timeout: 60_000, message: `the return ${returnId}` }).toEqual([state, about])

  await step('The agents', 'book one refund and refuse another, without a person', async () => {
    await send(12, 'The wrench arrived broken. Here it is back.')
    await send(5, 'I no longer need the screwdriver.')
    await waitsFor(12, 'done')
    await waitsFor(5, 'done')
    expect(await bookedFor(company)).toEqual({ 12: '51.21' })
  })

  await step('The agents', 'ask a person about three others', async () => {
    await send(7, 'This is the wrong saw.')
    await send(24, 'The box was damaged when it came.')
    await send(16, 'This is not what I had ordered. It is the same with return 999.')
    await waitsFor(7, 'waiting', 'question')
    await waitsFor(24, 'waiting', 'approval')
    await waitsFor(16, 'waiting', 'question')
    // the letter named a return that does not exist: a helper looked for it, and read that there is none
    expect((await company.tell('asked', { texts: ['Nothing was found.'] }))[0]).toBeGreaterThan(0)
  })

  /** Opens the one approval that waits, up to the button that says yes. */
  const approval = async ({ page }: Person, amount: RegExp) => {
    await page.goto(`${world.address}${FINANCE}/inbox`)
    await main(page).getByRole('listitem').filter({ hasText: 'Book the refund for a return' }).getByRole('link').click()
    const yes = main(page).getByRole('button', { name: amount })
    await expect(yes).toBeVisible()
    await settled(page)
    return yes
  }

  await step('Olivia, finance lead', 'approves the refund above 100 euros on her phone', async () => {
    const phone = await company.signIn(browser, 'Olivia Owner', { ...devices['iPhone 13'], defaultBrowserType: undefined, isMobile: undefined } as object)
    const yes = await approval(phone, /^Book the refund for a return: EUR\s163\.25/)
    if (isSlow) {
      // Eddie leads the team with her, and says yes in the same moment
      const eddie = await company.signIn(browser, 'Eddie Editor')
      const second = await approval(eddie, /^Book the refund for a return: EUR\s163\.25/)
      await Promise.all([yes.click(), second.click()])
      const late = [phone.page, eddie.page].map((page) => page.getByText('Somebody was faster, or it is over.'))
      await expect.poll(async () => (await Promise.all(late.map((one) => one.count()))).filter(Boolean).length).toBe(1)
      await eddie.page.context().close()
    } else await yes.click()
    await waitsFor(24, 'done')
    expect(await bookedFor(company)).toEqual({ 12: '51.21', 24: '163.25' })
    await phone.page.context().close()
  })

  await step('Olivia, finance lead', 'answers the questions about two returns', async () => {
    const { page } = olivia
    for (const [returnId, question, note] of [
      [7, 'There is no delivered shipment for the return 7.', 'We look for the parcel.'],
      [16, 'The letter names the return 999 too: There is no such return.', 'We asked the customer which return is meant.'],
    ] as const) {
      await page.goto(`${world.address}${FINANCE}/inbox`)
      await main(page).getByRole('listitem').filter({ hasText: new RegExp(`Question · ${returnId}(?!\\d)`) }).getByRole('link').click()
      await expect(main(page)).toContainText(question)
      await main(page).getByRole('textbox').fill(note)
      await settled(page)
      await main(page).getByRole('button', { name: 'Send the answer' }).click()
      await waitsFor(returnId, 'done')
    }
    expect(await bookedFor(company)).toEqual({ 12: '51.21', 24: '163.25' })
  })


  await step('Ledgerly', 'takes a refund, loses its answer and goes silent', async () => {
    await company.fault({ system: 'ledgerly', fault: 'lost_answer', method: 'POST', path: '/refunds', times: 1 })
    await send(8, 'I do not need the screw box after all.')
    // below 100 euros, and above it together with the return 12 of the same invoice: so a person is asked here too
    await waitsFor(8, 'waiting', 'approval')
    await (await approval(olivia, /^Book the refund for a return: EUR\s64\.42/)).click()
    await expect.poll(async () => (await bookedFor(company))[8], { intervals: [50] }).toBeDefined()
    await company.fault({ system: 'ledgerly', fault: 'error_500', times: 1000 })
  })

  await step('The Runtime', 'looks for the refund as long as an answer may come late, and says that it does not know', () =>
    expect.poll(async () => (await adam.call('GET', `${FINANCE}/unknown-results`)).results.map(({ action, title, caseKey }: any) => [action, title, caseKey]), { timeout: 90_000 }).toEqual([['book-refund', 'Book the refund for a return', '8']]),
  )

  await step('Adam, operator', 'looks into Ledgerly himself, and says what he saw', async () => {
    const [refund] = (await company.books()).refunds.filter(({ reason }) => reason === 'Return 8')
    const { page } = adam
    await page.goto(`${world.address}${FINANCE}/inbox`)
    await page.getByRole('link', { name: /Nobody knows how .* ended/ }).click()
    await main(page).getByRole('link', { name: 'Book the refund for a return · 8' }).click()
    await expect(page.getByRole('region', { name: 'What was sent' })).toContainText('64.42')
    const answer = page.getByRole('region', { name: 'What did you see?' })
    await answer.getByRole('radio', { name: 'It happened' }).check()
    await answer.getByLabel('Where did you look?').fill('The list of refunds in Ledgerly')
    await answer.getByLabel('What did you see there?').fill(`${refund!.id} is there, with ${refund!.amount} euros.`)
    await settled(page)
    await answer.getByRole('button', { name: 'Send: It happened' }).click()
    await expect.poll(async () => (await adam.call('GET', `${FINANCE}/unknown-results`)).results).toEqual([])
    await company.clearFaults()
  })

  await step('Adam, operator', 'lets the run go on, and nothing is booked again', async () => {
    const { page } = adam
    await page.goto(`${world.address}${FINANCE}/runs/${runs.get(8)}`)
    await main(page).getByRole('button', { name: 'Try the step again' }).click()
    await page.getByRole('dialog').getByLabel('Why?').fill('The refund is there')
    await page.getByRole('dialog').getByRole('button', { name: 'Try again now' }).click()
    await waitsFor(8, 'done')
    const [refund] = (await company.books()).refunds.filter(({ reason }) => reason === 'Return 8')
    expect(await bookedFor(company)).toEqual({ 8: refund!.amount, 12: '51.21', 24: '163.25' })
  })

  const clerk = await keyOf('The clerk in the shop', 'Agent of another kit', async (form) => {
    await form.getByLabel('Which agent?').selectOption('returned-goods/shop-clerk')
    await form.getByLabel('For which workflow?').selectOption('returns-by-clerk')
  })
  const askClerk = async (...args: string[]): Promise<Record<string, any>> => {
    const { exit, said } = await company.run('bun', [join(REPOSITORY, 'infra/acceptance/shop-clerk.ts'), ...args], home, { DOOR: `${world.address}/api/v1/door/mcp`, DOOR_KEY_FILE: clerk })
    expect(exit, said).toBe(0)
    return Object.fromEntries(said.trim().split('\n').map((line) => JSON.parse(line)).map(({ tool, answer }) => [tool, answer]))
  }

  await step('The clerk, made with another kit', 'gets its tools and no others, and cannot pay back a return a second time', async () => {
    const answers = await askClerk('12')
    expect(answers.tools).toEqual(['book-refund', 'close_case', 'get-invoice', 'get-return', 'state_of_approval'])
    expect(answers['get-return']).toMatchObject({ state: 'done', output: { product: 'Wrench XXL' } })
    expect(answers['book-refund']).toMatchObject({ state: 'refused', code: 'key_reused' })
  })

  const asked = await step('The clerk, made with another kit', 'asks for a refund above 100 euros and has to wait', async () => {
    const { 'book-refund': answer } = await askClerk('28')
    expect(answer).toMatchObject({ state: 'waits_for_approval' })
    expect((await askClerk('28', answer.approvalId)).state_of_approval).toMatchObject({ state: 'waits_for_approval' })
    return answer.approvalId as string
  })

  await step('Olivia, finance lead', 'cannot agree, because she made the key of the clerk', async () => {
    await olivia.page.goto(`${world.address}${FINANCE}/inbox/${asked}`)
    await expect(main(olivia.page)).toContainText('you made the key that started it')
    await expect(main(olivia.page).getByRole('button', { name: /^Book the refund/ })).toHaveCount(0)
  })

  await step('Eddie, finance lead', 'agrees, and the clerk hears that it is booked', async () => {
    const eddie = await company.signIn(browser, 'Eddie Editor')
    await (await approval(eddie, /^Book the refund for a return: EUR\s133\.93/)).click()
    await expect.poll(async () => (await askClerk('28', asked)).state_of_approval.state).toBe('done')
  })

  await step('Victor, auditor', 'reads who decided about the large refund, and checks the record', async () => {
    const victor = await company.signIn(browser, 'Victor Viewer')
    await victor.page.goto(`${world.address}${FINANCE}/runs/${runs.get(24)}`)
    await expect(main(victor.page)).toContainText(/(Olivia Owner|Eddie Editor) approved “Book the refund for a return”/)
    await victor.page.getByRole('button', { name: 'Check the record' }).click()
    await expect(main(victor.page)).toContainText(/All \d+ events are as they were written\./)
    await victor.page.goto(`${world.address}${FINANCE}/inbox`)
    await expect(victor.page.getByRole('button', { name: /^Book the refund/ })).toHaveCount(0)
  })

  // what the finance system holds in the end: each return once, whoever asked
  expect(await bookedFor(company)).toEqual({ 8: '64.42', 12: '51.21', 24: '163.25', 28: '133.93' })
}

/** What the finance system has booked, by the number of the return. A second refund for one return would show as a second amount. */
async function bookedFor(company: Company): Promise<Record<string, string>> {
  const all: Record<string, string> = {}
  for (const { reason, amount } of (await company.books()).refunds) {
    const id = /^Return (\d+)$/.exec(reason)?.[1]
    if (id) all[id] = all[id] ? `${all[id]} and ${amount}` : amount
  }
  return all
}
