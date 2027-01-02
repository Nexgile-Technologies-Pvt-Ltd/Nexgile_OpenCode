/**
 * Something is stopped for some days, and its work goes on coming (#2215, docs/agents/stops.md#cases-that-wait), in the Console with the real Runtime: the cases that wait, some of them go first with the
 * repaired version, one was done by hand, and the rest goes on when the stop is taken away. What the buttons do when an answer goes wrong is in buttons.e2e.ts, and the rules in
 * apps/agent-runtime/src/__tests__/stop-for-days.integration.ts.
 */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { type AtStop, atStop, LETTERS } from './support/stopped.ts'
import { atWork } from './support/work.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const row = (page: Page, run: string) => main(page).locator(`[data-run="${run}"]`)
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').filter({ hasText: words }).first()).toBeAttached()

test('from the stop to the last case: two go first, one was done by hand, the others go on with the repaired version, and what ran out of time begins again', async ({ bench, context }) => {
  test.slow()
  const d: AtStop = await atStop(bench, context, 'gouge', { waiting: 6, late: 2 })
  const { page } = d
  await page.goto(`${bench.address}/areas/gouge/agents`)
  // from the notice of the stop to its cases
  await main(page).getByRole('link', { name: 'See the cases that wait' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Cases at a stop' })).toBeFocused()
  await expect(main(page)).toContainText('It names a wrong discount.')
  await expect(main(page).getByRole('heading', { level: 2, name: 'Waiting (6)' })).toBeVisible()
  await expect(main(page).locator('[data-old]')).toHaveText(/^6 of them began with an older version than \S+, which new cases take\.$/)
  await expectAccessible(page)
  await fits(page)

  // the two oldest go first, with the repaired version
  await main(page).getByRole('checkbox', { name: 'Choose Letter 1', exact: true }).press('Space')
  await main(page).getByRole('checkbox', { name: 'Choose Letter 2', exact: true }).press('Space')
  await main(page).getByRole('button', { name: 'Let them go on…' }).press('Enter')
  await expect(dialog(page).getByRole('radio', { name: /^Now, before the others/ })).toBeChecked()
  await expect(dialog(page).getByRole('radio', { name: /^With version \S+, which new cases take/ })).toBeChecked()
  await expectAccessible(page)
  await dialog(page).getByRole('textbox', { name: 'Why?' }).fill('The repaired version shows that it can do it.')
  await dialog(page).getByRole('button', { name: 'Do it' }).press('Enter')
  await hears(page, 'It was decided how 2 cases go on.')
  await expect(main(page).getByRole('heading', { level: 2, name: 'Waiting (4)' })).toBeVisible()
  await expect(row(page, d.runs[0]!)).toHaveCount(0)
  expect(await d.answers()).toEqual(['repaired: Letter 1', 'repaired: Letter 2'])

  // one was done by hand
  await main(page).getByRole('checkbox', { name: 'Choose Letter 3', exact: true }).check()
  await main(page).getByRole('button', { name: 'Done by hand…' }).click()
  await dialog(page).getByRole('textbox', { name: 'What was done, and by whom?' }).fill('Mia has called the customer.')
  await dialog(page).getByRole('button', { name: 'End them' }).click()
  await expect(main(page).getByRole('heading', { level: 2, name: 'Waiting (3)' })).toBeVisible()

  // those whose time was over
  await main(page).getByRole('link', { name: 'Time was over (2)' }).click()
  await expect(main(page)).toContainText('Their time was over while they waited, so they ended, and nobody did their work.')
  await main(page).getByRole('checkbox', { name: 'Choose all 2 on this page' }).check()
  await main(page).getByRole('button', { name: 'Let them begin again…' }).click()
  await expectAccessible(page)
  await dialog(page).getByRole('textbox', { name: 'Why?' }).fill('Only the stop has held them.')
  await dialog(page).getByRole('button', { name: 'Do it' }).click()
  await expect(main(page)).toContainText('No case has run out of time at this stop, or all of them have begun again.')

  // the end of the stop: the question stands there, and its answer is the version of today
  await page.goto(`${bench.address}/areas/gouge/agents`)
  await main(page).getByRole('button', { name: 'Let it go on' }).click()
  await expect(dialog(page)).toContainText('3 cases that wait began with an older version.')
  await expect(dialog(page).getByRole('radio', { name: /^With version \S+, which new cases take/ })).toBeChecked()
  await expectAccessible(page)
  await dialog(page).getByRole('textbox', { name: 'Why may it go on?' }).fill('It is repaired.')
  await dialog(page).getByRole('button', { name: 'Take the stop away' }).click()
  await expect.poll(d.answers).toEqual(['repaired: Letter 1', 'repaired: Letter 2', 'repaired: Letter 4', 'repaired: Letter 5', 'repaired: Letter 6', 'repaired: Urgent 1', 'repaired: Urgent 2'])
  await page.goto(`${bench.address}/areas/gouge/runs/stopped/${d.stop}`)
  await expect(main(page)).toContainText('The stop is taken away, and nothing waits at it any more.')
})

test('a case that cannot go on with the version of today stands on the page of the agents until somebody has decided', async ({ bench, context }) => {
  test.slow()
  const d = await atStop(bench, context, 'rasp', { waiting: 2, repaired: LETTERS.other })
  const { page } = d
  await page.goto(`${bench.address}/areas/rasp/agents`)
  await main(page).getByRole('button', { name: 'Let it go on' }).click()
  await expect(dialog(page)).toContainText('2 cases that wait began with an older version.')
  await dialog(page).getByRole('textbox', { name: 'Why may it go on?' }).fill('It is repaired.')
  await dialog(page).getByRole('button', { name: 'Take the stop away' }).click()
  await expect(main(page).locator('[data-over]')).toContainText('2 of them need your decision.')
  // and on the page of such a case
  await page.goto(`${bench.address}/areas/rasp/runs/${d.runs[0]}`)
  await expect(main(page).locator('[data-over]')).toContainText('2 of them need your decision.')
  await main(page).getByRole('link', { name: 'See the cases that wait' }).click()
  await expect(row(page, d.runs[0]!)).toContainText('It cannot go on with the version of today, so it waits for your decision. It does something else at “first”')
  await expectAccessible(page)
  await main(page).getByRole('checkbox', { name: 'Choose all 2 on this page' }).check()
  await main(page).getByRole('button', { name: 'Let them go on…' }).click()
  await dialog(page).getByRole('radio', { name: /^With the version that each began with/ }).check()
  await dialog(page).getByRole('textbox', { name: 'Why?' }).fill('The first version is right for these.')
  await dialog(page).getByRole('button', { name: 'Do it' }).click()
  await expect(main(page)).toContainText('The stop is taken away, and nothing waits at it any more.')
  await expect.poll(d.answers).toEqual(expect.arrayContaining(['wrong: Letter 1', 'wrong: Letter 2']))
  await page.goto(`${bench.address}/areas/rasp/agents`)
  await expect(main(page).locator('[data-over]')).toHaveCount(0)
})

test('whoever writes to a stopped agent, or opens a form whose work is stopped, hears it before they write', async ({ bench, context, browser }) => {
  const { page } = await atWork(bench, context, { area: 'desk-adze', withForms: true })
  const olga = await browser.newContext()
  await bench.signInAs(olga, 'Olga Operator', { 'desk-adze': ['operator'] })
  const stops = `${bench.address}/api/v1/areas/desk-adze/stops`
  const send = async (method: string, path: string, data: object): Promise<any> => {
    const answer = await olga.request.fetch(`${stops}${path}`, { method, headers: { origin: new URL(bench.address).origin }, data })
    expect(answer.ok(), await answer.text()).toBe(true)
    return answer.status() === 204 ? null : answer.json()
  }
  const { stop } = await send('POST', '', { covers: 'area', form: 'pause', reason: 'It names a wrong discount.' })

  await page.goto(`${bench.address}/work/desk-adze/chat`)
  await expect(main(page)).toContainText('This agent is stopped for now. You can write to it all the same: the answer comes when it goes on.')
  // why, is for those who look after it
  await expect(main(page)).not.toContainText('wrong discount')
  await expectAccessible(page)
  await fits(page)
  await page.getByRole('textbox', { name: /^Write to/ }).fill('What are the rules?')
  await page.getByRole('textbox', { name: /^Write to/ }).press('Enter')
  // said once: at the answer that waits
  await expect(main(page)).toContainText('This agent is stopped for now. The answer comes when it goes on.')
  await expect(main(page)).not.toContainText('You can write to it all the same')
  const talk = page.url()

  // somebody says until when
  await send('PUT', `/${stop.stopId}/until`, { until: new Date(Date.now() + 2 * 3_600_000).toISOString(), reason: 'The repair is nearly there.' })
  await page.goto(`${bench.address}/work/desk-adze/forms`)
  await main(page).getByRole('listitem').getByRole('link').first().click()
  await expect(main(page)).toContainText(/The work on this is stopped until [^{}]*\d+:\d\d[^{}]*\. You can send it all the same: it waits, and goes on by itself after that\./)
  await expect(main(page)).not.toContainText('The work begins as soon as')
  await expectAccessible(page)
  await fits(page)

  // the repaired version is there. No case waits, only the conversation: so the operator is asked with which version that goes on
  await bench.tell('helpDeskRepaired', { area: 'desk-adze' })
  const agents = await olga.newPage()
  await agents.goto(`${bench.address}/areas/desk-adze/agents`)
  await main(agents).getByRole('button', { name: /^Let it go on/ }).click()
  await expect(dialog(agents)).toContainText('1 open conversation began with an older version.')
  await expect(dialog(agents).getByRole('radio', { name: /^With version \S+, which new cases take/ })).toBeChecked()
  await expectAccessible(agents)
  await fits(agents)
  await dialog(agents).getByRole('textbox', { name: 'Why may it go on?' }).fill('It is repaired.')
  await dialog(agents).getByRole('button', { name: 'Take the stop away' }).click()
  await expect(dialog(agents)).toHaveCount(0)

  // the person does not ask again, and sees one answer, from that version
  await page.goto(talk)
  await expect(main(page)).toContainText('Within 30 days.')
  await expect(main(page)).toContainText(/From here on, version \S+ of this agent answers\./)
  await expect(main(page).getByText('Within 30 days.')).toHaveCount(1)
  // the title and the message, and not a second one
  await expect(main(page).getByText('What are the rules?', { exact: true })).toHaveCount(2)
  await expect(main(page)).not.toContainText('stopped')
  await olga.close()
})
