/** The page "gRPC" (BLD-11): the file for programs, how the interface stands in the settings, and how it stands beside REST. */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { fits } from './support/fits.ts'

const main = (page: Page): Locator => page.getByRole('main')
const card = (page: Page, name: string): Locator => main(page).getByRole('region', { name, exact: true })
const row = (page: Page, name: string): Locator => card(page, 'REST and gRPC beside each other').getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) })
const open = (page: Page, bench: Bench, area: string, rest = ''): Promise<unknown> => page.goto(`${bench.address}/areas/${area}/programs/grpc${rest}`)
/** The answer of the Runtime, with something else in it. */
const answers = async (page: Page, change: (look: any) => void): Promise<void> => {
  await page.route(/\/api\/v1\/areas\/buoy\/grpc$/, async (route) => {
    const response = await route.fetch()
    const look = await response.json()
    change(look)
    await route.fulfill({ response, json: look })
  })
}

test('from the page of the programs to the file, an example and the settings, with the keyboard alone', async ({ page, context, bench }) => {
  await allowClipboard(context)
  await bench.signInAs(context, 'Adam Admin', { buoy: ['administrator'] })
  await page.goto(`${bench.address}/areas/buoy/programs`)
  await expect(card(page, 'gRPC')).toContainText(/On, port \d+/)
  await expectAccessible(page)
  await card(page, 'gRPC').getByRole('link', { name: 'gRPC' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'gRPC' })).toBeFocused()
  await expect(main(page)).toContainText('The same as the REST interface, for programs that want it: same rights, limits, rules and record.')
  await expect(page).toHaveTitle('gRPC · Nexgile Console')

  const services = main(page).getByRole('group', { name: 'The services and their calls' })
  for (const line of ['service Runs {', 'rpc Start(StartRequest) returns (Started);', 'rpc Follow(FollowRequest) returns (stream Event);', 'rpc GiveFile(stream FilePart) returns (File);', 'service Decisions {', 'service Conversations {', 'service Knowledge {']) {
    await expect(services).toContainText(line)
  }
  const [saved] = await Promise.all([page.waitForEvent('download'), main(page).getByRole('link', { name: 'Save the file' }).press('Enter')])
  expect(saved.suggestedFilename()).toBe('runtime.proto')
  expect(await readFile(await saved.path(), 'utf8')).toBe(await readFile(resolve(import.meta.dirname, '../../../sdks/proto/nexgile/runtime/v1/runtime.proto'), 'utf8'))

  await expect(main(page).getByRole('group', { name: 'Start a run in Go' })).toContainText('Area: "buoy", Workflow: "refund",')
  await main(page).getByRole('radio', { name: 'Go', exact: true }).press('ArrowRight')
  await expect(page).toHaveURL(/language=java$/)
  await expect(main(page).getByRole('heading', { name: 'In Java' })).toBeVisible()
  await main(page).getByRole('button', { name: 'Copy the example' }).press('Enter')
  expect(await pasted(page)).toContain('.setArea("buoy").setWorkflow("refund")')

  const settings = card(page, 'Settings')
  await expect(settings).toContainText(/own certificate, until /)
  await expect(settings).not.toContainText('it ends soon')
  await expect(settings).toContainText('Every program shows one that your authority has signed, before a call is read.')
  await expect(settings.getByRole('listitem')).toHaveText(['"spiffe://acme.test/erp" is joined to the access key "erp" no such key holds here', '"letters.acme.test" is joined to the access key "letters" no such key holds here'])
  await expect(settings).toContainText(/ReflectionOff/)
  await expect(settings).toContainText(/Health for KubernetesOn, port \d+/)
  await expectAccessible(page)

  // somebody makes the access key that the settings name
  await bench.tell('caller', { area: 'buoy', name: 'erp' })
  await page.reload()
  await expect(settings.getByRole('listitem')).toHaveText(['"spiffe://acme.test/erp" is joined to the access key "erp"', '"letters.acme.test" is joined to the access key "letters" no such key holds here'])

  await expect(row(page, 'Start a run')).toContainText(/REST: (\d+) fields.*gRPC: \1 fields.*the same/)
  await expect(row(page, 'Limit reached')).toContainText(/429.*RESOURCE_EXHAUSTED.*same code and time/)
  await expect(row(page, 'No right')).toContainText(/403.*PERMISSION_DENIED.*the same/)
  await main(page).getByText('All 24 calls, each with the request that it is in REST').press('Enter')
  const talk = card(page, 'REST and gRPC beside each other').getByRole('listitem').filter({ hasText: 'Conversations.Talk' })
  await expect(talk).toContainText('POST /api/v1/areas/{area}/conversations/{conversation}/messages')
  await expect(talk).toContainText('Only in gRPC: package, agent, stop_with_call')
  await expect(card(page, 'REST and gRPC beside each other')).not.toContainText('Only in REST')
  await expectAccessible(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/grpc-open.png`, fullPage: true })
  await main(page).getByRole('link', { name: 'Back to "For programs"' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'For programs' })).toBeFocused()
})

test('a program of another area is not named, and whoever only works here is not shown the page', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Olga Operator', { beacon: ['operator'], buoy: ['starter'] })
  await open(page, bench, 'beacon')
  await expect(card(page, 'Settings')).toContainText('Every program shows one')
  await expect(card(page, 'Settings').getByRole('listitem')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('letters.acme.test')
  const answer = await page.request.get(`${bench.address}/api/v1/areas/buoy/grpc`)
  expect(answer.status()).toBe(403)
  expect(await answer.text()).not.toContain('acme.test')
  await open(page, bench, 'buoy')
  await expect(page.getByRole('heading', { name: 'gRPC' })).toHaveCount(0)
})

test('without the setting the page of the programs says that the interface is off, and who turns it on', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { buoy: ['administrator'] })
  await answers(page, (look) => (look.on = null))
  await page.goto(`${bench.address}/areas/buoy/programs`)
  await expect(main(page).getByRole('heading', { name: 'Webhooks of the area' })).toBeVisible()
  await expect(card(page, 'gRPC')).toContainText('Off')
  await expect(card(page, 'gRPC')).toContainText('No port is open. Whoever runs this program turns it on')
  await main(page).getByRole('link', { name: 'gRPC', exact: true }).click()
  await expect(main(page).getByRole('heading', { name: 'gRPC', level: 1 })).toBeVisible()
  await expect(main(page).getByText('Off', { exact: true })).toBeVisible()
  await expect(card(page, 'Settings')).toContainText('No port is open. Whoever runs this program turns it on')
  await expect(main(page).getByRole('link', { name: 'Save the file' })).toBeVisible()
  await expectAccessible(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/grpc-off.png`, fullPage: true })
})

test('the page says what needs a hand: a certificate that ends, tokens without certificates, fields that differ', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { buoy: ['administrator'] })
  const day = 24 * 3_600_000
  let until = Date.now() + 29 * day
  await answers(page, (look) => {
    look.on = { ...look.on, certificate: { until: new Date(until).toISOString() }, asksCertificates: false, reflection: true, health: null, programs: [{ shows: 'token', name: 'erp-\u202eprogram', key: 'erp', holds: true }] }
    look.calls = look.calls.map((call: any) => (call.name === 'Start' ? { ...call, grpc: 9, missing: ['trial'] } : call))
  })
  await open(page, bench, 'buoy')
  const settings = card(page, 'Settings')
  await expect(settings).toContainText('it ends soon')
  await expect(settings).toContainText('None are asked for. A program comes with an access key.')
  await expect(settings.getByRole('listitem')).toContainText('of your sign-in service is joined to the access key "erp"')
  expect(await settings.innerText()).not.toContain('\u202e')
  await expect(settings).toContainText(/ReflectionOn/)
  await expect(settings).toContainText(/Health for KubernetesOff/)
  await expect(row(page, 'Start a run')).toContainText(/REST: \d{2} fields.*gRPC: 9 fields.*different/)
  await main(page).getByText(/^All 24 calls/).click()
  await expect(main(page)).toContainText('Only in REST: trial')
  await expectAccessible(page)
  until = Date.now() + 31 * day
  await page.reload()
  await expect(settings).toContainText('own certificate, until')
  await expect(settings).not.toContainText('it ends soon')
  until = Date.now() - 1000
  await page.reload()
  await expect(settings).toContainText('it has ended')
})

for (const { locale, colorScheme } of [{ locale: 'en-GB', colorScheme: 'dark' }, { locale: 'de-DE', colorScheme: 'light' }] as const) {
  test.describe(`${locale}, ${colorScheme}`, () => {
    test.use({ locale, colorScheme })
    test('the page fits on a phone and on a wide screen', async ({ page, context, bench }) => {
      await bench.signInAs(context, 'Adam Admin', { buoy: ['administrator'] })
      for (const width of [320, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        await open(page, bench, 'buoy')
        await expect(main(page).getByRole('row')).toHaveCount(4)
        await fits(page)
        await expectAccessible(page)
        if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/grpc-${width}.png`, fullPage: true })
        await main(page).locator('summary').click()
        await fits(page)
      }
    })
  })
}
