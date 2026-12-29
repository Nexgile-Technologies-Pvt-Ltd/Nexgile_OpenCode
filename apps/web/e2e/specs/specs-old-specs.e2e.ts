/**
 * RUL-9 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): all old specs of a
 * folder, compared with today's documents.
 *
 * - From **Knowledge** by keyboard: the folder is chosen, its files are sorted for nothing, and the page says how many
 *   are left and what that costs. An amount that is none stays in the dialog; without an AI connection the start is
 *   refused in words, and nothing started. The same folder a second time leads to the comparison that is there. A Viewer
 *   reads it and has no button; a person of another organisation finds nothing.
 * - What the agent found in 60 files, the plan's rows written by the test, because the agent runs in the platform's own
 *   tests (`old-specs.integration.ts`): the results add up to 60; a difference of three copies is one open point with
 *   three files; what only the old specs say, with the code or without; the filters live in the address, so Back and a
 *   reload keep them; a file is marked as replaced; the switch off; deleting keeps the open point; axe; 320 px.
 * - **Where code and handbook differ** (OLD-4, with runner containers, a scripted model): the handbook of the demo system, a PDF, in both
 *   directions. A bar for each kind, five decided together by keyboard, two people at the same one, a bug, an expert, taken back; the
 *   same at the rule, at the file and in the step "Compare" of the old system; a handbook for named people, a stranger, answers that take three
 *   seconds or fail, two presses, what is no decision, the switches; a decided one does not come back; axe in light and dark; 1440 to 320 px.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { OldSpecDifferenceKind } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { signInAs } from '../support/people.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { sideways as sidewaysOf } from '../support/sideways.ts'
import { literal, shareConnection, systemSql } from './support/chat-turns.ts'
import { handbookAnswer, handbookPdf, ONLY_HANDBOOK, pageOf, rulesOf, titleOf, type HandbookRule, type Subject } from './support/old-handbook.ts'
import { promptOf } from './support/rule-verdicts.ts'
import { openPanel, SIDE_PANEL } from './support/side-panel.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, HAS_NEW_SCREENS, openShown, reloadShown, setNewScreens, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { hasTool } from './support/own-bar.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'
const KEY = 'OLD'
const FOLDER = 'Old specs'
const w = (key: string, values?: Record<string, string | number>) => en(`specs.oldSpecs.${key}`, values)

const OLD_RULE = 'A booking can be cancelled until 3 days before it starts.'
const RULE = 'A booking can be cancelled for free until 24 hours before it starts.'
const LOCKERS = 'Each guest gets a locker for the whole stay.'
const PLANTS = 'The plants in the hall are watered every Monday.'
const FILES: Record<string, string> = {
  'Booking 2017.md': `# Booking 2017\n\n## Cancelling\n\n${OLD_RULE}\n\nWhoever cancels gets a letter with the number of the booking and the day of the refund.\n`,
  'Gift cards.md': '# Gift cards\n\n## Validity\n\nA gift card is valid for three years after the day on which it was bought, and it can be used in several parts.\n',
  'House rules.md': `# House rules\n\n## Lockers\n\n${LOCKERS}\n\n## Hall\n\n${PLANTS}\n\nVisitors wait at the desk until somebody meets them there.\n`,
}

const pathOf = (team: SpecsTeam, path: string) => `${specsPaths.project(team.orgSlug, KEY)}${path}`
const button = (page: Page, name: 'look' | 'start' | 'stop' | 'delete' | 'save') => page.locator(`[data-old-specs-${name}]`)
const file = (page: Page, name: string) => page.locator('[data-old-specs-file]').filter({ hasText: name })
const finding = (page: Page) => page.locator('[data-old-specs-finding]')
const count = (page: Page, words: string) => page.locator(`[data-old-specs-count="${words}"]`)
const show = (page: Page, name: 'files' | 'differs' | 'only_old') => page.locator(`[data-old-specs-nav-link="${name}"]`)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

interface Scene {
  team: SpecsTeam
  projectId: string
  folderId: string
  fileIds: string[]
  editor: Page
  viewer: Page
}

/** A file in a folder of the project's Knowledge, once its text is read. */
async function upload(team: SpecsTeam, projectId: string, folderId: string, name: string, bytes: Buffer, contentType: string): Promise<string> {
  const owner = clientOf(team)
  const { orgId } = team
  const body = { folderId, files: [{ name, contentType, sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const { url, headers, objectId, fileId } = (await owner.call('specs.knowledge.project.upload', { params: { orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
  const put = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(bytes) })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await owner.call('objects.complete', { params: { orgId, objectId } })
  await expect.poll(async () => (await owner.call('specs.knowledge.get', { params: { orgId, fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  return fileId
}
/** Only these people may read the file from now on, as its own library says. */
async function onlyFor(team: SpecsTeam, projectId: string, fileId: string, emails: readonly string[]): Promise<void> {
  const [source, readers, org] = [randomUUID(), randomUUID(), literal(team.orgId)]
  await systemSql([
    `insert into knowledge_sources (id, org_id, project_id, kind, name, readers_rule) values ('${source}', ${org}, ${literal(projectId)}, 'library', 'Library ${source}', 'people')`,
    `insert into knowledge_reader_lists (id, org_id, source_id, digest, layers) values ('${readers}', ${org}, '${source}', sha256('${readers}'::bytea), 1)`,
    ...emails.flatMap((email) => {
      const [id, user] = [randomUUID(), literal(userIdOf(team, email))]
      return [
        `insert into knowledge_principals (id, org_id, source_id, kind, external_id, user_id) values ('${id}', ${org}, '${source}', 'person', ${user}, ${user})`,
        `insert into knowledge_list_readers (org_id, list_id, layer, principal_id) values (${org}, '${readers}', 1, '${id}')`,
      ]
    }),
    `update knowledge_files set source_id = '${source}', external_id = id::text, source_state = 'current', access_state = 'mirrored', readers_id = '${readers}' where id = ${literal(fileId)}`,
  ])
}

async function scene(team: SpecsTeam): Promise<Scene> {
  const { orgId } = team
  const project = await createProject(team, { name: 'Bookings', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const owner = clientOf(team)
  const params = { orgId, projectId: project.id }
  const { folder } = await owner.call('specs.knowledge.project.folders.create', { params, body: { name: FOLDER } })
  const fileIds: string[] = []
  for (const [name, text] of Object.entries(FILES)) fileIds.push(await upload(team, project.id, folder.id, name, Buffer.from(text), 'text/markdown'))
  return { team, projectId: project.id, folderId: folder.id, fileIds, editor: team.people[EDITOR]!.page, viewer: team.people[VIEWER]!.page }
}

const PEOPLE = [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }] as const

test('RUL-9: from Knowledge by keyboard to a comparison that costs nothing yet, an amount that is none, a refused start, the same folder twice, a reader without rights and a stranger', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [...PEOPLE])
  const { editor, viewer } = await scene(team)

  // a reader finds nothing to press
  await openShown(viewer, team, pathOf(team, '/old-specs'), viewer.locator('[data-old-specs-none]'))
  await expect(viewer.locator('[data-old-specs-none]')).toContainText(w('list.noneReader'))
  await expect(button(viewer, 'look')).toHaveCount(0)

  // a link on the page of before, an entry in the menu of the new one
  const way = editor.locator(HAS_NEW_SCREENS ? '[data-page-bar-menu]' : '[data-old-specs-page]')
  await openShown(editor, team, pathOf(team, '/knowledge'), way)
  await way.focus()
  await editor.keyboard.press('Enter')
  if (HAS_NEW_SCREENS) {
    await editor.getByRole('menuitem', { name: w('title'), exact: true }).focus()
    await editor.keyboard.press('Enter')
  }
  const place = editor.getByLabel(w('place.label'))
  await expect(place).toBeVisible()
  await expectNoSeriousViolations(editor, { include: '[data-old-specs-new]' })
  // nothing is chosen: it says so, and the field has the focus
  await button(editor, 'look').focus()
  await editor.keyboard.press('Enter')
  await expect(editor.getByText(w('place.missing'))).toBeVisible()
  await expect(place).toBeFocused()
  await place.selectOption({ label: w('place.option_other', { name: FOLDER, number: 3 }) })
  await place.press('Tab')
  await expect(button(editor, 'look')).toBeFocused()
  await editor.keyboard.press('Enter')
  const plan = editor.locator('[data-old-specs-plan]')
  await expect(plan).toBeVisible({ timeout: 20_000 })
  await expect(plan).toContainText(w('now.draft'))
  await expect(editor.locator('[data-old-specs-estimate="3 1"]')).toContainText('costs about $0.02 to $0.50.')
  await expect(editor.locator('[data-old-specs-estimate="3 1"]')).toContainText(w('now.costGuess'))
  await expect(count(editor, 'all 3')).toBeVisible()
  await expect(count(editor, 'waiting 3')).toBeVisible()
  const planUrl = editor.url()

  // an amount that is none stays in the dialog; Escape leaves it
  await button(editor, 'start').focus()
  await editor.keyboard.press('Enter')
  const dialog = editor.getByRole('dialog')
  const amount = dialog.getByLabel(en('specs.recovery.budget.label'))
  await amount.fill('much')
  await editor.keyboard.press('Enter')
  await expect(amount).toHaveAttribute('aria-invalid', 'true')
  await expect(amount).toBeFocused()
  await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  await editor.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(button(editor, 'start')).toBeFocused()

  // the agent has nothing to work with in this organisation: the dialog says what to do, and nothing started
  team.people[EDITOR]!.consoleGuard.allow(/409/)
  await button(editor, 'start').click()
  await expect(amount).toHaveValue(/^\d+$/)
  await button(editor, 'save').click()
  await expect(dialog.getByText(en('specs.agent.errors.agentNotReady'))).toBeVisible()
  await editor.keyboard.press('Escape')
  await expect(editor.locator('[data-old-specs-state="draft"]')).toBeVisible()

  // the same folder again leads to the comparison that is there
  await openShown(editor, team, pathOf(team, '/old-specs'), editor.locator('[data-old-specs-plans="1"]'))
  await place.selectOption({ index: 1 })
  await button(editor, 'look').click()
  await expect(editor.getByText(w('refused.exists'))).toBeVisible()
  await editor.locator('[data-old-specs-there]').click()
  await expect(editor).toHaveURL(planUrl)

  // the reader sees the same comparison without a button
  await openShown(viewer, team, new URL(planUrl).pathname, viewer.locator('[data-old-specs-state="draft"]'))
  await expect(file(viewer, 'Gift cards.md')).toBeVisible()
  for (const name of ['start', 'stop', 'delete'] as const) await expect(button(viewer, name)).toHaveCount(0)
  await expect(viewer.locator('[data-old-specs-replace]')).toHaveCount(0)

  // somebody else's address answers as one that does not exist
  const context = await browser.newContext()
  try {
    const stranger = await context.newPage()
    await signInAs(stranger, OUTSIDER)
    await stranger.goto(planUrl)
    await expect(stranger.locator('main')).toBeVisible()
    await expect(stranger.locator('[data-old-specs-plan]')).toHaveCount(0)
    await expect(stranger.getByText(FOLDER)).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('RUL-9: the result of 60 files: the sum, one difference of three copies, what only the old specs say, filters that Back and a reload keep, marked as replaced, the switch off, deleted; axe; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [...PEOPLE])
  const { orgId } = team
  const { editor, viewer, projectId, folderId, fileIds } = await scene(team)
  const owner = clientOf(team)
  const feature = await owner.call('specs.projectDocs.create', { params: { orgId, projectId }, body: { kind: 'feature', name: 'bookings', title: 'Bookings' } })
  await seedDocument(team, feature.id, ['# Bookings', '', '## Requirements', '', `- REQ-BOO-001: ${RULE}`, ''].join('\n'))
  const { point } = await owner.call('specs.openPoints.create', {
    params: { orgId, projectId },
    body: { title: 'Until when can a booking be cancelled for free?', sides: [{ target: { kind: 'knowledge', fileId: fileIds[0]!, quote: OLD_RULE } }, { target: { kind: 'document', documentId: feature.id, quote: RULE } }] },
  })

  // the plan as the server sorts it, and 57 more files as copies of the first one's row
  const params = { orgId, projectId }
  const made = await clientOf(team, editor).call('specs.oldSpecs.create', { params, body: { place: { kind: 'folder', id: folderId } } })
  await systemSql([
    `insert into knowledge_files select (jsonb_populate_record(null::knowledge_files, to_jsonb(f) || jsonb_build_object('id', gen_random_uuid(), 'name', 'Rule book ' || lpad(i::text, 2, '0') || '.md'))).*
       from knowledge_files f cross join generate_series(1, 57) i where f.id = ${literal(fileIds[0]!)}`,
    `insert into old_spec_files (id, org_id, project_id, plan_id, file_id, position, version)
       select gen_random_uuid(), f.org_id, f.project_id, ${literal(made.id)}, f.id, 3 + row_number() over (order by f.name), 1 from knowledge_files f where f.folder_id = ${literal(folderId)} and f.name like 'Rule book %'`,
  ])
  const [booking, gifts, house] = fileIds as [string, string, string]
  const planFile = (id: string) => `(select id from old_spec_files where plan_id = ${literal(made.id)} and file_id = ${literal(id)})`
  const same = randomUUID()
  const insert = (planFileId: string, over: Record<string, string>) => {
    const row: Record<string, string> = { id: 'gen_random_uuid()', org_id: literal(orgId), project_id: literal(projectId), plan_id: literal(made.id), plan_file_id: planFileId, same_id: 'gen_random_uuid()', ...over }
    return `insert into old_spec_findings (${Object.keys(row).join(', ')}) values (${Object.values(row).join(', ')})`
  }
  const differs = { kind: "'differs'", same_id: literal(same), title: literal(point.title), quote: literal(OLD_RULE), heading_path: "array['Booking 2017', 'Cancelling']", document_id: literal(feature.id), document_quote: literal(RULE), document_heading: "'Requirements'", point_id: literal(point.id), point_state: "'made'" }
  const book = (n: number) => `(select o.id from old_spec_files o join knowledge_files f on f.id = o.file_id where o.plan_id = ${literal(made.id)} and f.name = 'Rule book 0${n}.md')`
  await systemSql([
    // 40 agree, 10 are covered by nothing, 5 are copies, 2 were left out, and one says otherwise
    `update old_spec_files set state = 'done', version = 1, covered = true, copy_of = null, reason = null, run = 1, cost_usd = 0.02, compared_at = now() where plan_id = ${literal(made.id)}`,
    `update old_spec_files o set covered = false from knowledge_files f where f.id = o.file_id and o.plan_id = ${literal(made.id)} and f.name between 'Rule book 41.md' and 'Rule book 50.md'`,
    `update old_spec_files o set copy_of = ${literal(booking)} from knowledge_files f where f.id = o.file_id and o.plan_id = ${literal(made.id)} and f.name between 'Rule book 01.md' and 'Rule book 05.md'`,
    `update old_spec_files o set state = 'left_out', reason = 'unreadable', version = null from knowledge_files f where f.id = o.file_id and o.plan_id = ${literal(made.id)} and f.name in ('Rule book 56.md', 'Rule book 57.md')`,
    insert(planFile(booking), differs),
    insert(book(1), differs),
    insert(book(2), differs),
    insert(planFile(house), { kind: "'only_old'", quote: literal(LOCKERS), heading_path: "array['House rules', 'Lockers']", code_state: "'found'", code: `${literal(JSON.stringify([{ repository: 'acme/shop', path: 'src/lockers.ts', from: 2, to: 3, commit: 'a'.repeat(40) }]))}::jsonb` }),
    insert(planFile(house), { kind: "'only_old'", quote: literal(PLANTS), heading_path: "array['House rules', 'Hall']", code_state: "'not_found'" }),
    `update old_spec_plans set state = 'done', budget_usd = 10, spent_usd = 1.16, runs = 6, started_at = now(), ended_at = now() where id = ${literal(made.id)}`,
  ])

  const path = pathOf(team, `/old-specs/${made.id}`)
  await openShown(editor, team, path, editor.locator('[data-old-specs-state="done"]'))
  await expect(editor.locator('[data-old-specs-done="60/60"]')).toHaveText(w('now.files_other', { done: 60, number: 60 }))
  await expect(editor.locator('[data-old-specs-spent]')).toContainText('$1.16')
  // the results add up to all files
  const words = await editor.locator('[data-old-specs-count]').evaluateAll((all) => all.map((e) => e.getAttribute('data-old-specs-count')!.split(' ')))
  const counts = Object.fromEntries(words.map(([verdict, n]) => [verdict, Number(n)]))
  expect(counts).toEqual({ all: 60, differs: 1, agrees: 42, nothing_covered: 10, copy: 5, left_out: 2 })
  await expect(editor.locator('[data-old-specs-file]')).toHaveCount(50)
  await editor.locator('[data-old-specs-more-files]').click()
  await expect(editor.locator('[data-old-specs-file]')).toHaveCount(60)
  await expect(file(editor, 'Rule book 56.md')).toContainText(w('leftOut.unreadable'))
  await expect(file(editor, 'Rule book 01.md')).toContainText('Booking 2017.md')
  await expectNoSeriousViolations(editor, { include: '[data-old-specs-plan]' })

  // a result alone, by keyboard; Back shows all again, and a reload the same
  await count(editor, 'nothing_covered 10').focus()
  await editor.keyboard.press('Enter')
  await expect(editor.locator('[data-old-specs-file]')).toHaveCount(10)
  await editor.reload()
  await expect(editor.locator('[data-old-specs-file]')).toHaveCount(10)
  await editor.goBack()
  await expect(editor.locator('[data-old-specs-file]')).toHaveCount(50)

  // the difference of three copies is one entry with three files and one open point
  await file(editor, 'Booking 2017.md').first().locator('[data-old-specs-file-differs="1"]').click()
  await expect(finding(editor)).toHaveCount(1)
  await expect(finding(editor).locator('[data-old-specs-finding-file]')).toHaveCount(3)
  for (const text of [OLD_RULE, RULE, point.title, `OP-${point.number}`]) await expect(finding(editor)).toContainText(text)
  await expect(editor.locator('[data-old-specs-of-file]')).toContainText('Booking 2017.md')
  await expectNoSeriousViolations(editor, { include: '[data-old-specs-plan]' })
  await editor.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)

  // what only the old specs say, and whether the code does it
  await show(editor, 'only_old').click()
  await expect(finding(editor)).toHaveCount(2)
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await editor.setViewportSize({ width: 1280, height: 800 })
  await editor.locator('[data-old-specs-code-count="not_found 1"]').click()
  await expect(finding(editor)).toHaveCount(1)
  await expect(finding(editor)).toContainText(PLANTS)
  await editor.locator('[data-old-specs-code-count="found 1"]').click()
  await expect(finding(editor)).toContainText(LOCKERS)
  await expect(finding(editor)).toContainText('src/lockers.ts')

  // a file is marked as replaced, and Knowledge says so too
  await show(editor, 'files').click()
  await file(editor, 'Gift cards.md').locator('[data-old-specs-replace]').click()
  await expect(editor.locator('[data-old-specs-said]')).toHaveText(en('specs.knowledge.state.done.replaced', { name: 'Gift cards.md' }))
  await expect(file(editor, 'Gift cards.md').locator('[data-old-specs-replace]')).toHaveCount(0)
  await expect(file(editor, 'Gift cards.md')).toContainText(en('specs.knowledge.state.replaced'))
  expect((await owner.call('specs.knowledge.get', { params: { orgId, fileId: gifts } })).file.documentState).toMatchObject({ state: 'replaced', by: 'person' })

  // a reader reads all of it and changes nothing
  // on the new screens the differences stand by their kind, each with a box for who may decide
  await openShown(viewer, team, `${path}?show=differs`, HAS_NEW_SCREENS ? viewer.locator('[data-old-difference]').first() : finding(viewer))
  await expect(viewer.locator('[data-old-difference-choose]')).toHaveCount(0)
  for (const name of ['start', 'stop', 'delete'] as const) await expect(button(viewer, name)).toHaveCount(0)

  // the switch off: the result can be read, and nothing else is offered
  await setFlag('specs.old_specs', '--deny-org', team.orgSlug)
  try {
    await openShown(editor, team, path, editor.locator('[data-old-specs-state="done"]'))
    for (const name of ['start', 'stop', 'delete'] as const) await expect(button(editor, name)).toHaveCount(0)
    await expect(editor.locator('[data-old-specs-replace]')).toHaveCount(0)
    await openShown(editor, team, pathOf(team, '/old-specs'), editor.locator('[data-old-specs-off]'))
    await openShown(editor, team, pathOf(team, '/open-points'), editor.locator('[data-open-points]'))
    expect(await hasTool(editor, '[data-old-specs-page]')).toBe(false)
  } finally {
    await setFlag('specs.old_specs', '--remove-deny-org', team.orgSlug)
  }

  // deleted, after a question; the open point and the files stay, and who has it open is told
  team.people[VIEWER]!.consoleGuard.allow(/404/)
  await openShown(editor, team, path, button(editor, 'delete'))
  await button(editor, 'delete').click()
  const dialog = editor.getByRole('dialog')
  await expect(dialog).toContainText(w('delete.title', { name: FOLDER }))
  await dialog.getByRole('button', { name: w('delete.confirm') }).click()
  await expect(editor).toHaveURL(new RegExp(`${pathOf(team, '/old-specs')}$`))
  await expect(editor.locator('[data-old-specs-new]')).toBeVisible()
  await expect(editor.locator('[data-old-specs-plans]')).toHaveCount(0)
  await expect(viewer.getByText(w('refused.gone'))).toBeVisible({ timeout: 20_000 })
  await expect(finding(viewer)).toHaveCount(0)
  await openShown(editor, team, pathOf(team, `/open-points/OP-${point.number}`), editor.locator(`[data-open-point="OP-${point.number}"]`))
  expect((await owner.call('specs.knowledge.get', { params: { orgId, fileId: booking } })).file.status).toBe('ready')
})

// ── where code and handbook differ (OLD-4) ──────────────────────────────────

const d = (key: string, values?: Record<string, string | number>) => w(`difference.${key}`, values)
const KIND_WORDS = { value: 'value', condition: 'condition', period: 'period', only_code: 'onlyCode', only_handbook: 'onlyHandbook' } as const satisfies Record<OldSpecDifferenceKind, string>
const bar = (page: Page, kind: OldSpecDifferenceKind) => page.locator(`[data-old-kind="${kind}"]`)
const bars = (page: Page) => page.locator('[data-old-kind]').evaluateAll((all) => Object.fromEntries(all.map((one) => [one.getAttribute('data-old-kind'), Number(one.getAttribute('data-old-kind-open'))])))
const totals = (page: Page, open: number, asked: number, decided: number) => page.locator(`[data-old-kinds="${open}/${asked}/${decided}"]`)
const list = (page: Page, shows: string) => page.locator(`[data-old-differences="${shows}"]`)
const row = (page: Page, says: string) => page.locator('[data-old-difference]').filter({ hasText: says })
const box = (page: Page, says: string) => row(page, says).locator('[data-old-difference-choose]')
const decide = (page: Page, what: 'code' | 'handbook' | 'expert') => page.locator(`[data-old-difference-decide="${what}"]`)
const said = (page: Page) => page.locator('[data-old-differences-said]')
const fits = (page: Page, what: string) => expect.poll(() => sidewaysOf(page), { message: `${what} fits` }).toEqual([])

interface Insurer {
  rules: Array<HandbookRule & { documentId: string }>
  documents: Map<Subject, string>
  params: { orgId: string; projectId: string }
  handbook: string
  folderId: string
}
/** Rules as a feature document, each with its lines of code. */
async function writeFeature(team: SpecsTeam, params: { orgId: string; projectId: string }, name: string, title: string, rules: ReadonlyArray<Pick<HandbookRule, 'ref' | 'text' | 'code'>>): Promise<string> {
  const owner = clientOf(team)
  const { id } = await owner.call('specs.projectDocs.create', { params, body: { kind: 'feature', name, title } })
  await seedDocument(team, id, [`# ${title}`, '', '## Requirements', '', ...rules.map((r) => `- ${r.ref}: ${r.text}`), ''].join('\n'))
  for (const r of rules) await owner.call('specs.sources.create', { params: { orgId: team.orgId, documentId: id }, body: { anchor: r.ref, target: { kind: 'code', ...r.code } } }, { idempotencyKey: randomUUID() })
  return id
}
/** The made-up life insurer: its code, the rules of its documents with their lines, and its old handbook from 2009. */
async function insurer(team: SpecsTeam, fakeGithub: FakeGithubHelpers, subjects: readonly Subject[]): Promise<Insurer> {
  await setNewScreens(team, true)
  const owner = clientOf(team)
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['policy-demo'] })
  const project = await createProject(team, { name: 'Policy administration', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const params = { orgId: team.orgId, projectId: project.id }
  await owner.call('specs.repositories.connect', { params, body: { gitRepositoryId: repositories[0]!.id } })
  const documents = new Map<Subject, string>()
  const rules: Insurer['rules'] = []
  for (const subject of subjects) {
    const mine = rulesOf(subject)
    const id = await writeFeature(team, params, subject, titleOf(subject), mine)
    documents.set(subject, id)
    rules.push(...mine.map((r) => ({ ...r, documentId: id })))
  }
  const { folder } = await owner.call('specs.knowledge.project.folders.create', { params, body: { name: FOLDER } })
  const handbook = await upload(team, project.id, folder.id, 'Handbook 2009.pdf', Buffer.from(handbookPdf()), 'application/pdf')
  await systemSql([`update knowledge_files set valid_from = '2009-03-01' where id = ${literal(handbook)}`])
  return { rules, documents, params, handbook, folderId: folder.id }
}
const planned = (rules: readonly HandbookRule[], kind: HandbookRule['is']) => rules.filter((r) => r.is === kind)

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('OLD-4: the handbook of the demo system in both directions: a bar for each kind, five decided together by keyboard, two people at once, the expert, a bug, the rule, the file and the old system', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(900_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const team = await specsTeam(browser, [...PEOPLE])
    for (const person of Object.values(team.people)) person.consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const { rules, documents, params, handbook } = await insurer(team, fakeGithub, ['contracts', 'claims', 'leaving', 'selling'])
    const model = await scriptedModel((body) => handbookAnswer(promptOf(body), rules), { reply: 'ok' })
    await shareConnection(team, model)
    const [editor, viewer, owner] = [team.people[EDITOR]!.page, team.people[VIEWER]!.page, team.owner.page]
    const count = { value: planned(rules, 'value').length, condition: planned(rules, 'condition').length, period: planned(rules, 'period').length, only_code: planned(rules, 'only_code').length, only_handbook: ONLY_HANDBOOK.length }
    const all = Object.values(count).reduce((a, b) => a + b, 0)

    // the step "Compare" of the old system is where it begins
    await clientOf(team).call('specs.oldSystem.create', { params, body: { name: 'Policies' } })
    const system = `${specsPaths.project(team.orgSlug, KEY)}/old-system?step=compare`
    await openShown(editor, team, system, editor.locator('[data-old-handbook-form]'))
    await editor.locator('[data-old-handbook-form] select').selectOption({ index: 1 })
    await editor.locator('[data-old-handbook-save]').click()
    const compare = editor.locator('[data-old-step-work="compare"]')
    await expect(compare.locator('[data-old-fact="compared"]')).toBeVisible()
    await expect(editor.locator('[data-old-kinds]')).toHaveCount(0)
    await compare.locator('[data-old-step-more]').click()
    await expect(editor.locator('[data-old-specs-state="draft"]')).toBeVisible()
    await button(editor, 'start').click()
    await button(editor, 'save').click()
    await expect(editor.locator('[data-old-specs-state="done"]')).toBeVisible({ timeout: 600_000 })
    const planUrl = new URL(editor.url()).pathname

    // each kind with its number, the longest bar first
    await expect(totals(editor, all, 0, 0)).toBeVisible()
    expect(await bars(editor)).toEqual(count)
    const inOrder = Object.entries(count).toSorted((a, b) => b[1] - a[1]).map(([, number]) => String(number))
    expect(await editor.locator('[data-old-kind]').evaluateAll((these) => these.map((one) => one.getAttribute('data-old-kind-open')))).toEqual(inOrder)
    await expect(editor.locator('[data-old-kinds-same]')).toHaveAttribute('data-old-kinds-same', String(planned(rules, 'same').length))
    await expectNoSeriousViolations(editor, { include: 'main' })

    // the project's Results do not say that none was found, and lead back here
    await openShown(viewer, team, `${specsPaths.project(team.orgSlug, KEY)}/results`, viewer.locator('[data-result="differences"]'))
    await expect(viewer.locator('[data-result="differences"]')).toContainText(en('specs.results.differences.old_other', { count: all }))
    await expect(viewer.locator('[data-result="differences"]')).not.toContainText(en('specs.results.noneFound'))
    await viewer.locator('[data-result="differences"] a').first().click()
    await expectNoSeriousViolations(viewer, { include: '[data-result-sheet="differences"]' })
    await viewer.locator('[data-result-old]').click()
    await expect(viewer).toHaveURL(/\/old-specs$/)

    // a kind, by keyboard: its list has as many as the bar says, each with both quotes and the page
    await bar(editor, 'value').focus()
    await editor.keyboard.press('Enter')
    await expect(list(editor, 'value open')).toBeVisible()
    await expect(editor).toHaveURL(/kind=value/)
    await expect(editor.locator('[data-old-difference]')).toHaveCount(count.value)
    for (const r of planned(rules, 'value')) {
      await expect(row(editor, r.text).locator('[data-old-difference-today]')).toContainText(r.text)
      await expect(row(editor, r.text).locator('[data-old-difference-quote]')).toContainText(r.says!)
      await expect(row(editor, r.text).locator('[data-old-difference-place]')).toContainText(d('page', { page: pageOf(r.says!) }))
      await expect(row(editor, r.text).locator('[data-old-difference-place]')).toContainText(d('fromYear', { year: 2009 }))
      await expect(row(editor, r.text).locator('[data-old-difference-lines] a').first()).toHaveAttribute('href', new RegExp(`${r.code.path}#L${r.code.lineFrom}-L${r.code.lineTo}$`))
    }
    // what the handbook does not mention is said
    await openShown(viewer, team, `${planUrl}?kind=condition`, list(viewer, 'condition open'))
    for (const r of planned(rules, 'condition').filter((one) => one.silent)) await expect(row(viewer, r.text).locator('[data-old-difference-silent]')).toHaveText(d('silent', { what: r.silent! }))
    // a reader sees both sides and has nothing to press
    await expect(viewer.locator('[data-old-difference]')).toHaveCount(count.condition)
    await expect(viewer.locator('[data-old-differences-bar], [data-old-difference-choose]')).toHaveCount(0)

    // of all kinds: found by words of the old handbook and of the rule together, on any page; a reload keeps what is looked for
    const [first] = planned(rules, 'value')
    await editor.locator('[data-old-differences-all]').click()
    await expect(list(editor, 'all open')).toBeVisible()
    const search = editor.locator('[data-old-differences-search]')
    const found = (number: number) => expect(editor.locator('[data-old-differences-found]')).toHaveText(d(number === 1 ? 'filter.found_one' : 'filter.found_other', { number }))
    await search.fill(`${first!.says!.split(' ').slice(0, 6).join(' ').toUpperCase()} ${first!.code.path}`)
    await expect(editor).toHaveURL(/[?&]q=/)
    await found(1)
    await expect(row(editor, first!.text)).toBeVisible()
    await editor.reload()
    await found(1)
    await expect(search).toHaveValue(new RegExp(`${first!.code.path}$`))
    // a press on its name chooses it, another one lets it go
    await row(editor, first!.text).locator('h4 label').click()
    await expect(box(editor, first!.text)).toBeChecked()
    await expect(editor.locator('[data-old-differences-bar="1"]')).toBeVisible()
    await row(editor, first!.text).locator('h4 label').click()
    await expect(editor.locator('[data-old-differences-bar="0"]')).toBeAttached()
    await search.fill('nobody ever wrote this')
    await expect(editor.locator('[data-old-differences-none]')).toHaveText(d('none.found'))
    await editor.locator('[data-old-differences-clear]').click()
    await expect(search).toHaveValue('')
    await expect(editor.locator('[data-old-differences-clear]')).toHaveCount(0)
    // those about one document of today, with their number; also what is about none
    const inClaims = rules.filter((r) => r.documentId === documents.get('claims') && r.is !== 'same').length
    const ofDocument = editor.locator('[data-old-differences-document]')
    await ofDocument.selectOption(documents.get('claims')!)
    await found(inClaims)
    await expect(editor.locator('[data-old-difference]')).toHaveCount(inClaims)
    await expect(ofDocument.locator('option:checked')).toHaveText(w('verdict.count', { verdict: titleOf('claims'), number: inClaims }))
    await editor.setViewportSize({ width: 320, height: 800 })
    await fits(editor, 'the search and the documents at 320 px')
    await expectNoSeriousViolations(editor, { include: '[data-old-differences]' })
    await editor.setViewportSize({ width: 1280, height: 800 })
    await ofDocument.selectOption('none')
    await found(ONLY_HANDBOOK.length)
    await bar(editor, 'value').click()
    await expect(list(editor, 'value open')).toBeVisible()
    await expect(editor.locator('[data-old-difference]')).toHaveCount(count.value)

    // five together, by keyboard; without a reason nothing is sent
    const five = planned(rules, 'value').slice(0, 5)
    for (const r of five) {
      await box(editor, r.text).focus()
      await editor.keyboard.press('Space')
    }
    await expect(editor.locator('[data-old-differences-bar="5"]')).toBeVisible()
    await decide(editor, 'code').focus()
    await editor.keyboard.press('Enter')
    const dialog = editor.getByRole('dialog')
    await expect(dialog).toContainText(d('decide.titleCode_other', { number: 5 }))
    await editor.locator('[data-old-difference-save]').click()
    await expect(dialog.getByLabel(d('decide.reason'))).toHaveAttribute('aria-invalid', 'true')
    await expect(dialog.getByLabel(d('decide.reason'))).toBeFocused()
    await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
    await editor.keyboard.type('The new law of 2013.')
    // somebody else decides one of them while the reason is written: that stands
    await openShown(owner, team, `${planUrl}?kind=value`, list(owner, 'value open'))
    await box(owner, five[0]!.text).check()
    await decide(owner, 'handbook').click()
    await owner.getByRole('dialog').getByLabel(d('decide.reason')).fill('The board never agreed to it.')
    await owner.locator('[data-old-difference-save]').click()
    await expect(said(owner)).toHaveText(d('done.handbook_one', { number: 1 }))
    // the list has followed already: the five that were chosen are sent, and the answer says what became of the one
    await expect(editor.locator('[data-old-differences-bar="4"]')).toBeAttached({ timeout: 30_000 })
    await expect(dialog).toContainText(d('decide.titleCode_other', { number: 5 }))
    await editor.locator('[data-old-difference-save]').click()
    await expect(said(editor)).toHaveText(`${d('done.code_other', { number: 4 })} ${d('done.others_one', { number: 1 })}`)
    await expect(totals(editor, all - 5, 0, 5)).toBeVisible()
    await expect(bar(editor, 'value')).toHaveAttribute('data-old-kind-open', String(count.value - 5))
    await expect(editor.locator('[data-old-difference]')).toHaveCount(count.value - 5)
    // the pages of the others follow by themselves
    await expect(totals(owner, all - 5, 0, 5)).toBeVisible({ timeout: 30_000 })

    // what was decided: by whom, why, and the bug of the one where the handbook is right
    await editor.locator('[data-old-differences-state^="decided "]').click()
    await expect(editor.locator('[data-old-difference]')).toHaveCount(5)
    await expect(row(editor, five[1]!.text)).toContainText('The new law of 2013.')
    await expect(row(editor, five[0]!.text).locator('[data-old-difference-bug]')).toBeVisible()
    await reloadShown(editor, team, list(editor, 'value decided'))
    await expect(editor.locator('[data-old-difference]')).toHaveCount(5)
    // one is taken back, and waits again
    await box(editor, five[4]!.text).check()
    await editor.locator('[data-old-difference-take-back]').click()
    await expect(said(editor)).toHaveText(d('done.back_one', { number: 1 }))
    await expect(totals(editor, all - 4, 0, 4)).toBeVisible()

    // the same answers on the page of its open point, by keyboard; opened again there, it waits in the list too
    const plan = { ...params, planId: planUrl.split('/').at(-1)! }
    const waits = (await clientOf(team).call('specs.oldSpecs.differences', { params: plan, query: { kind: 'value' } })).differences.find((one) => one.today.text === five[4]!.text)!
    const answer = (name: string) => editor.locator(`[data-point-action="${name}"]`)
    await openShown(editor, team, pathOf(team, `/open-points/OP-${waits.point!.number}`), answer('handbook'))
    await expect(answer('handbook')).toHaveText(d('decide.handbook'))
    for (const other of ['accept', 'keep', 'fix', 'decide']) await expect(answer(other)).toHaveCount(0)
    await expect(editor.locator('[data-point-comparison]')).toHaveAttribute('href', `${planUrl}?show=differs`)
    await expectNoSeriousViolations(editor, { include: 'main' })
    await answer('code').focus()
    await editor.keyboard.press('Enter')
    await expect(dialog).toContainText(d('decide.titleCode_one', { number: 1 }))
    await dialog.getByLabel(d('decide.reason')).fill('The law of 2015.')
    await editor.locator('[data-old-difference-save]').click()
    await expect(dialog).toHaveCount(0)
    await expect(editor.getByText(en('specs.openPoints.oldDifference.code'))).toBeAttached()
    await expect(editor.locator('[data-point-outcome="decided"]')).toContainText('The law of 2015.')
    await expect(answer('code')).toHaveCount(0)
    await answer('reopen').click()
    await editor.locator('dialog[open] [data-point-text="reason"]').fill('The law was changed again.')
    await editor.locator('dialog[open] [data-point-confirm]').click()
    await expect(answer('code')).toBeVisible()

    // an expert is asked about a rule that only the code has
    await openShown(editor, team, `${planUrl}?kind=only_code`, list(editor, 'only_code open'))
    const alone = planned(rules, 'only_code')[0]!
    await expect(row(editor, alone.text)).toContainText(d('silentAll'))
    await box(editor, alone.text).check()
    await decide(editor, 'expert').click()
    await editor.locator('[data-old-difference-save]').click()
    await expect(editor.getByText(d('decide.noPerson'))).toBeVisible()
    await dialog.getByLabel(d('decide.person')).selectOption({ index: 1 })
    await editor.locator('[data-old-difference-save]').click()
    await expect(totals(editor, all - 5, 1, 4)).toBeVisible()
    await editor.locator('[data-old-kinds-asked]').click()
    await expect(list(editor, 'all asked')).toBeVisible()
    await expect(editor.locator('[data-old-difference]')).toHaveCount(1)

    // the page of the old system: the same bars, and the card has their sum
    await openShown(editor, team, system, totals(editor, all - 5, 1, 4))
    await expect(editor.locator('[data-old-step="compare"] [data-old-step-main]')).toHaveText(String(all - 5))
    await expect(editor.locator('[data-old-step="compare"]')).toHaveAttribute('data-state', 'needs_you')
    await expectNoSeriousViolations(editor, { include: 'main' })
    await editor.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousViolations(editor, { include: 'main' })
    await editor.emulateMedia({ colorScheme: 'light' })
    await bar(editor, 'only_handbook').click()
    await expect(list(editor, 'only_handbook open')).toBeVisible()
    await expect(editor.locator('[data-old-difference]')).toHaveCount(ONLY_HANDBOOK.length)

    // at the rule itself
    const claims = rules.filter((r) => r.documentId === documents.get('claims'))
    await openShown(viewer, team, `${specsPaths.project(team.orgSlug, KEY)}/features/claims`, viewer.locator('[data-editor-ready="true"]'))
    await openPanel(viewer, 'feature-rules')
    await expect(viewer.locator('[data-rule-handbook]')).toHaveCount(claims.length)
    await expect(viewer.locator('[data-rule-handbook="condition"]')).toHaveCount(planned(claims, 'condition').length)
    await viewer.locator('[data-rule-handbook="condition"]').first().getByRole('button').click()
    await expect(viewer.locator('[data-rule-handbook-said]')).toContainText(planned(claims, 'condition')[0]!.says!)
    await expectNoSeriousViolations(viewer, { include: SIDE_PANEL })

    // and on the page of the old file: what is out of date, and what the code has to do
    await openShown(viewer, team, `${specsPaths.project(team.orgSlug, KEY)}/knowledge/${handbook}`, viewer.locator('[data-old-file-decisions]'))
    await expect(viewer.locator('[data-old-file-decisions]')).toContainText(five[1]!.says!)
    await expect(viewer.locator('[data-old-file-decisions]')).toContainText(d('file.old'))
    await expect(viewer.locator('[data-old-file-decisions]')).toContainText(d('file.right'))

    // no width cuts anything; both themes
    await openShown(editor, team, `${planUrl}?kind=condition`, list(editor, 'condition open'))
    for (const colorScheme of ['light', 'dark'] as const) {
      await editor.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(editor, { include: 'main' })
    }
    for (const width of [1440, 1280, 640, 390, 320]) {
      await editor.setViewportSize({ width, height: 800 })
      await fits(editor, `${width} px`)
    }
    await editor.setViewportSize({ width: 1280, height: 900 })

    // a rule that somebody writes after the comparison: the old system says that nobody looked for it, and goes on for it alone
    await writeFeature(team, params, 'reminders', 'Reminders', [{ ref: 'REQ-REM-001', text: 'WHEN a premium is late THE SYSTEM SHALL send a reminder on paper.', code: rules[0]!.code }])
    await openShown(editor, team, system, totals(editor, all - 5, 1, 4))
    const newer = en('specs.oldSystem.reason.rulesToCompare_one', { number: 1 })
    await expect(compare).toContainText(newer)
    await expect(editor.locator('[data-old-step="compare"]')).toHaveAttribute('data-state', 'needs_you')
    await expectNoSeriousViolations(editor, { include: 'main' })
    await button(editor, 'start').click()
    await button(editor, 'save').click()
    await expect(totals(editor, all - 4, 1, 4)).toBeVisible({ timeout: 240_000 })
    await expect(compare).not.toContainText(newer)
  })

  test('OLD-4: a handbook for named people, a stranger, slow and refused answers, two presses, what is no decision, the switches; what is decided does not come back', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(900_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const team = await specsTeam(browser, [...PEOPLE])
    for (const person of Object.values(team.people)) person.consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const { rules, params, handbook, folderId } = await insurer(team, fakeGithub, ['claims'])
    await shareConnection(team, await scriptedModel((body) => handbookAnswer(promptOf(body), rules), { reply: 'ok' }))
    const { page: editor, consoleGuard: editorGuard } = team.people[EDITOR]!
    const viewer = team.people[VIEWER]!.page
    const client = clientOf(team, editor)
    const { id: planId } = await client.call('specs.oldSpecs.create', { params, body: { place: { kind: 'folder', id: folderId } } })
    const plan = { ...params, planId }
    const compared = async () => {
      await client.call('specs.oldSpecs.start', { params: plan, body: { budgetUsd: 20 } })
      await expect.poll(async () => (await client.call('specs.oldSpecs.get', { params: plan })).state, { timeout: 600_000, intervals: [1_000] }).toBe('done')
    }
    await compared()
    const differ = rules.filter((r) => r.is !== 'same')
    const all = differ.length + ONLY_HANDBOOK.length
    const url = pathOf(team, `/old-specs/${planId}?show=differs`)

    // the answer takes three seconds and longer: something says so until it is there, and two presses decide once
    let seen = () => {}
    const looked = new Promise<void>((done) => (seen = done))
    await editor.route(/\/differences\?/, async (route) => {
      await Promise.all([looked, new Promise((done) => setTimeout(done, 3_000))])
      await route.continue()
    })
    // the plan itself is there, its differences are not
    await openShown(editor, team, url, editor.getByText('15 of 15 rules of the code are looked for in the old files.'))
    await expect(editor.locator('main [data-specs-skeleton]')).toContainText(w('loading'))
    await expect(editor.locator('[data-old-difference]')).toHaveCount(0)
    seen()
    await expect(editor.locator('[data-old-difference]')).toHaveCount(all)
    await editor.unrouteAll({ behavior: 'ignoreErrors' })
    let sent = 0
    editorGuard.allow(/decisions/)
    editorGuard.allow(/50[03]/)
    await editor.route(/\/decisions$/, async (route) => {
      sent++
      if (sent === 1) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'not now' } }) })
      await new Promise((done) => setTimeout(done, 3_000))
      await route.continue()
    })
    const value = planned(rules, 'value')[0]!
    await box(editor, value.text).check()
    await decide(editor, 'code').click()
    const dialog = editor.getByRole('dialog')
    const reason = dialog.getByLabel(d('decide.reason'))
    await reason.fill('x'.repeat(2_001))
    await editor.locator('[data-old-difference-save]').click()
    await expect(editor.getByText(d('decide.longReason', { max: '2,000' }))).toBeVisible()
    expect(sent).toBe(0)
    await reason.fill('The new law of 2013.')
    await editor.locator('[data-old-difference-save]').click()
    await expect(editor.locator('.web-request-error, dialog [data-specs-problem]').first()).toBeAttached()
    // nothing is lost, and the next press is one decision
    await expect(reason).toHaveValue('The new law of 2013.')
    await editor.locator('[data-old-difference-save]').dblclick()
    await expect(editor.locator('[data-old-difference-save]')).toBeDisabled()
    await expect(editor.locator('[data-old-difference-save]')).toHaveText(d('decide.busy'))
    await expect(totals(editor, all - 1, 0, 1)).toBeVisible({ timeout: 15_000 })
    expect(sent).toBe(2)
    await editor.unrouteAll({ behavior: 'ignoreErrors' })

    // the same request again changes nothing; what is no decision is refused, and nothing is written
    const decided = await client.call('specs.oldSpecs.differences', { params: plan, query: { state: 'decided' } })
    const again = { outcome: 'code' as const, differences: [decided.differences[0]!.id], reason: 'The new law of 2013.' }
    expect(await client.call('specs.oldSpecs.decide', { params: plan, body: again })).toMatchObject({ others: [] })
    const post = async (page: Page, body: unknown) => {
      const { csrfToken } = (await (await page.request.get('/api/v1/me')).json()) as { csrfToken: string }
      const res = await page.request.post(`/api/v1/orgs/${params.orgId}/spec-projects/${params.projectId}/old-specs/${planId}/decisions`, { data: body as object, headers: { origin: new URL(page.url()).origin, 'x-csrf-token': csrfToken } })
      return res.status()
    }
    for (const body of [{}, { outcome: 'code', differences: [], reason: 'x' }, { outcome: 'code', differences: again.differences }, { outcome: 'maybe', differences: again.differences, reason: 'x' }, { ...again, differences: Array.from({ length: 101 }, () => randomUUID()) }]) expect([400, 422]).toContain(await post(editor, body))
    expect(await post(viewer, again)).toBe(403)
    expect((await client.call('specs.oldSpecs.differences', { params: plan, query: { state: 'decided' } })).differences).toEqual(decided.differences)

    // somebody of another organisation finds nothing, and is not told that there is something
    const context = await browser.newContext()
    try {
      const stranger = await context.newPage()
      await signInAs(stranger, OUTSIDER)
      const at = `/api/v1/orgs/${params.orgId}/spec-projects/${params.projectId}/old-specs/${planId}`
      expect((await stranger.request.get(`${at}/differences`)).status()).toBe(404)
      expect(await post(stranger, again)).toBe(404)
    } finally {
      await context.close()
    }

    // the handbook is for named people from now on: the others see that there is a difference, not what the handbook says
    await onlyFor(team, params.projectId, handbook, [EDITOR])
    await openShown(viewer, team, url, totals(viewer, all - 1, 0, 1))
    await expect(viewer.locator('[data-old-difference-handbook="hidden"]')).toHaveCount(all - 1 - planned(rules, 'only_code').length)
    await expect(viewer.locator('[data-old-difference-quote]')).toHaveCount(0)
    await expect(row(viewer, planned(rules, 'condition')[0]!.text)).toContainText(d('hidden'))
    for (const words of [planned(rules, 'condition')[0]!.says!, ONLY_HANDBOOK[0]!, 'Handbook 2009.pdf']) await expect(viewer.locator('main').getByText(words)).toHaveCount(0)
    await reloadShown(editor, team, totals(editor, all - 1, 0, 1))
    await expect(row(editor, planned(rules, 'condition')[0]!.text)).toContainText(planned(rules, 'condition')[0]!.says!)
    await systemSql([`update knowledge_files set access_state = 'open' where id = ${literal(handbook)}`])

    // compared again from the beginning: what was decided does not come back; the page of the viewer still has the first one open
    team.people[VIEWER]!.consoleGuard.allow(/old-specs/)
    editorGuard.allow(/old-specs/)
    await client.call('specs.oldSpecs.delete', { params: plan })
    const { id: second } = await client.call('specs.oldSpecs.create', { params, body: { place: { kind: 'folder', id: folderId } } })
    plan.planId = second
    await compared()
    await openShown(editor, team, pathOf(team, `/old-specs/${second}?show=differs`), totals(editor, all - 1, 0, 1))
    await expect(row(editor, value.text)).toHaveCount(0)

    // the comparisons are switched off: everything can be read, nothing decided; without the new screens the lists of before are there
    await setFlag('specs.old_specs', '--deny-org', team.orgSlug)
    try {
      await reloadShown(editor, team, totals(editor, all - 1, 0, 1))
      await expect(editor.locator('[data-old-differences-bar]')).toHaveCount(0)
    } finally {
      await setFlag('specs.old_specs', '--remove-deny-org', team.orgSlug)
    }
    await setNewScreens(team, false)
    await reloadShown(editor, team, editor.locator('[data-old-specs-finding]').first())
    await expect(editor.locator('[data-old-kinds]')).toHaveCount(0)
  })
})
