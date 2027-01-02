/** A knowledge base as a file: out of the area for tests, and into the one for real work (docs/agents/knowledge-bases.md, "A base as a file"). */
import { readFileSync, writeFileSync } from 'node:fs'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { BASE_AREA, type GivenText, handIn, madeBase, rule } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

/** Where it arrives. */
const THERE = 'letterpress'
const main = (page: Page): Locator => page.getByRole('main')
const card = (page: Page): Locator => page.locator('[data-saved-base]')
const ROLES = { [BASE_AREA]: ['administrator', 'support'], [THERE]: ['administrator', 'support'] }

/** What the Runtime says to whoever is signed in. */
const asks = (page: Page, bench: Bench, area: string, base: string) => async (path = ''): Promise<any> => (await page.request.get(`${bench.address}/api/v1/areas/${area}/knowledge-bases/${base}${path}`)).json()
const send = async (context: BrowserContext, bench: Bench, area: string, base: string, path: string, method: 'POST' | 'PATCH', data: object): Promise<void> => {
  const answer = await context.request.fetch(`${bench.address}/api/v1/areas/${area}/knowledge-bases/${base}${path}`, { method, headers: { origin: new URL(bench.address).origin }, data })
  if (!answer.ok()) throw new Error(`${path}: ${answer.status()} ${await answer.text()}`)
}
/** Saves it on its page, and gives the file as it lies on the computer then. */
async function saveOn(page: Page, bench: Bench, area: string, base: string, to: string): Promise<string> {
  await page.goto(`${bench.address}/areas/${area}/knowledge-bases/${base}`)
  await main(page).getByRole('button', { name: 'Save as a file' }).click()
  const comes = page.waitForEvent('download')
  await main(page).getByRole('link', { name: 'Save the file' }).click()
  const file = await comes
  expect(file.suggestedFilename()).toBe(`${base}-${(await asks(page, bench, area, base)()).inUse}.zip`)
  await file.saveAs(to)
  return to
}
const DOCUMENTS: GivenText[] = [
  { ...rule('travel/hotels ☂'), title: 'Hotels', address: 'https://intranet.example/hotels', fields: { country: ['DE', 'AT'] }, changedOn: '2026-11-02T08:00:00.000Z' },
  { ...rule('refunds', 30), readers: ['role:support'] },
  { ...rule('pay of the board'), readers: ['role:board', 'person:somebody'] },
]

test('a base that was good in one area stands in another one with everything: its documents, who may read each, how it is searched, and its questions', async ({ page, context, bench }, info) => {
  test.slow()
  const base = await madeBase(bench, { title: 'Rules for travel', about: 'What a trip may cost.', labels: ['travel'], examples: ['What may a hotel cost?'], searchers: ['support'], changes: [DOCUMENTS] })
  await bench.signInAs(context, 'Ada Admin', ROLES)
  await handIn(bench, context, base, 'trains.md', '---\nclass: second\n---\n# Trains\n\nSecond class, also for long ways.')
  await send(context, bench, BASE_AREA, base, '/settings', 'PATCH', { limit: 3, length: 900, by: 'words' })
  await send(context, bench, BASE_AREA, base, '/questions', 'POST', { question: 'What does a late order cost?', right: [{ document: 'refunds', text: 'An order that comes late is refunded with 30 percent of its price.' }] })
  await send(context, bench, BASE_AREA, base, '/questions', 'POST', { question: 'Which class on a train, "first" or second?\nAnd at night?', right: [{ document: 'trains.md' }] })
  const before = asks(page, bench, BASE_AREA, base)

  // the one that this person may not read stays out, and the page says so
  await page.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${base}`)
  await main(page).getByRole('button', { name: 'Save as a file' }).click()
  await expect(main(page)).toContainText('3 documents, ')
  await expect(main(page)).toContainText('1 document stays out, because you may not read it.')
  const file = await saveOn(page, bench, BASE_AREA, base, info.outputPath('saved.zip'))
  await expect(main(page)).toContainText('The file is not encrypted')
  await expectAccessible(page)

  await page.goto(`${bench.address}/areas/${THERE}/knowledge-bases`)
  await main(page).getByRole('button', { name: 'New knowledge base' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('[data-chooser="saved"]').setInputFiles(file)
  await expect(dialog).toContainText('These fields are filled in from “Rules for travel”.')
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Rules for travel')
  await expectAccessible(page)
  await dialog.getByRole('combobox', { name: 'Owner' }).selectOption('support')
  await dialog.getByRole('button', { name: 'Make it' }).click()
  await expect(page).toHaveURL(new RegExp(`/areas/${THERE}/knowledge-bases/${base}$`))

  await expect(card(page)).toContainText('The saved knowledge base “Rules for travel”')
  await expect(card(page)).toContainText('3 documents come.')
  await expect(card(page)).toContainText('1 of them is only for some people, and stays so: support.')
  await expect(card(page)).toContainText('2 known questions come after them.')
  await expectAccessible(page)
  // nothing is there before somebody has said so
  const after = asks(page, bench, THERE, base)
  expect((await after()).latest).toBe(0)
  await card(page).getByRole('button', { name: 'Take it in' }).click()
  await expect(card(page)).toContainText('“Rules for travel” is taken in', { timeout: 30_000 })
  await expect(card(page)).toContainText('2 known questions came.')

  const said = async (ask: typeof before) => (await ask('/documents?limit=200')).documents.map(({ name, title, address, changedOn, type, readers }: any) => ({ name, title, address, changedOn, type, readers }))
  const mine = (await said(before)).filter(({ name }: { name: string }) => name !== 'pay of the board')
  expect(mine).toHaveLength(3)
  expect(await said(after)).toEqual(mine)
  for (const { name } of mine) {
    const one = async (ask: typeof before) => { const { texts, fields } = await ask(`/document?${new URLSearchParams({ name })}`); return { texts, fields } }
    expect(await one(after)).toEqual(await one(before))
  }
  expect((await after('/settings')).settings).toEqual((await before('/settings')).settings)
  // it was searched so from the first document on, so none was read a second time
  expect((await after()).latest).toBe(1)
  const known = async (ask: typeof before) => (await ask('/questions')).questions.map(({ question, marks }: any) => ({ question, marks })).toSorted((a: any, b: any) => (a.question < b.question ? -1 : 1))
  expect(await known(after)).toEqual(await known(before))
  expect(await after()).toMatchObject({ title: 'Rules for travel', about: 'What a trip may cost.', labels: ['travel'], examples: ['What may a hotel cost?'], owner: 'support', editors: [], searchers: [] })

  // the same file once more, dropped among the others: nothing is new
  await card(page).getByRole('button', { name: 'Close' }).click()
  await page.locator('[data-chooser="files"]').setInputFiles([file])
  await expect(card(page)).toContainText('What is here already stays.')
  await card(page).getByRole('button', { name: 'Take it in' }).click()
  await expect(page.getByRole('region', { name: 'Files that you are adding' })).toContainText('3 of them say the same as before', { timeout: 30_000 })
  expect((await after()).latest).toBe(1)
})

test('into a base with documents nobody gets to read more than before, and what stays out is named', async ({ page, context, bench }, info) => {
  const from = await madeBase(bench, { title: 'Handbook', searchers: ['support'], changes: [[{ ...rule('open'), title: 'Open to all' }, { ...rule('refunds', 30), title: 'Refunds', readers: ['role:support', 'role:board'] }, { ...rule('notes'), title: 'Notes', readers: ['role:support'] }]] })
  const to = await madeBase(bench, { area: THERE, title: 'Handbook of the house', searchers: ['support'], changes: [[{ ...rule('open', 10), readers: ['role:support'] }, { ...rule('notes', 10), readers: ['role:approver'] }, rule('own')]] })
  await bench.signInAs(context, 'Ada Admin', ROLES)
  const file = await saveOn(page, bench, BASE_AREA, from, info.outputPath('saved.zip'))
  await page.goto(`${bench.address}/areas/${THERE}/knowledge-bases/${to}`)
  await page.locator('[data-chooser="saved"]').setInputFiles(file)
  await expect(card(page)).toContainText('2 documents come.')
  await expect(card(page)).toContainText('This area does not know the role board.')
  await expect(card(page)).toContainText('1 document stays out. It is here already for other people, and nobody may read both.')
  await expect(card(page).getByRole('listitem')).toHaveText(['Notes'])
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(card(page)).toContainText('Die gespeicherte Wissensbasis „Handbook“')
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
  }
  await card(page).getByRole('button', { name: 'Übernehmen', exact: true }).click()
  await expect(card(page)).toContainText('„Handbook“ ist übernommen', { timeout: 30_000 })
  const { documents } = await asks(page, bench, THERE, to)('/documents?limit=200')
  expect(documents.map(({ name, readers, version }: any) => [name, readers, version])).toEqual([['notes', ['role:approver'], 1], ['open', ['role:support'], 2], ['own', null, 1], ['refunds', ['role:support', 'role:board'], 2]])
})

test('a file that broke off, and one that is something else, bring nothing, and whoever only searches cannot save one', async ({ page, context, bench }, info) => {
  const from = await madeBase(bench, { title: 'Handbook', searchers: ['support', 'approver'], changes: [[rule('open')]] })
  await bench.signInAs(context, 'Ada Admin', ROLES)
  const file = readFileSync(await saveOn(page, bench, BASE_AREA, from, info.outputPath('saved.zip')))
  const to = await madeBase(bench, { area: THERE })
  await page.goto(`${bench.address}/areas/${THERE}/knowledge-bases/${to}`)
  const choose = async (name: string, bytes: Buffer): Promise<void> => {
    writeFileSync(info.outputPath(name), bytes)
    await page.locator('[data-chooser="saved"]').setInputFiles(info.outputPath(name))
  }
  await choose('half.zip', file.subarray(0, Math.floor(file.length / 2)))
  await expect(main(page).getByRole('alert')).toContainText('This is no saved knowledge base.')
  await choose('without-begin.zip', file.subarray(60))
  await expect(main(page).getByRole('alert')).toContainText('A part of this file is missing or broken, so nothing was taken in.')
  await expect(card(page)).toHaveCount(0)
  expect((await asks(page, bench, THERE, to)()).latest).toBe(0)

  await bench.signInAs(context, 'Peggy Approver', { [BASE_AREA]: ['approver'] })
  await page.goto(`${bench.address}/areas/${BASE_AREA}/knowledge-bases/${from}`)
  await expect(main(page)).toContainText('Rule for open')
  await expect(main(page).getByRole('button', { name: 'Save as a file' })).toHaveCount(0)
  for (const path of ['/whole', '/whole/file']) expect((await page.request.get(`${bench.address}/api/v1/areas/${BASE_AREA}/knowledge-bases/${from}${path}`)).status()).toBe(403)
})
