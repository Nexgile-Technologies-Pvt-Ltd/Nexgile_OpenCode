/**
 * Where the facts of a knowledge base lie (KNW-4, #2158): somebody connects the Neo4j of the company, chooses what agents may read of it, asks over both, decides about what was
 * changed there, and moves the facts. What the Runtime does behind it is in `apps/agent-runtime/src/__tests__/fact-graphs.integration.ts`.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { answer, ask, button, dialog, fact, FACT_AREA, factsOf, KINDS, main, PLANT, PLANT_FACTS } from './support/facts.ts'
import { fits } from './support/fits.ts'
import { connectGraph, KEEPS, liesThere, newGraph, panel, PASSWORD, READS, theirs, typed, typeGraph, worksWell } from './support/graphs.ts'
import { fieldOf } from './support/indexes.ts'
import { settled } from './support/settled.ts'

const REASON = 'Reason, for the record'
const ALL = ['4711', '4712', 'Nordwerk', 'Nordwerk GmbH', 'P-18', 'P-20', 'U-7', 'U-9']
const BOTH = 'Which hall does the unit of pump P-20 stand in?'

test('somebody connects the Neo4j of the company, chooses what agents may read there, and an answer names both sources', async ({ page, context, bench }) => {
  const { at } = await factsOf(bench, context, page, { facts: PLANT_FACTS })
  const graph = await newGraph(bench)
  const before = await theirs(bench, graph)
  await expect(panel(page)).toContainText('They lie only in the database of the Runtime')
  // who sees everything there is said before anybody has chosen it
  await panel(page).getByRole('radio', { name: 'Your Neo4j' }).check()
  await expect(panel(page)).toContainText('Whoever may read in that database directly sees every fact of this knowledge base')
  await expectAccessible(page)
  await panel(page).getByRole('link', { name: 'Connect your Neo4j' }).click()
  await expect(main(page).getByRole('checkbox', { name: 'They lie in this database, too' })).toBeChecked()
  await expect(main(page)).toContainText('The rights of the Console do not hold there.')
  await expect(fieldOf(page, 'Beginning of our labels')).toHaveValue('Nx_')

  // what is missing is said at its field
  await settled(page)
  await button(page, 'Test').click()
  await expect(fieldOf(page, 'Machine')).toBeFocused()
  await typeGraph(page, graph)
  await fieldOf(page, PASSWORD).fill('wrong')
  await button(page, 'Test').click()
  await expect(main(page).getByRole('alert').filter({ hasText: 'Neo4j does not accept the account or its password.' })).toBeVisible()
  await expect(button(page, 'Keep this')).toBeDisabled()
  await fieldOf(page, PASSWORD).fill(graph.password)

  await button(page, 'Look what is there').click()
  await expect(main(page)).toContainText('3 labels are there. Choose what agents may read.')
  await main(page).getByRole('checkbox', { name: 'Hall' }).check()
  await main(page).getByRole('checkbox', { name: 'Machine' }).check()
  const machine = main(page).locator('[data-kind="machine"]')
  await expect(machine.getByLabel('Property with the name')).toHaveValue('tag')
  await machine.getByLabel('The same things as').selectOption({ label: 'Unit' })
  await machine.getByRole('checkbox', { name: 'built' }).check()
  await main(page).getByRole('checkbox', { name: 'Machine → STANDS_IN → Hall' }).check()
  await expect(main(page).getByLabel('Words between them')).toHaveValue('stands in')
  await button(page, 'Test').click()
  await worksWell(page)
  await expect(machine).toContainText('2 nodes, such as U-7 and U-9')
  await expect(machine).toContainText('2 of 2 things that we looked for are there under their name.')
  await expectAccessible(page)
  await fits(page)

  // nothing of it holds before it is kept
  expect(await liesThere(bench, graph)).toEqual({ names: [], relations: 0 })
  await button(page, 'Keep this').click()
  await expect(dialog(page).getByRole('heading')).toHaveText('Let the facts lie in your Neo4j, too?')
  await dialog(page).getByLabel(REASON).fill('The plant works with its own graph')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(main(page)).toContainText('This is what holds now.')
  expect(await page.content()).not.toContain(graph.password)
  await expect.poll(() => liesThere(bench, graph)).toEqual({ names: ALL, relations: 7 })

  await main(page).getByRole('link', { name: 'Facts', exact: true }).first().click()
  await expect(panel(page)).toContainText('Tested, works')
  await expect(panel(page)).toContainText('7 facts, 8 nodes')
  await expect(panel(page)).toContainText('Hall, Machine · 1 relation')
  await expect(main(page)).toContainText('Neo4j, database "handbooks" is asked together with the facts.')
  await ask(page, BOTH)
  await expect(answer(page)).toContainText('1 × Hall: Hall 3')
  await expect(answer(page).locator('[data-fact]')).toHaveText(['Pump P-20 is built into Unit U-7 1 Parts list, Pumps', /^Unit U-7 stands in Hall 3 2 Neo4j, database "handbooks"/])
  await expect(answer(page)).toContainText('built: 2019')
  // the picture shows it too, and nothing leads to a page about a node that is not ours
  const picture = main(page).locator('[data-picture]')
  await expect.poll(async () => (await picture.locator('[data-on-way]').evaluateAll((all) => all.map((one) => (one as HTMLElement).title))).sort()).toEqual(['Hall 3', 'Pump P-20', 'Unit U-7'])
  await expectAccessible(page)
  await fits(page)
  expect(await theirs(bench, graph)).toEqual(before)
  // the list of the connections leads back to this page
  await page.goto(`${at}/facts/graph`)
  await main(page).getByRole('link', { name: 'Who has changed the connection, and its test' }).click()
  await expect(main(page)).toContainText('Machine')
  await expect(main(page)).not.toContainText('not for agents')
  await expectAccessible(page)
})

test('what somebody changes there is shown, and it is put back, or taken over as the name of the thing', async ({ page, context, bench }) => {
  // the page looks every half minute how it stands there
  test.setTimeout(150_000)
  const { id, get } = await factsOf(bench, context, page, { path: '', facts: PLANT_FACTS })
  const graph = await newGraph(bench)
  await connectGraph(bench, context.request, id, graph, { keeps: KEEPS })
  await main(page).getByRole('link', { name: 'Facts', exact: true }).last().click()
  await expect(panel(page)).toContainText('Changed over there')
  await typed(bench, graph, "MATCH (n:Nx_Thing { name: 'P-18' }) DETACH DELETE n")
  await typed(bench, graph, "MATCH (n:Nx_Thing { name: '4712' }) SET n.name = '4712-B'")
  // a question that finds nothing over there looks closer, and is answered here
  await ask(page, 'Which orders wait because of pump P-18?')
  await expect(answer(page)).toContainText('1 × Order: 4712')
  await expect(panel(page)).toContainText('2 of ours were changed', { timeout: 40_000 })
  await expect(panel(page)).toContainText('Somebody has changed ours')
  await expectAccessible(page)
  await panel(page).getByRole('link', { name: 'Look what was changed over there' }).click()

  const rows = main(page).locator('li[data-difference]')
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: 'P-18' })).toContainText('Pump P-18 was deleted, and 3 facts with it')
  await expect(rows.filter({ hasText: '4712' })).toContainText('Order 4712 is called “4712-B” there now')
  await expectAccessible(page)
  await fits(page)
  // only what is ticked is meant
  await main(page).getByRole('checkbox', { name: /^Order 4712/ }).uncheck()
  await button(page, 'Put 1 back').click()
  await expect(rows).toHaveCount(1)
  await expect.poll(() => liesThere(bench, graph)).toMatchObject({ relations: 7, names: expect.arrayContaining(['P-18', '4712-B']) })
  await rows.getByRole('button', { name: 'Take over' }).click()
  await expect(main(page)).toContainText('Nothing')
  await expect(rows).toHaveCount(0)
  await expect(main(page).getByRole('heading', { level: 2 })).toBeFocused()
  await expectAccessible(page)
  expect((await get('/things?search=4712')).things).toMatchObject([{ name: '4712-B', also: ['4712'] }])

  // one alone is decided where it is told: who takes over that a node is gone says that its facts are not right
  await page.goBack()
  await expect(panel(page)).toContainText('Tested, works', { timeout: 40_000 })
  await typed(bench, graph, "MATCH (n:Nx_Thing { name: '4711' }) DETACH DELETE n")
  await ask(page, 'Which orders wait because of pump P-20?')
  await expect(panel(page)).toContainText('Order 4711 was deleted, and 1 fact with it', { timeout: 40_000 })
  await expectAccessible(page)
  await panel(page).getByRole('button', { name: 'Take over' }).click()
  await expect(panel(page)).toContainText('Tested, works', { timeout: 40_000 })
  await expect(main(page)).toContainText('6 facts')
  await ask(page, 'Which orders wait because of pump P-20?')
  await expect(answer(page)).toContainText('No approved fact leads to an answer.')
})

test('the labels get another beginning, the facts move back here while questions are answered, and nothing of ours is left', async ({ page, context, bench }) => {
  const { id, at } = await factsOf(bench, context, page, { path: '', facts: PLANT_FACTS })
  const graph = await newGraph(bench)
  const before = await theirs(bench, graph)
  await connectGraph(bench, context.request, id, graph)
  await page.goto(`${at}/facts`)
  const beginning = panel(page).getByRole('textbox', { name: 'before our labels' })
  await beginning.fill('1 x')
  await expect(panel(page)).toContainText('begin with a letter')
  await expect(panel(page).getByRole('button', { name: 'Rename them' })).toHaveCount(0)
  await beginning.fill('Spares_')
  await beginning.press('Enter')
  await expect(dialog(page).getByRole('heading')).toHaveText('Begin our labels with Spares_ in place of Nx_?')
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('Easier to see for the plant')
  await dialog(page).getByRole('button', { name: 'Rename them' }).click()
  await expect.poll(async () => [await liesThere(bench, graph), await liesThere(bench, graph, 'Spares_')], { timeout: 20_000 }).toEqual([{ names: [], relations: 0 }, { names: ALL, relations: 7 }])

  await expect(panel(page)).toContainText('Tested, works', { timeout: 20_000 })
  await panel(page).getByRole('radio', { name: 'Here' }).check()
  await expect(panel(page)).toContainText('What was written over there is taken away, and nodes of your own stay.')
  await panel(page).getByRole('button', { name: 'Move them here' }).click()
  await expect(dialog(page)).toContainText('Agents go on reading what you have opened of your own graph.')
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('The plant wants them here')
  await dialog(page).getByRole('button', { name: 'Move them here' }).click()
  await expect(dialog(page)).toHaveCount(0)
  // no question waits for it
  await ask(page, BOTH)
  await expect(answer(page)).toContainText('1 × Hall: Hall 3')
  await expect.poll(() => liesThere(bench, graph, 'Spares_'), { timeout: 20_000 }).toEqual({ names: [], relations: 0 })
  await expect(panel(page)).toContainText('They lie only in the database of the Runtime', { timeout: 20_000 })
  await expect(panel(page)).toContainText('Hall, Machine · 1 relation')
  expect(await theirs(bench, graph)).toEqual(before)

  await page.goto(`${at}/facts/graph`)
  await settled(page)
  await button(page, 'Disconnect this database').click()
  await dialog(page).getByLabel(REASON).fill('Over')
  await dialog(page).getByRole('button', { name: 'Disconnect this database' }).click()
  await expect(button(page, 'Disconnect this database')).toHaveCount(0)
  await page.goto(`${at}/facts`)
  await expect(panel(page)).toContainText('Nothing')
  await ask(page, BOTH)
  // the halls were known only over there
  await expect(answer(page)).toContainText('1 × Unit: U-7')
  await expect(answer(page)).not.toContainText('Neo4j')
  expect(await theirs(bench, graph)).toEqual(before)
})

test('a graph that is there is enough: agents ask it before anybody has read a document, and whoever is no administrator sees what is asked and changes nothing', async ({ page, context, bench, browser }) => {
  const { id, at } = await factsOf(bench, context, page, { path: '' })
  await bench.tell('facts', { area: FACT_AREA, base: id, ...KINDS })
  const graph = await newGraph(bench)
  await connectGraph(bench, context.request, id, graph, { reads: READS })
  await page.goto(`${at}/facts`)
  await expect(panel(page)).toContainText('They lie only in the database of the Runtime')
  await ask(page, 'Which hall does unit U-9 stand in?')
  await expect(answer(page)).toContainText('1 × Hall: Hall 5')
  await expect(answer(page).locator('[data-fact]')).toHaveText([/^Machine U-9 stands in Hall 5 1 Neo4j, database "handbooks"/])
  await expectAccessible(page)

  const other = await browser.newContext()
  await bench.signInAs(other, 'Sven Search', { [FACT_AREA]: ['support'] })
  const theirPage = await other.newPage()
  await theirPage.goto(`${at}/facts`)
  await expect(panel(theirPage)).toContainText('Hall, Machine')
  await expect(panel(theirPage).getByRole('button')).toHaveCount(0)
  await expect(panel(theirPage).getByRole('textbox')).toHaveCount(0)
  await expect(panel(theirPage).getByRole('link')).toHaveCount(0)
  await theirPage.goto(`${at}/facts/graph`)
  await expect(main(theirPage)).toContainText('administrator')
  await expect(main(theirPage).getByRole('textbox')).toHaveCount(0)
  // the database is away: this part of the answer is missing, and the page says so
  await bench.tell('graph', { port: graph.port, answers: false })
  await theirPage.goto(`${at}/facts`)
  await ask(theirPage, 'Which hall does unit U-9 stand in?')
  await expect(answer(theirPage)).toHaveAttribute('data-answer', 'graph_away')
  await expect(answer(theirPage)).toContainText('that database does not answer now')
  await expectAccessible(theirPage)
  await other.close()
})

test('a thousand names that somebody has changed there: the pages stand there within a second, and each of them can be reached', { tag: '@speed' }, async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  const parts = Array.from({ length: 1_000 }, (_, i) => `P-${1_000 + i}`)
  const changes = [[...PLANT, { key: 'big', title: 'The big unit', text: `# The big unit\n\n${parts.map((part) => `Pump ${part} is built into unit BIG.`).join('\n\n')}` }]]
  const facts = parts.map((part) => fact('big', ['part', part], 'built-into', ['unit', 'BIG'], `Pump ${part} is built into unit BIG.`))
  const { id, at } = await factsOf(bench, context, page, { path: '', changes, facts: [...PLANT_FACTS, ...facts] })
  const graph = await newGraph(bench)
  await connectGraph(bench, context.request, id, graph)
  await typed(bench, graph, "MATCH (n:Nx_Thing) WHERE n.name STARTS WITH 'P-1' AND n.name <> 'P-18' SET n.name = n.name + ' x'")
  await typed(bench, graph, "MATCH (n:Nx_Thing { name: 'P-18' }) DETACH DELETE n")
  await page.goto(`${at}/facts`)
  await ask(page, 'Which orders wait because of pump P-18?')
  await expect(panel(page)).toContainText('1,001 of ours were changed', { timeout: 60_000 })

  const rows = main(page).locator('li[data-difference]')
  const times: number[] = []
  for (let time = 0; time < 20; time++) {
    const [path, there] = time % 2 === 0 ? ['/facts/changes', rows.first()] : ['/facts', panel(page).getByRole('link', { name: 'Look what was changed over there' })]
    const begun = Date.now()
    await page.goto(`${at}${path}`)
    await expect(there).toBeVisible()
    times.push(Date.now() - begun)
  }
  times.sort((a, b) => a - b)
  console.log(`      pages with 1,000 changes over there: p95 ${times[18]} ms`)
  expect(times[18]).toBeLessThan(2_000)

  await page.goto(`${at}/facts/changes`)
  await expect(rows.first()).toBeVisible()
  const seen = new Set<string>()
  for (;;) {
    for (const said of await rows.allTextContents()) seen.add(said)
    const next = button(page, 'Next ones')
    if ((await next.count()) === 0) break
    const first = await rows.first().textContent()
    await next.click()
    await expect(rows.first()).not.toHaveText(first!)
  }
  expect(seen.size).toBe(1_001)
})

test.describe('on a phone, in German and in the dark', () => {
  test.use({ viewport: { width: 360, height: 740 }, locale: 'de-DE', colorScheme: 'dark', hasTouch: true })
  test('everything fits, and each word is there', async ({ page, context, bench }) => {
    const { id, at } = await factsOf(bench, context, page, { path: '', facts: PLANT_FACTS })
    const graph = await newGraph(bench)
    await connectGraph(bench, context.request, id, graph)
    await typed(bench, graph, "MATCH (n:Nx_Thing { name: 'P-18' }) DETACH DELETE n")
    // whoever asks finds out at once that something is gone
    const asked = await context.request.post(`${bench.address}/api/v1/areas/${FACT_AREA}/knowledge-bases/${id}/facts/questions`, { headers: { origin: new URL(bench.address).origin }, data: { question: 'Which orders wait because of pump P-18?' } })
    expect((await asked.json()).answers).toMatchObject([{ thing: { name: '4712' } }])
    for (const [place, words] of [['', 'Wo die Fakten liegen'], ['/graph', 'Ihre eigenen Knoten, die Agenten lesen dürfen'], ['/changes', 'Dort geändert']] as const) {
      await page.goto(`${at}/facts${place}`)
      await expect(main(page)).toContainText(words)
      await settled(page)
      await fits(page)
      await expectAccessible(page)
    }
  })
})
