/**
 * Asana and Trello (ACT-10, #2144) beside each other: what an agent has made in each of them with the ready project "Set up a project", every action behind it, and what somebody reads of
 * both before they connect one.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'
import { seen } from './support/opens-in.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
const of = (page: Page, system: string) => main(page).getByRole('region', { name: system, exact: true })
const TOGETHER = 'connections/together/set-up-project'

test('both beside each other: what was made there, every action behind it with what it does and whether it asks first, what starts a run, and the way to the project', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { newsroom: ['administrator'] })
  await page.goto(`${bench.address}/areas/newsroom/${TOGETHER}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Asana and Trello together' })).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Take the project' })).toHaveAttribute('href', /^http:\/\/[^/]+\/ready-projects\/set-up-project$/)
  const [asana, trello] = [of(page, 'Asana'), of(page, 'Trello')]
  await expect(asana.getByRole('region', { name: 'Project “Shop opening Vienna”' })).toContainText(/Contract.*Sign the rent contract.*3 Feb 2027.*Furnishing.*Order the lamps.*22 Feb 2027/s)
  const board = trello.getByRole('region', { name: 'Board “Shop opening Vienna”' })
  await expect(board).toContainText('Made by an agent')
  await expect(board.getByRole('listitem').filter({ has: page.getByRole('list') })).toContainText(['Find out', 'Agree', 'Prepare', 'Do', 'Hand over'])
  for (const [system, name, count, rows] of [[asana, 'Asana', 66, 13], [trello, 'Trello', 49, 13]] as const) {
    await expect(system.getByRole('link', { name: `${name}: ${count} actions` })).toBeVisible()
    await expect(system.getByRole('table', { name: `The actions of ${name} behind it` }).getByRole('row')).toHaveCount(rows)
  }
  for (const [system, action, does, effect] of [
    [asana, 'Make a project', 'New, or from a template.', 'Changes'], [asana, 'Add people to a project', 'They see it then, also when it is private.', 'Asks a person first'], [asana, 'Read a template of a project', 'Which dates it asks for', 'Reads'],
    [trello, 'Make a board', 'With the lists that you name', 'Changes'], [trello, 'Close a board', 'It is put away for everybody', 'Asks a person first'], [trello, 'Find cards', 'Name a board', 'Reads'],
  ] as const) {
    const row = system.getByRole('row').filter({ has: page.getByRole('link', { name: action, exact: true }) })
    await expect(row).toContainText(does)
    await expect(row.getByRole('cell').last()).toHaveText(effect)
  }
  await expect(asana.getByRole('list', { name: 'Starts a run:' }).getByRole('link', { name: 'A task is in another section' })).toBeVisible()
  await looksRight(page)
  await german(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Asana und Trello zusammen' })).toBeVisible()
  await expect(of(page, 'Trello').getByRole('region', { name: 'Board „Eröffnung Wien“' })).toBeVisible()
  await looksRight(page)
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')

  // an action and something that starts a run open in full, and "back" comes here again, to the same link. Both are reached with the keyboard
  const [close, moved] = [trello.getByRole('link', { name: 'Close a board' }), trello.getByRole('link', { name: 'A card is in another list' })]
  await close.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/connections\/ready\/trello\?action=close-board/)
  await page.goBack()
  await expect(close).toBeFocused()
  await moved.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/connections\/ready\/trello\?start=card-moved/)
  await page.goBack()
  await expect(moved).toBeFocused()
})

test('in the catalogue: found by the words of people in both languages, and what each is like before somebody connects it', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { newsroom: ['administrator'] })
  await page.goto(`${bench.address}/areas/newsroom/connections?list=ready`)
  const search = main(page).getByRole('searchbox', { name: 'Find a system or a task' })
  for (const [words, found] of [
    ['project from a template', 'Make a project in Asana'], ['Projekt aus Vorlage', 'Make a project in Asana'], ['who is in the project', 'Read who is in a project in Asana'], ['archive a board', 'Close a board in Trello'],
    ['Board anlegen', 'Make a board in Trello'], ['copy a board', 'Copy a board in Trello'], ['goal', 'Change a goal in Asana'],
  ] as const) {
    await search.fill(words)
    await expect(main(page).getByRole('link', { name: found, exact: true }), words).toBeVisible()
  }
  await search.fill('')
  const facts = (system: string) => main(page).getByRole('list', { name: `What ${system} is like` }).getByRole('listitem')
  for (const system of ['Asana', 'Trello']) {
    await main(page).getByRole('list', { name: 'Ready connections' }).getByRole('button').filter({ has: page.getByText(system, { exact: true }) }).click()
    await expect(main(page).getByRole('heading', { level: 2, name: system, exact: true })).toBeFocused()
    await expect(facts(system).filter({ hasText: 'Asks a person first' })).toContainText(/deletes/)
    await expect(main(page)).toContainText('Tried with a made-up service')
  }
  await looksRight(page)
  await german(page)
  await fits(page)
  await main(page).getByRole('link', { name: 'Mit Asana: das fertige Projekt „Set up a project“' }).click()
  await expect(page).toHaveURL(new RegExp(`/${TOGETHER}$`))
})

test('an area that has none of them: whoever may not connect a system is offered nothing that would refuse them', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Olga Operator', { bakery: ['operator'] })
  await page.goto(`${bench.address}/areas/bakery/${TOGETHER}`)
  for (const system of ['Asana', 'Trello']) await expect(of(page, system)).toContainText('Not connected')
  await expect(main(page).getByRole('link', { name: /^Connect it here|Check everything/ })).toHaveCount(0)
  await looksRight(page)
})

const form = (page: Page) => main(page).getByRole('region', { name: /^Try it: / })
const tries = (page: Page): Locator => main(page).getByRole('region', { name: 'What came back' }).locator('tbody[data-try-of]')
async function open(page: Page, bench: Bench, context: BrowserContext, system: 'asana' | 'trello', action: string): Promise<void> {
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator', 'builder'] })
  await page.goto(`${bench.address}/areas/visits/connections/ready/${system}?connection=${system}&action=${action}`)
  await expect(form(page)).toBeVisible()
  await settled(page)
}
async function press(page: Page): Promise<Locator> {
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await expect(tries(page).first()).not.toHaveAttribute('data-state', 'works')
  return tries(page).first()
}
const inTrello = async (bench: Bench) => (await bench.tell('deskState', { system: 'trello' })) as { boards: Array<{ name: string; closed: boolean }>; labels: Array<{ board: string; name: string }> }

test('where both are connected, everything can be checked, and a board is closed only after somebody has seen its lists, how many cards are open and who works with it', async ({ page, context, bench }) => {
  const name = `Club ${crypto.randomUUID().slice(0, 8)} <b>ÄÖÜ</b> 🙂`
  await bench.tell('inProjects', { system: 'trello', command: 'new_board', input: { name, person: 'olivia', lists: 3, cards: 4 } })
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator', 'builder'] })
  await page.goto(`${bench.address}/areas/visits/${TOGETHER}`)
  for (const system of ['Asana', 'Trello'] as const) {
    await expect(of(page, system)).not.toContainText('Not connected')
    await expect(of(page, system).getByRole('link', { name: `${system}: Check everything` })).toHaveAttribute('href', new RegExp(`/connections/ready/${system.toLowerCase()}/check\\?connection=${system.toLowerCase()}$`))
  }
  await open(page, bench, context, 'trello', 'close-board')
  await form(page).getByLabel(/^Board: its name, its number/).fill(name)
  const waits = await press(page)
  await expect(waits).toContainText('Waits for your yes')
  await expect(waits).toContainText('because it deletes something')
  await expect(waits).toContainText(name)
  for (const list of ['List 1', 'List 2', 'List 3']) await expect(waits).toContainText(list)
  await looksRight(page)
  expect((await inTrello(bench)).boards.find((one) => one.name === name)!.closed).toBe(false)
  await settled(page)
  await waits.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(waits).toHaveAttribute('data-state', 'done')
  expect((await inTrello(bench)).boards.find((one) => one.name === name)!.closed).toBe(true)
})

test('a board with 1,000 cards: they are there on the page in a second after the answer, and the page of the two and those of each open in a second', { tag: '@speed' }, async ({ page, context, bench }) => {
  const name = `Big ${crypto.randomUUID().slice(0, 8)}`
  await bench.tell('inProjects', { system: 'trello', command: 'new_board', input: { name, person: 'olivia', lists: 2, cards: 1_000 } })
  await open(page, bench, context, 'trello', 'find-cards')
  await form(page).getByLabel(/^Board/).first().fill(name)
  const found = await press(page)
  await expect(found).toHaveAttribute('data-state', 'done')
  await looksRight(page)
  const took: number[] = []
  for (let time = 0; time < 21; time++) {
    const began = performance.now()
    await page.goto(`${bench.address}/areas/visits/${time % 3 === 0 ? TOGETHER : `connections/ready/${time % 3 === 1 ? 'asana' : 'trello'}`}`)
    await seen(main(page).getByRole('link', { name: /^(?:Find boards|Find projects)$/ }).first())
    took.push(performance.now() - began)
  }
  took.sort((a, b) => a - b)
  console.log(`the pages of Asana and Trello, 21 times: ${Math.round(took[10]!)} ms in the middle, ${Math.round(took[19]!)} ms p95`)
  expect(took[19]!).toBeLessThan(1_000)
})
