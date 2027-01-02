/**
 * SCP-1's demands of a tender on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - The whole way with a tender of 300 demands in the customer's Excel file: a list of it, read by the rules, 100 demands
 *   refused at once and taken back with one press, one answered, and the customer's own file with the answers.
 * - A requirement that answers a demand: met needs it or a reason; its document shows the demand in the text and in the
 *   side panel; a deleted requirement opens the demand again and says why, and it comes back with the text.
 * - What the agent proposed is accepted in the demand and for several at once; what was declined is gone.
 * - A second version of the tender: other words, a new demand and one that is gone, each decided.
 * - Two people at one demand: nothing is overwritten without asking.
 * - Who sees what: a Viewer reads and exports; another organisation finds nothing; the switch off leaves the lists
 *   readable.
 * - SCP-7: the controls of a standard whose text may not be copied are made by hand; one that is not relevant needs a
 *   reason; a list of the organisation is answered here and changed by its Owners and Admins only.
 * - The keyboard alone, 320 px, and axe.
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { DEMAND_LIMITS, type Demand, type DemandList } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import { savedAt } from '../support/downloads.ts'
import { excelFile, formula } from '../../../../packages/file-readers/src/testing/excel-file.ts'
import { tenderExcel } from '../../../platform-api/src/specs/demands/__tests__/tender-file.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { editorSpec, openDocument, seedDocument, selectText, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { goToProjectTab } from './support/project-tabs.ts'
import { addProjectMember, clientOf, createProject, expect, guardOf, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { expectNoPanel } from './support/side-panel.ts'
import { pressTool, tool } from './support/own-bar.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** As many as one page shows. */
const MANY = DEMAND_LIMITS.page

const YEARS = 'Invoices must be kept for 10 years.'
const EXPORT = 'The system should export every invoice as a PDF file.'
const KEYBOARD = 'Every page must be usable with a keyboard alone.'
/** Five demands, and a column that must stay as it is. */
const small = (over: { years?: string; without?: string; added?: string } = {}) =>
  excelFile({
    sheets: [
      {
        name: 'Demands',
        rows: [
          ['No.', 'Requirement', 'Weight', 'Answer', 'Comment'],
          ...(
            [
              ['1.1', over.years ?? YEARS],
              ['1.2', EXPORT],
              ['1.3', KEYBOARD],
              ['1.4', 'The supplier shall name a contact for every working day.'],
              ['1.5', 'Deleted invoices must stay recoverable for 30 days.'],
              ...(over.added ? [['1.6', over.added]] : []),
            ] as string[][]
          )
            .filter(([number]) => number !== over.without)
            .map(([number, text], i) => [number!, text!, formula(`${i + 1}*2`, (i + 1) * 2), null, null]),
        ],
      },
    ],
  })

const CRITERION = 'WHEN an invoice is stored THE SYSTEM SHALL keep it for 10 years.'
const OTHER = 'WHEN a page opens THE SYSTEM SHALL put the focus on its heading.'
const requirements = (...criteria: string[]) =>
  ['# Requirements Document', '', '## Introduction', '', 'Invoices of the shop.', '', '### Requirement 1: Invoices', '', '**User Story:** As a clerk, I want to keep invoices, so that the audit finds them.', '', '#### Acceptance Criteria', '', ...criteria.map((c, i) => `${i + 1}. ${c}`), ''].join('\n')

const demandsPath = (team: SpecsTeam, key: string, query = '') => `${specsPaths.project(team.orgSlug, key)}/demands${query}`
const listPage = (page: Page) => page.locator('[data-demand-list-page]')
const rows = (page: Page) => page.locator('[data-demand-rows] > [data-demand]')
const row = (page: Page, number: string) => page.locator(`[data-demand-rows] > [data-demand-number="${number}"]`)
const count = (page: Page, state: string) => page.locator(`[data-demand-count="${state}"] [data-count]`)
const said = (page: Page) => page.locator('[data-demands-said] [role="status"]')
const dialog = (page: Page, name = 'demand') => page.locator(`[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => dialog(page).locator(`[data-demand-field="${name}"]`)

/** A file of the project's knowledge, Ready (uploaded as the page does it). */
async function upload(team: SpecsTeam, projectId: string, name: string, bytes: Uint8Array): Promise<string> {
  const client = clientOf(team)
  const body = { files: [{ name, contentType: EXCEL, sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const to = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
  const put = await fetch(to.url, { method: 'PUT', headers: to.headers, body: Buffer.from(bytes) })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: to.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: to.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  return to.fileId
}

/** A list of the file, with every demand the rules find accepted. */
async function readList(team: SpecsTeam, projectId: string, fileId: string, name = 'Tender'): Promise<DemandList> {
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId }
  const list = await client.call('specs.demandLists.create', { params: at, body: { name, kind: 'tender', fileIds: [fileId] } }, { idempotencyKey: randomUUID() })
  const params = { ...at, listId: list.id }
  for (;;) if ((await client.call('specs.demandSections.read', { params, body: { sectionIds: null, take: 'places' } })).left === 0) break
  for (;;) {
    const waiting = (await client.call('specs.demands.list', { params, query: { view: 'waiting', limit: DEMAND_LIMITS.page } })).items
    if (waiting.length === 0) return list
    await client.call('specs.demands.decide', { params, body: { decision: 'accept', demandIds: waiting.map((d) => d.id) } })
  }
}
const listed = async (team: SpecsTeam, projectId: string, listId: string): Promise<Demand[]> => (await clientOf(team).call('specs.demands.list', { params: { orgId: team.orgId, projectId, listId }, query: { limit: DEMAND_LIMITS.page } })).items

interface Small {
  target: EditorSpec
  documentId: string
  list: DemandList
  demands: Demand[]
}
/** A project with a spec, its requirements, and a list of five demands. */
async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1]): Promise<Small> {
  const target = await editorSpec(team, roles, 'TEN')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, requirements(CRITERION, OTHER))
  const list = await readList(team, target.project.id, await upload(team, target.project.id, 'Annex A.xlsx', small()))
  return { target, documentId, list, demands: await listed(team, target.project.id, list.id) }
}
const openList = (page: Page, team: SpecsTeam, at: Pick<Small, 'target' | 'list'>, query = '') => openShown(page, team, demandsPath(team, at.target.project.key, `?list=${at.list.id}${query}`), listPage(page))

/** Presses Tab until the focus is on `selector` (at most `times`). */
async function tabTo(page: Page, selector: string, times = 60): Promise<void> {
  for (let i = 0; i < times; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s) === true, selector)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab does not reach ${selector}`)
}

test("a tender of 300 demands: read, 100 changed at once and taken back, and the customer's file filled in", async ({ page, specsTeam, browser }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Trading system', key: 'TRA' })
  await upload(team, project.id, 'Annex A.xlsx', tenderExcel())
  await openShown(page, team, specsPaths.project(team.orgSlug, 'TRA'), page.locator('nav[data-project-menu]'))
  await goToProjectTab(page, 'demands')
  await expect(page.locator('[data-demands-empty]')).toContainText(en('specs.demands.emptyWriter'))

  await page.locator('[data-demand-list-new]').click()
  const make = dialog(page, 'new-demand-list')
  await make.locator('[data-demand-list-make]').click()
  await expect(make.getByRole('alert').first()).toBeVisible()
  await make.locator('[data-demand-list-name]').fill('Exampleville 2026 🏛️')
  await make.getByRole('button', { name: /Annex A\.xlsx/ }).click()
  await make.locator('[data-demand-list-make]').click()
  await expect(listPage(page)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Exampleville 2026 🏛️' })).toBeFocused()

  await page.locator('[data-demands-rules-read]').click()
  await dialog(page, 'read-demands').getByRole('button', { name: en('specs.demands.rules.confirm') }).click()
  await expect(said(page)).toHaveText(en('specs.demands.progress.rulesDone'), { timeout: 60_000 })
  await expect(page.locator('[data-demands-waiting="300"]')).toBeVisible()
  await page.locator('[data-demands-waiting] a').click()
  await expect(page.locator('[data-demand-total="300"]')).toBeVisible()
  await page.locator('[data-demand-tick-all]').check()
  await page.locator('[data-demands-accept]').click()
  await expect(said(page)).toHaveText(en('specs.demands.waiting.accepted_other', { count: MANY }))
  // the rest as the page would, without 300 rows on the screen
  const list = (await clientOf(team).call('specs.demandLists.list', { params: { orgId: team.orgId, projectId: project.id } })).items[0]!
  const params = { orgId: team.orgId, projectId: project.id, listId: list.id }
  for (;;) {
    const waiting = (await clientOf(team).call('specs.demands.list', { params, query: { view: 'waiting', limit: DEMAND_LIMITS.page } })).items
    if (waiting.length === 0) break
    await clientOf(team).call('specs.demands.decide', { params, body: { decision: 'accept', demandIds: waiting.map((d) => d.id) } })
  }
  // the line that says how many wait stands above the views: once it goes, they move up under the pointer
  await expect(page.locator('[data-demands-waiting]')).toHaveCount(0)
  await page.locator('[data-demand-view="demands"]').click()
  await expect(count(page, 'listed')).toHaveText('300')
  await expect(rows(page)).toHaveCount(MANY)

  // 100 at once: what needs a reason and has none is left as it is, and said
  await page.locator('[data-demand-tick-all]').check()
  await page.locator('[data-bulk-field="state"]').selectOption('refused')
  await page.locator('[data-bulk-apply]').click()
  await expect(said(page)).toContainText(en('specs.demands.bulk.needReason_other', { count: MANY }))
  await expect(page.locator('[data-demands-undo]')).toHaveCount(0)
  // the ticks and the choice stay: only the reason is left to write
  await expect(page.locator(`[data-demand-ticked="${MANY}"]`)).toBeVisible()
  await expect(page.locator('[data-bulk-field="state"]')).toHaveValue('refused')
  await page.locator('[data-bulk-field="reason"]').fill('Not part of our offer.')
  await page.locator('[data-bulk-apply]').click()
  await expect(said(page)).toHaveText(en('specs.demands.bulk.done_other', { count: MANY }))
  await expect(count(page, 'refused')).toHaveText('100')
  await expect(rows(page).locator('[data-demand-state="refused"]')).toHaveCount(MANY)
  await page.locator('[data-demands-undo="100"]').click()
  await expect(said(page)).toHaveText(en('specs.demands.bulk.undone_other', { count: MANY }))
  await expect(count(page, 'refused')).toHaveText('0')
  await expect(count(page, 'open')).toHaveText('300')

  // one is answered, by its number
  await page.locator('[data-demand-filter="q"]').fill('REQ-601')
  await expect(rows(page)).toHaveCount(1)
  await row(page, 'REQ-601').locator('[data-demand-open]').click()
  await field(page, 'state').selectOption('met')
  await dialog(page).locator('[data-demand-save]').click()
  await expect(dialog(page).getByRole('alert')).toHaveText(en('specs.demands.answer.metNeeds'))
  await expect(field(page, 'reason')).toBeFocused()
  await field(page, 'reason').fill('=HYPERLINK("https://example.test") is a text')
  await field(page, 'answer').fill('Yes, on one page.\nIn every language: 日本語')
  await dialog(page).locator('[data-demand-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(count(page, 'met')).toHaveText('1')

  // the customer's own file, with its suggested columns
  await pressTool(page, '[data-demands-export]')
  const box = dialog(page, 'export-demands')
  await expect(box.locator('[data-export-column="answer"]')).toHaveValue('5')
  await box.locator('[data-export-column="reason"]').selectOption('6')
  await box.locator('[data-export-column="state"]').selectOption('5')
  await expect(box.getByRole('alert')).toHaveText(en('specs.demands.export.twice', { column: 'E' }))
  await expect(box.locator('[data-export-fill]')).toBeDisabled()
  await box.locator('[data-export-column="state"]').selectOption('')
  const [filled] = await Promise.all([page.waitForEvent('download'), box.locator('[data-export-fill]').click()])
  // Some of Playwright's builds of WebKit save a file with `_` for each space (#823)
  expect(filled.suggestedFilename()).toMatch(/^Annex[ _]A\b/)
  const parts = unzipSync(readFileSync(await savedAt(filled)))
  const sheet = strFromU8(parts['xl/worksheets/sheet1.xml']!)
  expect(sheet).toContain('Yes, on one page.')
  expect(sheet).toContain('日本語')
  // the words are a text: no cell of the file starts a formula
  expect(sheet).toContain('=HYPERLINK(')
  expect(sheet).not.toMatch(/<f[ >]/)
  const [csv] = await Promise.all([page.waitForEvent('download'), box.locator('[data-export-csv]').click()])
  const text = readFileSync(await savedAt(csv), 'utf8')
  expect(text).toContain('REQ-601')
  expect(text).not.toMatch(/(^|[,"\n])[=+@]/)
  await expect(box.locator('[data-export-said]')).toContainText('.csv')
})

test('a requirement that answers a demand: linked, shown in its document, and open again when it is deleted', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const at = await setUp(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!.page
  await openDocument(editor, team, at.target, 'requirements')
  await expectNoPanel(editor, 'demands')

  await openList(page, team, at)
  await row(page, '1.1').locator('[data-demand-open]').click()
  await dialog(page).locator('[data-requirement-add]').click()
  await expect(dialog(page).locator('[data-choices="requirement"] input')).toBeFocused()
  await page.keyboard.type('keep it for 10')
  await dialog(page).getByRole('button', { name: /keep it for 10 years/ }).click()
  await expect(dialog(page).locator('[data-demand-requirement="1.1"][data-status="accepted"]')).toBeVisible()
  await field(page, 'state').selectOption('met')
  await dialog(page).locator('[data-demand-save-next]').click()
  await expect(dialog(page).locator('blockquote').first()).toHaveText(EXPORT)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, '1.1').locator('[data-demand-state="met"]')).toBeVisible()
  await expect(row(page, '1.1').locator('[data-row-requirement="1.1"]')).toContainText(CRITERION)

  // the open document of the other person shows it, without a reload
  const mark = editor.locator('[data-spec-editor-content] [data-demand-mark="1.1"]')
  await expect(mark).toHaveText('1')
  await mark.click()
  const panel = editor.locator('[data-demands-panel="1"]')
  await expect(panel.locator('[data-demand-group="1.1"]')).toBeFocused()
  await expect(panel).toContainText(YEARS)
  await expect(panel.locator('[data-demand-state="met"]')).toBeVisible()
  expect(await storedMarkdown(team, at.documentId)).toBe(requirements(CRITERION, OTHER))
  await expectNoSeriousViolations(editor, { include: '[data-demands-panel]' })
  await panel.getByRole('link', { name: new RegExp(YEARS.slice(0, 20)) }).click()
  await expect(dialog(editor).locator('blockquote').first()).toHaveText(YEARS)
  await expect(dialog(editor).locator('[data-demand-requirement="1.1"]')).toBeVisible()

  // deleted: open again, with the reason; an undo brings the requirement and the answer back
  await openDocument(editor, team, at.target, 'requirements')
  await expect(mark).toBeVisible()
  await selectText(editor, CRITERION)
  await editor.keyboard.press('Backspace')
  await expect(row(page, '1.1').locator('[data-demand-note="requirement_gone"]')).toBeVisible({ timeout: 30_000 })
  await expect(row(page, '1.1').locator('[data-demand-state="open"]')).toBeVisible()
  await expect(mark).toHaveCount(0)
  await editor.keyboard.press('Control+z')
  await untilStored(team, at.documentId, (markdown) => markdown.includes(CRITERION), 'the criterion again')
  await expect(row(page, '1.1').locator('[data-demand-state="met"]')).toBeVisible({ timeout: 30_000 })
  await expect(row(page, '1.1').locator('[data-row-requirement="1.1"]')).toBeVisible()
  await expect(mark).toBeVisible()

  // the last requirement of a met demand goes: it is open again
  await openList(page, team, at, `&demand=${at.demands[0]!.id}`)
  await dialog(page).locator('[data-requirement-remove]').click()
  await expect(dialog(page).locator('[data-demand-requirements="0"]')).toBeVisible()
  await expect(field(page, 'state')).toHaveValue('open')
})

test('what the agent proposed is accepted one by one or together; declined, it is gone', async ({ page, browser, specsTeam, scriptedModel }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const at = await setUp(team, {})
  // the button asks for it in a chat with the skill chosen; the person reads the request and sends it
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  await clientOf(team).call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await clientOf(team).call('ai.policy.get', { params: { orgId: team.orgId } })
  await clientOf(team).call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
  await openList(page, team, at)
  await pressTool(page, '[data-demands-agent-links]')
  await expect(page.locator('[data-chat-question]')).toHaveValue(new RegExp(en('specs.demands.agent.links', { list: 'Tender' }).replace(/[?"]/g, '.')), { timeout: 15_000 })
  await expect(page.locator('[data-chat-skill="demand-list"]')).toBeVisible()
  const [years, , keyboard, contact] = at.demands
  const propose = (demand: Demand, anchor: string, text: string, reason: string) =>
    `insert into demand_requirements (id, org_id, project_id, demand_id, document_id, anchor, anchor_text, status, reason, source) values (${[randomUUID(), team.orgId, at.target.project.id, demand.id, at.documentId, anchor, text, 'proposed', reason, 'agent'].map(literal).join(', ')})`
  await systemSql([propose(years!, '1.1', CRITERION, 'It keeps them as long. <img src=x onerror=alert(1)>'), propose(keyboard!, '1.2', OTHER, 'Wrong on purpose.'), propose(contact!, '1.2', OTHER, 'The focus is the first step.')])
  await openList(page, team, at)
  await expect(page.locator('[data-demands-proposed="3"]')).toBeVisible()
  await page.locator('[data-demands-proposed] a').click()
  await expect(rows(page)).toHaveCount(3)
  await row(page, '1.3').locator('[data-demand-open]').click()
  await expect(dialog(page)).toContainText('Wrong on purpose.')
  await dialog(page).locator('[data-requirement-decline]').click()
  await expect(dialog(page).locator('[data-demand-proposed="0"]')).toBeVisible()
  // the demand has left the filter, and the one after it is still next
  await expect(rows(page)).toHaveCount(2)
  await dialog(page).locator('[data-demand-save-next]').click()
  await expect(dialog(page)).toContainText('The focus is the first step.')
  await page.keyboard.press('Escape')
  await expect(rows(page)).toHaveCount(2)
  await page.locator('[data-demand-tick-all]').check()
  await page.locator('[data-bulk-links="accept"]').click()
  await expect(said(page)).toHaveText(en('specs.demands.bulk.linksAccepted_other', { count: 2 }))
  await expect(rows(page)).toHaveCount(0)
  await page.locator('[data-demand-view="demands"]').click()
  await expect(row(page, '1.1').locator('[data-status="accepted"]')).toBeVisible()
  await expect(row(page, '1.3').locator('[data-row-requirement]')).toHaveCount(0)
  // an answer for a filter of before that comes too late changes neither the rows nor the number under them
  await expect(page.locator('[data-demand-total="5"]')).toBeVisible()
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const late = (url: URL) => url.pathname.endsWith('/demands') && url.searchParams.get('requirement') === 'proposed'
  await page.route(late, async (route) => {
    await held
    await route.continue()
  })
  const asked = page.waitForRequest((request) => late(new URL(request.url())))
  await page.locator('[data-demand-filter="requirement"]').selectOption('proposed')
  await asked
  await page.locator('[data-demand-filter="requirement"]').selectOption('')
  await expect(rows(page)).toHaveCount(5)
  const answered = page.waitForResponse((response) => late(new URL(response.url())))
  release()
  await (await answered).finished()
  // drawn once more, as with every press on the page
  await page.locator('[data-demand-tick-all]').check()
  await holds(() => page.locator('[data-demand-total]').getAttribute('data-demand-total'), '5', 500, 'the number of demands')
  await expect(rows(page)).toHaveCount(5)
})

test('a second version of the tender: other words, a new demand and one that is gone', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const at = await setUp(team, {})
  const params = { orgId: team.orgId, projectId: at.target.project.id, listId: at.list.id }
  const [years] = at.demands
  await clientOf(team).call('specs.demands.update', { params: { ...params, demandId: years!.id }, body: { revision: years!.revision, state: 'met', reason: 'Law', answer: 'Yes' } })
  await upload(team, at.target.project.id, 'Annex A, version 2.xlsx', small({ years: 'Invoices must be kept for 12 years.', without: '1.4', added: 'The system must print invoices on A4 paper.' }))
  await openList(page, team, at)
  await pressTool(page, '[data-demand-edition]')
  const box = dialog(page, 'new-demand-edition')
  await box.getByRole('button', { name: /Remove Annex A\.xlsx/ }).click()
  await box.getByRole('button', { name: /version 2/ }).click()
  await box.locator('[data-demand-edition-start]').click()
  await expect(page.locator('[data-list-edition="2"]')).toBeVisible()
  // the rules read it while the page is open
  await page.locator('[data-demands-rules-read]').click()
  await dialog(page, 'read-demands').getByRole('button', { name: en('specs.demands.rules.confirm') }).click()
  await expect(page.locator('[data-demands-comparison="true"]')).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-demand-view="waiting"]').click()
  await expect(rows(page)).toHaveCount(3)
  const words = page.locator('[data-demand-pending="change"]')
  await expect(words).toContainText('for 10 years')
  await expect(words).toContainText('for 12 years')
  await words.getByRole('button', { name: new RegExp(en('specs.demands.waiting.takeWords')) }).click()
  await expect(rows(page)).toHaveCount(2)
  await page.locator('[data-demand-pending="add"]').getByRole('button', { name: new RegExp(`^${en('specs.demands.accept')}`) }).click()
  await expect(rows(page)).toHaveCount(1)
  await page.locator('[data-demand-pending="drop"]').getByRole('button', { name: new RegExp(en('specs.demands.waiting.drop')) }).click()
  await expect(page.locator('[data-demand-rows-none]')).toBeVisible()
  await page.locator('[data-demand-view="demands"]').click()
  await expect(rows(page)).toHaveCount(5)
  await expect(row(page, '1.1').locator('[data-demand-note="demand_changed"]')).toBeVisible()
  await expect(row(page, '1.1').locator('[data-demand-state="open"]')).toBeVisible()
  await expect(row(page, '1.6')).toContainText('A4 paper')
  await page.locator('[data-demand-view="dropped"]').click()
  await expect(rows(page)).toHaveCount(1)
})

test('two people answer one demand: nothing is overwritten without asking', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const at = await setUp(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!.page
  const query = `&demand=${at.demands[0]!.id}`
  await openList(page, team, at, query)
  await openList(editor, team, at, query)
  await field(editor, 'answer').fill('From Eddie')
  await field(page, 'answer').fill('From Olivia')
  await field(page, 'reason').fill('Olivia wrote this first')
  await dialog(page).locator('[data-demand-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  guardOf(team, editor)!.allow(/\/demands\/[0-9a-f-]{36}$/)
  await dialog(editor).locator('[data-demand-save]').click()
  await expect(dialog(editor).locator('[data-demand-stale]')).toContainText('From Olivia')
  await dialog(editor).locator('[data-demand-mine]').click()
  await expect(field(editor, 'answer')).toHaveValue('From Eddie')
  await expect(field(editor, 'reason')).toHaveValue('Olivia wrote this first')
  await dialog(editor).locator('[data-demand-save]').click()
  await expect(dialog(editor)).toHaveCount(0)
  expect((await listed(team, at.target.project.id, at.list.id))[0]).toMatchObject({ answer: 'From Eddie', reason: 'Olivia wrote this first' })

  // what was written is not lost by a wrong key
  await row(editor, '1.2').locator('[data-demand-open]').click()
  await field(editor, 'answer').fill('Half a thought')
  await editor.keyboard.press('Escape')
  await expect(dialog(editor).locator('[data-demand-unsaved]')).toBeVisible()
  await dialog(editor).locator('[data-demand-discard]').click()
  await expect(dialog(editor)).toHaveCount(0)
})

test('what somebody else changes of an open demand stands in it by itself, and who saves something else is asked nothing', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const at = await setUp(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!.page
  const query = `&demand=${at.demands[0]!.id}`
  await openList(page, team, at, query)
  await openList(editor, team, at, query)
  await field(editor, 'answer').fill('From Eddie')
  await field(page, 'due').fill('2027-06-30')
  await dialog(page).locator('[data-demand-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(field(editor, 'due')).toHaveValue('2027-06-30')
  await expect(field(editor, 'answer')).toHaveValue('From Eddie')
  await dialog(editor).locator('[data-demand-save]').click()
  await expect(dialog(editor)).toHaveCount(0)
  expect((await listed(team, at.target.project.id, at.list.id))[0]).toMatchObject({ answer: 'From Eddie', dueOn: '2027-06-30' })
})

test('a Viewer reads and exports, another project does not have the list, and the switch off leaves it readable', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const at = await setUp(team, { [VIEWER]: 'viewer' })
  const viewer = team.people[VIEWER]!.page
  const other = await createProject(team, { name: 'Other', key: 'OTH' })
  await addProjectMember(team, other.id, VIEWER, 'viewer')
  await openList(viewer, team, at)
  await expect(rows(viewer)).toHaveCount(5)
  for (const button of ['data-demand-add', 'data-demand-edition', 'data-demand-list-change', 'data-demand-list-delete', 'data-demand-tick', 'data-demand-tick-all', 'data-demands-agent-links']) await expect(viewer.locator(`[${button}]`), button).toHaveCount(0)
  await row(viewer, '1.2').locator('[data-demand-open]').click()
  await expect(dialog(viewer).locator('[data-demand-answer]')).toBeVisible()
  await expect(dialog(viewer).locator('[data-demand-save], [data-requirement-add], [data-demand-field]')).toHaveCount(0)
  await viewer.keyboard.press('Escape')
  await pressTool(viewer, '[data-demands-export]')
  const [filled] = await Promise.all([viewer.waitForEvent('download'), dialog(viewer, 'export-demands').locator('[data-export-fill]').click()])
  expect(strFromU8(unzipSync(readFileSync(await savedAt(filled)))['xl/worksheets/sheet1.xml']!)).toContain('<f>1*2</f>')
  await openShown(viewer, team, demandsPath(team, 'OTH', `?list=${at.list.id}`), viewer.locator('[data-demand-list-gone]'))

  await setFlag('specs.demands', '--deny-org', team.orgSlug)
  try {
    await expect
      .poll(async () => (await clientOf(team).call('specs.demandLists.list', { params: { orgId: team.orgId, projectId: at.target.project.id } })).enabled, { timeout: 30_000 })
      .toBe(false)
    await openList(page, team, at)
    await expect(page.locator('[data-demands]')).toContainText(en('specs.demands.errors.turnedOff'))
    await expect(rows(page)).toHaveCount(5)
    await expect(page.locator('[data-demand-add], [data-demand-tick]')).toHaveCount(0)
    await tool(page, '[data-demands-export]')
  } finally {
    await setFlag('specs.demands', '--allow-org', team.orgSlug)
  }
})

test('the controls of a standard: made by hand without its text, not relevant with a reason, and those of the organisation', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Web shop', key: 'SHO' })
  const client = clientOf(team)
  await openShown(page, team, demandsPath(team, 'SHO'), page.locator('[data-demand-list-new]'))
  await page.locator('[data-demand-list-new]').click()
  const make = dialog(page, 'new-demand-list')
  await make.locator('[data-demand-list-name]').fill('Security standard')
  await make.locator('[data-demand-list-kind]').selectOption('regulation')
  await expect(make.locator('[data-demand-list-by-hand]')).toHaveText(en('specs.controls.list.byHand'))
  await make.locator('[data-demand-list-make]').click()
  await expect(page.getByRole('heading', { name: 'Security standard' })).toBeFocused()
  await expect(listPage(page)).toContainText(en('specs.controls.list.noFile'))

  await page.locator('[data-demand-add]').click()
  const add = dialog(page, 'add-demand')
  // nothing is copied from the standard: the dialog asks for the place, and says nothing of sections there are none of
  await expect(add).toContainText(en('specs.controls.add.placeHint'))
  await expect(add).not.toContainText(en('specs.demands.add.intro'))
  await add.locator('[data-demand-add-text]').fill('Annex A.8.2')
  await add.locator('[data-demand-add-number]').fill('A.8.2')
  await add.locator('[data-demand-add-title]').fill('Privileged access rights')
  await add.locator('[data-demand-add-confirm]').click()
  await expect(add).toHaveCount(0)
  await expect(row(page, 'A.8.2')).toContainText('Privileged access rights')

  // its state is worked out: a person says only whether it is relevant, and why not
  await row(page, 'A.8.2').locator('[data-demand-open]').click()
  await expect(field(page, 'state').locator('option')).toHaveText([en('specs.controls.answer.relevant'), en('specs.controls.answer.notRelevant')])
  await field(page, 'state').selectOption('not_a_demand')
  await dialog(page).locator('[data-demand-save]').click()
  await expect(field(page, 'reason')).toBeFocused()
  await field(page, 'reason').fill('Nobody signs in to this product.')
  await dialog(page).locator('[data-demand-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, 'A.8.2')).toContainText(en('specs.controls.answer.notRelevant'))

  // the organisation's list: this project answers it, and cannot change it
  const orgId = team.orgId
  const shared = await client.call('specs.controlLists.create', { params: { orgId }, body: { name: 'Privacy law', kind: 'regulation', fileIds: [] } }, { idempotencyKey: randomUUID() })
  const { projectId } = await client.call('specs.controlLists.list', { params: { orgId } })
  await client.call('specs.demands.create', { params: { orgId, projectId: projectId!, listId: shared.id }, body: { text: 'Personal data is deleted on request.', number: '17', title: null, kind: 'must', sectionId: null } }, { idempotencyKey: randomUUID() })
  await client.call('specs.controlLists.use', { params: { orgId, projectId: project.id }, body: { listId: shared.id } })
  await openShown(page, team, demandsPath(team, 'SHO', `?list=${shared.id}`), listPage(page))
  await expect(listPage(page).locator('[data-list-organisations]')).toHaveText(en('specs.controls.list.organisations'))
  await expect(page.locator('[data-demand-add]')).toHaveCount(0)
  await row(page, '17').locator('[data-demand-open]').click()
  await expect(field(page, 'kind')).toBeDisabled()
  await expect(field(page, 'state')).toBeEnabled()
  await expectNoSeriousViolations(page)
})

test('the page by keyboard alone, at 320 px, and without a serious finding of axe', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const at = await setUp(team, {})
  const cutOff = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  await page.setViewportSize({ width: 320, height: 640 })
  await openList(page, team, at)
  await expect(rows(page)).toHaveCount(5)
  await expectNoSeriousViolations(page, { include: '[data-demands]' })
  expect(await cutOff()).toBe(0)

  // from the list's name to a changed pair of demands
  await expect(page.getByRole('heading', { name: 'Tender' })).toBeFocused()
  await tabTo(page, '[data-demand-tick]')
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await tabTo(page, '[data-demand-tick]')
  await page.keyboard.press('Space')
  expect(await cutOff()).toBe(0)
  for (let i = 0; i < 40; i++) {
    if (await page.evaluate(() => document.activeElement?.matches('[data-bulk-open]') === true)) break
    await page.keyboard.press('Shift+Tab')
  }
  // on a phone the bar is one line until then
  await page.keyboard.press('Enter')
  await tabTo(page, '[data-bulk-field="state"]')
  await page.keyboard.type('Refused')
  await expect(page.locator('[data-bulk-field="state"]')).toHaveValue('refused')
  await tabTo(page, '[data-bulk-field="reason"]')
  await page.keyboard.type('Not ours')
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-bulk-apply]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(said(page)).toHaveText(en('specs.demands.bulk.done_other', { count: 2 }))
  await expect(page.locator('[data-demands-said]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-demands-undo]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(said(page)).toHaveText(en('specs.demands.bulk.undone_other', { count: 2 }))

  // one demand, opened and answered
  await page.locator('[data-demand-view="demands"]').focus()
  await tabTo(page, '[data-demand-open]')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  expect(await cutOff()).toBe(0)
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="demand"]' })
  await tabTo(page, '[data-demand-field="answer"]')
  await page.keyboard.type('By keyboard')
  await tabTo(page, '[data-demand-save]')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  expect((await listed(team, at.target.project.id, at.list.id))[0]!.answer).toBe('By keyboard')

  // the other views and the form of the export
  for (const view of ['waiting', 'sections', 'declined']) {
    await page.locator(`[data-demand-view="${view}"]`).click()
    await expect(page.locator(`[data-demand-view="${view}"][aria-current="page"]`)).toBeVisible()
    expect(await cutOff(), view).toBe(0)
  }
  await page.locator('[data-demand-view="sections"]').click()
  await page.locator('[data-demand-section-open]').first().click()
  await expect(page.locator('[data-demand-section] blockquote')).toBeVisible()
  expect(await cutOff()).toBe(0)
  await expectNoSeriousViolations(page, { include: '[data-demands]' })
  await pressTool(page, '[data-demands-export]')
  await expect(dialog(page, 'export-demands').locator('[data-export-fill]')).toBeEnabled()
  expect(await cutOff()).toBe(0)
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="export-demands"]' })
  await page.keyboard.press('Escape')
  await reloadShown(page, team, listPage(page))
  await expect(page.locator('[data-demand-sections]')).toBeVisible()
})
