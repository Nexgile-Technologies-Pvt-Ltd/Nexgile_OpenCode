/**
 * What an agent of a draft puts beside its conversation under "Try it" (TLK-1, docs/agents/sheets.md#in-studio): charts, tables, documents and pages, with their versions.
 *
 * - The whole way once with the real Runtime and a scripted model: a chart, its lines, another version, one by hand that goes along with the next message, one that is refused.
 * With a made-up Runtime that tells the sheets as the real one does:
 * - Every kind: a page that runs nothing and reaches nothing, a document, a diagram, a picture, a program text. One that is too long for Studio, one of a newer kind, a source.
 * - By hand: taken back, kept over a reload, moved behind a version that the agent made meanwhile, refused, two models that each have their own.
 * - What stands in a sheet is asked for when somebody opens it, and not before.
 * - Over the conversation on a phone (390 and 320 px), the keyboard, axe in both themes, on paper, and a viewer.
 *
 * With SHEET_PICTURES=<folder> it writes pictures of the pane.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { type TrySheet, trySheetKey } from '@nexgile/agent-spec/studio-link'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { example, makeProject, type TextFile } from './support/projects.ts'
import { startConnected } from './support/runtime-program.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { REAL_AREA, triesPath, tryArea, TryRuntime, value, type ToldStep, type TryOrder } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'cht', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'cht', false)
  await leaveStudio(page, org)
})

type About = NonNullable<NonNullable<ToldStep['talk']>['sheets']>[number]
type Content = TrySheet['content']
const AT = '2027-01-04T10:00:03.000Z'
const about = (sheet: number, version: number, kind: string, title: string | null, more: Partial<About> = {}): About => ({ sheet, version, kind, title, by: 'agent', basedOn: version > 1 ? version - 1 : null, at: AT, ...more })
/** Its entry, which the Runtime tells once. */
const inside = (sheet: number, version: number, content: Content, picture?: string): ToldStep =>
  ({ key: trySheetKey({ sheet, version }), kind: 'sheet', id: 'answer', state: 'done', startedAt: AT, endedAt: AT, output: value({ content, ...(picture && { picture }) }) }) as unknown as ToldStep
const SOLD: Extract<Content, { kind: 'table' }>['data'] = {
  columns: [{ title: 'Month', kind: 'month' }, { title: 'Lamps', kind: 'number', unit: 'EUR', how: 'sum' }, { title: 'Bulbs', kind: 'number', unit: 'EUR', how: 'sum' }],
  rows: [['2026-01', '42100.00', '31050.00'], ['2026-02', '48300.50', '33200.00'], ['2026-03', '45000.00', '38400.00']],
  sources: [],
}
const TABLE: Content = { kind: 'table', data: SOLD }

const turnover = (page: Page, org: StudioOrg) => makeProject(page.request, org, 'Turnover', example('turnover'))
/** With a second model, so that two of them can be tried side by side. */
const withSmall = (files: TextFile[]): TextFile[] => files.map((file) => (file.path === 'models.yaml' ? { ...file, content: file.content.replace(/^models:\n/m, 'models:\n  small: { description: A quick one }\n') } : file))
const connect = (page: Page, org: StudioOrg) => TryRuntime.connect(page.request, org, 'Berlin', { areas: [REAL_AREA, tryArea({ chat: true })], link: 7 })
const send = async (page: Page, text: string): Promise<void> => {
  await page.locator('[data-chat-text]').fill(text)
  await page.keyboard.press('Enter')
}
const column = (page: Page, role = ''): Locator => page.locator(`[data-chat-column="${role}"]`)
const lastAnswer = (page: Page, role = ''): Locator => column(page, role).locator('[data-answer]').last()
const beside = (page: Page): Locator => page.locator('aside[data-chat-sheet="beside"]')
const over = (page: Page): Locator => page.locator('dialog[data-chat-sheet="over"]')
const card = (place: Locator, name: string | RegExp): Locator => place.locator('[data-chat-sheets]').getByRole('button', { name })
const linesOf = async (sheet: Locator): Promise<string[]> => (await sheet.getByRole('grid').getByRole('row').allInnerTexts()).map((line) => line.replace(/\s*[\t\n]\s*/g, ' | ').trim())
const sheetsOf = (order: TryOrder) => (order as TryOrder & { chat: { sheets?: { open?: object; changes?: Array<{ sheet: number; change: object }> } } }).chat.sheets
/** The agent answers with these sheets. */
async function answers(runtime: TryRuntime, { id }: Pick<TryOrder, 'id'>, text: string, sheets: About[] = [], contents: ToldStep[] = [], more: object = {}): Promise<void> {
  const talk = { text, by: 'agent', sources: [], firstWordMs: 420, waitedMs: 0, ...(sheets.length > 0 && { sheets }) }
  await runtime.tell(id, { steps: [{ key: 'answer', kind: 'agent', state: 'done', endedAt: '2027-01-04T10:00:04.000Z', talk, ...more } as unknown as ToldStep, ...contents], costUsd: '0.0121' })
  await runtime.end(id, { result: { state: 'done', output: null, problem: null, costUsd: '0.0121', startedAt: '2027-01-04T10:00:00.000Z', endedAt: '2027-01-04T10:00:04.000Z' } })
}
/** A conversation whose first answer has these sheets. */
async function begun(page: Page, org: StudioOrg, sheets: About[], contents: ToldStep[], more: object = {}): Promise<{ runtime: TryRuntime; project: { id: string }; first: TryOrder }> {
  const project = await turnover(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await send(page, 'What did we sell?')
  const [first] = await runtime.take()
  await answers(runtime, first!, 'Here it is.', sheets, contents, more)
  await expect(lastAnswer(page)).toHaveAttribute('data-answer-state', 'done')
  return { runtime, project, first: first! }
}
async function changeCell(sheet: Locator, row: number, column: number, is: string): Promise<void> {
  await sheet.getByRole('grid').getByRole('row').nth(row).getByRole('gridcell').nth(column).dblclick()
  await sheet.page().keyboard.press('ControlOrMeta+a')
  await sheet.page().keyboard.type(is)
  await sheet.page().keyboard.press('Enter')
}
/** Writes the text of a document anew. */
async function writeText(sheet: Locator, text: string, version: number): Promise<void> {
  await sheet.locator('[data-sheet-edit]').click()
  await sheet.getByRole('textbox', { name: en('studio.try.sheet.edit.text') }).fill(text)
  await sheet.getByRole('button', { name: `Make version ${version}` }).click()
}
async function saved(sheet: Locator, as: string): Promise<{ name: string; text: string }> {
  await sheet.locator('[data-sheet-save] > summary').click()
  const [download] = await Promise.all([sheet.page().waitForEvent('download'), sheet.locator(`[data-sheet-as=${as}]`).click()])
  return { name: download.suggestedFilename(), text: await readFile(await savedAt(download), 'utf8') }
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.SHEET_PICTURES) await page.screenshot({ path: join(process.env.SHEET_PICTURES, `${name}.png`) })
}

test('the whole way with the real Runtime: a chart, the lines that one looks at, versions of the agent and by hand, and what is refused', async ({ page, org }) => {
  test.setTimeout(150_000)
  page.setDefaultTimeout(10_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const project = await turnover(page, org)
  const runtime = await startConnected(page.request, org, 'sheets-runtime-program.ts', 'Berlin')
  const says = (...script: unknown[]): Promise<void> => runtime.tell(JSON.stringify(script))
  const heard = async (): Promise<string> => String(JSON.parse(await runtime.asks('heard')))
  try {
    const data = [{ source: 1, columns: [{ title: 'Month', field: 'month' }, { title: 'Turnover', field: 'amount', how: 'sum', unit: 'EUR' }], split: 'product' }]
    await says({ tool: 'list-turnover', input: { first: '2026-01', last: '2026-03' } }, { tool: 'show-sheet', input: { kind: 'chart', title: 'Turnover by month', data, chart: { form: 'columns' } } }, 'Both grew [source 1].')
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await send(page, 'Make me a chart of the turnover by month.')
    const sheet = beside(page)
    await expect(sheet.getByRole('heading', { name: 'Turnover by month' })).toBeVisible({ timeout: 30_000 })
    await expect(sheet.locator('[data-sheet-chart=columns] svg')).toBeVisible()
    expect(await linesOf(sheet)).toEqual(['Month | Lamps (EUR) | Bulbs (EUR)', 'Jan 2026 | 42,100.00 | 31,050.00', 'Feb 2026 | 48,300.50 | 33,200.00', 'Mar 2026 | 45,000.00 | 38,400.00'])
    await expect(page.locator('[data-sheet-live]')).toHaveText('“Turnover by month”, version 1, is ready.')
    // the settings of the conversation give way to it, and come back
    await expect(page.locator('[data-chat-beside]')).toHaveCount(0)
    await expect(lastAnswer(page)).toHaveAttribute('data-answer-state', 'done')
    await expectAccessible(page)
    await picture(page, 'chart')
    // the source opens with what was read
    await sheet.getByRole('button', { name: /^From “.*(1)\)$/ }).click()
    await expect(page.getByRole('dialog')).toContainText('2026-01')
    await page.keyboard.press('Escape')
    await expect(sheet).toBeVisible()

    // which lines somebody looks at goes along with what they ask
    await expect(page.locator('[data-open-sheet="1"]')).toHaveText('The agent sees “Turnover by month”, version 1, as you have it open.')
    const lamps = sheet.getByRole('columnheader', { name: /^Lamps/ })
    await lamps.getByRole('button').click()
    await lamps.getByRole('button').click()
    await expect(lamps).toHaveAttribute('aria-sort', 'descending')
    expect((await linesOf(sheet))[1]).toContain('48,300.50')
    await says({ tool: 'show-sheet', input: { sheet: 1, chart: { form: 'line' } } }, 'As a line.')
    await send(page, 'As a line please.')
    await expect(sheet.locator('[data-sheet-version="2"]')).toBeVisible({ timeout: 30_000 })
    await expect(lastAnswer(page)).toContainText('As a line.')
    expect(await heard()).toMatch(/The person has sheet 1 open now, version 1\..*They have sorted it by Lamps, the largest first\./s)
    await lamps.getByRole('button').click()
    await expect(lamps).toHaveAttribute('aria-sort', 'none')

    // by hand: a version at once, which nobody else has until the next message
    await expect(lastAnswer(page)).toHaveAttribute('data-answer-state', 'done')
    await changeCell(sheet, 1, 1, '1.234,50')
    await sheet.getByRole('button', { name: 'Make version 3' }).click()
    await expect(sheet.locator('[data-sheet-version="3"]')).toBeVisible()
    await expect(sheet.locator('[data-sheet-by-hand="waits"]')).toBeVisible()
    await expect(page.locator('[data-changes-wait="1"]')).toBeVisible()
    expect((await linesOf(sheet))[1]).toContain('1,234.50')
    await expectAccessible(page)
    await picture(page, 'by-hand')
    await says('I see 1,234.50 in January.')
    await send(page, 'What stands in January now?')
    await expect(lastAnswer(page)).toContainText('I see 1,234.50')
    await expect(page.locator('[data-changes-wait], [data-sheet-by-hand]')).toHaveCount(0)
    const third = await heard()
    expect(third).toMatch(/The person has sheet 1 open now, version 3/)
    expect(third).toContain('1234.50')
    expect((await linesOf(sheet))[1]).toContain('1,234.50')

    // what may not reach the agent is refused with its message, and nothing of it is lost
    await sheet.locator('[data-sheet-edit]').click()
    await sheet.getByRole('textbox', { name: en('studio.try.sheet.edit.title') }).fill('Paid to DE89 3704 0044 0532 0130 00')
    await sheet.getByRole('button', { name: 'Make version 4' }).click()
    await says('This must not be said.')
    await send(page, 'And now?')
    await expect(lastAnswer(page)).toContainText('What you have changed by hand was not taken', { timeout: 30_000 })
    await expect(sheet.locator('[data-sheet-by-hand="waits"]')).toBeVisible()
    await sheet.locator('[data-sheet-take-back]').click()
    await expect(sheet.locator('[data-sheet-version="3"]')).toBeVisible()
    await expect(page.locator('[data-changes-wait]')).toHaveCount(0)
    // everything is there after a reload, from the cards
    await page.reload()
    await expect(card(column(page), /^Turnover by month/)).toHaveCount(2)
    await expect(beside(page)).toHaveCount(0)
    await card(column(page), /^Turnover by month/).first().click()
    await expect(beside(page).locator('[data-sheet-version="1"]')).toBeVisible()
    await expect(beside(page).getByRole('grid')).toContainText('42,100.00')
    await beside(page).getByRole('button', { name: en('studio.try.sheet.close') }).click()
    await expect(card(column(page), /^Turnover by month/).first()).toBeFocused()
    await expect(page.locator('[data-chat-beside]')).toBeVisible()
  } finally {
    await runtime.close()
  }
})

test('each kind is shown as what it is: a page that runs nothing, a document, a diagram, a picture, a program text, and what Studio cannot show', async ({ page, org, cspGuard, consoleGuard, requestGuard }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 900 })
  // the browser says what it does not let out or run, Safari without the words of the rule, and the test counts what gets out
  for (const guard of [cspGuard, consoleGuard]) guard.allow(/evil\.example\.test|script-src 'none'|Refused to execute a script .* script-src directive/)
  requestGuard.allow('https://evil.example.test')
  const asked: string[] = []
  await page.route('https://evil.example.test/**', async (route) => {
    asked.push(route.request().url())
    await route.abort()
  })
  const PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>Offer</title><style>h1 { color: rgb(1, 2, 3) }</style></head><body><h1>Offer</h1><p>Two lamps</p></body></html>'
  const HOSTILE = '<!doctype html><html><body><h1 id="h">Open</h1><img src="https://evil.example.test/a.png"><script>document.getElementById("h").textContent = "ran"; fetch("https://evil.example.test/b")</script><form action="https://evil.example.test/c"><button>Send</button></form></body></html>'
  const LEAVES = '<!doctype html><html><head><meta http-equiv="refresh" content="0;url=https://evil.example.test/d"></head><body><h1>Away</h1></body></html>'
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  await begun(page, org, [
    about(1, 1, 'page', 'An offer'), about(2, 1, 'document', 'The report'), about(3, 1, 'diagram', 'The way'), about(4, 1, 'picture', 'The lamp'), about(5, 1, 'code', 'The query'), about(6, 1, 'table', 'Too long'),
    about(7, 1, 'hologram', 'From tomorrow'), about(8, 1, 'page', 'From a Runtime that cleans nothing'), about(9, 1, 'page', 'One that leaves'),
  ], [
    inside(1, 1, { kind: 'page', html: PAGE, refused: [{ what: 'script', text: 'alert(1)', times: 2 }] }), inside(2, 1, { kind: 'document', text: '# Sold\n\nLamps sold **well**.\n\n| Month | EUR |\n|---|---|\n| May | 1,00 |' }),
    inside(3, 1, { kind: 'diagram', text: 'graph LR\n A-->', drawn: null, problem: 'line 2: nothing stands behind the arrow' }), inside(4, 1, { kind: 'picture', file: 'f-1', name: 'lamp.png', media: 'image/png', shows: 'A lamp' }, PNG),
    inside(5, 1, { kind: 'code', text: 'select <b>1</b>', language: 'sql' }), { ...inside(6, 1, TABLE), output: { cut: '{"content":', bytes: 9_000_000 } } as ToldStep,
    { ...inside(7, 1, TABLE), output: value({ content: { kind: 'hologram', beams: 3 } }) } as ToldStep, inside(8, 1, { kind: 'page', html: HOSTILE, refused: [] }), inside(9, 1, { kind: 'page', html: LEAVES, refused: [] }),
  ])
  await expect(card(column(page), /./)).toHaveCount(9)
  await card(column(page), /^An offer/).click()
  const sheet = beside(page)
  const frame = sheet.locator('iframe')
  // its own origin has no session, no way to the page around it, and the document in it no scripts
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
  await expect(frame).toHaveAttribute('src', /^http:\/\/127\.0\.0\.1:5181\/frame\.html#/)
  await expect(sheet.frameLocator('iframe').getByRole('heading', { name: 'Offer' })).toBeVisible()
  await expect(sheet.frameLocator('iframe').getByRole('heading', { name: 'Offer' })).toHaveCSS('color', 'rgb(1, 2, 3)')
  // what was taken out of it, and that it has no way out
  await expect(sheet).toContainText(en('studio.try.sheet.closed'))
  await expectAccessible(page)
  await picture(page, 'page')
  expect((await saved(sheet, 'html')).text).toContain('Two lamps')

  // the Runtime cleans a page before anybody gets it. The frame of Studio does not rely on it
  await card(column(page), /^From a Runtime that cleans nothing/).click()
  await expect(sheet.frameLocator('iframe').getByRole('heading', { name: 'Open' })).toBeVisible()
  await sheet.frameLocator('iframe').getByRole('button', { name: 'Send' }).click()
  await holds(() => sheet.frameLocator('iframe').getByRole('heading').first().textContent(), 'Open', 500, 'the page in the frame')
  await card(column(page), /^One that leaves/).click()
  await holds(() => asked, [], 1_000, 'what got out')

  await card(column(page), /^The report/).click()
  await expect(sheet.getByRole('heading', { name: 'Sold' })).toBeVisible()
  await expect(sheet.locator('strong')).toHaveText('well')
  expect((await saved(sheet, 'md')).text).toContain('Lamps sold **well**.')
  await card(column(page), /^The way/).click()
  await expect(sheet).toContainText('line 2: nothing stands behind the arrow')
  await expect(sheet.locator('pre')).toContainText('A-->')
  await card(column(page), /^The lamp/).click()
  await expect(sheet.getByRole('img', { name: 'A lamp' })).toHaveJSProperty('naturalWidth', 1)
  await card(column(page), /^The query/).click()
  await expect(sheet.locator('pre')).toHaveText('select <b>1</b>')
  await card(column(page), /^Too long/).click()
  await expect(sheet.locator('[data-sheet-too-long]')).toHaveText(en('studio.try.beside.long'))
  await expect(sheet.locator('[data-sheet-waits]')).toHaveCount(0)
  await card(column(page), /^From tomorrow/).click()
  await expect(sheet).toContainText(en('studio.try.sheet.gone'))
  // of that one nothing can be changed, saved or compared
  await expect(sheet.locator('[data-sheet-edit]')).toHaveCount(0)
})

test('by hand: a version waits, is taken back, stays over a reload, goes behind one that the agent made meanwhile, and each model has its own', async ({ page, org }) => {
  test.slow()
  page.setDefaultTimeout(10_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const project = await makeProject(page.request, org, 'Turnover', withSmall(example('turnover')))
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await page.locator('[data-another-model]').click()
  await expect(page.locator('[data-chat-model]')).toHaveCount(2)
  await send(page, 'What did we sell?')
  const [main, small] = await runtime.take(2)
  await answers(runtime, main!, 'Here it is.', [about(1, 1, 'table', 'Sold')], [inside(1, 1, TABLE)])
  await answers(runtime, small!, 'And here.', [about(1, 1, 'document', 'Sold too')], [inside(1, 1, { kind: 'document', text: 'Lamps sold well.' })])
  await expect(lastAnswer(page, 'small')).toHaveAttribute('data-answer-state', 'done')
  const sheet = beside(page)
  await expect(sheet).toBeVisible()
  await card(column(page), /^Sold/).click()
  await changeCell(sheet, 1, 1, '1')
  // what is written and is no version yet stays while they look at something else
  await card(column(page, 'small'), /^Sold too/).click()
  await expect(sheet).toContainText('Lamps sold well.')
  await card(column(page), /^Sold/).click()
  await sheet.getByRole('button', { name: 'Make version 2' }).click()
  await expect(page.locator('[data-changes-wait="1"]')).toBeVisible()
  await sheet.locator('[data-sheet-take-back]').click()
  await expect(sheet.locator('[data-sheet-version="1"]')).toBeVisible()
  await expect(page.locator('[data-sheet-live]')).toHaveText(en('studio.try.beside.takenBack'))
  await expect(page.locator('[data-changes-wait]')).toHaveCount(0)

  await changeCell(sheet, 1, 1, '77')
  await sheet.getByRole('button', { name: 'Make version 2' }).click()
  await card(column(page, 'small'), /^Sold too/).click()
  await writeText(sheet, 'Lamps sold **very** well.', 2)
  await expect(sheet.locator('strong')).toHaveText('very')
  await expect(page.locator('[data-changes-wait="2"]')).toBeVisible()
  await page.reload()
  await expect(page.locator('[data-changes-wait="2"]')).toBeVisible()

  // each model gets its own, and only the one whose sheet is open hears of that
  await card(column(page), /^Sold/).click()
  await sheet.getByRole('button', { name: 'Go to version 2' }).click()
  await send(page, 'And now?')
  const [mainNext, smallNext] = await runtime.take(2)
  expect(sheetsOf(mainNext!)).toEqual({ open: { sheet: 1, version: 2 }, changes: [{ sheet: 1, change: { from: 1, newest: 1, cells: [{ line: 0, column: 1, is: '77' }] } }] })
  expect(sheetsOf(smallNext!)).toEqual({ changes: [{ sheet: 1, change: { from: 1, newest: 1, text: 'Lamps sold **very** well.' } }] })
  await expect(sheet.locator('[data-sheet-by-hand="sent"]')).toBeVisible()
  // nothing is changed under the pen of the agent
  await expect(sheet.locator('[data-sheet-edit]')).toHaveCount(0)
  await expect(sheet.locator('[data-sheet-not-now]')).toBeVisible()
  // the first takes it and makes one of its own, and the second refuses its message
  const mine = { ...SOLD, byHand: [{ row: '2026-01', column: 'Lamps', was: '42100.00', is: '77' }] } as unknown as typeof SOLD
  await answers(runtime, mainNext!, 'Done.', [about(1, 2, 'table', 'Sold', { by: 'person' }), about(1, 3, 'table', 'Sold and more')], [inside(1, 2, { kind: 'table', data: mine }), inside(1, 3, TABLE)])
  await runtime.end(smallNext!.id, { failed: 'input_refused', message: 'What you have changed by hand was not taken, and so the message was not sent.' })
  await expect(page.locator('[data-changes-wait="1"]')).toBeVisible()
  await expect(sheet.locator('[data-sheet-version="3"]')).toBeVisible()
  await expect(sheet.locator('[data-sheet-by-hand]')).toHaveCount(0)
  await card(column(page, 'small'), /^Sold too/).click()
  await expect(sheet).toContainText('Version 1 of 2')

  // the agent has made another version while the one of the person waits: it goes behind it, and is still made of the first one
  await writeText(sheet, 'Mine.', 3)
  await expect(page.locator('[data-changes-wait="2"]')).toBeVisible()
})

test('what stands in a sheet is asked for when somebody opens it, a viewer sees it and changes nothing, and with a failure on the way it is tried again', async ({ page, org, browser, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/Failed to load resource/)
  await page.setViewportSize({ width: 1440, height: 900 })
  await addMember(org, 'viewer@acme.test', 'viewer')
  const { project, first } = await begun(page, org, [about(1, 1, 'table', 'Sold')], [inside(1, 1, TABLE)])
  const looks: string[] = []
  const address = `${triesPath(org, project, { chat: first.id })}`
  await page.route('**/tries/**', async (route) => {
    const answer = await route.fetch()
    const text = await answer.text()
    if (text.includes('42100.00')) looks.push(new URL(route.request().url()).pathname.split('/tries/')[1]!)
    await route.fulfill({ response: answer, body: text })
  })
  await page.goto(address)
  await expect(card(column(page), /^Sold/)).toBeVisible()
  await expect(beside(page)).toHaveCount(0)
  // the conversation comes without what stands in its sheets
  expect(looks.filter((path) => path.startsWith('chats'))).toEqual([])
  const one = new RegExp(`/tries/${first.id}(?:[/?]|$)`)
  await page.route(one, (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Away.', requestId: 'r-1' } } }))
  await card(column(page), /^Sold/).click()
  const problem = beside(page).locator('[data-studio-problem]')
  await expect(problem).toBeVisible()
  await page.unroute(one)
  await problem.getByRole('button', { name: en('common.retry') }).click()
  await expect(beside(page).getByRole('grid')).toBeVisible()
  await expect.poll(() => new Set(looks)).toEqual(new Set([first.id]))

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', address)
    await card(column(theirs), /^Sold/).click()
    await expect(beside(theirs).getByRole('grid')).toContainText('42,100.00')
    await expect(beside(theirs).locator('[data-sheet-edit], [data-sheet-not-now]')).toHaveCount(0)
    await expect(beside(theirs).locator('[data-sheet-save]')).toBeVisible()
    await expectNoSeriousViolations(theirs)
  } finally {
    await context.close()
  }
})

test('on a phone it stands over the conversation, the keyboard reaches everything, and on paper it stands alone', async ({ page, org }) => {
  test.slow()
  page.setDefaultTimeout(10_000)
  await page.setViewportSize({ width: 390, height: 800 })
  const long: Content = { kind: 'document', text: Array.from({ length: 120 }, (_, at) => `Paragraph ${at + 1} about lamps.`).join('\n\n') }
  const { runtime } = await begun(page, org, [about(1, 1, 'table', 'Sold'), about(2, 1, 'document', 'مرحبا 👋 The long report')], [inside(1, 1, TABLE), inside(2, 1, long)])
  // where it would cover what somebody reads, it comes only when they ask for it
  await expect(over(page)).toHaveCount(0)
  await expect(page.locator('[data-sheet-live]')).not.toBeEmpty()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await card(column(page), /^Sold/).focus()
    await page.keyboard.press('Enter')
    await expect(over(page)).toBeVisible()
    await expect(over(page).getByRole('grid')).toBeVisible()
    await expectNoSidewaysScroll(page, `a sheet at ${width} px`)
    await expectAccessible(page)
    await picture(page, `phone-${width}`)
    await page.keyboard.press('Escape')
    await expect(over(page)).toHaveCount(0)
    await expect(card(column(page), /^Sold/)).toBeFocused()
  }
  // closed, it is still the one that the person means, until they say that it is not
  await expect(page.locator('[data-open-sheet="1"]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the line above the message')
  await page.locator('[data-leave-sheet]').click()
  await expect(page.locator('[data-along-with]')).toHaveCount(0)
  await send(page, 'Thank you')
  const [next] = await runtime.take()
  expect(sheetsOf(next!)).toBeUndefined()
  await answers(runtime, next!, 'You are welcome.')

  // large on a wide window, and back
  await page.setViewportSize({ width: 1440, height: 900 })
  await card(column(page), /The long report/).click()
  await expect(beside(page)).toBeVisible()
  await beside(page).getByRole('button', { name: en('studio.try.sheet.large') }).click()
  await expect(over(page)).toBeVisible()
  await expect(beside(page)).toHaveCount(0)
  await expectAccessible(page)
  await picture(page, 'large')
  // on paper: all of it, and nothing of the page behind it
  await page.emulateMedia({ media: 'print' })
  const seen = await page.evaluate(() => ({
    page: getComputedStyle(document.querySelector('#main')!.closest('body > *')!).display, whole: document.documentElement.scrollHeight,
    last: [...document.querySelectorAll('dialog p')].find((one) => one.textContent === 'Paragraph 120 about lamps.')!.getBoundingClientRect().height > 0,
  }))
  expect(seen).toMatchObject({ page: 'none', last: true })
  expect(seen.whole).toBeGreaterThan(3_000)
  await page.emulateMedia({ media: 'screen' })
  await page.keyboard.press('Escape')
  await expect(beside(page)).toBeVisible()
  await expect(over(page)).toHaveCount(0)
  // "Print" makes it large first, and small again afterwards
  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = String(document.querySelectorAll('dialog[data-chat-sheet="over"]').length); window.dispatchEvent(new Event('afterprint')) } })
  await beside(page).locator('[data-sheet-save] > summary').click()
  await beside(page).locator('[data-sheet-as=print]').click()
  await expect(page.locator('body')).toHaveAttribute('data-printed', '1')
  await expect(beside(page)).toBeVisible()
})
