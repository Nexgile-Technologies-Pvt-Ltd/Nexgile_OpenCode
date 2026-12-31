/** Google Docs and Google Tasks in depth (#2143) on the page of Google Workspace: words, rows, comments, proposals and tasks, with the made-up account of the area. */
import type { Bench } from './support/bench.ts'
import { expect, test } from './support/bench.ts'
import { settled } from './support/settled.ts'
import { details, done, form, looksRight, main, open, press, told, tries, yes } from './support/tries.ts'

const DOCUMENT = 'The document'
const BLOCK = 'Mark of the block'
/** The name is another one in each test, because the tests share the made-up company. */
const own = (name: string): string => `${name} ${Date.now() % 1_000_000}`
const paper = async (bench: Bench, name: string, text: string): Promise<string> => ((await bench.tell('googleWorkspace', { command: 'file', in: 'adam', name, type: 'document', text })) as { id: string }).id
const textOf = async (bench: Bench, id: string): Promise<string> => ((await bench.tell('googleState', {})) as { documents: Array<{ id: string; text: string }> }).documents.find((one) => one.id === id)!.text
/** Somebody else types at the start of the document. */
const types = (bench: Bench, document: string, text: string): Promise<unknown> => bench.tell('googleWorkspace', { command: 'change_document', document, requests: [{ insertText: { location: { index: 1 }, text } }] })
/** The mark of the block or the row in which these words stand, as the page tells it. */
async function markOf(page: Parameters<typeof press>[0], document: string, words: string): Promise<string> {
  const found = await press(page, 'Find in a document', { [DOCUMENT]: document, 'The words': words })
  await done(found)
  return /\bb\d+(?:r\d+)?-[a-z0-9]{9}(?:\.\d+of\d+)?/.exec(await found.innerText())![0]
}
/** Presses the way back that an answer offers. */
async function takeBack(page: Parameters<typeof press>[0], name: string): Promise<void> {
  await tries(page).first().getByRole('link', { name }).click()
  await settled(page)
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await done(tries(page).first())
}
const CONTRACT = '# Contract\n\nWe deliver 200 pieces for **9,400 EUR** until Friday.\n\n| Piece | Price |\n| --- | --- |\n| Bolt | 4 EUR |\n| Nut <b> & "2" | 9,400 EUR |\n\nThe end.'

test('new words go into the right paragraph although people type, and one press takes them back', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  const document = await paper(bench, own('Contract'), CONTRACT)
  await open(page, bench, context, 'papers', 'replace-text')
  const block = await markOf(page, document, 'until Friday')
  await types(bench, document, 'Typed by Eddie.\n')
  const changed = await press(page, 'Replace text', { [DOCUMENT]: document, [BLOCK]: block, 'The new words': 'We deliver 200 pieces for 9,900 EUR until Monday.' }, { empty: ['The words that go'] })
  await done(changed)
  // it stands one block further down than the agent has read
  expect(block).toMatch(/^b2-/)
  await expect(changed).toContainText('Blocks that stand somewhere else now, because somebody was faster')
  await expect(changed).toContainText(/b3-\w{9}/)
  await looksRight(page)
  const after = await textOf(bench, document)
  expect([after.startsWith('Typed by Eddie.\nContract\n'), after.includes('for 9,900 EUR until Monday.\n'), after.split('9,400 EUR').length]).toEqual([true, true, 2])
  await takeBack(page, 'Put a document back as it was')
  expect(await textOf(bench, document)).toContain('We deliver 200 pieces for 9,400 EUR until Friday.')
  expect(await textOf(bench, document)).toContain('Typed by Eddie.')
})

test('whoever says yes to a new price sees each place with its words of now and those afterwards, and with the yes they stand there', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  const name = own('Contract <b> & "2" عقد')
  const document = await paper(bench, name, CONTRACT)
  await open(page, bench, context, 'papers', 'read-document')
  const { id: sponsor } = (await (await page.request.get(`${bench.address}/api/v1/me`)).json()) as { id: string }
  await bench.tell('priceOfPaper', { area: 'workbench', sponsor })
  const { runId } = await bench.tell('speaks', { area: 'workbench', workflow: 'reword', input: { document, find: '9,400 EUR', text: '9,900 EUR' } })
  await bench.signInAs(context, 'Olivia Operator', { workbench: ['operator'] })
  let id = ''
  await expect.poll(async () => (id = ((await (await page.request.get(`${bench.address}/api/v1/areas/workbench/inbox?limit=100`)).json()).entries as Array<{ id: string; run: string }>).find((one) => one.run === runId)?.id ?? ''), { timeout: 20_000 }).not.toBe('')
  await page.goto(`${bench.address}/areas/workbench/inbox/${id}`)
  await settled(page)
  await expect(main(page)).toContainText('We deliver 200 pieces for 9,400 EUR until Friday.')
  await expect(main(page)).toContainText('We deliver 200 pieces for 9,900 EUR until Friday.')
  // a price alone says nothing, so the row and the column of a cell are named
  await expect(main(page)).toContainText('Nut <b> & "2", Price')
  await looksRight(page)
  expect(await textOf(bench, document)).not.toContain('9,900 EUR')
  await page.waitForTimeout(800)
  await main(page).getByRole('button', { name: 'Write the new price', exact: true }).click()
  await expect.poll(async () => (await textOf(bench, document)).split('9,900 EUR').length - 1, { timeout: 20_000 }).toBe(2)
  expect(await textOf(bench, document)).not.toContain('9,400 EUR')
})

test('whoever deletes a row sees its cells, and when somebody has written into it since, it stays', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  const document = await paper(bench, own('Prices'), CONTRACT)
  await open(page, bench, context, 'papers', 'delete-table-row')
  const row = await markOf(page, document, 'Nut')
  const asked = await press(page, 'Delete a row of a table', { [DOCUMENT]: document, 'Mark of the row': row })
  await expect(asked).toHaveAttribute('data-state', 'waits')
  await expect(asked).toContainText('Nut <b> & "2"')
  await expect(asked).toContainText('9,400 EUR')
  await looksRight(page)
  await yes(asked)
  expect(await textOf(bench, document)).not.toContain('Nut')
  await takeBack(page, 'Put a document back as it was')
  expect(await textOf(bench, document)).toContain('Nut <b> & "2"')

  const again = await press(page, 'Delete a row of a table', { [DOCUMENT]: document, 'Mark of the row': await markOf(page, document, 'Nut') })
  await expect(again).toHaveAttribute('data-state', 'waits')
  await bench.tell('googleWorkspace', { command: 'change_document', document, requests: [{ replaceAllText: { containsText: { text: 'Nut', matchCase: true }, replaceText: 'Screw' } }] })
  await page.waitForTimeout(800)
  await again.getByRole('button', { name: 'Yes, do it', exact: true }).click()
  await expect(again).toHaveAttribute('data-state', 'failed', { timeout: 30_000 })
  expect(await textOf(bench, document)).toContain('Screw <b> & "2"')
})

test('a comment is written, answered and settled, and a proposal is made and taken back', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  const document = await paper(bench, own('Offer'), CONTRACT)
  await open(page, bench, context, 'papers', 'write-comment')
  const block = await markOf(page, document, 'until Friday')
  const said = await press(page, 'Write a comment', { [DOCUMENT]: document, [BLOCK]: block, 'The words that it is about': '9,400 EUR', 'What it says': 'Is this net? 🙂' }, { empty: ['Who has to do something'] })
  await done(said)
  const comment = await told(said, 'Number of the comment')
  await done(await press(page, 'Answer a comment', { [DOCUMENT]: document, 'Number of the comment': comment, 'What it says': 'Yes, without tax.' }))
  await done(await press(page, 'Settle a comment', { [DOCUMENT]: document, 'Number of the comment': comment }))
  await looksRight(page)
  const before = await textOf(bench, document)
  const proposed = await press(page, 'Propose a change', { [DOCUMENT]: document, 'The words that go': '9,400 EUR', [BLOCK]: block, 'The new words': '9,900 EUR' })
  await done(proposed)
  await takeBack(page, 'Take a proposal back')
  expect(await textOf(bench, document)).toBe(before)
})

test('a task is written down, gets another day, is done, goes away after a yes and comes back', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  await open(page, bench, context, 'papers', 'make-task')
  const title = own('Call Müller & Söhne <b>')
  const made = await press(page, 'Make a task', { Title: title, Day: '2027-03-28' }, { empty: ['Note', 'List', 'Number of the task of which', 'Number of the task behind'] })
  await done(made)
  const task = await told(made, 'Number of the task')
  const tasks = async () => ((await bench.tell('googleState', {})) as { task_lists: Array<{ tasks: Array<{ title: string; due: string | null; done: unknown }> }> }).task_lists.flatMap((one) => one.tasks).filter((one) => one.title === title)
  await done(await press(page, 'Change a task', { 'Number of the task': task, Day: '2027-10-31' }, { empty: ['Title', 'Note'] }))
  expect((await tasks()).map(({ due }) => String(due).slice(0, 10))).toEqual(['2027-10-31'])
  await done(await press(page, 'Finish a task', { 'Number of the task': task }))
  expect((await tasks()).map((one) => Boolean(one.done))).toEqual([true])
  const thrown = await press(page, 'Delete a task', { 'Number of the task': task })
  await expect(thrown).toHaveAttribute('data-state', 'waits')
  await expect(thrown).toContainText(title)
  await looksRight(page)
  await yes(thrown)
  await takeBack(page, 'Bring a task back')
  const found = await press(page, 'Find tasks', { 'Words in the title': title }, { empty: ['List', 'Due on this day or later', 'Due on this day or earlier'] })
  await expect(found).toContainText(title)
})

test('the actions stand under their headings with what they need, in both languages, and long names in every writing fit', async ({ page, context, bench }) => {
  test.setTimeout(120_000)
  const name = `${'عقد طويل '.repeat(8)}${'Verlängerungsvertragsentwurf'.repeat(4)}`.slice(0, 200)
  const document = await paper(bench, name, 'שלום עולם\n\n👩‍👩‍👧 family')
  await open(page, bench, context, 'papers', 'read-document')
  const read = await press(page, 'Read a document', { [DOCUMENT]: document })
  await expect(read).toContainText('שלום עולם')
  await looksRight(page)
  const starts = main(page).getByRole('table', { name: 'Starts a run' })
  await expect(starts.getByRole('link', { name: 'A document was changed' })).toBeVisible()
  await expect(starts.getByRole('link', { name: 'A task is due today' })).toBeVisible()
  const about = main(page).getByRole('combobox', { name: 'What it is about' })
  const list = main(page).getByRole('table', { name: 'Actions' })
  for (const [part, first, count] of [['Docs: read', 'List the places of a template', 3], ['Docs: change', 'Make a document from a template', 23], ['Docs: beside people', 'Write a comment', 10], ['Google Tasks', 'See the lists of tasks', 13]] as const) {
    await about.selectOption(part)
    await expect(list.getByRole('link')).toHaveCount(count)
    await expect(list.getByRole('link').first()).toHaveText(first)
  }
  await about.selectOption('Docs: change')
  await list.getByRole('link', { name: 'Replace text', exact: true }).click()
  await expect(details(page, 'Replace text')).toContainText('https://www.googleapis.com/auth/documents')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page)).toContainText('Text ersetzen')
  await looksRight(page)
})
