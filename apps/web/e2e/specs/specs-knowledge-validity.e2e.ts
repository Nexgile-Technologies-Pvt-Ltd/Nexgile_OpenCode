/**
 * TRC-4 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): from which and until which day knowledge holds.
 *
 * - The days of a file are set, changed and taken back by keyboard alone; an end before the start cannot be saved; what the
 *   text names is a question that counts for nothing until it is answered; the search shows what is over after what holds; a
 *   reader sees the same and no button. An Owner chooses the organisation's time zone, an Editor reads it.
 * - A requirement whose source begins later says so at its mark; one whose source ends within 30 days, or is over, is asked
 *   about under Sources to check, once for each, and the passage can have days of its own.
 * - An Admin names the columns of a SharePoint library that hold the days, on the stack's made-up Microsoft.
 * axe on each view, and 320 px. The days around a time zone's midnight, and who is told, are in
 * `apps/platform-api/src/knowledge/validity/__tests__/validity.integration.ts`.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { connectPath, openFile, openSource, panel, searchFor } from './support/knowledge-page.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorSpec, openDocument, seedDocument } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'

const NOW = 'Returns today.md'
const LATER = 'Returns later.md'
const PROPOSED = 'Returns of last year.md'
const FIVE = 'A refund of a returned lamp is paid within 5 days.'
const TWO = 'A refund of a returned lamp is paid within 2 days.'

/** The day so many days from today, in UTC as in an organisation without a time zone. */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
/** What holds from next year on is still to come whenever this runs. */
const NEXT_YEAR = new Date().getUTCFullYear() + 1
const inWords = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en', { dateStyle: 'medium', timeZone: 'UTC' })

const badge = (on: Locator) => on.locator('[data-knowledge-holds]')

async function press(target: Locator): Promise<void> {
  // a button is off while the row's last change is still saved: a key pressed then does nothing
  await expect(target).toBeEnabled()
  await target.focus()
  await target.press('Enter')
}

async function narrow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** A file of the project, Ready. */
async function upload(team: SpecsTeam, projectId: string, name: string, text: string): Promise<string> {
  const client = clientOf(team)
  const bytes = Buffer.from(text)
  const body = { files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const made = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
  const put = await fetch(made.url, { method: 'PUT', headers: made.headers, body: bytes })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: made.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: made.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  return made.fileId
}

test('the days of a file by keyboard, what its text names as a question, the search, a reader, and the time zone', async ({ page: owner, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Returns', key: 'VAL' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await upload(team, project.id, NOW, `# Returns\n\n${FIVE}\n`)
  await upload(team, project.id, PROPOSED, `# Returns\n\nValid until 30 June 2026.\n\nA refund of a returned lamp is paid within 9 days.\n`)
  const { page } = team.people[EDITOR]!
  const path = `${specsPaths.project(team.orgSlug, project.key)}/knowledge`
  await openShown(page, team, path, panel(page))

  const field = (form: Locator, name: 'from' | 'to') => form.locator(`[data-knowledge-days-field="${name}"]`)
  await test.step('the form: the first day has the focus, Escape gives it back, an end before the start cannot be saved', async () => {
    const change = (await openFile(page, NOW)).locator('[data-knowledge-days-change]')
    await expect(change).toHaveAccessibleName(`Set from when until when it is valid: ${NOW}`)
    await press(change)
    const form = (await openFile(page, NOW)).locator('[data-knowledge-days-form]')
    await expect(field(form, 'from')).toBeFocused()
    await expect(form.locator('[data-knowledge-days-save]')).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)
    await expect(change).toBeFocused()

    await page.keyboard.press('Enter')
    await field(form, 'from').fill(day(10))
    await field(form, 'to').fill(day(9))
    await expect(form.locator('[data-knowledge-days-backwards]')).toHaveText('The last day is before the first one.')
    await expect(form.locator('[data-knowledge-days-save]')).toBeDisabled()
    await expectNoSeriousViolations(page)
    await narrow(page)
    await field(form, 'from').fill('')
    await field(form, 'to').fill(day(60))
    await field(form, 'to').press('Enter')
    await expect(form).toHaveCount(0)
    await expect(badge(await openFile(page, NOW))).toHaveText(`Valid until ${inWords(day(60))}`)
    await expect((await openFile(page, NOW)).locator('[data-knowledge-days-by]')).toHaveText(/ said so on .+\.$/)
    await expectNoSeriousViolations(page)
    await narrow(page)
  })

  await test.step('what the text names is asked with its words, and no badge says it before somebody answers', async () => {
    const asked = await openFile(page, PROPOSED)
    await expect(asked.locator('[data-knowledge-days-found]')).toHaveText('The text says “Valid until 30 June 2026”. Are these its days?')
    await expect(badge(asked)).toHaveCount(0)
    await press(asked.locator('[data-knowledge-days-yes]'))
    await expect(badge(asked)).toHaveText('Ended on Jun 30, 2026')
    await expect(asked.locator('[data-knowledge-days-found]')).toHaveCount(0)
  })

  await test.step('the search shows what is over after what holds today, each with its days', async () => {
    const hits = await searchFor(page, 'refund returned lamp')
    await expect(hits).toHaveCount(2)
    await expect(hits.first()).toContainText(NOW)
    await expect(badge(hits.first())).toHaveText(`Valid until ${inWords(day(60))}`)
    await expect(hits.last()).toContainText(PROPOSED)
    await expect(badge(hits.last())).toHaveText('Ended on Jun 30, 2026')
    await expectNoSeriousViolations(page)
  })

  await test.step('somebody who only reads sees the days and has no button', async () => {
    const reader = team.people[VIEWER]!.page
    await openShown(reader, team, path, panel(reader))
    await expect(badge(await openFile(reader, PROPOSED))).toHaveText('Ended on Jun 30, 2026')
    await expect(reader.locator('[data-knowledge-days-change], [data-knowledge-days-undo]')).toHaveCount(0)
  })

  await test.step('taken back, the text asks again; "No" is remembered over a reload', async () => {
    await openShown(page, team, path, panel(page))
    const asked = await openFile(page, PROPOSED)
    await press(asked.locator('[data-knowledge-days-undo]'))
    await expect(badge(asked)).toHaveCount(0)
    await press(asked.locator('[data-knowledge-days-no]'))
    await expect(asked.locator('[data-knowledge-days-by]')).toContainText('It has no first or last day')
    await page.reload()
    await expect(asked.locator('[data-knowledge-days-by]')).toContainText('It has no first or last day')
    await expect(asked.locator('[data-knowledge-days-found]')).toHaveCount(0)
  })

  await test.step('an Owner chooses the time zone in which a day begins; an Editor reads it', async () => {
    const general = `/o/${team.orgSlug}/settings/general`
    const zone = (on: Page) => on.locator('[data-org-time-zone]')
    await openShown(owner, team, general, zone(owner))
    await expect(zone(owner).getByRole('combobox')).toHaveValue('')
    await zone(owner).getByRole('combobox').selectOption('Pacific/Auckland')
    await press(zone(owner).getByRole('button', { name: 'Save time zone' }))
    await expect(zone(owner).getByRole('status')).toHaveText('The time zone is saved.')
    await expectNoSeriousViolations(owner)
    await narrow(owner)
    await owner.reload()
    await expect(zone(owner).getByRole('combobox')).toHaveValue('Pacific/Auckland')
    await openShown(page, team, general, zone(page))
    await expect(zone(page)).toContainText('Pacific/Auckland. A day begins at midnight in this time zone')
    await expect(zone(page).getByRole('combobox')).toHaveCount(0)
  })
})

const REQUIREMENTS = [
  '# Requirements Document', '', '## Introduction', '', 'Returns of the shop.', '',
  '### Requirement 1: Returns', '', '**User Story:** As a buyer, I want my money back, so that I can order again.', '', '#### Acceptance Criteria', '',
  '1. WHEN a lamp comes back THE SYSTEM SHALL pay the refund within 5 days.',
  '2. WHEN a lamp comes back THE SYSTEM SHALL pay the refund within 2 days.',
  '3. WHEN a lamp comes back THE SYSTEM SHALL say when the money comes.', '',
].join('\n')

test('a source that begins later says so at the mark; one that ends, and one that is over, is asked about once', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [VIEWER]: 'viewer' }, 'VLS')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  const client = clientOf(team)
  const ending = await upload(team, target.project.id, NOW, `# Returns\n\n${FIVE}\n`)
  const later = await upload(team, target.project.id, LATER, `# Returns\n\n${TWO}\n\nThe mail names the day from 1 July ${NEXT_YEAR}.\n`)
  for (const [anchor, fileId, quote] of [['1.1', ending, FIVE], ['1.2', later, TWO], ['1.3', later, `The mail names the day from 1 July ${NEXT_YEAR}.`]] as const) {
    await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId }, body: { anchor, target: { kind: 'knowledge', fileId, quote } } }, { idempotencyKey: randomUUID() })
  }
  const days = (fileId: string, from: string | null, to: string | null) => client.call('specs.knowledge.validity.set', { params: { orgId: team.orgId, fileId }, body: { validity: { from, to } } })
  await days(ending, null, day(20))
  await days(later, day(21), null)

  const list = `${specsPaths.project(team.orgSlug, target.project.key)}/sources-to-check`
  const entry = (on: Page) => on.locator('[data-check-source]')
  await test.step('20 days before the end it is asked about; still right takes it off the list', async () => {
    await openShown(page, team, list, entry(page).first())
    await expect(entry(page)).toHaveCount(1)
    await expect(page.locator('[data-check-counts]')).toContainText('1 source changed, was withdrawn, or ends.')
    await expect(entry(page).locator('[data-source-ends="ending"]')).toHaveText(`What the source says ends on ${inWords(day(20))}. Does this still hold until then?`)
    await expect(entry(page).locator('[data-check-quote]')).toHaveText(FIVE)
    await expectNoSeriousViolations(page)
    await narrow(page)
    const reader = team.people[VIEWER]!.page
    await openShown(reader, team, list, entry(reader).first())
    await expect(entry(reader)).toContainText('Does this still hold until then?')
    await expect(reader.locator('[data-check-action]')).toHaveCount(0)

    await press(entry(page).locator('[data-check-action="confirm"]'))
    const dialog = page.locator('[data-settings-dialog="source-still-right"]')
    await expect(dialog).toContainText('keeps this source, with its last day.')
    await press(dialog.locator('[data-check-confirm]'))
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-check-empty]')).toContainText(en('specs.sourcesToCheck.empty'))
  })

  await test.step('once it is over it is asked about again', async () => {
    await days(ending, null, day(-1))
    await openShown(page, team, list, entry(page).first())
    await expect(entry(page).locator('[data-source-ends="ended"]')).toHaveText(`What the source says ended on ${inWords(day(-1))}. Does this still hold?`)
  })

  await test.step('the mark of a place whose source begins later says from when on', async () => {
    await openDocument(page, team, target, 'requirements')
    const mark = (criterion: string) => page.locator(`[data-spec-editor-content] [data-source-mark="${criterion}"]`)
    await expect(mark('1.2')).toContainText(`from ${inWords(day(21))}`)
    await expect(mark('1.2')).toHaveAccessibleName(`1 from ${inWords(day(21))} (1 source: Criterion 1.2)`)
    await expect(mark('1.1')).not.toContainText('from')
    await expectNoSeriousViolations(page)
    await narrow(page)
  })

  await test.step('the Sources tab: the passage takes the day that its words name, and gives it back', async () => {
    await openPanel(page, 'sources')
    const source = (criterion: string) => page.locator('[data-sources-panel] li').filter({ has: page.locator(`[data-source-group="${criterion}"]`) })
    await expect(source('1.1').locator('[data-source-ends="ended"]')).toBeVisible()
    const third = source('1.3').locator('[data-source-days]')
    await expect(third).toHaveAttribute('data-source-days', 'file')
    await expect(third).toContainText(`The passage says “from 1 July ${NEXT_YEAR}”.`)
    await press(third.locator('[data-knowledge-days-yes]'))
    await expect(third).toHaveAttribute('data-source-days', 'own')
    await expect(badge(third)).toHaveText(`Valid from Jul 1, ${NEXT_YEAR}`)
    await expect(page.locator('[data-spec-editor-content] [data-source-mark="1.3"]')).toContainText(`from Jul 1, ${NEXT_YEAR}`)
    await expectNoSeriousViolations(page)
    await press(third.locator('[data-source-days-undo]'))
    await expect(third).toHaveAttribute('data-source-days', 'file')
    await expect(badge(third)).toHaveText(`Valid from ${inWords(day(21))}`)
  })
})

async function order(command: 'app' | 'site' | 'library' | 'file', body: Record<string, unknown>): Promise<void> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
}

test('an Owner names the columns of a SharePoint library, and its files have the days from them', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Columns', key: 'VLC' })
  const tag = randomUUID().slice(0, 8)
  const app = { clientId: randomUUID(), secret: `made-up-${randomUUID()}` }
  const site = `/sites/hand-${tag}`
  await order('app', { ...app, permissions: ['Sites.Selected'] })
  await order('site', { site, name: `Handbook ${tag}`, app: app.clientId, role: 'read' })
  await order('library', { site, library: 'Documents' })
  // midnight of 1 July next year in Vienna
  await order('file', { site, library: 'Documents', path: 'Lamps.md', content: `# Lamps\n\n${TWO}\n`, fields: { ValidFrom: `${NEXT_YEAR}-06-30T22:00:00Z` } })
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  const client = clientOf(team)
  await expect.poll(async () => (await client.call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)
  await client.call(
    'specs.knowledgeConnections.create',
    { params: { orgId: team.orgId }, body: { kind: 'sharepoint', name: 'Contoso', tenant: 'fabrikam.onmicrosoft.test', clientId: app.clientId, credential: { secret: app.secret }, places: [`https://fabrikam.sharepoint.com${site}`] } },
    { idempotencyKey: randomUUID() },
  )

  const knowledge = `${specsPaths.project(team.orgSlug, project.key)}/knowledge`
  const place = page.locator('dialog[data-settings-dialog="choose-place"]')
  await openShown(page, team, connectPath(knowledge), page.locator('[data-knowledge-connect]'))
  await page.locator('[data-knowledge-connect]').click()
  await place.getByRole('button', { name: `Handbook ${tag}`, exact: true }).click()
  await place.getByRole('button', { name: en('specs.knowledge.places.chooseOf', { name: 'Documents' }) }).click()
  await place.locator('[data-choose-count]').click()
  await expect(place.locator('[data-counted-total]')).toHaveText(/^1 file, /, { timeout: 60_000 })
  // SRC-6: everyone who opens the place reads the files (./specs-knowledge-readers.e2e.ts has the other answers)
  await place.locator('[data-choice="readers:everyone"]').check()
  await place.locator('[data-readers-sure]').check()
  await place.locator('[data-choose-start]').click()
  await expect(await openFile(page, 'Lamps.md')).toBeVisible({ timeout: 60_000 })
  await expect(badge(await openFile(page, 'Lamps.md'))).toHaveCount(0)

  await test.step('the names: a shown name with a space is refused at its field; the card says what is read', async () => {
    const settings = `/o/${team.orgSlug}/settings/connections`
    const open = page.locator('[data-connection-action="days"]')
    await openShown(page, team, settings, open)
    await press(open)
    const dialog = page.locator('dialog[data-settings-dialog="connection-days"]')
    await dialog.locator('[data-connection-days-field="from"]').fill('Valid from')
    await press(dialog.getByRole('button', { name: en('web.settings.connections.save') }))
    await expect(dialog.getByRole('alert')).toHaveText(en('web.settings.connections.days.noName'))
    await expect(dialog.locator('[data-connection-days-field="from"]')).toBeFocused()
    await expectNoSeriousViolations(page)
    await dialog.locator('[data-connection-days-field="from"]').fill('ValidFrom')
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-connection-days]')).toContainText('ValidFrom')
    await expect(page.getByText('Contoso reads the days of files from its columns.')).toBeVisible()
    await expectNoSeriousViolations(page)
    await narrow(page)
  })

  await test.step('after the next run the file has its day, which a person can change and give back to the source', async () => {
    await openSource(page, team, knowledge, `Handbook ${tag} - Documents`)
    // Answered first: a reload right after the press takes the request back in Firefox, and nothing is synced
    const synced = page.waitForResponse((answer) => answer.request().method() === 'POST' && /\/knowledge-sources\/[^/]+\/sync$/.test(new URL(answer.url()).pathname))
    await page.locator('[data-knowledge-sync-now]').click()
    expect((await synced).ok()).toBe(true)
    const lamps = await openFile(page, 'Lamps.md')
    await expect(async () => {
      await page.reload()
      await expect(badge(await openFile(page, 'Lamps.md'))).toHaveText(`Valid from Jul 1, ${NEXT_YEAR}`, { timeout: 3000 })
    }).toPass({ timeout: 90_000 })
    await expect(lamps.locator('[data-knowledge-days-by]')).toHaveText('Its source says so.')
    await press(lamps.locator('[data-knowledge-days-change]'))
    await lamps.locator('[data-knowledge-days-field="from"]').fill(`${NEXT_YEAR}-08-01`)
    await press(lamps.locator('[data-knowledge-days-save]'))
    await expect(badge(lamps)).toHaveText(`Valid from Aug 1, ${NEXT_YEAR}`)
    await press(lamps.locator('[data-knowledge-days-undo]'))
    await expect(badge(lamps)).toHaveText(`Valid from Jul 1, ${NEXT_YEAR}`)
    await expect(lamps.locator('[data-knowledge-days-by]')).toHaveText('Its source says so.')
  })
})
