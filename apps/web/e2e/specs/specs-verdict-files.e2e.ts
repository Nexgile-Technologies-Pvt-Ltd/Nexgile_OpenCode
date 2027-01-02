/**
 * EAS-6 (#2280) in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`; the demo system `policy-demo` on
 * the fake GitHub): **the verdicts of an expert go out as Excel and come back**, in the step Experts of an old system.
 *
 * - **Out, back, decided, taken over, taken back**: a sample for which nobody here grades; the table with its two sheets; what the expert
 *   wrote, row by row; a word that is on no list, a row that is left out, a name that is changed; by keyboard; the figure afterwards, the name
 *   of the expert at the rule; everything back with one press; a second tab; who may what; axe in light and dark; 1440 to 320 px.
 * - **Two experts and files that nobody can use**: both verdicts and both names beside one another, only those that differ; the same file
 *   again; a picture, an OpenDocument file, an empty one, one that broke off, the rules of another sample.
 * - **When something fails**: an answer that takes three seconds and a second press, one that fails and one that never arrives, two people at
 *   once, a rule that somebody grades meanwhile, a sample that is over, the file that is open and deleted elsewhere.
 *
 * What a program or a person does to such a file (25 kinds), two experts, effects, a kill, isolation and 1,100 rows are tested in
 * platform-api (`verdict-files.integration.ts`, `verdict-files/__tests__`).
 */
import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { saved } from './support/document-files.ts'
import { sampledSystem, type SampledArea, type SampledSystem } from './support/rule-samples.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { switchOffSystem } from './support/switched-off.ts'
import { asCsv, openTable, type TableRow } from './support/verdict-files.ts'

const EDITOR = 'editor@acme.test'
const EXPERT = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'
const KEY = 'POL'
const TEAM = [{ email: EDITOR, orgRole: 'editor' }, { email: EXPERT, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }] as const
const ROLES = [[EDITOR, 'editor'], [EXPERT, 'commenter'], [VIEWER, 'viewer']] as const
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const w = (key: string, values?: Record<string, string | number>) => en(`specs.verdictFiles.${key}`, values)
const g = (answer: string) => en(`specs.ruleSamples.graded.${answer}`)

const COSTS: SampledArea = { name: 'costs', title: 'Reminder costs', prefix: 'COS', rules: Array.from({ length: 14 }, (_, i) => `Reminder number ${i + 1} costs ${i + 2}.00 euros.`) }
const LETTERS: SampledArea = { name: 'letters', title: 'Letters', prefix: 'LET', rules: Array.from({ length: 12 }, (_, i) => `Letter number ${i + 1} is sent after ${i + 3} days.`) }
const FEW: SampledArea = { name: 'costs', title: 'Reminder costs', prefix: 'COS', rules: COSTS.rules.slice(0, 5) }

const dialog = (page: Page) => page.locator('dialog[open]')
const excel = (page: Page) => page.locator('[data-verdicts-excel]')
const open = (page: Page, which: 'send' | 'bring') => page.locator(`[data-verdicts-open="${which}"]`)
const at = (page: Page, state: string) => page.locator(`[data-verdicts-page="${state}"]`)
const act = (page: Page, what: string) => page.locator(`[data-verdicts-act="${what}"]`)
const number = (page: Page, show: string) => page.locator(`[data-verdicts-number="${show}"]`)
const rows = (page: Page) => page.locator('[data-verdict-row]')
const rowOf = (page: Page, words: string) => rows(page).filter({ hasText: words })
const said = (page: Page) => page.locator('[data-verdicts-said]')
const note = (page: Page, is: string) => page.locator(`[data-verdicts-note="${is}"]`)
const numbers = async (page: Page, counts: Record<string, number>) => {
  for (const [show, count] of Object.entries(counts)) await expect(number(page, show), show).toHaveAttribute('data-count', String(count))
}
const fits = (page: Page, what: string) => expect.poll(() => sideways(page), { message: `${what} fits` }).toEqual([])
async function fitsEverywhere(page: Page, what: string): Promise<void> {
  // 720 is a page of 1440 pixels that is enlarged to 200 %
  for (const width of [1440, 1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page, `${what} at ${width} px`)
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}
async function isAccessible(page: Page, include = 'main'): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page, { include })
  }
}
const tabTo = async (page: Page, to: Locator, most = 40) => {
  for (let i = 0; i < most; i++) {
    if (await to.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  await expect(to).toBeFocused()
}

/** All rules of the system, for experts without an account. */
async function drawnFor(team: SpecsTeam, s: SampledSystem, instead?: string): Promise<{ sampleId: string; size: number }> {
  const sample = await clientOf(team, team.people[EDITOR]!).call('specs.ruleSamples.create', { params: s.params, body: { systemId: s.systemId, goal: { share: 0.95, within: 0.05 }, personIds: [], ...(instead ? { instead } : {}) } })
  return { sampleId: sample.id, size: sample.size }
}
async function tableOf(team: SpecsTeam, s: SampledSystem, sampleId: string) {
  const answer = await clientOf(team, team.people[EDITOR]!).download('specs.ruleSamples.workbook', { params: { ...s.params, sampleId }, query: { rules: 'all', code: 'false' } })
  return openTable(new Uint8Array(await answer.arrayBuffer()))
}
const broughtBy = (team: SpecsTeam, s: SampledSystem, sampleId: string, name: string, bytes: Uint8Array) =>
  clientOf(team, team.people[EDITOR]!).call('specs.ruleSamples.bringFile', { params: { ...s.params, sampleId }, query: { name } }, { rawBody: { contentType: EXCEL, bytes: new Uint8Array(bytes) } })
const pathOf = (team: SpecsTeam, sampleId: string, fileId: string) => `${specsPaths.project(team.orgSlug, KEY)}/old-system/verdicts/${sampleId}/${fileId}`
/** Chooses a file in the open question and sends it. */
async function bring(page: Page, name: string, bytes: Uint8Array, mimeType = EXCEL): Promise<void> {
  await dialog(page).locator('[data-verdicts-file]').setInputFiles({ name, mimeType, buffer: Buffer.from(bytes) })
  await dialog(page).locator('[data-verdicts-bring]').click()
}

test('EAS-6: a sample goes out as Excel, comes back, is decided, taken over and taken back; by keyboard; a second tab; a reader, an expert with an account, a stranger; axe; narrow', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [...TEAM])
  const s = await sampledSystem(team, fakeGithub, KEY, ROLES, [COSTS, LETTERS])
  const [eddie, mia, victor] = [team.people[EDITOR]!, team.people[EXPERT]!, team.people[VIEWER]!]
  const [editor, expert, viewer] = [eddie.page, mia.page, victor.page]
  const sample = async () => (await clientOf(team, eddie).call('specs.ruleSamples.get', { params: s.params, query: { system: s.systemId } })).sample!

  // drawn for people who have no account here, by keyboard
  await openShown(editor, team, s.url, editor.locator('[data-sample-first]'))
  await editor.locator('[data-sample-first]').click()
  await dialog(editor).locator('[data-sample-outside]').focus()
  await editor.keyboard.press('Space')
  await expect(dialog(editor).locator('[data-sample-people]')).toHaveCount(0)
  await isAccessible(editor, 'dialog[open]')
  await dialog(editor).locator('[data-sample-draw]').focus()
  await editor.keyboard.press('Enter')
  await expect(dialog(editor)).toHaveCount(0)
  await expect(excel(editor)).toHaveAttribute('data-verdicts-excel', 'open')
  await expect(editor.locator('main')).toContainText(w('idle.title'))
  await expect(editor.locator('[data-grade-rule]')).toHaveCount(0)
  const { id: sampleId, size } = await sample()
  expect(size).toBe(26)
  await isAccessible(editor)
  await fitsEverywhere(editor, 'the step')

  // out: two sheets, a row for each rule, with the lines of the program because they were asked for
  await open(editor, 'send').focus()
  await editor.keyboard.press('Enter')
  await isAccessible(editor, 'dialog[open]')
  await fitsEverywhere(editor, 'the question before the file goes out')
  await dialog(editor).locator('[data-verdicts-code]').check()
  const sent = await saved(editor, () => dialog(editor).locator('[data-verdicts-send]').press('Enter'))
  await expect(dialog(editor)).toHaveCount(0)
  await expect(editor.locator('[data-verdicts-sent]')).toHaveText(w('send.done'))
  await expect(open(editor, 'send')).toBeFocused()
  expect(sent.name).toBe('Rules to check, Policy administration, sample 1.xlsx')
  const table = openTable(readFileSync(sent.path))
  expect(table.columns).toEqual(['No.', 'Part', 'Rule', 'In our words', 'An example', 'In the program', 'Verdict', 'What is right instead', 'How sure', 'Remark', 'Filled in by', 'Key (please leave)'].filter((c) => table.columns.includes(c)))
  expect(table.rows.map((r) => r.words).toSorted()).toEqual([...COSTS.rules, ...LETTERS.rules].toSorted())
  expect(table.how.join('\n')).toContain('“Policy administration”')

  // the expert fills it in: the last two stay empty
  const REMARK = '=HYPERLINK("https://evil.test") <b>since March</b> 🙂 עברית'
  const say = (row: TableRow, i: number) =>
    [
      { verdict: 'RIGHT ' },
      { verdict: 'Wrong', right: `${row.words.slice(0, -1)}, but not in May.`, remark: REMARK },
      { verdict: 'Partly right', right: `${row.words.slice(0, -1)}, at the latest.`, sure: 'Fairly sure' },
      { verdict: 'I do not know' },
      { verdict: 'hm, maybe' },
    ][i] ?? (i < size - 2 ? { verdict: 'Right' } : null)
  const filled = table.fill(say, 'Kim Expert')

  // back, by keyboard: without a file it says so
  await open(editor, 'bring').click()
  await dialog(editor).locator('[data-verdicts-bring]').focus()
  await editor.keyboard.press('Enter')
  await expect(dialog(editor).locator('[data-verdicts-file]')).toHaveAccessibleDescription(new RegExp(w('bring.fileMissing')))
  await expect(dialog(editor).locator('[data-verdicts-file]')).toBeFocused()
  await isAccessible(editor, 'dialog[open]')
  await fitsEverywhere(editor, 'the question for the file')
  await bring(editor, 'Rules from Kim <b>.xlsx', filled)
  await expect(at(editor, 'read')).toBeVisible({ timeout: 30_000 })
  await expect(editor).toHaveURL(new RegExp(`/old-system/verdicts/${sampleId}/[0-9a-f-]{36}$`))
  const url = new URL(editor.url()).pathname
  await expect(editor.locator('[data-verdicts-about]')).toContainText('Rules from Kim <b>.xlsx')
  await expect(editor.locator('[data-verdicts-about]')).toContainText('Kim Expert')
  await numbers(editor, { take: size - 3, differ: 0, changed: 0, problem: 1, empty: 2 })
  await expect(act(editor, 'take')).toHaveText(w('act.take_other', { number: size - 3 }))
  // nothing has changed yet
  expect((await sample()).graded).toBe(0)

  // what the expert wrote stands as it was typed, and what becomes of it beside it
  const [right, wrong, partly, unknown, maybe] = table.rows as [TableRow, TableRow, TableRow, TableRow, TableRow]
  await expect(rowOf(editor, right.words)).toContainText(w('does.confirm'))
  await expect(rowOf(editor, wrong.words)).toContainText(REMARK)
  await expect(rowOf(editor, wrong.words).getByRole('link', { name: /evil/ })).toHaveCount(0)
  await expect(rowOf(editor, wrong.words)).toContainText(w('does.suggest'))
  await expect(rowOf(editor, partly.words)).toContainText(w('sure.fairly'))
  await expect(rowOf(editor, unknown.words)).toContainText(w('does.stays_open'))
  await isAccessible(editor)
  await fitsEverywhere(editor, 'the page')
  // a phone has no room for the button at the top: it stands below the numbers
  await expect(editor.locator('[data-verdicts-take]')).toBeHidden()
  await editor.setViewportSize({ width: 390, height: 800 })
  await expect(editor.locator('[data-verdicts-take]')).toHaveText(w('act.take_other', { number: size - 3 }))
  await expect(act(editor, 'take')).toBeHidden()
  await editor.setViewportSize({ width: 1280, height: 900 })

  // the row that is not understood: where it stands in the file, and what it means
  await editor.locator('[data-verdicts-problems]').focus()
  await editor.keyboard.press('Enter')
  await expect(rows(editor)).toHaveCount(1)
  await expect(editor).toHaveURL(/\?show=problem$/)
  await expect(rows(editor)).toContainText(w('row.sheet', { sheet: 'Verdicts', row: maybe.row }))
  await expect(rows(editor)).toContainText(w('problem.unknown_word', { said: 'hm, maybe' }))
  await isAccessible(editor)
  await editor.locator('[data-verdict-means]').selectOption('right')
  await numbers(editor, { take: size - 2, problem: 0 })
  await expect(editor.locator('[data-verdicts-none]')).toHaveText(w('list.none'))
  await editor.locator('[data-verdicts-all]').click()
  await expect(rowOf(editor, maybe.words)).toContainText(w('row.youSaid', { answer: g('right') }))
  await rowOf(editor, maybe.words).locator('[data-verdict-act="undo"]').click()
  await numbers(editor, { take: size - 3, problem: 1 })
  await rowOf(editor, maybe.words).locator('[data-verdict-means]').selectOption('nearly')
  await numbers(editor, { take: size - 2, problem: 0 })
  // one is left out, and taken after all; the focus stays in its row
  const leave = rowOf(editor, unknown.words).locator('.verdicts-leave')
  await expect(leave).toHaveAccessibleName(w('ask.leaveOutOf', { rule: unknown.ref }))
  // the numbers are new before the rows are read again, and a row cannot be decided until then
  await expect(leave).toBeEnabled()
  await leave.focus()
  await editor.keyboard.press('Enter')
  await numbers(editor, { take: size - 3, left_out: 1 })
  await expect.poll(() => editor.evaluate(() => document.activeElement?.closest('[data-verdict-row]') !== null)).toBe(true)
  await rowOf(editor, unknown.words).getByRole('button', { name: w('ask.takeAfterAllOf', { rule: unknown.ref }) }).click()
  await numbers(editor, { take: size - 2 })
  // the name of the expert
  await act(editor, 'name').click()
  await expect(editor.getByLabel(w('who.title'))).toBeFocused()
  await editor.getByLabel(w('who.title')).fill('')
  await editor.locator('[data-verdicts-expert-save]').click()
  await expect(editor.getByLabel(w('who.title'))).toHaveAccessibleDescription(new RegExp(w('who.missing')))
  await editor.getByLabel(w('who.title')).fill('Kim Berger')
  await editor.keyboard.press('Enter')
  await expect(editor.locator('[data-verdicts-about]')).toContainText('Kim Berger')

  // a second tab, a reader, somebody who only grades, and somebody of another organisation
  const tab = await eddie.context.newPage()
  await openShown(tab, team, url, at(tab, 'read'))
  await numbers(tab, { take: size - 2 })
  await openShown(viewer, team, s.url, viewer.locator('[data-old-step="experts"]'))
  await expect(excel(viewer)).toHaveCount(0)
  for (const reader of [viewer, expert]) {
    await openShown(reader, team, url, reader.getByRole('heading', { level: 1, name: w('title') }))
    await expect(rows(reader)).toHaveCount(0)
    await expect(reader.locator('main')).not.toContainText('Kim Berger')
  }
  const stranger = await browser.newContext()
  try {
    const page = await stranger.newPage()
    await signInAs(page, OUTSIDER, url)
    await expect(page.locator('main')).toBeVisible()
    await expect(page.locator('body')).not.toContainText('Kim Berger')
    await expect(page.locator('body')).not.toContainText('Policy administration')
  } finally {
    await stranger.close()
  }

  // taken over by keyboard: every verdict counts, in both tabs
  await act(editor, 'take').focus()
  await editor.keyboard.press('Enter')
  await expect(at(editor, 'taken')).toBeVisible({ timeout: 30_000 })
  await expect(said(editor)).toContainText(w('said.taken_other', { number: size - 2 }))
  await expect(at(tab, 'taken')).toBeVisible({ timeout: 30_000 })
  await expect(note(editor, 'writing')).toHaveCount(0, { timeout: 30_000 })
  await numbers(editor, { take: size - 2 })
  await expect(rowOf(editor, right.words)).toContainText(w('does.confirm'))
  await isAccessible(editor)
  const after = await sample()
  expect([after.answers, after.unknown, after.experts]).toEqual([{ right: size - 6, nearly: 2, wrong: 1, handbook: 0 }, 1, [{ name: 'Kim Berger', graded: size - 2 }]])

  // the sample knows them: the figure, the file, and the name at the rule
  await openShown(tab, team, s.url, tab.locator('[data-sure-figure]'))
  await expect(tab.locator('[data-verdict-file-state="taken"]')).toContainText('Kim Berger')
  await expect(tab.locator('[data-verdict-file-state="taken"]')).toContainText(w('files.verdicts_other', { number: size - 2 }))
  await expect(tab.locator('main')).toContainText('Kim Berger')
  await isAccessible(tab)

  // #2544: once the system is switched off all of it is read still, and nothing more is brought, taken back or deleted
  const turnOn = await switchOffSystem(team.orgId, s.params.projectId)
  await openShown(tab, team, s.url, tab.locator('[data-verdict-file-state="taken"]'))
  await expect(tab.locator('main')).toContainText('Kim Berger')
  await expect(tab.locator('[data-verdicts-open], [data-sample-join], [data-old-next]')).toHaveCount(0)
  await isAccessible(tab)
  await tab.locator('[data-verdict-file-state="taken"]').getByRole('link').click()
  await expect(at(tab, 'taken')).toBeVisible({ timeout: 30_000 })
  await expect(rowOf(tab, right.words)).toContainText(w('does.confirm'))
  await expect(tab.locator('[data-verdicts-act], [data-verdicts-take]')).toHaveCount(0)
  await isAccessible(tab)
  await turnOn()
  await openShown(tab, team, s.url, tab.locator('[data-verdicts-open="bring"]'))
  await expect(tab.locator('[data-old-next]')).toBeVisible()

  // all of it back with one press
  await act(editor, 'back').focus()
  await editor.keyboard.press('Enter')
  await expect(at(editor, 'taken_back')).toBeVisible({ timeout: 30_000 })
  await expect(said(editor)).toContainText(w('said.back'))
  await expect(note(editor, 'removing')).toHaveCount(0, { timeout: 30_000 })
  expect((await sample()).graded).toBe(0)
  await expect(tab.locator('[data-verdict-file-state="taken_back"]')).toBeVisible({ timeout: 30_000 })
  await expect(tab.locator('[data-sure-figure]')).toHaveCount(0)
  await isAccessible(editor)
  await fitsEverywhere(editor, 'a file that was taken back')
  await tab.close()
})

test('EAS-6: two experts beside one another, the same file again, and files that nobody can use', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [...TEAM])
  const s = await sampledSystem(team, fakeGithub, KEY, ROLES, [FEW])
  const { page: editor, consoleGuard } = team.people[EDITOR]!
  const { sampleId, size } = await drawnFor(team, s)
  const table = await tableOf(team, s, sampleId)
  const kims = table.fill(() => ({ verdict: 'Right' }), 'Kim')
  const other = table.rows[1]!
  const jonas = table.fill((_, i) => (i === 1 ? { verdict: 'Falsch', right: 'Reminders cost nothing.', remark: 'Not since 2019.' } : { verdict: 'ja' }), 'Jonas')

  // what cannot be read says why, and the question stays open
  consoleGuard.allow(/Failed to load resource/)
  await openShown(editor, team, s.url, open(editor, 'bring'))
  await open(editor, 'bring').click()
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
  for (const [name, bytes, fault] of [
    ['photo.xlsx', png, 'picture'],
    ['empty.xlsx', new Uint8Array(), 'empty'],
    ['cut.xlsx', kims.slice(0, 900), 'unreadable'],
    ['shopping.csv', new TextEncoder().encode('Milk,Bread\r\n1,2\r\n'), 'not_verdicts'],
  ] as const) {
    await bring(editor, name, bytes)
    await expect(dialog(editor).locator('[data-verdicts-file]'), name).toHaveAccessibleDescription(new RegExp(w(`fault.${fault}`).replace(/[.()]/g, '\\$&')))
  }
  await isAccessible(editor, 'dialog[open]')

  // the first expert, taken over; the same file again says nothing new
  await bring(editor, 'Kim.xlsx', kims)
  await expect(at(editor, 'read')).toBeVisible({ timeout: 30_000 })
  const first = new URL(editor.url()).pathname
  await act(editor, 'take').click()
  await expect(at(editor, 'taken')).toBeVisible({ timeout: 30_000 })
  await act(editor, 'another').click()
  await bring(editor, 'Kim again.xlsx', kims)
  await expect(at(editor, 'read')).toBeVisible({ timeout: 30_000 })
  expect(new URL(editor.url()).pathname).not.toBe(first)
  await numbers(editor, { take: 0, same: size })
  await expect(act(editor, 'take')).toHaveAttribute('aria-disabled', 'true')
  await expect(act(editor, 'take')).toHaveAccessibleDescription(w('act.nothing'))
  // and once more before anybody took it over: it is the one that is open
  const again = new URL(editor.url()).pathname
  await act(editor, 'another').click()
  await bring(editor, 'Kim a third time.xlsx', kims)
  await expect(dialog(editor)).toHaveCount(0)
  expect(new URL(editor.url()).pathname).toBe(again)

  // the second one: a German table, and one rule that the two see in another way
  await act(editor, 'another').click()
  await bring(editor, 'Jonas.xlsx', jonas)
  await expect(at(editor, 'read')).toBeVisible({ timeout: 30_000 })
  await expect(editor.locator('[data-verdicts-about]')).toContainText('Jonas')
  await numbers(editor, { take: size, differ: 1, problem: 0, empty: 0 })
  await number(editor, 'differ').click()
  await expect(number(editor, 'differ')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(editor)).toHaveCount(1)
  await expect(rows(editor)).toContainText(other.words)
  await expect(rows(editor).locator('.verdicts-verdict')).toContainText(`${g('wrong')} / ${g('right')}`)
  await expect(rows(editor).locator('[data-verdict-by="2"]')).toHaveText('Jonas, Kim')
  await expect(rows(editor)).toContainText('Not since 2019.')
  await expect(rows(editor)).toContainText(w('does.question'))
  await isAccessible(editor)
  // back and forward keep what is shown
  await number(editor, 'take').click()
  await expect(rows(editor)).toHaveCount(size)
  await editor.reload()
  await expect(number(editor, 'take')).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 })
  await act(editor, 'take').click()
  await expect(at(editor, 'taken')).toBeVisible({ timeout: 30_000 })
  await numbers(editor, { differ: 1 })

  // the rules of another sample: which one it is, and the way there
  const { sampleId: next } = await drawnFor(team, s, sampleId)
  expect(next).not.toBe(sampleId)
  await openShown(editor, team, `${s.url}&sample=${next}`, open(editor, 'bring'))
  await open(editor, 'bring').click()
  await bring(editor, 'Kim of last time.xlsx', table.fill(() => ({ verdict: 'Wrong' }), 'Kim'))
  await expect(dialog(editor).locator('[data-verdicts-file]')).toHaveAccessibleDescription(new RegExp(w('fault.other_sample', { number: 1 })))
  await dialog(editor).locator('[data-verdicts-other]').click()
  await expect(editor).toHaveURL(new RegExp(`sample=${sampleId}`))
  // that one is over: its files are there, and nothing more goes out
  await expect(excel(editor)).toHaveAttribute('data-verdicts-excel', /^(enough|all|ended)$/)
  await expect(open(editor, 'send')).toHaveCount(0)
  await open(editor, 'bring').click()
  await bring(editor, 'Kim of last time.xlsx', table.fill((_, i) => (i === 0 ? { verdict: 'Wrong' } : null), 'Kim'))
  await expect(at(editor, 'read')).toBeVisible({ timeout: 30_000 })
  await expect(note(editor, 'late')).toHaveText(w('note.late'))
  await numbers(editor, { take: 1, changes: 1 })
  await expect(rowOf(editor, table.rows[0]!.words)).toContainText(w('row.before', { name: 'Kim', answer: g('right') }))
})

test('EAS-6: when something fails: slow, refused, no connection, two people at once, a rule that is graded meanwhile, a file that is gone', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [...TEAM])
  const s = await sampledSystem(team, fakeGithub, KEY, ROLES, [FEW])
  const eddie = team.people[EDITOR]!
  const { page: editor, consoleGuard } = eddie
  const client = clientOf(team, eddie)
  consoleGuard.allow(/ERR_(FAILED|INTERNET_DISCONNECTED)|Failed to load resource/)
  const { sampleId, size } = await drawnFor(team, s)
  const table = await tableOf(team, s, sampleId)
  const nameless = table.fill((_, i) => (i === 0 ? { verdict: 'Wrong' } : { verdict: 'Right' }))

  // the file goes nowhere, then the platform refuses it, then it takes three seconds: what was entered stays
  await openShown(editor, team, s.url, open(editor, 'bring'))
  await open(editor, 'bring').click()
  await dialog(editor).getByLabel(w('bring.expert')).fill('Kim')
  await editor.route('**/files?*', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await bring(editor, 'Kim.xlsx', nameless)
  await expect(dialog(editor).getByRole('alert')).toBeVisible()
  await expect(dialog(editor).getByLabel(w('bring.expert'))).toHaveValue('Kim')
  await editor.unroute('**/files?*')
  let brought = 0
  await editor.route('**/files?*', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    brought += 1
    await new Promise((resolve) => setTimeout(resolve, 3000))
    await route.continue()
  })
  await dialog(editor).locator('[data-verdicts-bring]').click()
  await expect(dialog(editor).locator('[data-verdicts-bring]')).toHaveText(w('bring.busy'))
  await dialog(editor).locator('[data-verdicts-bring]').click({ force: true, noWaitAfter: true }).catch(() => {})
  await expect(at(editor, 'read')).toBeVisible({ timeout: 30_000 })
  expect(brought).toBe(1)
  await editor.unroute('**/files?*')
  const url = new URL(editor.url()).pathname
  const fileId = url.split('/').at(-1)!

  // two people press at the same moment: it happens once, and the second one is told
  const admin = await eddie.context.newPage()
  await openShown(admin, team, url, act(admin, 'take'))
  await editor.route('**/take', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.continue()
  })
  const second = editor.waitForResponse((r) => r.url().endsWith('/take'))
  await act(editor, 'take').click()
  await expect(act(editor, 'take')).toHaveText(w('act.taking'))
  await act(admin, 'take').click()
  await expect(at(admin, 'taken')).toBeVisible({ timeout: 30_000 })
  expect((await second).status()).toBe(409)
  await expect(at(editor, 'taken')).toBeVisible({ timeout: 30_000 })
  await expect(editor.locator('main')).toContainText(w('error.file_state'))
  await editor.unroute('**/take')
  const { file } = await client.call('specs.ruleSamples.file', { params: { ...s.params, sampleId, fileId }, query: { show: 'all' } })
  expect([file.state, file.verdicts]).toEqual(['taken', size])
  await admin.close()
  // taking it back fails once: it says so, and the next press does it
  await editor.route('**/back', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"no"}}' }))
  await expect(act(editor, 'back')).not.toHaveAttribute('aria-disabled', 'true', { timeout: 30_000 })
  await act(editor, 'back').click()
  await expect(editor.locator('.web-request-error')).toBeVisible()
  await expect(at(editor, 'taken')).toBeVisible()
  await editor.unroute('**/back')
  await act(editor, 'back').click()
  await expect(at(editor, 'taken_back')).toBeVisible({ timeout: 30_000 })

  // Jonas says something else in the meantime: whoever looked before is told, and looks again
  const kim = (await broughtBy(team, s, sampleId, 'Kim 2.xlsx', table.fill(() => ({ verdict: 'Right' }), 'Kim'))).file
  const jonas = (await broughtBy(team, s, sampleId, 'Jonas.xlsx', table.fill(() => ({ verdict: 'Wrong' }), 'Jonas'))).file
  await openShown(editor, team, pathOf(team, sampleId, jonas.id), act(editor, 'take'))
  await numbers(editor, { take: size, differ: 0 })
  await editor.route('**/api/v1/events*', (route) => route.abort())
  await editor.route(`**/files/${jonas.id}?*`, (route) => (route.request().method() === 'GET' ? route.abort() : route.continue()))
  await client.call('specs.ruleSamples.takeFile', { params: { ...s.params, sampleId, fileId: kim.id }, body: { seen: kim.seen } })
  await editor.unroute(`**/files/${jonas.id}?*`)
  await act(editor, 'take').click()
  await expect(number(editor, 'differ')).toHaveAttribute('data-count', String(size), { timeout: 30_000 })
  // a page that heard of it before the press takes the file over with that press; every other one waits for the next
  await expect(at(editor, 'taken').or(editor.locator('[data-verdicts-act="take"]:not([aria-disabled="true"])')).first()).toBeVisible({ timeout: 30_000 })
  if (await at(editor, 'read').count()) await act(editor, 'take').click()
  await expect(at(editor, 'taken')).toBeVisible({ timeout: 30_000 })

  // deleted elsewhere while it is open; and an address that leads nowhere
  const last = (await broughtBy(team, s, sampleId, 'Last.xlsx', table.fill((_, i) => (i === 0 ? { verdict: 'hm' } : null), 'Lea'))).file
  await openShown(editor, team, pathOf(team, sampleId, last.id), rows(editor).first())
  await expect(act(editor, 'take')).toHaveAttribute('aria-disabled', 'true')
  await client.call('specs.ruleSamples.dropFile', { params: { ...s.params, sampleId, fileId: last.id } })
  await editor.reload()
  await expect(editor.locator('[data-verdicts-unreadable]')).toContainText(w('error.gone'), { timeout: 30_000 })
  await editor.locator('[data-verdicts-unreadable]').getByRole('link').click()
  await expect(editor).toHaveURL(/old-system/)

  // a table that somebody typed again, without a name in it: it asks who it was before it can be taken over
  await openShown(editor, team, s.url, open(editor, 'bring'))
  await open(editor, 'bring').click()
  await bring(editor, 'typed.csv', asCsv(table.rows.map((r) => [r.words, 'ok', '', '', ''])), 'text/csv')
  await expect(editor.locator('[data-verdicts-who="needed"]')).toBeVisible({ timeout: 30_000 })
  await expect(act(editor, 'take')).toHaveAttribute('aria-disabled', 'true')
  await tabTo(editor, editor.getByLabel(w('who.title')))
  await editor.keyboard.type('Aisha')
  await editor.keyboard.press('Enter')
  await expect(act(editor, 'take')).not.toHaveAttribute('aria-disabled', 'true')
  await expect(editor.locator('[data-verdicts-about]')).toContainText('Aisha')
  // deleted on the page: back at the sample
  await editor.locator('[data-page-bar-menu]').click()
  await editor.getByRole('menuitem', { name: w('act.delete') }).click()
  await dialog(editor).getByRole('button', { name: w('delete.save') }).click()
  await expect(editor).toHaveURL(/step=experts/)
  await expect(editor.locator('[data-verdict-file]')).toHaveCount(3)
})
