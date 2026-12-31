/** The tools of an MCP server as the memory of an area (REM-2): an administrator looks at them, joins them with the calls of a memory, and what is wrong is said at its place in the form before anything leaves. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'

const main = (page: Page) => page.getByRole('main')
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const hears = (page: Page, text: string) => expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map((one) => one.text)).toContain(text)
const now = (page: Page) => main(page).getByRole('region', { name: 'How it is now' })
const service = (page: Page) => main(page).getByRole('region', { name: 'MCP server', exact: true })
const beside = (page: Page) => main(page).getByRole('region', { name: 'Tools of an MCP server' })
const output = (page: Page) => page.getByRole('group', { name: 'What the check says' })
const dialog = (page: Page) => page.getByRole('dialog')
const ofCall = (page: Page, name: string) => dialog(page).getByRole('group', { name, exact: true })
const toolOf = (page: Page, name: string) => ofCall(page, name).getByRole('combobox', { name })
const settled = (page: Page) => page.waitForTimeout(750)
const REASON = 'The memory of the whole company is there.'

async function open(bench: Bench, context: BrowserContext, area: string, roles = ['administrator', 'operator']): Promise<Page> {
  await bench.signInAs(context, 'Adam', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/memory/where?service=mcp`)
  return page
}
const remembered = (bench: Bench, area: string, texts: string[]) => bench.tell('remembered', { area, field: 'customer_id', value: unique('C'), texts })
type Server = 'mcp' | 'mcpFacts'
/** What the server does wrong from now on. */
const does = (bench: Bench, wrong: object = {}, kind: Server = 'mcp') => bench.tell('memoryCloud', { kind, ...(kind === 'mcp' && { wrong }), fault: 'none' }) as Promise<{ address: string; key: string; place?: { header: string } }>
const there = async (bench: Bench, about: string, kind: Server = 'mcp'): Promise<string[]> => ((await bench.tell('memoryCloud', { kind, about })).texts as string[]).toSorted()

async function begin(page: Page, { address, key }: { address: string; key: string }): Promise<void> {
  await settled(page)
  await service(page).getByRole('button', { name: 'Connect: MCP server' }).click()
  await dialog(page).getByLabel('Address', { exact: true }).fill(address)
  await dialog(page).getByLabel('Key', { exact: true }).fill(key)
}
const look = (page: Page, button = 'Look at its tools') => dialog(page).getByRole('button', { name: button }).click()
/** Whoever presses the next button before the tools are there is told to look at them first. */
async function lookAndSee(page: Page): Promise<void> {
  await look(page)
  await expect(ofCall(page, 'List the entries')).toBeVisible()
}
async function agree(page: Page): Promise<void> {
  await dialog(page).getByRole('checkbox', { name: /^I agree/ }).check()
  await dialog(page).getByLabel('Reason, for the record').fill(REASON)
}
const tryIt = (page: Page) => dialog(page).getByRole('button', { name: 'Try it and connect' }).click()
const used = (page: Page) => expect(now(page).getByRole('listitem').nth(1)).toContainText('Used now', { timeout: 40_000 })

test.describe.configure({ mode: 'serial' })

test('the proposal is right, a field that is wrong is named at its place, and the server becomes the memory', async ({ context, bench }) => {
  test.setTimeout(150_000)
  const [area, mark] = ['squinch', unique('mark')]
  await remembered(bench, area, [`Wants mail, ${mark}.`, `Pays late, ${mark}.`])
  await listen(context)
  const page = await open(bench, context, area)
  await expect(main(page).getByRole('link', { name: /^MCP server/ })).toContainText('Join its tools')
  await expect(service(page)).toContainText('Not connected')
  await expect(beside(page)).toContainText('Give the Runtime a place of its own there')
  await expectAccessible(page)

  // nobody connects a server whose tools nobody has seen, and the keyboard goes to what is missing
  const server = await does(bench)
  await begin(page, { ...server, key: 'another-one' })
  await agree(page)
  await tryIt(page)
  await expect(dialog(page)).toContainText('Look at the tools of the server first.')
  await expect(dialog(page).getByRole('button', { name: 'Look at its tools' })).toBeFocused()
  await look(page)
  await expect(dialog(page).getByRole('alert').first()).toContainText('The service does not take this key')
  await dialog(page).getByLabel('Key', { exact: true }).fill(server.key)
  // nobody knows whether the server was asked, and it does not matter: whoever hears nothing looks again
  const tools = /\/memory-service\/mcp\/tools$/
  await page.route(tools, (route) => route.abort(), { times: 1 })
  await look(page)
  await expect(dialog(page).getByRole('alert').first()).toContainText('No answer came, and it was not done.')
  // the tools of a server that somebody has replaced by another one while they came are not shown for that one
  const address = dialog(page).getByLabel('Address', { exact: true })
  let letThrough = (): void => undefined
  await page.route(tools, async (route) => { await new Promise<void>((go) => (letThrough = go)); await route.continue() }, { times: 1 })
  await look(page)
  await address.fill('https://memory.another.example/mcp')
  const came = page.waitForResponse(tools)
  letThrough()
  await came
  await expect(dialog(page).getByRole('button', { name: 'Look at its tools' })).not.toHaveAttribute('aria-disabled', 'true')
  await expect(ofCall(page, 'Add an entry')).toHaveCount(0)
  await address.fill(server.address)
  // whoever is faster than the server hears what is missing, and that goes away with the tools
  await page.route(tools, async (route) => { await new Promise<void>((go) => (letThrough = go)); await route.continue() }, { times: 1 })
  await look(page)
  await tryIt(page)
  await expect(dialog(page)).toContainText('Look at the tools of the server first.')
  letThrough()
  await expect(dialog(page)).toContainText('The server has 8 tools.')
  await expect(dialog(page)).not.toContainText('Look at the tools of the server first.')
  await expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'alert').map(({ text }) => text)).toContain('The server has 8 tools. Look whether each task has the right one.')
  for (const [call, tool] of [['Add an entry', 'add_memory'], ['List the entries', 'get_memories'], ['Delete an entry', 'delete_memory'], ['Change an entry', 'update_memory'], ['Read one entry', 'get_memory'], ['Find entries for a question', 'search_memories'], ['Delete everything about a person', 'delete_all_memories']] as const) {
    await expect(toolOf(page, call)).toHaveValue(tool)
  }
  await expectAccessible(page)

  // the server draws facts of its own then, and the entries would not be those that people have read
  const add = ofCall(page, 'Add an entry')
  await add.getByText('What goes into its 5 fields').click()
  await expect(add.getByLabel('content (the tool wants it always)')).toHaveValue('{text}')
  await expect(add.getByLabel('infer')).toHaveValue('false')
  await add.getByLabel('infer').fill('perhaps')
  await tryIt(page)
  await expect(add).toContainText('The field takes something else.')
  await expect(add.getByLabel('infer')).toBeFocused()
  await add.getByLabel('infer').fill('true')
  await expect(add).not.toContainText('The field takes something else.')
  await tryIt(page)
  const list = ofCall(page, 'List the entries')
  await expect(list).toContainText('The list has to show the whole text of each entry as it was given', { timeout: 40_000 })
  await expect(list.getByLabel('The text, in one of them')).toBeVisible()
  await expect(dialog(page)).toContainText('Nothing was connected, and nothing of this area has left.')
  await expectAccessible(page)
  await page.setViewportSize({ width: 360, height: 740 })
  await fits(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  expect(await there(bench, mark)).toEqual([])

  await add.getByLabel('infer').fill('false')
  await tryIt(page)
  await expect(dialog(page)).toHaveCount(0, { timeout: 40_000 })
  await hears(page, 'The service is connected. The entries are on their way.')
  await used(page)
  await expect(now(page)).toContainText(/What agents remember in this area goes to the MCP server 127\.0\.0\.1:\d+\./)
  expect(await there(bench, mark)).toEqual([`Pays late, ${mark}.`, `Wants mail, ${mark}.`])
  await expect(service(page)).toContainText('Tested, works')
  await expect(beside(page)).toContainText('Find entries for a questionsearch_memories')
  await expect(beside(page)).toContainText(/Tried on .*\. It does what it should\./)
  await expect(output(page)).toContainText('forget an ownerok')
  // no command tries tools from outside
  await expect(output(page)).not.toContainText('nexgile-agents')
  await fits(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }

  // the server has got a mistake since: the page says which, and the memory goes on
  await does(bench, { forgetsEverybody: true })
  await settled(page)
  await beside(page).getByRole('button', { name: 'Try it again' }).click()
  await expect(service(page)).toContainText('Tested, does not work', { timeout: 40_000 })
  await expect(output(page)).toContainText('has deleted entries of another owner, too')
  await expectAccessible(page)
  await does(bench)
})

test('joined in another way while it is used: what is left out is named, and another place there is refused', async ({ context, bench }) => {
  test.setTimeout(150_000)
  const [area, mark] = ['voussoir', unique('mark')]
  await remembered(bench, area, [`Wants mail, ${mark}.`])
  await listen(context)
  const page = await open(bench, context, area)
  await begin(page, await does(bench))
  await lookAndSee(page)
  await agree(page)
  await tryIt(page)
  await used(page)

  await settled(page)
  await beside(page).getByRole('button', { name: 'Join its tools again' }).click()
  await lookAndSee(page)
  await expect(toolOf(page, 'Find entries for a question')).toHaveValue('search_memories')
  // the places in the answers are known by now
  await ofCall(page, 'List the entries').getByText('Where its answer has them').click()
  await expect(ofCall(page, 'List the entries').getByLabel('The list of the entries')).toHaveValue('results')
  await toolOf(page, 'Find entries for a question').selectOption('None')
  await expect(ofCall(page, 'Find entries for a question')).toContainText('the Runtime compares by itself')
  await toolOf(page, 'Delete everything about a person').selectOption('None')
  for (const call of ['Add an entry', 'List the entries']) {
    await ofCall(page, call).getByText(/^What goes into its/).click()
    await ofCall(page, call).getByLabel('namespace').fill('somewhere-else')
  }
  await dialog(page).getByLabel('Reason, for the record').fill('Our own search is better.')
  await dialog(page).getByRole('button', { name: 'Try it and go on' }).click()
  await expect(ofCall(page, 'List the entries')).toContainText('Its list does not show the entries of this area that stand there', { timeout: 40_000 })
  await expectAccessible(page)
  for (const call of ['Add an entry', 'List the entries']) await ofCall(page, call).getByLabel('namespace').fill('{area}')
  await dialog(page).getByRole('button', { name: 'Try it and go on' }).click()
  await expect(dialog(page)).toHaveCount(0, { timeout: 40_000 })
  await hears(page, 'The Runtime uses the tools in this way from now on.')
  await expect(service(page)).toContainText('The service does not have these calls.')
  await expect(beside(page)).toContainText('Find entries for a questionThe Runtime does it')
  expect(await there(bench, mark)).toEqual([`Wants mail, ${mark}.`])

  // and back: nothing stays there, one entry after the other
  await settled(page)
  await now(page).getByRole('button', { name: 'Bring it back' }).click()
  await dialog(page).getByLabel('Reason, for the record').fill('We try another one.')
  await dialog(page).getByRole('button', { name: 'Bring it back' }).click()
  await expect(now(page)).toContainText(/127\.0\.0\.1:\d+ was left on .*, and has deleted everything of this area\./, { timeout: 60_000 })
  expect(await there(bench, mark)).toEqual([])
})

test('a server with a header of its own that is asked for one customer at a time, in German, and an operator has no button', async ({ context, bench, browser }) => {
  test.setTimeout(120_000)
  const [area, mark] = ['trumeau', unique('mark')]
  await remembered(bench, area, [`Wants mail, ${mark}.`])
  const page = await open(bench, context, area)
  const server = await does(bench, {}, 'mcpFacts')
  await begin(page, server)
  await dialog(page).getByLabel('Header with the key (optional)').fill(server.place!.header)
  await lookAndSee(page)
  await agree(page)
  await tryIt(page)
  await used(page)
  await expect(service(page)).toContainText('Header with the key (optional)X-Api-Key')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(main(page).getByRole('region', { name: 'Werkzeuge eines MCP-Servers' })).toContainText('Einträge zu einer Frage findenfind_facts')
  await main(page).getByRole('button', { name: 'Werkzeuge neu zuordnen' }).click()
  await look(page, 'Werkzeuge ansehen')
  await expect(dialog(page)).toContainText('Die Runtime hat das nach den Namen der Werkzeuge vorgeschlagen.')
  await dialog(page).getByText('Wofür die Wörter in geschweiften Klammern stehen').click()
  await expect(dialog(page)).toContainText('Um wen es im Eintrag geht.')
  await fits(page)
  await expectAccessible(page)
  const others = await browser.newContext()
  const olga = await open(bench, others, area, ['operator'])
  await expect(beside(olga)).toContainText('It does what it should.')
  await expect(beside(olga).getByRole('button')).toHaveCount(0)
  await expectAccessible(olga)
  await others.close()
  expect(await there(bench, mark, 'mcpFacts')).toEqual([`Wants mail, ${mark}.`])
})
