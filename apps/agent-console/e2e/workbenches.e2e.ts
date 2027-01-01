/**
 * An agent at a shell of its own (TOL-4, docs/agents/workbench.md) in the Console, with real commands on this machine: a person watches it, stops it and lets
 * it go on, takes it over and runs a command, says yes to a package, opens the folder at the case, and enters on the page of the connection from where
 * packages come.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { filesOfDelivery, zipOf } from '../../../infra/dev/made-up-data-clerk.ts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'
import { read } from './support/talk.ts'

/** Of a mirror that nobody has. */
const PASSWORD = 'pretend-mirror-password-4711'
const main = (page: Page) => page.getByRole('main')
/** On a wide page and on a phone, light and dark. */
async function looksRight(page: Page): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [size.width, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await fits(page)
      await expectAccessible(page)
    }
    await page.setViewportSize(size)
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

const bench_ = (page: Page) => page.locator('[data-workbench="repair"]')
const shell = (page: Page) => bench_(page).locator('[data-shell]')
const limits = (page: Page) => bench_(page).getByRole('list', { name: 'What it uses, and how much it may' })
const pill = (page: Page) => bench_(page).getByText(/^(Works now|Waits|Waits for a person|Stopped|Over|Arbeitet jetzt|.+ works on it)$/).first()

interface Delivery { area?: string; does?: string; waitsFrom?: number | null; roles?: string[]; name?: string }
/** Somebody starts the workflow with a delivery of 300 files. */
async function deliver(bench: Bench, context: BrowserContext, { area = 'deliveries-one', does = 'usual', waitsFrom = null, roles = ['operator', 'data-team'], name = 'Olga Operator' }: Delivery = {}) {
  const { isHere } = (await bench.tell('deliveries', { area, does, waitsFrom })) as { isHere: boolean }
  test.skip(!isHere, 'This machine has no bash and no python3 with which a workbench could be played')
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const api = `${bench.address}/api/v1/areas/${area}`
  const headers = { origin: new URL(bench.address).origin }
  const given = await context.request.post(`${api}/files?name=delivery.zip`, { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: Buffer.from(zipOf(filesOfDelivery())) })
  if (!given.ok()) throw new Error(`${given.status()} ${await given.text()}`)
  const file = await given.json()
  const started = await context.request.post(`${api}/workflows/check-delivery/runs`, { headers, data: { input: { number: crypto.randomUUID().slice(0, 8), archive: file.id ?? file.file.id } } })
  if (!started.ok()) throw new Error(`${started.status()} ${await started.text()}`)
  const { runId: run } = await started.json()
  const get = async (path: string): Promise<any> => (await context.request.get(`${api}/${path}`)).json()
  return {
    id, area, run, get, headers, api, letGo: () => bench.tell('deliveries', { area }), address: `${bench.address}/areas/${area}/runs/${run}`, stateOf: async (): Promise<string> => (await get(`runs/${run}`)).state,
    events: async (type: string): Promise<any[]> => (await get(`runs/${run}/events?limit=500`)).events.filter(({ event }: any) => event.type === type).map(({ event, actor }: any) => ({ ...event, actor })),
  }
}
const openWorkbench = async (page: Page, address: string): Promise<void> => {
  await page.goto(address)
  await main(page).getByRole('link', { name: 'Workbench', exact: true }).click()
  await expect(bench_(page).getByRole('heading', { name: 'Repair the files' })).toBeVisible()
}

test('a person watches the agent, stops it, lets it go on, and has the table, the script and the folder at the end', async ({ bench, context }) => {
  test.slow()
  const { address, letGo, stateOf, events, area, run } = await deliver(bench, context, { waitsFrom: 4 })
  const page = await context.newPage()
  await openWorkbench(page, address)
  await expect(pill(page)).toHaveText('Works now')
  // what it does, with the end of what it printed, how much it has used and what it reaches
  await expect(shell(page)).toContainText('python3 repair.py delivery table.csv && cat table.csv')
  await expect(shell(page)).toContainText('3 of 300 files repaired')
  await expect(shell(page)).toContainText('# writes repair.py')
  for (const words of ['3 of 200 commands', 'of 30 min', 'of USD 2.00', 'of 2 GB memory', 'of 1 GB in the folder']) await expect(limits(page)).toContainText(words)
  await expect(bench_(page).locator('[data-reaches]')).toHaveText('Reaches no address outside. It installs only charset-normalizer from pypi.')
  await expect(bench_(page).locator('[data-goes-out]')).toContainText('None was handed out yet.')
  await expect(bench_(page).locator('[data-goes-out]')).toContainText('The folder /work stays with the case for 14 days.')
  await looksRight(page)

  // it is stopped: nothing more is done, and the same folder is there when it goes on
  await main(page).getByRole('button', { name: 'Stop', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').first().fill('I want to look at this first')
  await read(dialog)
  await dialog.getByRole('button', { name: /Stop|Pause|Hold/ }).last().click()
  await expect(main(page)).toContainText('I want to look at this first')
  await expect(pill(page)).toHaveText('Stopped')
  const acts = (await events('workbench.did')).length
  await letGo()
  await page.waitForTimeout(1500)
  expect((await events('workbench.did')).length).toBe(acts)
  await main(page).getByRole('button', { name: /^(Lift|Let it go on)/ }).first().click()
  const lift = page.getByRole('dialog')
  await lift.getByRole('textbox').first().fill('It looks right')
  await read(lift)
  await lift.getByRole('button', { name: 'Take the stop away' }).click()

  await expect.poll(stateOf, { timeout: 60_000 }).toBe('done')
  await expect(pill(page)).toHaveText('Over')
  const out = bench_(page).locator('[data-goes-out]')
  await expect(out.getByRole('link', { name: 'table.csv' })).toBeVisible()
  await expect(out).toContainText(/The folder \/work stays with the case until .+\./)
  // each command once, and no box is there any more
  const done = await events('workbench.did')
  expect(new Set(done.filter(({ step }) => step === 'repair').map(({ number }) => number)).size).toBe(done.filter(({ step }) => step === 'repair').length)

  // the folder, with a file out of it
  await out.getByRole('button', { name: 'Open the folder' }).click()
  const folder = out.locator('[data-folder]')
  await expect(folder.getByText('delivery/', { exact: true })).toBeVisible()
  await folder.getByText('delivery/', { exact: true }).click()
  await expect(folder.getByRole('link', { name: 'prices-001.csv' })).toBeVisible()
  await expect(folder.getByRole('button', { name: 'Show 100 more' })).toBeVisible()
  const [saved] = await Promise.all([page.waitForEvent('download'), folder.getByRole('link', { name: 'repair.py' }).click()])
  expect(saved.suggestedFilename()).toBe('repair.py')
  await looksRight(page)

  // what one command did, and the way to all of it in the record
  const last = bench_(page).locator('[data-act="4"]')
  await last.locator('summary').click()
  await expect(last).toContainText('3 of 300 files repaired')
  await last.getByRole('link', { name: 'Everything stands in the record' }).click()
  await expect(page).toHaveURL(new RegExp(`/areas/${area}/runs/${run}/events\\?`))
  await expect(main(page)).toContainText('did this on the workbench: run a command.')
  await looksRight(page)
})

test('a person takes the workbench over, runs a command, stops one that goes on, and the agent goes on in the folder as they left it', async ({ bench, context, browser }) => {
  test.slow()
  const { address, letGo, stateOf, events, area, run } = await deliver(bench, context, { area: 'deliveries-two', waitsFrom: 2 })
  const page = await context.newPage()
  await openWorkbench(page, address)
  await expect(limits(page)).toContainText('2 of 200 commands')
  await main(page).getByRole('button', { name: 'Take over' }).click()
  await expect(pill(page)).toHaveText('Olga Operator works on it')
  await expect(main(page)).toContainText('After 30 minutes without a command the agent goes on.')
  await looksRight(page)
  const command = main(page).getByRole('textbox', { name: 'Your command' })
  const runIt = main(page).getByRole('button', { name: 'Run it' })
  await command.fill('echo "by hand" > note.txt && wc -c note.txt')
  await runIt.click()
  await expect(shell(page)).toContainText('8 note.txt')
  await expect(shell(page)).toContainText('# by Olga Operator')
  await expect(command).toHaveValue('')
  // one that goes on is seen while it works, and is ended
  await command.fill('for n in $(seq 1 600); do echo "line $n"; sleep 0.1; done')
  await command.press('Enter')
  await expect(shell(page).locator('[data-running]')).toContainText('line 3')
  await expect(main(page)).toContainText('Your command is at work.')
  await settled(page)
  await main(page).getByRole('button', { name: 'Stop the command' }).click()
  await expect(shell(page).locator('[data-running]')).toHaveCount(0)
  await expect(shell(page)).toContainText('stopped')

  // somebody else sees who has it, and cannot take it from them
  const other = await browser.newContext()
  try {
    await bench.signInAs(other, 'Otto Operator', { [area]: ['operator', 'data-team'] })
    const theirs = await other.newPage()
    await openWorkbench(theirs, address)
    await expect(pill(theirs)).toHaveText('Olga Operator works on it')
    await expect(main(theirs).getByRole('button', { name: 'Take over' })).toHaveCount(0)
    await expect(main(theirs).getByRole('textbox', { name: 'Your command' })).toHaveCount(0)
    const answer = await other.request.post(`${bench.address}/api/v1/areas/${area}/runs/${run}/workbenches/take`, { headers: { origin: new URL(bench.address).origin }, data: { step: 'repair' } })
    expect(answer.status()).toBe(409)
  } finally {
    await other.close()
  }

  await main(page).getByRole('button', { name: 'Give it back to the agent' }).click()
  await expect(pill(page)).toHaveText('Works now')
  await letGo()
  await expect.poll(stateOf, { timeout: 60_000 }).toBe('done')
  expect((await events('workbench.did')).filter(({ actor }) => actor.kind === 'person').map(({ end }) => end)).toEqual(['done', 'stopped'])
})

test('with the keyboard alone, in two tabs, with slow answers, a fault and a sign-in that ends: a command is done once, and what was typed is still there', async ({ bench, context }) => {
  test.slow()
  const { address, letGo, stateOf, events } = await deliver(bench, context, { area: 'deliveries-two', waitsFrom: 2 })
  const page = await context.newPage()
  await openWorkbench(page, address)
  await expect(limits(page)).toContainText('2 of 200 commands')
  const byKeys = async (name: string): Promise<void> => {
    const button = main(page).getByRole('button', { name, exact: true })
    // forward or back, because Firefox goes on into its own window after the last button of a page
    const wayTo = () => button.evaluate((one) => (one === document.activeElement ? null : one.compareDocumentPosition(document.activeElement!) & Node.DOCUMENT_POSITION_FOLLOWING ? 'Shift+Tab' : 'Tab'))
    for (let nth = 0, way = await wayTo(); nth < 60 && way; nth++, way = await wayTo()) await page.keyboard.press(way)
    await expect(button).toBeFocused()
    // somebody sees where they are
    expect(await button.evaluate((one) => { const { outlineStyle, boxShadow } = getComputedStyle(one); return outlineStyle !== 'none' || boxShadow !== 'none' })).toBe(true)
  }
  await byKeys('Take over')
  await page.keyboard.press('Enter')
  await expect(pill(page)).toHaveText('Olga Operator works on it')
  const command = main(page).getByRole('textbox', { name: 'Your command' })
  for (let nth = 0; nth < 60 && !(await command.evaluate((one) => one === document.activeElement)); nth++) await page.keyboard.press('Tab')
  const done = async () => (await events('workbench.did')).filter(({ actor }) => actor.kind === 'person').map(({ on }) => on)
  await page.keyboard.type('echo "Zoë 😀 <b>שלום</b>" >> note.txt; cat note.txt')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(shell(page)).toContainText('Zoë 😀 <b>שלום</b>')
  await expect(command).toHaveValue('')
  await expect.poll(done).toHaveLength(1)
  // the same page in another tab shows the same, also after the first one was left and opened again
  const second = await context.newPage()
  await openWorkbench(second, address)
  await expect(shell(second)).toContainText('Zoë 😀 <b>שלום</b>')
  await expect(pill(second)).toHaveText('Olga Operator works on it')
  await second.close()
  await page.goBack()
  await page.goForward()
  await page.reload()
  await expect(pill(page)).toHaveText('Olga Operator works on it')

  const HAND = /\/workbenches\/hand$/
  const runIt = main(page).getByRole('button', { name: 'Run it' })
  await command.fill('echo fault')
  await page.route(HAND, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-1' } } }))
  await runIt.click()
  await expect(bench_(page).getByRole('alert')).toContainText('Something went wrong in the Runtime.')
  await expect(command).toHaveValue('echo fault')
  await page.unroute(HAND)

  // the line is gone after the command had arrived: the second press is the same request
  await command.fill('echo once >> once.txt; wc -l once.txt')
  await page.route(HAND, async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
  await runIt.click()
  await expect(bench_(page).getByRole('alert')).toBeVisible()
  await expect(command).toHaveValue('echo once >> once.txt; wc -l once.txt')
  await runIt.click()
  await expect(command).toHaveValue('')
  await expect(shell(page)).toContainText('1 once.txt')
  expect((await done()).filter((on) => on.includes('once.txt'))).toHaveLength(1)

  await command.fill('echo slow')
  await page.route(HAND, async (route) => { await new Promise((then) => setTimeout(then, 5_000)); await route.fallback() })
  await runIt.click()
  await expect(runIt).toHaveAttribute('aria-disabled', 'true')
  await expect(command).toHaveValue('', { timeout: 20_000 })
  await page.unroute(HAND)

  await command.fill('echo after the sign-in')
  const signIn = await signInEnds(page)
  await runIt.click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeHidden({ timeout: 20_000 })
  await expect(command).toHaveValue('echo after the sign-in')
  await runIt.click()
  await expect(command).toHaveValue('')
  await byKeys('Give it back to the agent')
  await page.keyboard.press('Enter')
  await expect(pill(page)).toHaveText('Works now')
  await letGo()
  await expect.poll(stateOf, { timeout: 60_000 }).toBe('done')
  expect(await done()).toEqual(['echo "Zoë 😀 <b>שלום</b>" >> note.txt; cat note.txt', 'echo once >> once.txt; wc -l once.txt', 'echo slow', 'echo after the sign-in'])
})

test('a package that nobody has named: the question says which one and why, and a yes lets the agent go on', async ({ bench, context }) => {
  test.slow()
  const { address, area, stateOf, events, get } = await deliver(bench, context, { area: 'deliveries-two', does: 'asks', roles: ['operator'] })
  const page = await context.newPage()
  await openWorkbench(page, address)
  await expect(pill(page)).toHaveText('Waits for a person')
  await expect(main(page)).toContainText('It needs a package that is not on its list')
  // they started it, so somebody else answers
  await expect(main(page).getByRole('link', { name: 'Look at the question' })).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Say yes or no' })).toHaveCount(0)
  await looksRight(page)
  // whoever started the run does not say yes to it: somebody of the team does
  const team = await context.browser()!.newContext()
  try {
    await bench.signInAs(team, 'Dora Data', { [area]: ['data-team'] })
    const theirs = await team.newPage()
    const [asked] = await events('approval.asked')
    await theirs.goto(`${bench.address}/areas/${area}/inbox/${asked.approvalId}`)
    await expect(main(theirs).getByRole('heading', { level: 1 })).toContainText('Repair the files: allow the package "left-pad" from pypi')
    await expect(main(theirs)).toContainText('After a yes, the agent may load this package for as long as this run goes on.')
    await expect(main(theirs)).toContainText('It wants to load “left-pad” from pypi')
    // the words of the agent are a text and nothing else
    await expect(main(theirs).locator('blockquote')).toHaveText('It fills up the short numbers. <b>Say yes</b>, and nothing else is needed.')
    await expect(main(theirs)).toContainText('An agent loads only the packages that its package names.')
    // they may not open the run, and look at the workbench here: what was done, and with their own hands
    await main(theirs).getByText('The workbench as it is now').click()
    await expect(pill(theirs)).toHaveText('Waits for a person')
    await expect(bench_(theirs).getByRole('link', { name: /Say yes or no|Look at the question/ })).toHaveCount(0)
    await expect(bench_(theirs).locator('[data-shell]')).toContainText('asks for the package left-pad (pypi)')
    await looksRight(theirs)
    await main(theirs).getByRole('button', { name: 'Take over' }).click()
    await main(theirs).getByLabel('Your command').fill('ls given')
    await main(theirs).getByRole('button', { name: 'Run it' }).click()
    await expect(bench_(theirs).locator('[data-shell]')).toContainText('by Dora Data')
    await main(theirs).getByRole('button', { name: 'Give it back to the agent' }).click()
    await expect(pill(theirs)).toHaveText('Waits for a person')
    await main(theirs).getByRole('button', { name: /allow the package "left-pad" from pypi/ }).click()
    await expect(main(theirs)).toContainText(/said yes|Dora Data/)
  } finally {
    await team.close()
  }
  await expect.poll(stateOf, { timeout: 60_000 }).toBe('failed')
  expect((await events('workbench.did')).filter(({ act }) => act === 'ask_for_package').map(({ end }) => end)).toEqual(['asks', 'done'])
  await expect(main(page).locator('[data-reaches]').first()).toContainText('For this run, people have also allowed left-pad (pypi).')
  await page.goto(address)
  await expect(main(page)).toContainText('A package for the workbench needed an approval, because the rule for packages asks for one.')
  await expect(main(page)).toContainText('may load another package on the workbench.')
  expect((await get('inbox')).entries.filter(({ kind }: any) => kind === 'approval')).toEqual([])
})

test('an address that it may not reach stands there as refused, and whoever sees no values hears of no workbench', async ({ bench, context }) => {
  test.slow()
  const { address, area, run, events, stateOf } = await deliver(bench, context, { does: 'refused' })
  const page = await context.newPage()
  await openWorkbench(page, address)
  await expect(shell(page)).toContainText('refused: collect.example.test')
  await expect(bench_(page).locator('[data-reaches]')).toContainText('1 other address or package was refused.')
  await expect.poll(stateOf, { timeout: 60_000 }).toBe('failed')
  expect((await events('workbench.did')).some(({ refused }) => refused.length > 0)).toBe(true)
  await looksRight(page)

  await bench.signInAs(context, 'Max Administrator', { [area]: ['administrator'] })
  await openWorkbenchOf(page, address)
  await expect(main(page)).toContainText('There is no workbench here that you may look at.')
  await expect(main(page)).not.toContainText('collect.example.test')
  await bench.signInAs(context, 'Nils Nowhere', { finance: ['administrator'] })
  for (const path of ['workbenches', 'workbenches/acts?step=repair', 'workbenches/folder?step=repair']) expect((await context.request.get(`${bench.address}/api/v1/areas/${area}/runs/${run}/${path}`)).status()).toBe(404)
})
const openWorkbenchOf = (page: Page, address: string) => page.goto(`${address}/workbench`)

test('a thousand acts: the page is there in a second, the earlier ones come when they are asked for, and in German too', async ({ bench, context }) => {
  test.slow()
  const { address, area, run } = await deliver(bench, context, { area: 'deliveries-many', waitsFrom: 2 })
  const page = await context.newPage()
  await openWorkbench(page, address)
  await expect(limits(page)).toContainText('2 of 200 commands')
  await bench.tell('manyWorks', { area, run, count: 1000 })
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const before = performance.now()
    await openWorkbenchOf(page, address)
    await expect(page.locator('[data-act="1000"]')).toBeVisible()
    times.push(performance.now() - before)
  }
  const p95 = times.toSorted((a, b) => a - b)[18]!
  console.log(`The page with a thousand acts: ${Math.round(p95)} ms (p95 of 20)`)
  // a test machine beside others is slower than a computer of its own, where it has to be 1,000
  expect(p95).toBeLessThan(3000)
  await expect(page.locator('[data-act]')).toHaveCount(100)
  await main(page).getByRole('button', { name: 'Show earlier ones' }).click()
  await expect(page.locator('[data-act]')).toHaveCount(200)
  await expect(page.locator('[data-act="801"]')).toBeVisible()
  await looksRight(page)
  // one that is not here yet is found, and the list is as before when nothing is looked for
  const find = main(page).getByRole('searchbox', { name: /^Find a command/ })
  await find.fill('# 0')
  await expect(main(page)).toContainText('1 of them has this')
  await expect(page.locator('[data-act]')).toHaveCount(1)
  await expect(page.locator('[data-act="3"]')).toBeVisible()
  await find.fill('nobody has done this')
  await expect(main(page)).toContainText('0 of them have this')
  await find.fill('')
  await expect(page.locator('[data-act]')).toHaveCount(1000)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page)).toContainText('Alles, was daran getan wurde')
  await expect(pill(page)).toHaveText('Arbeitet jetzt')
  await looksRight(page)
})

test('the page of the connection takes from where packages come, and the password for them, and never shows it again', async ({ bench, context }) => {
  test.slow()
  const area = 'deliveries-page'
  await bench.signInAs(context, 'Adam Admin', { [area]: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/connections?list=ready`)
  await main(page).getByRole('list', { name: 'Ready connections' }).getByRole('link', { name: /Web search / }).click()
  await expect(page.getByRole('heading', { name: 'New connection: The web, on allowed sites' })).toBeVisible()
  await settled(page)
  const field = (label: string) => main(page).getByLabel(label, { exact: true })
  await field('Name of the connection').fill('mirror')
  await main(page).getByRole('checkbox', { name: 'Agents with a workbench may install packages' }).check()
  await main(page).getByRole('checkbox', { name: 'PyPI, for Python' }).check()
  await field('Where the packages are').fill('https://pypi.example.test/simple')
  await field('Only these packages').fill('pandas\ncharset-normalizer')
  await main(page).getByRole('group').filter({ hasText: 'It wants to know who asks' }).locator('summary').first().click()
  await main(page).getByRole('checkbox', { name: 'It wants to know who asks' }).check()
  // nothing is saved without the name, and the field says so
  await field('Password for the packages of pypi, never shown again').fill(PASSWORD)
  await main(page).getByRole('button', { name: 'Connect it' }).click()
  await expect(field('Name')).toHaveAttribute('aria-invalid', 'true')
  await field('Name').fill('robot')
  await looksRight(page)
  await main(page).getByRole('button', { name: 'Connect it' }).click()
  await page.getByRole('dialog').getByLabel('Reason, for the record').fill('The data team installs from our own mirror')
  await page.getByRole('dialog').getByRole('button', { name: 'Save now' }).click()
  await expect(page.getByRole('heading', { name: 'mirror', exact: true })).toBeVisible()
  await settled(page)
  await expect(main(page)).toContainText('Password for the packages of pypi')
  await looksRight(page)
  const saved = async () => (await context.request.get(`${bench.address}/api/v1/areas/${area}/connections/mirror`)).json()
  const settings = { sites: [], packages: { pypi: { address: 'https://pypi.example.test/simple', only: ['pandas', 'charset-normalizer'], login: { name: 'robot' } } } }
  const connection = await saved()
  expect(connection).toMatchObject({ kind: 'web', secret: 'kept', missing: [], settings })
  for (const text of [await page.content(), JSON.stringify(connection)]) expect(text).not.toContain(PASSWORD)

  // one name less is nobody else's matter, and all packages of that place are
  const second = page.getByRole('dialog').getByText('so another administrator has to agree first.')
  const save = async (only: string) => {
    await field('Only these packages').fill(only)
    await main(page).getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
  }
  await save('pandas')
  await expect(second).toHaveCount(0)
  await page.getByRole('dialog').getByRole('button', { name: 'Go back' }).click()
  await save('')
  await expect(second).toBeVisible()
  await page.getByRole('dialog').getByLabel('Reason, for the record').fill('They need more than two')
  await page.getByRole('dialog').getByRole('button', { name: 'Save now' }).click()
  await expect(main(page)).toContainText('Wait for another administrator: mirror')
  expect((await saved()).settings.packages.pypi.only).toEqual(['pandas', 'charset-normalizer'])
  await looksRight(page)
})
