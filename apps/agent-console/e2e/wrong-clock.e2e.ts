/**
 * The computer of the person has a wrong clock: two hours ahead, because somebody has set the hour by hand where the time zone was wrong, or three days behind after its
 * battery was empty. The Runtime says with each answer what time it is, and the page counts with that one (`@nexgile/ui/server-clock`).
 */
import { setClockWrong } from '@nexgile/ui/wrong-clock'
import { expect, test } from './support/bench.ts'
import { BUTTONS } from './support/buttons.ts'
import { settled } from './support/settled.ts'

const [HOUR, DAY] = [3_600_000, 86_400_000]

for (const [name, wrong] of [['two hours ahead', 2 * HOUR], ['three days behind', -3 * DAY]] as const) {
  test(`a clock that is ${name}: a key for a program ends in 90 days, and what an administrator lets out for a day ends tomorrow`, async ({ bench, context }) => {
    await context.addInitScript(setClockWrong, wrong)
    const made = await BUTTONS['a key']!.open(bench, context)
    await made.button().click()
    await made.shows()
    const area = `${bench.address}/api/v1${/\/areas\/[^/]+/.exec(new URL(made.page.url()).pathname)![0]}`
    const { keys } = (await (await context.request.get(`${area}/access-keys`)).json()) as { keys: Array<{ name: string; endsAt: string }> }
    const endsIn = Date.parse(keys.find((one) => one.name === made.words)!.endsAt) - Date.now()
    expect(endsIn).toBeGreaterThan(89 * DAY)
    expect(endsIn).toBeLessThan(91 * DAY)

    const values = made.page.getByRole('region', { name: 'Values of the cases in traces' })
    await values.getByLabel('Why the values are needed').fill('A step is slow')
    await values.getByLabel('For how long').selectOption('One day')
    const sent = made.page.waitForRequest((one) => one.method() !== 'GET' && one.url().includes('/telemetry'))
    await values.getByRole('button', { name: 'Let the traces hold the values' }).click()
    await expect(values).toContainText('The traces hold the values of the cases until')
    expect(Math.abs(Date.parse(((await sent).postDataJSON() as { until: string }).until) - Date.now() - DAY)).toBeLessThan(60_000)
    await values.getByRole('button', { name: 'Take the values out again now' }).click()
    await expect(values).toContainText('hold no values of the cases')
  })

  test(`a clock that is ${name}: somebody outside hears how many seconds they wait for another code`, async ({ bench, context }) => {
    await context.addInitScript(setClockWrong, wrong)
    const { page, button } = await BUTTONS['a code for somebody outside']!.open(bench, context)
    await button().click()
    await expect(page.getByLabel('The code from the email')).toBeVisible()
    await settled(page)
    await button().click()
    await expect(page.getByRole('main')).toContainText(/in \d+ seconds?/)
  })
}
