/** "Use it from a program" (TLK-3, docs/agents/ready-code.md): ready code for the agent or the workflow that is open, a key for it, and a try as the person themselves. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { inItsPlace } from '@nexgile/ui/from-right'
import { type Bench, expect, test } from './support/bench.ts'
import { expectAccessible } from './support/axe.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { fits, THUMB } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'
import { phone } from './support/phone.ts'
import { ASKS, flow, own, parcel } from './support/flows.ts'
import { signInEnds } from './support/sign-in-ends.ts'
import { invoice, talking } from './support/talk.ts'

const run = promisify(execFile)
const main = (page: Page): Locator => page.getByRole('main')
const title = (page: Page): Locator => page.getByRole('heading', { level: 1, name: 'Use it from a program' })
/** The code, as somebody reads it. `language`: as it stands on the page. */
const code = (page: Page, language = 'cURL'): Locator => main(page).getByRole('region', { name: `The example in ${language}`, exact: true }).or(main(page).getByLabel(`The example in ${language}`, { exact: true }))
const press = (page: Page, name: string): Promise<void> => main(page).getByRole('button', { name, exact: true }).click()
const choose = (page: Page, name: string): Promise<void> => main(page).getByRole('radio', { name, exact: true }).check()
const answer = (page: Page): Locator => main(page).getByRole('group', { name: 'The answer', exact: true })
const keyCard = (page: Page): Locator => main(page).getByRole('region', { name: 'Make a key', exact: true })
/** A person reads a page before they press something there (`use-send.ts`). */
const read = (page: Page): Promise<void> => page.waitForTimeout(750)
/** The key that stands on the page this one time. */
const shownKey = (page: Page): Promise<string> => main(page).getByText(/^nxp_[A-Za-z0-9_-]{20,}$/).innerText()

async function open(bench: Bench, context: BrowserContext, path: string, { area = 'syntax', name = 'Adam Admin', roles = ['administrator'], query = '' } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}/code${query}`)
  return page
}
/** Runs what somebody has copied, with nothing but the key beside it, as in a terminal. */
async function inTerminal(text: string, key: string): Promise<string> {
  const { stdout } = await run('sh', ['-c', text], { env: { PATH: process.env['PATH']!, NEXGILE_ACCESS_KEY: key }, timeout: 40_000 })
  return stdout
}

test('from the page of an agent to an answer in a terminal: copied, with a key made beside it, by the keyboard alone', async ({ context, bench }) => {
  await allowClipboard(context)
  await bench.tell('helpDesk', { area: 'primer' })
  await bench.signInAs(context, 'Mia Miller', { primer: ['administrator', 'employee'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/primer/agents`)
  await main(page).getByRole('link', { name: 'Refunds', exact: true }).first().press('Enter')
  await main(page).getByRole('link', { name: 'Use it from a program' }).press('Enter')
  await expect(title(page)).toBeFocused()
  await expect(main(page)).toContainText('The agent “Refunds” of the area Primer, with its real address and names. From version 1.0.')
  await expect(main(page).getByRole('radio', { name: 'Talk, answer in pieces' })).toBeChecked()
  // over A2A, an administrator says first that others may ask
  await expect(main(page)).toContainText('Programs cannot ask for this yet.')
  await main(page).getByRole('button', { name: 'Open it for programs' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Open “Refunds” for programs?' })
  await expect(dialog).toContainText('This area answers nobody over A2A yet.')
  await expectAccessible(page)
  await read(page)
  await dialog.getByLabel('Reason, for the record').fill('The shop asks about refunds')
  await dialog.getByRole('button', { name: 'Open it' }).press('Enter')
  await expect(code(page)).toContainText(`curl -sSN "${bench.address}/a2a/primer/refunds/message:stream"`)
  await expect(page.getByRole('status').first()).toContainText('“Refunds” is open for programs now.')
  expect((await (await page.request.get(`${bench.address}/api/v1/areas/primer/asked`)).json()).offers.find(({ name }: { name: string }) => name === 'refunds')).toMatchObject({ on: true })
  await looksRight(page)

  // copied as it stands there
  await main(page).getByRole('button', { name: 'Copy', exact: true }).press('Enter')
  await expect(page.getByRole('status').first()).toContainText('The example is in the clipboard.')
  const copied = await pasted(page)
  expect(copied).toBe(await code(page).innerText())
  expect(copied).toContain('$NEXGILE_ACCESS_KEY')

  await expect(keyCard(page).getByRole('listitem')).toHaveText(['area Primer', 'talk with “Refunds”, in your name'])
  await keyCard(page).getByLabel('How long the key works').selectOption('7')
  await keyCard(page).getByRole('button', { name: 'Make it' }).press('Enter')
  await expect(main(page).getByRole('heading', { name: 'The key of “Refunds: Talk, answer in pieces”' })).toBeFocused()
  const key = await shownKey(page)
  await expectAccessible(page)
  // the example holds only the name of the variable, also now
  expect(await code(page).innerText()).toBe(copied)
  await main(page).getByRole('button', { name: 'I have kept the key' }).press('Enter')
  await expect(keyCard(page)).toBeVisible()
  expect(await page.content()).not.toContain(key)

  const heard = await inTerminal(copied, key)
  expect(heard).toMatch(/^data: \{/m)
  expect(heard).toContain('We are open until six.')
  // the run of the answer says who has spoken, and with which key
  const { runs } = await (await page.request.get(`${bench.address}/api/v1/areas/primer/runs?limit=1`)).json()
  const record = await context.newPage()
  await record.goto(`${bench.address}/areas/primer/runs/${runs[0].id}`)
  await expect(main(record)).toContainText('Mia Miller with the key “Refunds: Talk, answer in pieces”')
  await record.close()
  // the key does this one thing, and nothing else of the person who made it
  const headers = { authorization: `Bearer ${key}` }
  for (const path of ['runs', 'access-keys', 'conversations', 'agents']) expect((await fetch(`${bench.address}/api/v1/areas/primer/${path}`, { headers })).status, path).toBe(403)
  const { keys } = await (await page.request.get(`${bench.address}/api/v1/areas/primer/access-keys`)).json()
  expect(keys[0]).toMatchObject({ name: 'Refunds: Talk, answer in pieces', role: 'program', program: { package: 'helpdesk', kind: 'agent', name: 'refunds', may: ['talk'] } })
  expect(Date.parse(keys[0].endsAt) - Date.now()).toBeLessThan(8 * 86_400_000)
})

test('the copied cURL of a workflow runs without a change but the key, with a name that has an umlaut and with values of the person', async ({ context, bench }) => {
  await allowClipboard(context)
  const { id, path } = await own(bench)
  const page = await open(bench, context, path)
  await expect(code(page)).toContainText(`"${bench.address}/api/v1/areas/syntax/workflows/${id}/runs"`)
  // what can be left out stands there as a remark
  await expect(code(page)).toContainText('#   "note": "Example note"')
  await choose(page, 'Start and wait')
  await press(page, 'Use your own values')
  const words = `O'Brien & "Söhne" $HOME \`x\` 100 %`
  await main(page).getByLabel('receiver', { exact: true }).fill(words)
  await expect(code(page)).toContainText('Söhne')
  await main(page).getByRole('button', { name: 'Copy', exact: true }).click()
  const copied = await pasted(page)
  await expect(keyCard(page)).toContainText('start “Send a parcel” and read its result')
  await read(page)
  await press(page, 'Make it')
  const out = await inTerminal(copied, await shownKey(page))
  expect(JSON.parse(/^data: (\{.*\})$/m.exec(out)![1]!)).toMatchObject({ event: { type: 'run.finished', output: { to: words } } })
})

test('a try goes out as the person who is signed in, and shows what a program sees', async ({ context, bench }) => {
  await bench.tell('helpDesk', { area: 'lexicon' })
  const { path } = await own(bench, parcel(), { area: 'lexicon' })
  const page = await open(bench, context, path, { area: 'lexicon', query: '?way=wait', roles: ['operator'], name: 'Olga Operator' })
  await expect(main(page)).toContainText('Goes out as Olga Operator. It starts a real run with these values.')
  await expect(page).toHaveTitle(/^(?!Use it).+ · Use it from a program$/)
  await press(page, 'Try it here')
  await expect(answer(page)).toContainText('201 Created')
  await expect(answer(page)).toContainText('event: run.finished')
  await expect(answer(page)).toContainText('"output":{"to":"Example receiver"}')
  await expect(page.getByRole('status').first()).toContainText('The answer is there.')
  await main(page).getByText('The request', { exact: true }).click()
  await expect(main(page)).toContainText('"trigger": "by-hand"')
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'Open the run' }).click()
  await expect(main(page)).toContainText('Olga Operator')
  await page.goBack()
  await expect(main(page).getByRole('radio', { name: 'Start and wait' })).toBeChecked()

  // each step of it, and as a tool
  await choose(page, 'Start and follow each step')
  await press(page, 'Try it here')
  await expect(answer(page)).toContainText('event: started')
  await expect(answer(page)).toContainText('event: run.finished')
  await choose(page, 'Use it as an MCP tool')
  await press(page, 'Try it here')
  await expect(answer(page)).toContainText('200 OK')
  await expect(answer(page)).toContainText('"state":"done"')
})

test('a try with an agent is a conversation of the person, in pieces and with a second message', async ({ context, bench }) => {
  await bench.tell('helpDesk', { area: 'lexicon' })
  const page = await open(bench, context, 'agents/helpdesk/refunds', { area: 'lexicon', roles: ['employee', 'administrator'], name: 'Mia Miller' })
  // it is not open for programs, and whoever may open it is asked first. The other ways that need no A2A stand there
  await choose(page, 'Use it as an MCP tool')
  await press(page, 'Use your own values')
  await main(page).getByLabel('What is said to the agent').fill('What are the rules?')
  await expect(code(page)).toContainText('What are the rules?')
  await press(page, 'Try it here')
  await expect(answer(page)).toContainText('"state":"answered"')
  await expect(answer(page)).toContainText('Within 30 days.')
  await main(page).getByRole('link', { name: 'Open the conversation' }).click()
  await expect(page.getByRole('list', { name: 'Messages' })).toContainText('What are the rules?')
  // and from there back to the code
  await main(page).getByRole('link', { name: 'Use it from a program' }).click()
  await expect(title(page)).toBeVisible()
  await expect(main(page).locator('a', { hasText: '←' })).toHaveAttribute('href', /\/conversations\/[^/]+$/)
})

test('a question is answered by whoever tries it, and stays open for others when it is not theirs', async ({ context, bench }) => {
  const { path } = await own(bench, ASKS, { name: 'Take something back' })
  const page = await open(bench, context, path, { roles: ['administrator', 'operator', 'shop-floor'], query: '?way=a2a' })
  await expect(main(page)).toContainText('Programs cannot ask for this yet.')
  await press(page, 'Open it for programs')
  await read(page)
  await page.getByRole('dialog').getByLabel('Reason, for the record').fill('The shop asks')
  await page.getByRole('dialog').getByRole('button', { name: 'Open it' }).click()
  await expect(code(page)).toContainText('SendMessage')
  await choose(page, 'Answer a question')
  await press(page, 'Use your own values')
  await main(page).getByLabel('Why?').fill('It was broken')
  await expect(code(page)).toContainText('It was broken')
  await press(page, 'Try it here')
  await expect(answer(page)).toContainText('event: run.finished')
  await expect(answer(page)).toContainText('"output":{"why":"It was broken"}')

  // whoever does not see what others wrote in a run does not see it here either
  await context.clearCookies()
  const lead = await open(bench, context, path, { name: 'Ada Anders', roles: ['administrator', 'shop-floor'], query: '?way=answer' })
  await press(lead, 'Try it here')
  await expect(main(lead)).toContainText('Your role does not show what stands in a run, so the result is left out here.')

  await context.clearCookies()
  const other = await open(bench, context, path, { name: 'Olga Operator', roles: ['operator'], query: '?way=answer' })
  await press(other, 'Try it here')
  await expect(main(other)).toContainText('A person has to do something first.')
  await expect(answer(other)).not.toContainText('event: answered')
})

test('whoever may not start it sees the example, and whom to ask', async ({ context, bench }) => {
  const { path, id, pkg } = await own(bench)
  await bench.signInAs(context, 'Ada Anders', { syntax: ['administrator'] })
  await context.clearCookies()
  const page = await open(bench, context, path, { name: 'Vera Viewer', roles: ['auditor'] })
  await expect(code(page)).toContainText('curl')
  await expect(main(page).getByRole('button', { name: 'Try it here' })).toHaveCount(0)
  await expect(main(page)).toContainText(/You may not start this workflow, so you cannot try it here\. Ask .*Ada Anders/)
  await expect(keyCard(page)).toContainText(/Only an administrator makes keys\. Ask .*Ada Anders/)
  await expect(keyCard(page).getByRole('button')).toHaveCount(0)
  await expectAccessible(page)
  // what the page does not offer, its routes refuse too
  const headers = { origin: new URL(bench.address).origin }
  const api = `${bench.address}/api/v1/areas/syntax`
  const program = { package: pkg, kind: 'workflow', name: id, may: ['start'] }
  expect((await page.request.post(`${api}/access-keys`, { headers, data: { name: 'Mine', role: 'program', program, endsAt: new Date(Date.now() + 86_400_000).toISOString() } })).status()).toBe(403)
  expect((await page.request.post(`${api}/workflows/${id}/runs`, { headers, data: { package: pkg, trigger: 'by-hand', input: { receiver: 'Kim', day: '2027-01-04', lines: [{ article: 'Lamp', count: 1 }] } } })).status()).toBe(403)

  // whoever starts it, and makes no key
  await context.clearCookies()
  const operator = await open(bench, context, path, { name: 'Olga Operator', roles: ['operator'] })
  await expect(main(operator).getByRole('button', { name: 'Try it here' })).toBeVisible()
  await expect(keyCard(operator)).toContainText('Only an administrator makes keys.')
  // a role of the package only has the pages for employees, and those have no code
  await context.clearCookies()
  const floor = await open(bench, context, path, { name: 'Flo Floor', roles: ['shop-floor'] })
  await expect(floor.getByRole('heading', { level: 1, name: 'There is no such page' })).toBeVisible()

  // of another area: nothing says that it exists
  await context.clearCookies()
  await bench.signInAs(context, 'Grace Globex', { primer: ['administrator'] })
  const strange = await context.newPage()
  await strange.goto(`${bench.address}/areas/syntax/${path}/code`)
  await expect(strange.getByText('curl')).toHaveCount(0)
  expect((await strange.request.get(`${api}/ready-code?kind=workflow&package=${pkg}&name=${id}`)).status()).toBe(404)
})

test('with the part "programs" off, nothing of it is there', async ({ context, bench }) => {
  await bench.asWritten('talk-one')
  const { page, conversation } = await talking(bench, context, 'When do you open?', { roles: ['employee', 'administrator'] })
  await expect(page.getByRole('list', { name: 'Messages' })).toContainText('We are open until six.')
  await expect(main(page).getByRole('link', { name: 'Use it from a program' })).toHaveCount(0)
  for (const path of ['agents', 'starts', 'agents/helpdesk/refunds']) {
    await page.goto(`${bench.address}/areas/talk-one/${path}`)
    await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
    await expect(main(page).getByRole('link', { name: 'Use it from a program' })).toHaveCount(0)
  }
  for (const path of ['agents/helpdesk/refunds/code', `conversations/${conversation}/code`]) {
    await page.goto(`${bench.address}/areas/talk-one/${path}`)
    await expect(title(page)).toHaveCount(0)
  }
  expect((await page.request.get(`${bench.address}/api/v1/areas/talk-one/ready-code?kind=agent&package=helpdesk&name=refunds`)).status()).toBe(404)
})

test('after another release the example is that of the new one, without a word from anybody', async ({ context, bench }) => {
  const { id, pkg, path } = await own(bench)
  const page = await open(bench, context, path, { roles: ['administrator', 'shop-floor'] })
  await expect(code(page)).toContainText('"receiver": "Example receiver"')
  await bench.tell('flows', { area: 'syntax', name: pkg, files: flow(id, 'Send a parcel', parcel('customer')) })
  await page.reload()
  await expect(code(page)).toContainText('"customer": "Example customer"')
  await expect(code(page)).not.toContainText('receiver')
  await press(page, 'Try it here')
  await expect(answer(page)).toContainText('"output":{"to":"Example customer"}')
})

test('what is chosen stands in the address: another tab, Back and a reload show the same', async ({ context, bench }) => {
  const { path } = await own(bench)
  const page = await open(bench, context, path)
  await choose(page, 'Start and be told')
  await expect(main(page)).toContainText('This area calls no address of a program yet.')
  await expect(main(page).getByRole('link', { name: 'For programs' })).toBeVisible()
  await choose(page, 'Send a file')
  await expect(main(page)).toContainText('This workflow takes no file.')
  await choose(page, 'Start and wait')
  for (const [language, words] of [['Python', 'from nexgile_runtime import Runtime'], ['TypeScript', "import { Runtime } from '@nexgile/runtime'"], ['Java', 'import com.nexgile.runtime.'], ['C#', 'using Nexgile.']] as const) {
    await choose(page, language)
    await expect(code(page, language)).toContainText(words)
    await expect(code(page, language)).not.toContainText('nxp_')
  }
  await choose(page, 'Windows (PowerShell)')
  await expect(main(page)).toContainText("$env:NEXGILE_ACCESS_KEY = '…'")
  const address = page.url()
  expect(address).toContain('way=wait&in=csharp&shell=powershell')
  await page.reload()
  await expect(code(page, 'C#')).toBeVisible()
  const second = await context.newPage()
  await second.goto(address)
  await expect(code(second, 'C#')).toHaveText(await code(page, 'C#').innerText())
  // the choices are one page, so one step back leaves it
  await main(page).getByRole('link', { name: 'Starts', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Starts' })).toBeVisible()
  await page.goBack()
  await expect(code(page, 'C#')).toBeVisible()
})

test('a strange name is shown as it was typed, and does no harm in any language', async ({ context, bench }) => {
  const name = `<b>Größe</b> 📦 مرحبا "x" ${'Donaudampfschifffahrt'.repeat(6)}`
  const { path } = await own(bench, parcel(), { name })
  const page = await open(bench, context, path)
  await expect(main(page)).toContainText(`The workflow “${inItsPlace(name)}”`)
  await fits(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await fits(page)
  await read(page)
  await press(page, 'Make it')
  await expect(main(page).getByRole('heading', { name: /^The key of “\u2068<b>Größe<\/b>/ })).toBeVisible()
  await fits(page)
})

test('a workflow without inputs has nothing to fill in', async ({ context, bench }) => {
  const { path } = await own(bench, { test: 'input: {}\nexpect: { result: begun }\n', rest: 'input: { type: object, properties: {} }\nsteps:\n  - { id: over, title: Over, kind: end, result: begun }\n' }, { name: 'Begin' })
  const page = await open(bench, context, path, { roles: ['operator'] })
  await expect(code(page)).toContainText(`-d '{"input": {}}'`)
  await expect(main(page).getByRole('button', { name: 'Use your own values' })).toHaveCount(0)
  await press(page, 'Try it here')
  await expect(answer(page)).toContainText('event: run.finished')
})

test('an agent with which nobody talks is used through a workflow in which it works', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'thesaurus', sponsor: 'Paula Sponsor' })
  const page = await open(bench, context, 'agents/bookings/refund-booker', { area: 'thesaurus' })
  await expect(main(page)).toContainText('Nobody talks with this agent. A program starts a workflow in which it works.')
  const which = main(page).getByLabel('The workflow', { exact: true })
  await expect(which).toBeVisible()
  await expect(main(page).getByRole('region', { name: 'The example', exact: true })).toBeVisible()
  await expectAccessible(page)
})

test('slow, broken and signed out: the page says it, and what was typed stays', async ({ context, bench }) => {
  const { path } = await own(bench)
  const page = await open(bench, context, path, { query: '?way=wait', roles: ['administrator', 'operator'] })
  await press(page, 'Use your own values')
  const field = main(page).getByLabel('receiver', { exact: true })
  await field.fill('Kim Example')
  const starts = /\/runs$/
  // it takes long, and somebody presses again
  let sent = 0
  await page.route(starts, async (route) => {
    sent += 1
    await new Promise((done) => setTimeout(done, 1500))
    return route.fallback()
  })
  await press(page, 'Try it here')
  await expect(answer(page)).toContainText('working…')
  await expect(main(page).getByRole('button', { name: 'Try it here' })).toBeDisabled()
  await expect(answer(page)).toContainText('event: run.finished')
  expect(sent).toBe(1)
  await page.unroute(starts)

  await page.route(starts, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-1' } } }))
  await press(page, 'Try it here')
  await expect(main(page).getByRole('alert').getByText('It was refused. The answer says why.')).toBeVisible()
  await expect(answer(page)).toContainText('"requestId":"r-1"')
  await expect(field).toHaveValue('Kim Example')
  await page.unroute(starts)

  const signIn = await signInEnds(page)
  await press(page, 'Try it here')
  const dialog = page.getByRole('dialog', { name: 'You are signed out' })
  await expect(dialog).toBeVisible()
  await signIn()
  await expect(dialog).toBeHidden({ timeout: 40_000 })
  await expect(field).toHaveValue('Kim Example')
  await press(page, 'Try it here')
  await expect(answer(page)).toContainText('"to":"Kim Example"')

  // the Runtime is away while the page opens
  await page.route(/\/ready-code\?/, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-2' } } }))
  await page.reload()
  await expect(main(page).getByRole('button', { name: 'Try again' })).toBeVisible()
  await page.unroute(/\/ready-code\?/)
  await press(page, 'Try again')
  await expect(code(page)).toBeVisible()
})

test('in German, on a phone', async ({ browser, browserName, bench }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE' })
  try {
    const { path } = await own(bench, ASKS, { name: 'Etwas zurücknehmen' })
    const page = await open(bench, context, path, { roles: ['administrator', 'shop-floor'] })
    await expect(page.getByRole('heading', { level: 1, name: 'Aus einem Programm nutzen' })).toBeVisible()
    await expect(main(page)).toContainText('Der Ablauf „Etwas zurücknehmen“ des Bereichs Syntax')
    await press(page, 'Eigene Werte verwenden')
    await fits(page)
    await press(page, 'Hier ausprobieren')
    await expect(main(page)).toContainText('Zuerst muss ein Mensch etwas tun.')
    await read(page)
    await press(page, 'Erstellen')
    await expect(main(page).getByRole('heading', { name: /^Der Schlüssel von „/ })).toBeVisible()
    await fits(page)
    await expectAccessible(page)
    // a finger hits every button
    for (const one of await main(page).getByRole('button').all()) expect((await one.boundingBox())!.height).toBeGreaterThan(THUMB)
  } finally {
    await context.close()
  }
})

test('among a thousand workflows, the page stands there within a second', { tag: '@speed' }, async ({ context, bench }) => {
  test.setTimeout(240_000)
  const files = Object.assign({}, ...Array.from({ length: 100 }, (_, at) => flow(`flow-${at}`, `Flow ${at}`, parcel()))) as Record<string, string>
  for (let at = 0; at < 10; at++) await bench.tell('flows', { area: 'thesaurus', name: `many-${at}`, files })
  const page = await open(bench, context, 'starts/many-3.flow-50', { area: 'thesaurus' })
  const took: number[] = []
  for (let at = 0; at < 20; at++) {
    await page.goto(`${bench.address}/areas/thesaurus/starts/many-3.flow-${at * 4}/code`)
    await expect(code(page)).toBeVisible()
    took.push(await page.evaluate(() => performance.now()))
  }
  const p95 = took.sort((a, b) => a - b)[18]!
  console.log(`use it from a program, among 1,000 workflows, p95: ${Math.round(p95)} ms`)
  expect(p95).toBeLessThan(1000)
  // two packages have this name, so the example says which one it means
  await expect(code(page)).toContainText('"package": "many-3"')
})
