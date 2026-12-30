/** The conversations of an area at Vertex AI Sessions too (REM-1): an administrator says yes to it, what another agent adds there comes back, and the service deletes what is to go away. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { talking } from './support/talk.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const now = (page: Page) => main(page).getByRole('region', { name: 'How it is now' })
const service = (page: Page) => main(page).getByRole('region', { name: 'Vertex AI Memory Bank' })
const hears = (page: Page, text: string) => expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map((one) => one.text), { timeout: 40_000 }).toContain(text)
/** The page takes no press within 0.7 s after it has changed, because that one was meant for what stood there before. */
const settled = (page: Page) => page.waitForTimeout(750)
const REASON = 'The agents of the shop go on with them there.'
interface Standing {
  id: string
  conversation: string
  userId: string
  says: string[]
}
const sessions = async (bench: Bench, area: string, more: object = {}): Promise<Standing[]> => (await bench.tell('sessions', { area, ...more })).sessions

/** An administrator, in a browser of their own. */
async function administrator(bench: Bench, context: BrowserContext, area: string): Promise<Page> {
  await listen(context)
  await bench.signInAs(context, 'Adam', { [area]: ['administrator', 'operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/memory/where?service=vertex`)
  return page
}
/** Everything that Vertex AI asks for, except the yes and the reason. */
async function fill(bench: Bench, page: Page): Promise<void> {
  const { address, place } = await bench.tell('memoryCloud', { kind: 'vertex', fault: 'none' })
  await settled(page)
  await service(page).getByRole('button', { name: 'Connect: Vertex AI Memory Bank' }).click()
  await dialog(page).getByLabel('Region').fill(place.region)
  await dialog(page).getByLabel('Project').fill(place.project)
  await dialog(page).getByLabel('Agent Engine').fill(place.engine)
  await dialog(page).getByLabel('Another address (optional)').fill(address)
}
async function press(page: Page, name: string): Promise<void> {
  await settled(page)
  await now(page).getByRole('button', { name, exact: true }).click()
}

test('an administrator says yes to the conversations too, what another agent adds there comes back, and nothing is left of what somebody deletes', async ({ context, browser, bench }) => {
  test.setTimeout(180_000)
  const area = 'sessions-one'
  const { page: mia, conversation, write, get } = await talking(bench, context, 'Hello, who are you?', { area })
  await listen(context)
  await mia.reload()
  await expect(main(mia).getByRole('article')).toHaveCount(2)
  const others = await browser.newContext()
  const adam = await administrator(bench, others, area)

  await expect(service(adam)).toContainText('It can keep the conversations of this area too (Vertex AI Sessions), when an administrator wants that.')
  await fill(bench, adam)
  const both = dialog(adam).getByRole('checkbox', { name: 'Keep the conversations of this area at Vertex AI Sessions too' })
  const yes = dialog(adam).getByRole('checkbox', { name: /^I agree/ })
  await expect(both).not.toBeChecked()
  await yes.check()
  // a yes to less is no yes to more
  await both.check()
  await expect(yes).not.toBeChecked()
  await expect(yes).toHaveAccessibleName('I agree that what agents remember in this area, and its conversations, leave our network and go to Vertex AI Memory Bank')
  await dialog(adam).getByLabel('Reason, for the record').fill(REASON)
  await dialog(adam).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(yes).toBeFocused()
  await expectAccessible(adam)
  await yes.check()
  await dialog(adam).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(dialog(adam)).toHaveCount(0, { timeout: 40_000 })
  await expect(now(adam)).toContainText('1 conversation stands at Vertex AI Sessions too.', { timeout: 40_000 })
  await expectAccessible(adam)
  const [standing] = await sessions(bench, area)
  expect(standing!.says[0]).toBe('user: Hello, who are you?')
  expect(standing!.says).toHaveLength(2)
  // whose it is says nothing about the person there
  expect(standing!.userId).not.toContain('mia')

  await mia.reload()
  await mia.getByText('Also at Vertex AI Sessions').click()
  await expect(main(mia)).toContainText(`/sessions/${standing!.id}`)
  await expect(main(mia)).toContainText(`There you are ${standing!.userId}`)
  await expectAccessible(mia)
  await sessions(bench, area, { say: { conversation, author: 'shop_agent', text: 'The receipt is R-7.' } })
  await sessions(bench, area, { say: { conversation, author: 'user', text: 'I still have it at home.' } })
  const added = main(mia).getByRole('region', { name: 'Added at Vertex AI Sessions' })
  // the page is open, and nobody loads it again
  await expect(added.getByRole('listitem')).toHaveCount(2, { timeout: 40_000 })
  await expect(added.getByRole('listitem').first()).toHaveText(/^shop_agent · .*The receipt is R-7\.$/)
  await expect(added.getByRole('listitem').last()).toHaveText(/^You · .*I still have it at home\.$/)
  await expect(added).toContainText('The agent has not read this yet. Your next message takes it along.')
  await hears(mia, '2 messages were added to this conversation at another place.')
  await expectAccessible(mia)
  for (const width of [1280, 390, 320]) {
    await mia.setViewportSize({ width, height: 800 })
    await fits(mia)
  }
  await mia.setViewportSize({ width: 1280, height: 720 })

  await write('Is that enough?')
  await expect(added).toHaveCount(0)
  const took = main(mia).getByText('Before this one, the agent has read 2 messages that were added at another place')
  await took.click()
  await expect(main(mia).getByRole('article').nth(2).getByRole('listitem')).toHaveText([/The receipt is R-7\.$/, /I still have it at home\.$/])
  await expect.poll(async () => (await get(`conversations/${conversation}/messages`)).messages.at(-1).state).toBe('answered')
  await expect.poll(async () => (await sessions(bench, area))[0]!.says.length, { timeout: 40_000 }).toBe(6)

  await settled(mia)
  await main(mia).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog(mia)).toContainText('The copy at Vertex AI Sessions is deleted too.')
  await dialog(mia).getByRole('button', { name: 'Delete it for ever' }).click()
  await expect.poll(() => sessions(bench, area), { timeout: 40_000 }).toEqual([])
  await expect(now(adam)).toContainText('0 conversations stand at Vertex AI Sessions too.', { timeout: 60_000 })
  await others.close()
})

test('they are switched on and off later, with what is wrong said in words, also when the right is gone afterwards', async ({ context, browser, bench }) => {
  test.setTimeout(180_000)
  const area = 'sessions-two'
  const { page: mia } = await talking(bench, context, 'Hello, who are you?', { area })
  await expect(main(mia).getByRole('article')).toHaveCount(2)
  const others = await browser.newContext()
  const adam = await administrator(bench, others, area)
  await fill(bench, adam)
  await dialog(adam).getByRole('checkbox', { name: /^I agree that what agents remember in this area leaves our network/ }).check()
  await dialog(adam).getByLabel('Reason, for the record').fill(REASON)
  await dialog(adam).getByRole('button', { name: 'Try it and connect' }).click()
  await expect(now(adam).getByRole('listitem').filter({ hasText: 'Vertex AI Memory Bank' })).toContainText('Used now', { timeout: 40_000 })
  await expect(now(adam)).not.toContainText('Vertex AI Sessions')
  expect(await sessions(bench, area)).toEqual([])
  // the people who write here are told where it goes, before they write
  await mia.goto(`${bench.address}/work/${area}/chat`)
  await expect(main(mia)).toContainText('What you write goes to the agent')
  await expect(main(mia)).not.toContainText('Vertex AI Sessions')

  await press(adam, 'Keep conversations there too')
  await expect(dialog(adam)).toContainText('When another agent adds something there, it comes back into the conversation here.')
  await dialog(adam).getByLabel('Reason, for the record').fill(REASON)
  await dialog(adam).getByRole('button', { name: 'Try it and switch it on' }).click()
  await expect(dialog(adam)).toContainText('Without this yes, nothing leaves your network.')
  await expectAccessible(adam)
  await dialog(adam).getByRole('checkbox').check()
  await sessions(bench, area, { does: { forbidden: true } })
  await dialog(adam).getByRole('button', { name: 'Try it and switch it on' }).click()
  await expect(dialog(adam)).toContainText('This is about the conversations. The memory itself was not the problem.', { timeout: 40_000 })
  await expectAccessible(adam)
  await sessions(bench, area, { does: { forbidden: false } })
  await dialog(adam).getByRole('button', { name: 'Try it and switch it on' }).click()
  await expect(dialog(adam)).toHaveCount(0, { timeout: 40_000 })
  await hears(adam, 'The conversations are on their way there.')
  await expect(now(adam)).toContainText('1 conversation stands at Vertex AI Sessions too.', { timeout: 40_000 })
  await mia.reload()
  await expect(main(mia)).toContainText('The conversations are also kept at Vertex AI Sessions, a service of another company.')
  await expectAccessible(mia)

  // the right is taken away there: people go on, and an administrator reads why
  await sessions(bench, area, { does: { forbidden: true } })
  const second = await talking(bench, context, 'And what can you do?', { area })
  await expect(main(second.page).getByRole('article')).toHaveCount(2)
  await expect(now(adam)).toContainText('No conversation goes to Vertex AI Sessions since', { timeout: 40_000 })
  await expect(now(adam)).toContainText('1 has news that is on its way.')
  await expectAccessible(adam)
  await adam.getByLabel('Language').selectOption({ label: 'Deutsch' })
  for (const width of [390, 320]) {
    await adam.setViewportSize({ width, height: 720 })
    await fits(adam)
  }
  await adam.getByLabel('Sprache').selectOption({ label: 'English' })
  await adam.setViewportSize({ width: 1280, height: 720 })
  await sessions(bench, area, { does: { forbidden: false } })
  await bench.tell('lookAtMemoryService', { area })
  await expect(now(adam)).toContainText('2 conversations stand at Vertex AI Sessions too.', { timeout: 60_000 })

  await press(adam, 'Keep conversations here only')
  await expect(dialog(adam)).toContainText('Vertex AI Sessions deletes every conversation of this area')
  await dialog(adam).getByLabel('Reason, for the record').fill('The shop has an agent of its own now.')
  await dialog(adam).getByRole('button', { name: 'Keep conversations here only' }).click()
  await expect(dialog(adam)).toHaveCount(0)
  await expect.poll(() => sessions(bench, area), { timeout: 40_000 }).toEqual([])
  await expect(now(adam)).not.toContainText('Vertex AI Sessions', { timeout: 40_000 })
  await expect(now(adam).getByRole('button', { name: 'Keep conversations there too' })).toBeVisible()
  await second.page.reload()
  await expect(main(second.page).getByRole('article')).toHaveCount(2)
  await expect(second.page.getByText('Also at Vertex AI Sessions')).toHaveCount(0)
  await others.close()
})
