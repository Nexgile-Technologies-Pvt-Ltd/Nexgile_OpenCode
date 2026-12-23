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
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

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

async function scene(team: SpecsTeam): Promise<Scene> {
  const { orgId } = team
  const project = await createProject(team, { name: 'Bookings', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const owner = clientOf(team)
  const params = { orgId, projectId: project.id }
  const { folder } = await owner.call('specs.knowledge.project.folders.create', { params, body: { name: FOLDER } })
  const fileIds: string[] = []
  for (const [name, text] of Object.entries(FILES)) {
    const bytes = Buffer.from(text)
    const body = { folderId: folder.id, files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
    const upload = (await owner.call('specs.knowledge.project.upload', { params, body }, { idempotencyKey: randomUUID() })).uploads[0]!
    const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: bytes })
    expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
    await owner.call('objects.complete', { params: { orgId, objectId: upload.objectId } })
    fileIds.push(upload.fileId)
  }
  for (const fileId of fileIds) await expect.poll(async () => (await owner.call('specs.knowledge.get', { params: { orgId, fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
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

  await openShown(editor, team, pathOf(team, '/knowledge'), editor.locator('[data-old-specs-page]'))
  await editor.locator('[data-old-specs-page]').focus()
  await editor.keyboard.press('Enter')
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
  await expect(editor.locator('[data-old-specs-estimate="3 1"]')).toContainText('$')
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
  await openShown(viewer, team, `${path}?show=differs`, finding(viewer))
  for (const name of ['start', 'stop', 'delete'] as const) await expect(button(viewer, name)).toHaveCount(0)

  // the switch off: the result can be read, and nothing else is offered
  await setFlag('specs.old_specs', '--deny-org', team.orgSlug)
  try {
    await openShown(editor, team, path, editor.locator('[data-old-specs-state="done"]'))
    for (const name of ['start', 'stop', 'delete'] as const) await expect(button(editor, name)).toHaveCount(0)
    await expect(editor.locator('[data-old-specs-replace]')).toHaveCount(0)
    await openShown(editor, team, pathOf(team, '/old-specs'), editor.locator('[data-old-specs-off]'))
    await openShown(editor, team, pathOf(team, '/open-points'), editor.locator('[data-open-points]'))
    await expect(editor.locator('[data-old-specs-page]')).toHaveCount(0)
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
