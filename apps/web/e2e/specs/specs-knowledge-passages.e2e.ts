/**
 * TRC-6 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): from a citation to the words themselves.
 *
 * - A chip of a chat's answer opens a PDF of 600 pages at page 412 with the sentence marked, within three seconds. The mark
 *   is said and does not rest on its colour. Back leads to the chat, and the address opens the same again.
 * - A chip of an Excel file opens the text at the sheet and the row, and so does a hit of the search, by keyboard.
 * - An address with an old version shows that version and says that a newer one exists; the source of a requirement says that
 *   its words changed; a passage that is not kept says so and the file opens.
 * - Whoever is not in the project gets the page for what does not exist.
 *
 * No agent runs here: the answer is ended as the server ends it, with the citations it finds (`support/chat-turns.ts`).
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { excelFile } from '../../../../packages/file-readers/src/testing/excel-file.ts'
import { pdfFile } from '../../../../packages/file-readers/src/testing/pdf-file.ts'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { finishCiting, shareConnection } from './support/chat-turns.ts'
import { panel, searchFor } from './support/knowledge-page.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDE = 'member@acme.test'

/** The promise of the story: from the press on the chip to the marked sentence. */
const OPENS_MS = 3_000
const PAGES = 600
const rule = (page: number, i: number) => `On page ${page} rule ${i} says that office ${page * 7 + i} keeps the signed form for ten years.`

const filePage = (page: Page) => page.locator('[data-knowledge-file-page]')
const said = (page: Page) => page.locator('[data-passage-said]')
const pdfMark = (page: Page) => page.locator('[data-pdf-mark]')
const textMark = (page: Page) => page.locator('[data-passage-mark]')
const chips = (page: Page) => page.locator('[data-agent-chat] [data-chat-message="agent"] [data-citation="kb"]')

async function press(target: Locator): Promise<void> {
  // a button is off while the row's last change is still saved: a key pressed then does nothing
  await expect(target).toBeEnabled()
  await target.focus()
  await target.press('Enter')
}

async function narrow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  // the page of a PDF is not cut off either: it can be scrolled inside its own frame
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('[data-knowledge-preview]')].every((frame) => frame.getBoundingClientRect().right <= innerWidth))).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** A file of the project, or its next version, Ready. */
async function upload(team: SpecsTeam, projectId: string, name: string, bytes: Uint8Array, contentType: string): Promise<string> {
  const client = clientOf(team)
  const body = { files: [{ name, contentType, sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const made = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
  const put = await fetch(made.url, { method: 'PUT', headers: made.headers, body: Buffer.from(bytes) })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: made.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: made.fileId } })).file.status, { timeout: 120_000, intervals: [500] }).toBe('ready')
  return made.fileId
}

/** A chat of the editor's whose one answer is `text`, open on the page Ask the agent. */
async function openAnswer(team: SpecsTeam, model: ScriptedModel, project: { id: string; key: string }, text: string): Promise<Page> {
  await shareConnection(team, model)
  const { page } = team.people[EDITOR]!
  const client = clientOf(team, team.people[EDITOR]!)
  const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: project.id }, body: {} }, { idempotencyKey: randomUUID() })
  await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: 'Where does the manual say that?' } }, { idempotencyKey: randomUUID() })
  await finishCiting(team.orgId, chat.id, text)
  const item = page.locator(`[data-chat-item="${chat.id}"]`)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/ask`, item)
  await item.click()
  return page
}

test('a chip of a chat opens page 412 of a PDF of 600 pages with the sentence marked, in under three seconds', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Forms', key: 'FRM' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const manual = pdfFile(Array.from({ length: PAGES }, (_, p) => ({ lines: Array.from({ length: 24 }, (_, i) => rule(p + 1, i)) })))
  const file = await upload(team, project.id, 'Manual of forms.pdf', manual, 'application/pdf')
  const sentence = rule(412, 17)
  const page = await openAnswer(team, model, project, `The office keeps it for ten years [kb:${file}# :: ${sentence.split(' ').slice(0, 10).join(' ')}].`)
  const chip = chips(page)
  await expect(chip).toHaveCount(1)
  await expect(chip).toHaveAttribute('href', new RegExp(`/specs/FRM/knowledge/${file}\\?version=1&passage=[0-9a-f-]{36}$`))

  // With the machine to itself (support/alone.ts): beside another worker's test one CI run gave WebKit 5.1 s, then 2.5 s
  const { value: took } = await alone(async () => {
    const started = Date.now()
    await chip.click()
    await expect(pdfMark(page).first()).toBeVisible({ timeout: 20_000 })
    return Date.now() - started
  })
  console.log(`[trc-6] page 412 of ${PAGES} pages with the sentence marked after ${took} ms`)
  expect(took).toBeLessThan(OPENS_MS)
  expect((await pdfMark(page).allTextContents()).join('')).toBe(sentence)
  await expect(pdfMark(page).first()).toBeInViewport()
  await expect(page.locator('[data-pdf-page-label]')).toContainText('412')
  await expect(said(page)).toHaveText('The passage is marked on page 412.')
  await expect(page.locator('[data-passage-state="marked"]')).toHaveRole('status')
  // not by its colour alone: a line stands below the words too
  const line = await pdfMark(page).first().evaluate((mark) => {
    const { borderBottomStyle, borderBottomWidth, borderBottomColor } = getComputedStyle(mark)
    return { borderBottomStyle, borderBottomWidth, isSeen: !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(borderBottomColor) }
  })
  expect(line).toEqual({ borderBottomStyle: 'solid', borderBottomWidth: '2px', isSeen: true })
  await expectNoSeriousViolations(page)
  await narrow(page)

  // the text that agents read, at the same place
  await press(page.locator('[data-knowledge-text-toggle]'))
  await expect(textMark(page)).toContainText(sentence)
  await press(page.locator('[data-passage-go]'))
  await expect(textMark(page).first()).toBeFocused()
  await expectNoSeriousViolations(page)
  await narrow(page)

  await reloadShown(page, team, pdfMark(page).first())
  await expect(said(page)).toHaveText('The passage is marked on page 412.')
  await page.goBack()
  await expect(page.locator('[data-agent-chat]')).toBeVisible()
})

test('a chip of an Excel file and a hit of the search open the text at the sheet and the row', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Terms', key: 'TRM' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const notice = [['Country', 'Notice period', 'Office'], ...Array.from({ length: 400 }, (_, i) => [`Land ${i + 2}`, `${(i % 20) + 10} days`, `Bureau ${i * 3}`])]
  const sheets = [{ name: 'Terms', rows: [['Words'], ['Of use'], ['More']] }, { name: 'Notice', rows: notice }]
  const file = await upload(team, project.id, 'Terms of all countries.xlsx', excelFile({ sheets }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  const page = await openAnswer(team, model, project, `It is 20 days there [kb:${file}#Notice :: Land 312].`)
  await chips(page).click()

  const marked = async () => (await textMark(page).allInnerTexts()).map((words) => words.replace(/\s+/g, ' ').trim())
  const row = textMark(page).first().locator('xpath=ancestor::tr')
  await test.step('the row is marked, on its sheet, under the heading row of the table', async () => {
    await expect(textMark(page).first()).toBeInViewport({ timeout: 15_000 })
    await expect(said(page)).toHaveText('The passage is marked in the text.')
    await expect(page.locator('[data-passage-headings]')).toContainText('Notice')
    await expect(row).toContainText('312')
    await expect(row).toContainText('Land 312')
    await expect(row).toContainText('20 days')
    expect((await marked()).join(' ')).toContain('(start of the passage)')
    await expect(row.locator('xpath=ancestor::table').locator('th')).toHaveText(['Row', 'Country', 'Notice period', 'Office'])
    await expect(page.locator('[data-knowledge-contents]')).toContainText('Terms')
    await expectNoSeriousViolations(page)
    await narrow(page)
  })

  await test.step('a hit of the search, by keyboard', async () => {
    await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/knowledge`, panel(page))
    const hit = (await searchFor(page, 'Land 399')).first()
    await press(hit.getByRole('link').first())
    await expect(filePage(page)).toBeVisible()
    await expect(textMark(page).first()).toBeInViewport({ timeout: 15_000 })
    expect((await marked()).join(' ')).toContain('Land 399')
  })
})

test('an old version says that a newer one exists; changed words and a passage no longer kept say so', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: OUTSIDE, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Refunds', key: 'RFP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const policy = (days: number) => Buffer.from(`# Refund policy\n\nWho may ask for money back.\n\n## Period\n\nA refund is asked for within ${days} days of the purchase.\n\n## Gifts\n\nA gift is refunded to the giver.\n`)
  const file = await upload(team, project.id, 'Refund policy.md', policy(14), 'text/markdown')
  await upload(team, project.id, 'Refund policy.md', policy(30), 'text/markdown')
  const { page } = team.people[VIEWER]!
  const address = `${specsPaths.project(team.orgSlug, project.key)}/knowledge/${file}`

  await openShown(page, team, `${address}?version=1`, filePage(page))
  await expect(page.locator('[data-knowledge-text]')).toContainText('within 14 days')
  await expect(page.locator('[data-knowledge-file-newer="2"]')).toContainText('This is version 1. Version 2 is newer.')
  await expectNoSeriousViolations(page)
  await narrow(page)
  await press(page.locator('[data-knowledge-file-newest]'))
  await expect(page.locator('[data-knowledge-text]')).toContainText('within 30 days')
  await expect(page.locator('[data-knowledge-file-newer]')).toHaveCount(0)

  // a passage that nobody knows: the file opens all the same
  await openShown(page, team, `${address}?version=1&passage=${randomUUID()}`, filePage(page))
  await expect(page.locator('[data-passage-state="not_kept"]')).toContainText('This passage is not kept any more. The file is shown from its start.')
  await expect(page.locator('[data-knowledge-text]')).toContainText('within 14 days')
  // a version that nobody has
  await openShown(page, team, `${address}?version=9`, filePage(page))
  await expect(page.locator('[data-knowledge-file-not-kept="9"]')).toBeVisible()
  await expect(page.locator('[data-knowledge-text]')).toContainText('within 30 days')

  // who may not read the file gets what an address that leads nowhere gets
  const { page: outside, consoleGuard } = team.people[OUTSIDE]!
  consoleGuard.allow(/status of 404/)
  await openShown(outside, team, address, outside.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') }))
  await expect(filePage(outside)).toHaveCount(0)
})
