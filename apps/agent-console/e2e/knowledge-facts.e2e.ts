/**
 * The facts of a knowledge base (KBS-9, #2002), on the page of the base: from the documents over what a model reads in them and what a person approves to a question that needs
 * several of them, with the picture of it. What the Runtime does behind it is in `apps/agent-runtime/src/__tests__/knowledge-facts.integration.ts`.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { answer, around, ask, button, dialog, factsOf, main, PLANT_FACTS, QUESTION, toFacts } from './support/facts.ts'

test('a question over two documents names each fact and opens it at its place, and the picture marks the way', async ({ page, context, bench }) => {
  const { at } = await factsOf(bench, context, page, { facts: PLANT_FACTS })
  await expect(main(page)).toContainText('7 facts')
  await expect(main(page)).toContainText('4 kinds of things')
  // nothing is asked without a question, and the keyboard goes there
  await button(page, 'Ask').click()
  await expect(main(page)).toContainText('Write a question first.')
  await expect(main(page).getByLabel('Question to the facts')).toBeFocused()

  await page.keyboard.type(QUESTION)
  await page.keyboard.press('Enter')
  await expect(answer(page)).toContainText('1 × Order: 4711')
  await expect(answer(page).locator('[data-fact]')).toHaveText(['Pump P-20 is built into Unit U-7 1 Parts list, Pumps', 'Order 4711 waits for Unit U-7 2 Order book, June'])
  await expect(main(page).locator('[data-path]')).toHaveText('Pump “P-20”→ is built into → Unit→ is waited for by → Orderlinks: 6 at most, answers: 200 at most, 2 s')
  // the picture is around the thing of the question, and only the way of the answer is marked
  const picture = main(page).locator('[data-picture]')
  await expect(picture.locator('[data-in-middle]')).toHaveAttribute('title', 'Pump P-20')
  expect((await picture.locator('[data-on-way]').evaluateAll((all) => all.map((one) => (one as HTMLElement).title))).sort()).toEqual(['Order 4711', 'Pump P-20', 'Unit U-7'])
  await expect(picture).toContainText('P-18')
  await expect(around(page).getByRole('heading', { level: 2 })).toHaveText('What the documents say about Pump P-20')
  await expect(around(page).locator('[data-fact]')).toHaveCount(3)
  await expect(around(page)).toContainText('“Pump P-20 is built into unit U-7.”')
  // what was asked stands in no address and nowhere in the browser
  expect(page.url()).not.toContain('pump')
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state]))).not.toContain('pump')
  await expectAccessible(page)

  // each fact opens the document that says it, at the place
  await answer(page).getByRole('link', { name: '2 Order book, June' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Order book' })).toBeVisible()
  await expect(main(page).locator('[data-marked]')).toContainText('This is the place.')
  await expect(main(page).locator('[data-marked]')).toContainText('Order 4711 waits for unit U-7.')
  await expect(main(page).locator('[data-marked]')).toBeFocused()
  // the answer is still there for whoever comes back
  await page.goBack()
  await expect(answer(page)).toContainText('1 × Order: 4711')

  // a press on a thing puts it into the middle, and "back" leads to the one before
  await picture.getByText('P-18').click()
  await expect(around(page).getByRole('heading', { level: 2 })).toHaveText('What the documents say about Pump P-18')
  await around(page).getByRole('button', { name: 'Unit U-9' }).click()
  await expect(around(page).getByRole('heading', { level: 2 })).toHaveText('What the documents say about Unit U-9')
  await expect(around(page)).toContainText('Order 4712 waits for Unit U-9')
  await page.goBack()
  await expect(around(page).getByRole('heading', { level: 2 })).toHaveText('What the documents say about Pump P-18')

  // what the approved links do not say is not guessed
  await ask(page, 'What does pump P-20 cost?')
  await expect(answer(page)).toHaveAttribute('data-answer', 'cannot')
  await expect(answer(page)).toContainText('I cannot say')
  await ask(page, 'Which orders wait because of pump P-99?')
  await expect(answer(page)).toContainText('The facts do not know any name in this question.')
  expect(new URL(page.url()).pathname).toBe(new URL(`${at}/facts`).pathname)
})

test('somebody begins with nothing: kinds, a model that reads, a person who approves, two names that are one, and the question of the drawing', async ({ page, context, bench }) => {
  const { get } = await factsOf(bench, context, page)
  // the empty page says what it is for and what comes first
  await expect(main(page)).toContainText('Questions that need several documents')
  await expect(main(page).getByLabel('Question to the facts')).toHaveCount(0)
  await main(page).getByRole('link', { name: 'Say which kinds there are' }).click()
  await button(page, 'Begin with an example').click()
  await expect(main(page).getByLabel('Name', { exact: true }).first()).toBeFocused()
  await expect(main(page).getByLabel('Name', { exact: true })).toHaveCount(4)
  await expectAccessible(page)
  // the example says "Part", and this company says "Pump"
  await main(page).getByLabel('Name', { exact: true }).nth(1).fill('Pump')
  await button(page, 'Add a kind').click()
  await button(page, 'Save').click()
  await expect(main(page)).toContainText('Write a name.')
  await expect(main(page).getByLabel('Name', { exact: true }).nth(4)).toBeFocused()
  await button(page, 'Remove the kind number 5').click()
  await button(page, 'Save').click()
  await expect(main(page).getByText('Saved', { exact: true })).toBeVisible()
  expect(await get()).toMatchObject({ kindsVersion: 1, kinds: [{ id: 'supplier' }, { id: 'pump', title: 'Pump' }, { id: 'unit' }, { id: 'order' }], links: [{ id: 'delivers', from: 'supplier', to: 'pump' }, { id: 'is-built-into' }, { id: 'waits-for', from: 'order', to: 'unit' }], trusted: [] })

  await toFacts(page)
  await expect(main(page)).toContainText('Nobody has read 4 documents for facts yet.')
  await expectAccessible(page)
  await button(page, 'Let a model read them').click()
  await expect(dialog(page)).toContainText('Added by people and programs 4 documents')
  const amount = dialog(page).getByLabel('The most that it may cost, in US dollars')
  await amount.fill('0')
  await dialog(page).getByRole('button', { name: 'Begin' }).click()
  await expect(dialog(page)).toContainText('Write an amount above what is spent, and at most 10,000.')
  await amount.fill('2.50')
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Begin' }).click()
  await expect(main(page).locator('[data-reading]')).toHaveAttribute('data-state', 'done')
  await expect(main(page).locator('[data-reading]')).toContainText('4 of 4 documents read')
  await expect(main(page).locator('[data-reading]')).toContainText('6 new facts found.')
  await expect(main(page).locator('[data-reading]')).toContainText('of USD 2.50')
  await expect(main(page)).toContainText('Every document was read for facts.')

  // nobody has looked at them, so nobody can ask them
  await expect(main(page).getByLabel('Question to the facts')).toHaveCount(0)
  await main(page).getByRole('link', { name: '6 facts wait for a person' }).click()
  await expect(main(page).getByRole('region', { name: 'Facts that wait for a person' }).getByRole('listitem')).toHaveCount(3)
  await expectAccessible(page)
  for (const title of ['Parts list', 'Order book']) {
    await main(page).getByRole('link', { name: title }).click()
    await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(`Facts of ${title}`)
    await button(page, 'Approve 2').click()
    await expect(main(page)).toContainText('2 facts approved.')
    await expect(main(page)).toContainText('Nothing of this document waits any more.')
    await main(page).getByRole('link', { name: 'Facts that wait for a person' }).click()
  }
  // one that is not chosen stays, and a press too many is taken back
  await main(page).getByRole('link', { name: 'Deliveries' }).click()
  await expectAccessible(page)
  await main(page).getByRole('checkbox', { name: 'Supplier Nordwerk GmbH delivers Pump P-18' }).uncheck()
  await button(page, 'Refuse 1').click()
  await expect(main(page)).toContainText('1 fact refused.')
  await expect(main(page).locator('[data-fact]')).toHaveCount(1)
  await button(page, 'Undo').click()
  await expect(main(page).locator('[data-fact]')).toHaveCount(2)
  await button(page, 'Approve 2').click()
  await expect(main(page)).toContainText('2 facts approved.')
  expect((await get()).counts).toMatchObject({ approved: 6, draft: 0, pairs: 1 })

  // the two names mean one supplier, and a question about the one finds what is said of the other
  await toFacts(page)
  await ask(page, 'Which orders wait for something of Nordwerk?')
  await expect(answer(page)).toContainText('1 × Order: 4711')
  await expect(answer(page)).toContainText('Something can be missing.')
  const same = main(page).locator('[data-same-names]')
  await expect(same).toContainText('1 to decide')
  await expect(same).toContainText('“Nordwerk” and “Nordwerk GmbH”')
  await same.getByRole('button', { name: 'The same' }).click()
  await expect(same).toContainText('“Nordwerk” and “Nordwerk GmbH” are the same now.')
  await ask(page, 'Which orders wait for something of Nordwerk?')
  await expect(answer(page)).toContainText('2 × Order: 4711, 4712')
  await expect(around(page)).toContainText('Also written as “Nordwerk GmbH”')
  await expectAccessible(page)
  await same.getByRole('button', { name: 'Undo' }).click()
  await expect(same).toContainText('1 to decide')
  await ask(page, 'Which orders wait for something of Nordwerk?')
  await expect(answer(page)).toContainText('1 × Order: 4711')

  await ask(page)
  await expect(answer(page)).toContainText('1 × Order: 4711')
  // and a fact that is not true goes out of the answer, until somebody takes that back
  await around(page).locator('[data-fact]', { hasText: 'is built into' }).getByRole('button', { name: 'Not true' }).click()
  await expect(around(page)).toContainText('Taken out of the answers: Pump P-20 is built into Unit U-7')
  await ask(page)
  await expect(answer(page)).toContainText('No approved fact leads to an answer.')
  await around(page).getByRole('button', { name: 'Undo' }).click()
  await expect(around(page).locator('[data-fact]', { hasText: 'is built into' })).toHaveCount(1)
  await ask(page)
  await expect(answer(page)).toContainText('1 × Order: 4711')
})
