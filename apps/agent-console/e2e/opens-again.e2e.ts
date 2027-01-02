/**
 * Whoever has saved something and presses again at once, before the page has heard what came of it: nothing opens that shows what was there before. It opens as soon as the page
 * knows, or not at all when what was pressed is done already (END-5, #2215). That every dialog with a button of its own does it is in `studio-page.e2e.ts`.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')

/** The page hears nothing more of `path` until somebody lets it. */
async function hears(page: Page, path: string | RegExp) {
  let wait = Promise.withResolvers<void>()
  wait.resolve()
  await page.route(path, async (route) => {
    if (route.request().method() === 'GET') await wait.promise
    await route.continue()
  })
  return { nothing: () => { wait = Promise.withResolvers() }, all: () => wait.resolve() }
}

test('who may ask an agent: the next dialog has what was just saved, and a switch that was turned already asks nothing', async ({ context, bench }) => {
  await bench.tell('offers', { area: 'rostrum', workflows: [{ id: 'refund', title: 'Refund a customer' }] })
  for (const name of ['Partner Freight', 'shop assistant']) await bench.tell('caller', { area: 'rostrum', name })
  await bench.signInAs(context, 'Adam Admin', { rostrum: ['administrator'] })
  const page = await context.newPage()
  const hear = await hears(page, '**/api/v1/areas/rostrum/asked')
  await page.goto(`${bench.address}/areas/rostrum/connections?list=agents`)
  const turn = main(page).getByRole('switch', { name: 'Others may ask “Refund a customer”' })
  const choose = main(page).getByRole('button', { name: 'Choose who may ask “Refund a customer”' })
  const ticked = dialog(page).getByRole('checkbox', { checked: true })
  const saves = async (who: string, now: string): Promise<void> => {
    await dialog(page).getByRole('checkbox', { name: new RegExp(`^${who}`) }).check()
    await dialog(page).getByLabel(REASON).fill('The freight company asks about refunds')
    hear.nothing()
    await dialog(page).getByRole('button', { name: now, exact: true }).click()
    await expect(dialog(page)).toHaveCount(0)
  }

  await turn.click()
  await expect(ticked).toHaveCount(0)
  await saves('Partner Freight', 'Let them ask')
  await expect(turn).not.toBeChecked()
  await turn.click()
  await expect(dialog(page)).toHaveCount(0)
  hear.all()
  await expect(turn).toBeChecked()
  await expect(turn).toBeFocused()
  await expect(dialog(page)).toHaveCount(0)

  await choose.click()
  await expect(ticked).toHaveCount(1)
  await saves('shop assistant', 'Save')
  await choose.click()
  await expect(dialog(page)).toHaveCount(0)
  hear.all()
  await expect(ticked).toHaveCount(2)
  // and it is not the change of before that is sent again
  await dialog(page).getByRole('checkbox', { name: /^Partner Freight/ }).uncheck()
  await dialog(page).getByLabel(REASON).fill('The freight company has its own one')
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page).getByRole('listitem').filter({ hasText: 'Refund a customer' })).not.toContainText('Partner Freight')
})

test('a schedule that is paused already, and an alert that is off already, are not paused and turned off once more', async ({ context, bench }) => {
  const area = 'hourglass'
  await bench.tell('starts', { area, triggers: `- { id: desk, kind: manual }
  - { id: nightly, kind: schedule, title: Every night, cron: "30 2 * * *", case_key: "\${run.id}", input: { order: "\${run.startedAt}", note: all } }` })
  await bench.signInAs(context, 'Adam Admin', { [area]: ['administrator'] })
  const page = await context.newPage()
  const hear = await hears(page, new RegExp(`/api/v1/areas/${area}/(schedules|alerts)\\b`))
  await page.goto(`${bench.address}/areas/${area}/starts/clock`)
  await main(page).getByRole('button', { name: 'Pause: Every night' }).click()
  hear.nothing()
  await dialog(page).getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  await main(page).getByRole('button', { name: 'Pause: Every night' }).click()
  await expect(dialog(page)).toHaveCount(0)
  hear.all()
  const goOn = main(page).getByRole('button', { name: 'Go on: Every night' })
  await expect(goOn).toBeFocused()
  await expect(dialog(page)).toHaveCount(0)
  // the next press is one of its own
  await goOn.click()
  await expect(dialog(page).getByRole('heading')).toHaveText('Let “Every night” go on?')
  await page.keyboard.press('Escape')

  const rule = { when: { kind: 'runs_failed', percent: 5 }, tell: [{ by: 'email', roles: ['operator'] }], againMinutes: 240, on: true }
  const made = await page.request.put(`${bench.address}/api/v1/areas/${area}/alerts/runs-fail`, { headers: { origin: new URL(bench.address).origin }, data: { rule, secrets: {}, replaces: null, reason: 'For a test' } })
  expect(made.status(), await made.text()).toBe(200)
  await page.goto(`${bench.address}/areas/${area}/alerts`)
  const turn = main(page).getByRole('switch')
  await turn.click()
  await dialog(page).getByLabel(REASON).fill('It tells too much')
  hear.nothing()
  await dialog(page).getByRole('button', { name: 'Switch it off now', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(turn).toBeChecked()
  await turn.click()
  await expect(dialog(page)).toHaveCount(0)
  hear.all()
  await expect(turn).not.toBeChecked()
  await expect(turn).toBeFocused()
  await expect(dialog(page)).toHaveCount(0)
})
