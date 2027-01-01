/** The page "For programs" (OPN-2): how other programs follow runs, which addresses are called, and what was sent there. */
import type { Locator, Page } from '@playwright/test'
import { INSTALL_LINES, LIBRARY_REGISTRIES, memoryExample, PROGRAM_LIBRARIES, PROGRAM_LIBRARIES_FILES, PROGRAM_LIBRARY_NAMES, programExample } from '@nexgile/agent-spec/program-libraries'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, type Bench, expect, test } from './support/bench.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { fits } from './support/fits.ts'
import { seen } from './support/opens-in.ts'
import { saidIn } from './support/said.ts'

const main = (page: Page): Locator => page.getByRole('main')
const dialog = (page: Page): Locator => page.getByRole('dialog')
const card = (page: Page): Locator => main(page).getByRole('region', { name: 'Webhooks of the area', exact: true })
const row = (page: Page, text: string): Locator => main(page).getByRole('listitem').filter({ hasText: text })
const press = (page: Page, name: string): Promise<void> => main(page).getByRole('button', { name, exact: true }).click()
/** No other test has added an address at this host. */
const host = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}.acme.test`
const open = (page: Page, bench: Bench, area: string, rest = ''): Promise<unknown> => page.goto(`${bench.address}/areas/${area}/programs${rest}`)
/** A person reads a page before they press something there (`use-send.ts`). */
const read = (page: Page): Promise<void> => page.waitForTimeout(750)

test('from the first address to a signed call that arrives, is looked up and sent once more, with the keyboard alone', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { buoy: ['administrator'] })
  const erp = host('erp')
  await page.goto(`${bench.address}/areas/buoy/overview`)
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'For programs' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'For programs' })).toBeFocused()
  await expect(card(page)).toContainText('No program is called yet. Add the address of the first one: it hears when a run is over, fails or waits.')
  await expect(card(page).getByRole('button', { name: 'Send a test' })).toHaveCount(0)
  await expectAccessible(page)

  await main(page).getByRole('button', { name: 'Add an address' }).press('Enter')
  await expect(dialog(page).getByLabel('Address')).toBeFocused()
  await expect(dialog(page).getByRole('checkbox', { name: /^run\.done/ })).toBeChecked()
  await expect(dialog(page).getByRole('checkbox', { name: /^run\.waits/ })).not.toBeChecked()
  await expect(dialog(page).getByRole('checkbox', { name: /^Also the key of the case/ })).not.toBeChecked()
  await expectAccessible(page)
  await page.keyboard.type(`HTTPS://${erp.toUpperCase()}/agents`)
  await dialog(page).getByLabel('Reason, for the record').press('Enter')
  await dialog(page).getByLabel('Reason, for the record').fill('The ERP books what is paid back.')
  await dialog(page).getByRole('button', { name: 'Add it' }).press('Enter')

  // the secret, this one time
  await expect(main(page).getByRole('heading', { name: /^The secret for / })).toBeFocused()
  const secret = main(page).getByText(/^whsec_[A-Za-z0-9+/=]{40,}$/)
  await expect(secret).toBeVisible()
  const written = await secret.innerText()
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'I have kept the secret' }).press('Enter')
  await expect(secret).toHaveCount(0)
  expect(await page.content()).not.toContain(written)
  const mine = row(page, erp)
  await expect(mine).toContainText('run.done, run.failed')
  await expect(mine).toContainText('Not called yet')

  await main(page).getByRole('button', { name: 'Send a test' }).press('Enter')
  await dialog(page).getByRole('button', { name: 'Send it' }).press('Enter')
  await expect(saidIn(main(page))).toContainText(new RegExp(`${erp}/agents has taken the test: 200, \\d+ ms`))
  await expect(main(page).getByRole('button', { name: 'Send a test' })).toBeFocused()
  await expect(mine).toContainText(/200, \d+ ms/)
  expect((await bench.tell('programGot', { host: erp })).got).toMatchObject([{ type: 'test' }])

  // a run that is over
  const { run } = await bench.tell('hookCalls', { area: 'buoy', webhook: /[^/]+$/.exec((await mine.getByRole('link').getAttribute('href'))!)![0], count: 0 })
  await expect.poll(async () => (await bench.tell('programGot', { host: erp })).got.map(({ type }: { type: string }) => type)).toEqual(['test', 'run.done'])
  await main(page).getByRole('link', { name: 'What was sent' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'What was sent' })).toBeFocused()
  const call = row(page, 'run.done, event')
  await expect(call).toContainText('Arrived')
  await expect(call.getByRole('link', { name: /^The run of run\.done, event/ })).toHaveAttribute('href', new RegExp(`/areas/buoy/runs/${run}$`))
  await expect(main(page).getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Test', exact: true }) }).getByRole('button')).toHaveCount(0)
  await expectAccessible(page)
  await read(page)
  await call.getByRole('button').press('Enter')
  await expect(call).toContainText('It is on its way again.')
  const got = async (): Promise<string[]> => (await bench.tell('programGot', { host: erp })).got.filter(({ type }: { type: string }) => type === 'run.done').map(({ id }: { id: string }) => id)
  await expect.poll(got).toHaveLength(2)
  // the same number, so that a program which has it already knows it again
  expect(new Set(await got()).size).toBe(1)
})

test('each way of looking at an address, and what an administrator does with it', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { beacon: ['administrator'] })
  const flows = host('flows')
  const { id } = await bench.tell('hook', { area: 'beacon', address: `https://${flows}/hook`, workflows: ['refunds.refund'] })
  await open(page, bench, 'beacon')
  await row(page, flows).getByRole('link').click()
  await expect(page.getByRole('heading', { level: 1, name: `${flows}/hook` })).toBeFocused()
  for (const text of ['run.done, run.failed', 'refunds.refund', 'Nothing of the case', 'Encrypted in the Runtime', 'Adam Admin']) await expect(main(page)).toContainText(text)
  await expectAccessible(page)

  await press(page, 'Change')
  // the workflow of a release that is not there any more stays in the list, or a change would take it away silently
  await expect(dialog(page).getByRole('checkbox', { name: 'refunds.refund' })).toBeChecked()
  await dialog(page).getByRole('checkbox', { name: 'refunds.refund' }).uncheck()
  await dialog(page).getByLabel('Reason, for the record').fill('More')
  await dialog(page).getByRole('button', { name: 'Change it' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Choose at least one workflow')
  await dialog(page).getByRole('radio', { name: 'All of the area' }).check()
  for (const name of [/^run\.done/, /^run\.failed/]) await dialog(page).getByRole('checkbox', { name }).uncheck()
  await dialog(page).getByRole('button', { name: 'Change it' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Choose at least one event')
  await dialog(page).getByRole('checkbox', { name: /^approval\.decided/ }).check()
  await dialog(page).getByRole('checkbox', { name: /^Also the key of the case/ }).check()
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Change it' }).click()
  await expect(dialog(page)).toHaveCount(0)
  for (const text of ['approval.decided', 'All of the area', 'Also the key of the case and what the run brought out']) await expect(main(page)).toContainText(text)

  await press(page, 'New secret')
  await dialog(page).getByLabel('Reason, for the record').fill('Somebody has left')
  await dialog(page).getByRole('button', { name: 'Give it a new one' }).click()
  await expect(main(page).getByText(/^whsec_/)).toBeVisible()
  await press(page, 'I have kept the secret')
  await expect(main(page)).toContainText(/New since .+ Until .+ each call is signed with the old one too\./)

  await press(page, 'Switch off')
  await dialog(page).getByLabel('Reason, for the record').fill('The ERP moves')
  await dialog(page).getByRole('button', { name: 'Switch it off' }).click()
  await expect(main(page)).toContainText('Off since')
  await expect(main(page).getByRole('button', { name: 'Switch on' })).toBeFocused()
  await press(page, 'Switch on')
  await dialog(page).getByLabel('Reason, for the record').fill('It has moved')
  await dialog(page).getByRole('button', { name: 'Switch it on' }).click()
  await expect(main(page)).not.toContainText('Off since')

  await press(page, 'Remove')
  await dialog(page).getByLabel('Reason, for the record').fill('Not needed')
  await dialog(page).getByRole('button', { name: 'Remove it' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'For programs' })).toBeVisible()
  await expect(row(page, flows)).toHaveCount(0)
  await open(page, bench, 'beacon', `/${id}`)
  await expect(main(page)).toContainText('This address is not here any more. Somebody has removed it.')
})

test('an address that no program can have is refused in words, and what was written stays', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { foghorn: ['administrator'] })
  const there = host('there')
  await bench.tell('hook', { area: 'foghorn', address: `https://${there}/` })
  await open(page, bench, 'foghorn')
  await press(page, 'Add an address')
  await dialog(page).getByLabel('Reason, for the record').fill('Try')
  const refused: Array<[string, RegExp]> = [
    ['', /^Write the whole address of the program/],
    [`http://${there}/`, /^Write the whole address of the program/],
    [`https://user:word@${there}/`, /^Write the whole address of the program/],
    [`https://${there}/?key=1`, /^Write the whole address of the program/],
    ['https://169.254.169.254/latest', /^This address belongs to the machine itself or to the services of a cloud/],
    ['https://0.0.0.0/', /^This address belongs to the machine itself or to the services of a cloud/],
    ['https://127.0.0.1/', /^This host stands inside your network/],
    ['https://10.0.0.7/hook', /^This host stands inside your network/],
    [`https://${there.toUpperCase()}`, /^It is in the list already/],
  ]
  for (const [address, words] of refused) {
    await dialog(page).getByLabel('Address').fill(address)
    await dialog(page).getByRole('button', { name: 'Add it' }).click()
    await expect(dialog(page).getByRole('alert').getByText(words)).toBeVisible()
    await expect(dialog(page).getByLabel('Address')).toHaveValue(address)
    await expect(dialog(page).getByLabel('Reason, for the record')).toHaveValue('Try')
  }
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await press(page, 'Allow a host')
  await expect(dialog(page).getByLabel('Host', { exact: true })).toBeFocused()
  await dialog(page).getByLabel('Reason, for the record').fill('Try')
  for (const name of ['', `https://${there}/`, '*.acme.test']) {
    await dialog(page).getByLabel('Host', { exact: true }).fill(name)
    await dialog(page).getByRole('button', { name: 'Allow it' }).click()
    await expect(dialog(page).getByRole('alert').getByText(/^Write the name of a host/)).toBeVisible()
  }
})

test('a program that fails, that is gone, and that is off: the page says what happened, and when it goes on', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Otto Operator', { foghorn: ['operator'] })
  const [bad, gone] = [host('bad'), host('gone')]
  await bench.tell('programSays', { host: bad, status: 500 })
  const failing = await bench.tell('hook', { area: 'foghorn', address: `https://${bad}/hook`, events: ['run.waits'] })
  await bench.tell('hookCalls', { area: 'foghorn', webhook: failing.id, count: 0 })
  await open(page, bench, 'foghorn')
  await expect(async () => {
    await page.reload()
    await expect(row(page, bad)).toContainText(/500, again in \d+ (seconds?|minutes?)/, { timeout: 500 })
  }).toPass()
  await open(page, bench, 'foghorn', `/calls?webhook=${failing.id}&state=waits`)
  await expect(row(page, 'run.waits, event')).toContainText(/Waits\s*500, again in/)
  await expectAccessible(page)

  await bench.tell('programSays', { host: gone, status: 410 })
  const { id } = await bench.tell('hook', { area: 'foghorn', address: `https://${gone}/hook` })
  await bench.tell('hookCalls', { area: 'foghorn', webhook: id, count: 0 })
  await open(page, bench, 'foghorn')
  await expect(async () => {
    await page.reload()
    await expect(row(page, gone)).toContainText('Off: it answered 410, nobody is there any more', { timeout: 500 })
  }).toPass()
  await page.goto(`${bench.address}/areas/foghorn/problems`)
  await expect(main(page)).toContainText(`${gone}/hook`)

  // a test says what came back, and what is off gets one too: that is how somebody finds out whether it works again
  await open(page, bench, 'foghorn', `/${failing.id}`)
  await press(page, 'Send a test')
  await dialog(page).getByRole('button', { name: 'Send it' }).click()
  await expect(saidIn(main(page))).toContainText(`${bad}/hook has not taken the test: 500`)
})

test('who may do what: an administrator changes, an operator tests and sends again, an auditor reads, an approver sees nothing', async ({ page, context, bench }) => {
  const { id } = await bench.tell('hook', { area: 'foghorn', address: `https://${host('roles')}/hook` })
  await bench.tell('hookCalls', { area: 'foghorn', webhook: id })
  const buttons = async (rest: string): Promise<string[]> => {
    await open(page, bench, 'foghorn', rest)
    await expect(main(page).getByRole('list').or(main(page).getByRole('definition')).first()).toBeVisible()
    return [...new Set(await main(page).getByRole('button').allInnerTexts())]
  }
  const seen: Record<string, string[][]> = {}
  for (const role of ['operator', 'auditor']) {
    await bench.signInAs(context, 'Rita', { foghorn: [role] })
    seen[role] = [await buttons(''), await buttons(`/${id}`), await buttons(`/calls?webhook=${id}`)]
  }
  // to copy an example changes nothing, so whoever sees the page may do it
  const copies = ['Copy the example', ...(ALL_ON ? ['Copy this example'] : [])]
  expect(seen).toEqual({ operator: [[...copies, 'Send a test'], ['Send a test'], ['Find', 'Send again']], auditor: [copies, [], ['Find']] })
  await bench.signInAs(context, 'Paul', { foghorn: ['approver'] })
  await open(page, bench, 'foghorn')
  await expect(page.getByRole('navigation', { name: 'Pages' })).not.toContainText('For programs')
  await expect(main(page).getByRole('region')).toHaveCount(0)
  for (const path of ['webhooks', 'webhook-calls']) expect((await page.request.get(`${bench.address}/api/v1/areas/foghorn/${path}`)).status()).toBe(403)
})

test('two administrators: whoever comes second overwrites nothing', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { beacon: ['administrator'] })
  const { id } = await bench.tell('hook', { area: 'beacon', address: `https://${host('two')}/hook` })
  const other = await context.newPage()
  for (const one of [page, other]) {
    await open(one, bench, 'beacon', `/${id}`)
    await press(one, 'Change')
    await dialog(one).getByLabel('Reason, for the record').fill('More')
  }
  await dialog(page).getByRole('checkbox', { name: /^run\.waits/ }).check()
  await dialog(page).getByRole('button', { name: 'Change it' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await dialog(other).getByRole('checkbox', { name: /^run\.failed/ }).uncheck()
  await dialog(other).getByRole('button', { name: 'Change it' }).click()
  await expect(dialog(other).getByRole('alert')).toContainText('Somebody else has just changed it. Nothing of yours was written.')
  await dialog(other).getByRole('button', { name: 'Go back' }).click()
  await expect(main(other)).toContainText('run.done, run.failed, run.waits')
  // and what the first one has removed is not there for the second one either
  for (const one of [page, other]) {
    await press(one, 'Remove')
    await dialog(one).getByLabel('Reason, for the record').fill('Not needed')
  }
  for (const one of [page, other]) {
    await dialog(one).getByRole('button', { name: 'Remove it' }).click()
    await expect(one.getByRole('heading', { level: 1, name: 'For programs' })).toBeVisible()
  }
})

test('while answers take long each page says that it loads, after an error it can be asked again, and without a line it goes on by itself', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Olga Operator', { beacon: ['operator'] })
  const address = `${host('slow')}/hook`
  const { id } = await bench.tell('hook', { area: 'beacon', address: `https://${address}` })
  await bench.tell('hookCalls', { area: 'beacon', webhook: id })
  const [asked, everything, isAsked] = ['**/api/v1/areas/beacon/webhook*', /\/api\/v1\/areas\/beacon\//, { times: 1 }] as const
  for (const [rest, shows] of [['', row(page, address)], [`/${id}`, page.getByRole('heading', { level: 1, name: address })], ['/calls', row(page, address).first()]] as const) {
    await page.route(asked, async (route) => {
      await new Promise((done) => setTimeout(done, 1500))
      await route.continue()
    }, isAsked)
    await open(page, bench, 'beacon', rest)
    await expect(main(page).getByText('Loading').first()).toBeVisible()
    await expect(shows).toBeVisible()
    await page.route(asked, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r-7' } } }))
    await page.reload()
    await expect(main(page).getByRole('alert')).toContainText('r-7')
    await expectAccessible(page)
    await page.unroute(asked)
    await main(page).getByRole('button', { name: 'Try again' }).click()
    await expect(shows).toBeVisible()
    await expect(main(page).getByRole('alert')).toHaveCount(0)
    // without a line the Console says so above every page, and goes on by itself
    await page.route(everything, (route) => route.abort())
    await page.reload()
    await expect(page.getByRole('status').filter({ hasText: 'The Runtime has not answered since' })).toBeVisible()
    await page.unroute(everything)
    await expect(shows).toBeVisible({ timeout: 40_000 })
  }
})

for (const { locale, colorScheme } of [{ locale: 'en-GB', colorScheme: 'dark' }, { locale: 'de-DE', colorScheme: 'light' }] as const)
  test.describe(`${locale}, ${colorScheme}`, () => {
    test.use({ locale, colorScheme })
    test('the three pages fit each screen, also with the longest names', async ({ page, context, bench }) => {
      await bench.signInAs(context, 'Adam Admin', { beacon: ['administrator'] })
      const { id } = await bench.tell('hook', { area: 'beacon', address: `https://${host('a'.repeat(50))}/${'x'.repeat(300)}`, workflows: ['refunds.refund', `${'long-'.repeat(20)}name.${'flow-'.repeat(15)}end`] })
      await bench.tell('hook', { area: 'beacon', address: host('b'.repeat(50)), host: true })
      await bench.tell('hookCalls', { area: 'beacon', webhook: id, count: 2 })
      await bench.tell('hookCalls', { area: 'beacon', webhook: id, more: { state: 'given_up', status: null, code: 'certificate', tries: 14 } })
      for (const rest of ['', `/${id}`, `/calls?webhook=${id}`])
        for (const width of [1440, 1280, 390, 320]) {
          await page.setViewportSize({ width, height: 800 })
          await open(page, bench, 'beacon', rest)
          await expect(main(page).getByText('x'.repeat(300)).filter({ visible: true }).first()).toBeVisible()
          await fits(page)
          await expectAccessible(page)
        }
      await page.setViewportSize({ width: 320, height: 640 })
      await open(page, bench, 'beacon')
      await main(page).getByRole('button', { name: locale === 'de-DE' ? 'Adresse hinzufügen' : 'Add an address' }).click()
      await expect(dialog(page)).toBeVisible()
      await fits(page)
      await expectAccessible(page)
    })
  })

test('a hundred addresses and a thousand calls: each page is there in less than a second, and one of them is found', { tag: '@speed' }, async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { lantern: ['administrator'] })
  const ids: string[] = []
  for (let n = 0; n < 100; n++) ids.push((await bench.tell('hook', { area: 'lantern', address: `https://p${n}.acme.test/hook`, events: n === 42 ? ['run.waits'] : ['run.failed'] })).id)
  const { run } = await bench.tell('hookCalls', { area: 'lantern', webhook: ids[7], count: 1000 })
  const time = async (rest: string, count: number): Promise<number> => {
    const took: number[] = []
    for (let n = 0; n < 10; n++) {
      const began = Date.now()
      await open(page, bench, 'lantern', rest)
      await seen(main(page).getByRole('listitem').nth(count - 1))
      took.push(Date.now() - began)
      await expect(main(page).getByRole('listitem')).toHaveCount(count)
    }
    return took.toSorted((a, b) => a - b)[9]!
  }
  const [hooks, calls] = [await time('', 100), await time('/calls', 50)]
  console.log(`[OPN-2] the slowest of 10: 100 addresses ${hooks} ms, 1,000 calls ${calls} ms`)
  expect(Math.max(hooks, calls)).toBeLessThan(1000)

  // the pages of the list, there and back
  await main(page).getByRole('button', { name: 'Older ones' }).click()
  // the call of the run itself is the newest one
  await expect(main(page).getByRole('listitem').first()).toContainText('run.done, event 50')
  await main(page).getByRole('button', { name: 'The newest ones' }).click()
  await expect(main(page).getByRole('listitem').nth(1)).toContainText('run.done, event 1')
  await main(page).getByLabel('Id of a run').fill(` ${run} `)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`run=${run}`))
  await expect(main(page).getByRole('listitem')).toHaveCount(50)
  await main(page).getByLabel('How it stands').selectOption('Given up')
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(main(page)).toContainText('No call fits.')

  await open(page, bench, 'lantern')
  await main(page).getByLabel('Address, event or workflow').fill('RUN.WAITS')
  await page.keyboard.press('Enter')
  await expect(main(page).getByRole('listitem')).toHaveCount(1)
  await expect(main(page).getByRole('listitem')).toContainText('p42.acme.test')
  await main(page).getByLabel('Address, event or workflow').fill('nobody')
  await page.keyboard.press('Enter')
  await expect(card(page)).toContainText('No address fits.')
})

test('the libraries for programs: a run in each language with the names of this area, to copy, and what such a program needs', async ({ page, context, bench }) => {
  await allowClipboard(context)
  await bench.signInAs(context, 'Adam Admin', { buoy: ['administrator'] })
  await open(page, bench, 'buoy')
  const libraries = main(page).getByRole('region', { name: 'Get the library', exact: true })
  // no registry has one yet, so the page names none: whoever took the name before us would get those who trust the page
  await expect(libraries).toContainText('It is on no public registry yet. Take it as a file.')
  await expect(libraries.getByRole('link', { name: 'Take it as a file' })).toHaveAttribute('href', PROGRAM_LIBRARIES_FILES)
  await expect(libraries).not.toContainText(/pip install|npm install|dotnet add|com\.nexgile:/)
  await expect(main(page).getByRole('region', { name: 'Which library for which Runtime' })).toHaveCount(0)
  await expect(libraries).toContainText('Tries again by itself with the same key, so nothing starts twice.')
  await expect(libraries.getByRole('radio', { name: 'Python', exact: true })).toBeChecked()
  // the address that the program needs is the one of this Runtime
  await expect(libraries.getByRole('definition').first()).toHaveText(new URL(bench.address).href.replace(/\/$/, ''))
  for (const library of PROGRAM_LIBRARIES) {
    const name = PROGRAM_LIBRARY_NAMES[library]
    const way = libraries.getByRole('radio', { name, exact: true })
    if (library !== 'python') await page.keyboard.press('ArrowRight')
    else await way.focus()
    await expect(way).toBeFocused()
    await expect(way).toBeChecked()
    const shown = libraries.getByRole('group', { name: `The example for ${name}`, exact: true })
    expect(await shown.evaluate((element) => element.textContent)).toBe(programExample(library, 'buoy').trimEnd())
    await expect(shown).toContainText('"letter-104"'.replaceAll('"', library === 'typescript' ? "'" : '"'))
    await libraries.getByRole('button', { name: 'Copy the example' }).press('Enter')
    await expect(saidIn(libraries)).toHaveText('The example is in the clipboard.')
    expect(await pasted(page)).toBe(programExample(library, 'buoy').trimEnd())
    await way.focus()
  }
  expect(new URL(page.url()).search).toBe('?library=csharp')
  await page.reload()
  await expect(libraries.getByRole('radio', { name: 'C#', exact: true })).toBeChecked()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await libraries.getByRole('link', { name: 'People and keys' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeFocused()

  // whoever may not see the keys reads where they are, and gets no link that leads nowhere
  await bench.signInAs(context, 'Otto Operator', { buoy: ['operator'] })
  await open(page, bench, 'buoy', '?library=nothing')
  await expect(libraries.getByRole('radio', { name: 'Python', exact: true })).toBeChecked()
  await expect(libraries).toContainText('An access key of this area, which an administrator makes under People and keys')
})

test.describe('with libraries at the public registries', () => {
  const RELEASES = [{ version: '1.7.2' }, { version: '1.7.0' }, { version: '1.6.1', wrong: 'It loses the key when it tries again.' }]
  const libraries = (page: Page): Locator => main(page).getByRole('region', { name: 'Get the library', exact: true })
  const versions = (page: Page): Locator => main(page).getByRole('region', { name: 'Which library for which Runtime', exact: true })
  test.afterEach(({ bench }) => bench.tell('release'))

  test('the one line for each language, which version goes with this Runtime, and the way with a file', async ({ page, context, bench }) => {
    await allowClipboard(context)
    // the libraries of its own release came out with it, and the list with which it was built could not know
    await bench.tell('release', { version: '1.8.0', releases: RELEASES })
    await bench.signInAs(context, 'Adam Admin', { buoy: ['administrator'] })
    await open(page, bench, 'buoy')
    await expect(libraries(page)).toContainText('1.8.0 fits this Runtime 1.8')
    for (const library of PROGRAM_LIBRARIES) {
      const name = PROGRAM_LIBRARY_NAMES[library]
      await libraries(page).getByRole('radio', { name, exact: true }).press('Space')
      const line = INSTALL_LINES[library]('1.8.0')
      await expect(libraries(page).getByRole('group', { name: `The line for ${name}`, exact: true })).toHaveText(line)
      await expect(libraries(page)).toContainText(`From ${LIBRARY_REGISTRIES[library]}, built from our sources with a proof`)
      await libraries(page).getByRole('button', { name: 'Copy', exact: true }).press('Enter')
      await expect(saidIn(libraries(page)).first()).toHaveText('The line is in the clipboard.')
      expect(await pasted(page)).toBe(line)
      // the other three stand below
      const others = libraries(page).getByRole('table', { name: 'The other languages' })
      await expect(others.getByRole('rowheader')).toHaveText(PROGRAM_LIBRARIES.filter((one) => one !== library).map((one) => PROGRAM_LIBRARY_NAMES[one]))
      for (const one of PROGRAM_LIBRARIES.filter((other) => other !== library)) await expect(others.getByRole('row').filter({ hasText: INSTALL_LINES[one]('1.8.0') })).toContainText(LIBRARY_REGISTRIES[one])
    }
    await expect(libraries(page)).toContainText('No internet here? Take it as a file, as before.')
    await expect(libraries(page).getByRole('link', { name: 'Take it as a file' })).toHaveAttribute('href', PROGRAM_LIBRARIES_FILES)

    const rows = versions(page).getByRole('row')
    await expect(rows).toHaveCount(4)
    await expect(rows.nth(1).locator('th, td')).toHaveText([/^1\.8$/, /1\.7 to 1\.9$/, /^newest$/])
    await expect(rows.nth(2).locator('th, td')).toHaveText([/^1\.7$/, /1\.6 to 1\.8$/, /^supported$/])
    await expect(rows.nth(3).locator('th, td')).toHaveText([/^1\.6\.1$/, '', /^marked as wrongIt loses the key when it tries again\.$/])
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectAccessible(page)
    }
    for (const width of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await fits(page)
    }
  })

  test('a build of a developer gets the newest, and a Runtime that is too old for all of them the way with a file', async ({ page, context, bench }) => {
    await bench.signInAs(context, 'Adam Admin', { buoy: ['administrator'] })
    await bench.tell('release', { version: '0.0.0', releases: RELEASES })
    await open(page, bench, 'buoy')
    await expect(libraries(page)).toContainText('1.7.2 is the newest')
    await expect(libraries(page)).toContainText('pip install nexgile-runtime==1.7.2')

    await bench.tell('release', { version: '1.4.0', releases: RELEASES })
    await page.reload()
    await expect(libraries(page)).toContainText('None on the public registries goes with this Runtime 1.4. Take it as a file.')
    await expect(libraries(page)).not.toContainText('pip install')
    await expect(versions(page).getByRole('row')).toHaveCount(3)
  })

  test('in German', async ({ page, context, bench }) => {
    await bench.tell('release', { version: '1.8.0', releases: RELEASES })
    await bench.signInAs(context, 'Adam Admin', { buoy: ['administrator'] })
    await open(page, bench, 'buoy')
    await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
    const card = main(page).getByRole('region', { name: 'Die Bibliothek holen', exact: true })
    await expect(card).toContainText('1.8.0 passt zu dieser Runtime 1.8')
    await expect(card).toContainText('Kein Internet hier? Nehmen Sie sie als Datei, wie bisher.')
    await expect(main(page).getByRole('region', { name: 'Welche Bibliothek für welche Runtime', exact: true }).getByRole('row').nth(3)).toContainText('als falsch markiert')
  })
})

test('the page waits for the libraries too, and is there without them when the Runtime cannot say it', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Olga Operator', { buoy: ['operator'] })
  await page.route('**/api/v1/areas/buoy/libraries', async (route) => {
    await new Promise((done) => setTimeout(done, 1500))
    await route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r-8' } } })
  })
  await open(page, bench, 'buoy')
  await expect(main(page).getByText('Loading').first()).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  await expect(card(page)).toBeVisible()
  const libraries = main(page).getByRole('region', { name: 'Get the library', exact: true })
  await expect(libraries.getByRole('group', { name: 'The example for Python', exact: true })).toBeVisible()
  await expect(libraries).not.toContainText('public registry')
})

test('a browser that does not copy: the example is marked, for the keys of the person', async ({ page, context, bench }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) }, configurable: true }))
  await bench.signInAs(context, 'Adam Admin', { buoy: ['administrator'] })
  await open(page, bench, 'buoy', '?library=java')
  await press(page, 'Copy the example')
  await expect(main(page).getByText('The browser did not copy it. The example is marked: copy it by hand.')).toBeVisible()
  expect((await page.evaluate(() => getSelection()!.toString())).trim()).toBe(programExample('java', 'buoy').trimEnd())
})

test('how a program tells agents what it knows, in each language, where the area remembers something', async ({ page, context, bench }) => {
  await bench.asWritten('buoy')
  await allowClipboard(context)
  await bench.signInAs(context, 'Adam Admin', { switchboard: ['administrator'], buoy: ['administrator'] })
  await open(page, bench, 'switchboard')
  const libraries = main(page).getByRole('region', { name: 'Get the library', exact: true })
  const memory = libraries.getByRole('region', { name: 'Tell agents what your program knows', exact: true })
  for (const library of PROGRAM_LIBRARIES) {
    const name = PROGRAM_LIBRARY_NAMES[library]
    await libraries.getByRole('radio', { name, exact: true }).press('Space')
    const shown = memory.getByRole('group', { name: `The example for the memory for ${name}`, exact: true })
    expect(await shown.evaluate((element) => element.textContent)).toBe(memoryExample(library, 'switchboard').trimEnd())
    await memory.getByRole('button', { name: 'Copy this example', exact: true }).press('Enter')
    await expect(saidIn(memory)).toHaveText('The example is in the clipboard.')
    expect(await pasted(page)).toBe(memoryExample(library, 'switchboard').trimEnd())
  }
  await expect(memory).toContainText('It needs an access key of its own, of the kind “Program for the memory”. An administrator makes it under People and keys')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await memory.getByRole('link', { name: 'People and keys' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeFocused()

  await open(page, bench, 'buoy')
  await expect(libraries).toBeVisible()
  await expect(memory).toHaveCount(0)
})
