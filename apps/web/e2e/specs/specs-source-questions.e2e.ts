/**
 * TRC-5 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): who keeps a file, and what they are asked.
 *
 * - An Editor names the owner of a file by keyboard alone, asks them about the passage that a requirement rests on, and is led
 *   to that question when they want to ask again. The owner finds it under "Waiting for an answer", answers in the comment,
 *   and the list is empty; the Editor uses the answer as a source with one press. A reader sees all of it and no button.
 * - The owner cannot open the file: the dialog says who is asked instead, and why.
 * - An Admin names the column of a SharePoint library that says who keeps a file, on the stack's made-up Microsoft.
 * axe on each view, and 320 px. The reminders, the rights and what becomes of an owner who left are in
 * `apps/platform-api/src/specs/source-questions/__tests__/source-questions.integration.ts`.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { connectPath, everyFile, filesHere, openFile, panel, row } from './support/knowledge-page.ts'
import { clientOf, createProject, expect, HAS_NEW_SCREENS, openShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorSpec, openDocument, seedDocument } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const KEEPER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

const PRICES = 'Prices.md'
const VOUCHERS = 'Vouchers.md'
const LIMIT = 'A refund is asked for within 14 days of the purchase.'
const VOUCHER = 'A voucher is never paid out in money.'
const QUESTION = 'Do weekends count as days here?'
const ANSWER = 'Yes, weekends count, and public holidays do too.'
const REQUIREMENTS = [
  '# Requirements Document', '', '## Introduction', '', 'Refunds of the shop.', '',
  '### Requirement 1: Refunds', '', '**User Story:** As a buyer, I want my money back, so that I can order again.', '', '#### Acceptance Criteria', '',
  '1. WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the request.',
  '2. WHEN the order was paid with a voucher THE SYSTEM SHALL give a new voucher.', '',
].join('\n')

const keptBy = (page: Page, name: string) => row(page, name).locator('[data-knowledge-owner]')
const sourceOf = (page: Page, criterion: string) => page.locator('[data-sources-panel] li').filter({ has: page.locator(`[data-source-group="${criterion}"]`) })
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="ask-owner"]')
const thread = (page: Page) => page.locator('[data-comment-question]')
const waiting = (page: Page) => page.locator('[data-questions-page]')
const entry = (page: Page) => page.locator('[data-question]')

async function press(target: Locator): Promise<void> {
  await target.focus()
  await target.press('Enter')
}

async function narrow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** A file, Ready: of the project, or of the organisation. */
async function upload(team: SpecsTeam, projectId: string | null, name: string, text: string): Promise<string> {
  const client = clientOf(team)
  const bytes = Buffer.from(text)
  const body = { files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const once = { idempotencyKey: randomUUID() }
  const made = projectId === null ? await client.call('specs.knowledge.org.upload', { params: { orgId: team.orgId }, body }, once) : await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, once)
  const to = made.uploads[0]!
  const put = await fetch(to.url, { method: 'PUT', headers: to.headers, body: bytes })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: to.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: to.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  return to.fileId
}

const rest = (team: SpecsTeam, documentId: string, anchor: string, fileId: string, quote: string) =>
  clientOf(team).call('specs.sources.create', { params: { orgId: team.orgId, documentId }, body: { anchor, target: { kind: 'knowledge', fileId, quote } } }, { idempotencyKey: randomUUID() })

test('an owner is named, asked and answers, and the answer becomes a source, by keyboard', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: KEEPER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [KEEPER]: 'commenter', [VIEWER]: 'viewer' }, 'QST')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  await rest(team, documentId, '1.1', await upload(team, target.project.id, PRICES, `# Prices\n\n${LIMIT}\n`), LIMIT)
  const { page } = team.people[EDITOR]!
  const keeper = team.people[KEEPER]!.page
  const reader = team.people[VIEWER]!.page
  const project = specsPaths.project(team.orgSlug, target.project.key)
  const name = (await clientOf(team).call('orgs.members.list', { params: { orgId: team.orgId }, query: {} })).items.find((m) => m.userId === userIdOf(team, KEEPER))!.displayName!

  await test.step('the owner: a role in words first, then a member; taken back and said again; only files without one', async () => {
    await openShown(page, team, `${project}/knowledge`, panel(page))
    const file = await openFile(page, PRICES)
    await expect(keptBy(page, PRICES)).toHaveText(en('specs.knowledge.owner.none'))
    const change = file.locator('[data-knowledge-owner-change]')
    await expect(change).toHaveAccessibleName(`Name an owner of ${PRICES}`)
    await press(change)
    const form = file.locator('[data-knowledge-owner-form]')
    await expect(form.locator('[data-knowledge-owner-choice="member"]')).toBeFocused()
    await expect(form.locator('[data-knowledge-owner-save]')).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)
    await expect(change).toBeFocused()

    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowRight')
    await form.locator('[data-knowledge-owner-label]').fill('Head of Billing')
    await expectNoSeriousViolations(page)
    await narrow(page)
    await form.locator('[data-knowledge-owner-label]').press('Enter')
    await expect(keptBy(page, PRICES)).toHaveText('Kept by Head of Billing')
    await expect(file.locator('p').filter({ has: page.locator('[data-knowledge-owner]') })).toBeFocused()

    await press(change)
    await form.locator('[data-knowledge-owner-choice="label"]').press('ArrowLeft')
    const input = form.locator('[data-person-input]')
    await input.fill(name)
    await expect(form.locator('[data-person-option]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await input.press('Enter')
    await press(form.locator('[data-knowledge-owner-save]'))
    await expect(keptBy(page, PRICES)).toHaveText(`Kept by ${name}`)
    await expect(file.locator('[data-knowledge-owner-by]')).toHaveText(/^said by .+ on .+$/)
    await expectNoSeriousViolations(page)
    await narrow(page)

    if (HAS_NEW_SCREENS) {
      await filesHere(page)
      await press(page.locator('[data-tree-filter-button]'))
      await page.locator('[data-tree-only]').selectOption('unowned')
      await expect(page.getByText(en('specs.knowledge.tree.nothingFound'))).toBeVisible()
    } else {
      await press(page.locator('[data-knowledge-unowned]'))
      await expect(page.locator('[data-knowledge-unowned]')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByText(en('specs.knowledge.owner.onlyEmpty'))).toBeVisible()
    }
    await expect(everyFile(page)).toHaveCount(0)
  })

  await test.step('the question: whom it goes to, the passage, and a comment at the requirement', async () => {
    await openDocument(page, team, target, 'requirements')
    await openPanel(page, 'sources')
    const ask = sourceOf(page, '1.1').locator('[data-source-ask]')
    await expect(ask).toHaveAccessibleName(`Ask the owner about ${PRICES}`)
    await press(ask)
    await expect(dialog(page).locator('[data-question-to]')).toHaveText(`The question goes to ${name}.`)
    await expect(dialog(page).locator('[data-question-why]')).toHaveCount(0)
    await expect(dialog(page).locator('[data-question-passage]')).toHaveText(LIMIT)
    await expect(dialog(page).locator('[data-question-send]')).toBeDisabled()
    await expectNoSeriousViolations(page)
    await narrow(page)
    const words = dialog(page).locator('[data-question-text]')
    await expect(words).toBeFocused()
    await words.fill(QUESTION)
    await press(dialog(page).locator('[data-question-send]'))
    await expect(dialog(page)).toHaveCount(0)
    await expect(thread(page)).toContainText(`A question about a source, to ${name}`)
    await expect(page.locator('[data-comment-thread-view]').getByText(QUESTION)).toBeVisible()
    await expectNoSeriousViolations(page)

    // a second question is not asked: the first one is shown
    await press(thread(page).getByRole('button', { name: en('specs.sourceQuestions.thread.showSource') }))
    await press(sourceOf(page, '1.1').locator('[data-source-ask]'))
    await expect(dialog(page).locator('[data-question-open]')).toContainText('and it waits for an answer.')
    await expect(dialog(page).locator('[data-question-send]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await press(dialog(page).getByRole('link', { name: en('specs.sourceQuestions.show') }))
    await expect(thread(page)).toContainText(`A question about a source, to ${name}`)
    // nobody answered yet, and what the asker adds is no answer
    await expect(page.locator('[data-comment-use-as-source]')).toHaveCount(0)
  })

  await test.step('the owner finds it under "Waiting for an answer", and answers in the comment', async () => {
    await openShown(keeper, team, `${project}/questions?mine=1`, waiting(keeper))
    await expect(entry(keeper)).toHaveCount(1)
    await expect(keeper.locator('[data-questions-filter="mine"]')).toHaveText('For me 1')
    await expect(entry(keeper)).toContainText(en('specs.sourceQuestions.thread.you'))
    await expect(entry(keeper).locator('[data-question-words]')).toHaveText(QUESTION)
    await expect(entry(keeper)).toContainText(`File: ${PRICES}`)
    await expect(entry(keeper).locator('[data-question-days]')).toHaveText(en('specs.sourceQuestions.list.today'))
    await expectNoSeriousViolations(keeper)
    await narrow(keeper)
    await press(entry(keeper).locator('[data-question-place]'))
    await expect(thread(keeper)).toContainText(en('specs.sourceQuestions.thread.you'))
    const reply = keeper.locator('[data-comment-thread-view] [data-comment-input]').last()
    await reply.fill(ANSWER)
    await reply.press('ControlOrMeta+Enter')
    await expect(keeper.locator('[data-comment-id]').filter({ hasText: ANSWER })).toBeVisible()
    // a commenter answers, and changes no sources
    await expect(keeper.locator('[data-comment-use-as-source]')).toHaveCount(0)
    await openShown(keeper, team, `${project}/questions?mine=1`, waiting(keeper))
    await expect(keeper.locator('[data-questions-empty]')).toHaveText(en('specs.sourceQuestions.list.emptyMine'))
    await expectNoSeriousViolations(keeper)
  })

  await test.step('one press makes the answer a source: who said it and when, at the requirement', async () => {
    const use = page.locator('[data-comment-use-as-source]')
    await expect(use).toHaveCount(1)
    await expect(use).toHaveAccessibleName(`Use as source: the answer of ${name}`)
    await expectNoSeriousViolations(page)
    await press(use)
    const taken = page.locator('[data-comment-taken]')
    await expect(taken).toHaveText(en('specs.sourceQuestions.thread.taken'))
    await expect(taken).toBeFocused()
    await openPanel(page, 'sources')
    const said = page.locator('[data-sources-panel] li').filter({ hasText: ANSWER })
    await expect(said.last()).toContainText(`Said by ${name} on `)
    await expectNoSeriousViolations(page)
    await narrow(page)
  })

  await test.step('a reader sees the owner, the answer and the source, and has no button', async () => {
    await openShown(reader, team, `${project}/knowledge`, panel(reader))
    await openFile(reader, PRICES)
    await expect(keptBy(reader, PRICES)).toHaveText(`Kept by ${name}`)
    await expect(reader.locator('[data-knowledge-owner-change], [data-knowledge-owner-undo]')).toHaveCount(0)
    await openDocument(reader, team, target, 'requirements')
    await openPanel(reader, 'sources')
    await expect(reader.locator('[data-sources-panel]')).toContainText(`Said by ${name} on `)
    await expect(reader.locator('[data-source-ask]')).toHaveCount(0)
  })
})

test('an owner who cannot be asked: the dialog says who is, and why; nobody else hears of it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: KEEPER, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'QNA')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  const client = clientOf(team)
  // a file of the whole organisation, kept by somebody without a role on this project, and one kept by a role
  const prices = await upload(team, null, PRICES, `# Prices\n\n${LIMIT}\n`)
  const vouchers = await upload(team, target.project.id, VOUCHERS, `# Vouchers\n\n${VOUCHER}\n`)
  await client.call('specs.knowledge.owner.set', { params: { orgId: team.orgId, fileId: prices }, body: { owner: { userId: userIdOf(team, KEEPER) } } })
  await client.call('specs.knowledge.owner.set', { params: { orgId: team.orgId, fileId: vouchers }, body: { owner: { label: 'Head of Billing' } } })
  await rest(team, documentId, '1.1', prices, LIMIT)
  await rest(team, documentId, '1.2', vouchers, VOUCHER)
  const asker = team.people[EDITOR]!.page

  await openDocument(asker, team, target, 'requirements')
  await openPanel(asker, 'sources')
  await press(sourceOf(asker, '1.1').locator('[data-source-ask]'))
  await expect(dialog(asker).locator('[data-question-reason]')).toHaveAttribute('data-question-reason', 'no_access')
  await expect(dialog(asker).locator('[data-question-why]')).toContainText('keeps the file but may not read it or comment here')
  await dialog(asker).locator('[data-question-text]').fill(QUESTION)
  await press(dialog(asker).locator('[data-question-send]'))
  await expect(dialog(asker)).toHaveCount(0)
  await expect(thread(asker)).toContainText('keeps the file but may not read it or comment here')
  await openPanel(asker, 'sources')
  await press(sourceOf(asker, '1.2').locator('[data-source-ask]'))
  await expect(dialog(asker).locator('[data-question-why]')).toContainText('Head of Billing keeps the file and has no account here')
  await expectNoSeriousViolations(asker)
  await asker.keyboard.press('Escape')
  await expect(dialog(asker)).toHaveCount(0)
  await expect(sourceOf(asker, '1.2').locator('[data-source-ask]')).toBeFocused()

  // who looks after the document has it, and the owner of the file heard nothing
  await openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/questions`, waiting(page))
  await expect(entry(page)).toHaveCount(1)
  await expect(entry(page)).toHaveAttribute('data-question-mine', 'true')
  await expect(entry(page)).toContainText('keeps the file but may not read it or comment here')
  const heard = await clientOf(team, team.people[KEEPER]!).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })
  expect(heard.items.filter((n) => JSON.stringify(n).includes(target.project.key))).toEqual([])
})

async function order(command: 'app' | 'site' | 'library' | 'file', body: Record<string, unknown>): Promise<void> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
}

test('an Owner names the column of a SharePoint library, and its files have the owners from it, and else the team of the site', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Owners', key: 'QSP' })
  const tag = randomUUID().slice(0, 8)
  const app = { clientId: randomUUID(), secret: `made-up-${randomUUID()}` }
  const site = `/sites/hand-${tag}`
  await order('app', { ...app, permissions: ['Sites.Selected'] })
  await order('site', { site, name: `Handbook ${tag}`, app: app.clientId, role: 'read' })
  await order('library', { site, library: 'Documents' })
  await order('file', { site, library: 'Documents', path: 'Lamps.md', content: '# Lamps\n\nA lamp comes back within 14 days.\n', people: { DocOwner: EDITOR } })
  await order('file', { site, library: 'Documents', path: 'Chairs.md', content: '# Chairs\n\nA chair comes back within 14 days.\n' })
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  const client = clientOf(team)
  await expect.poll(async () => (await client.call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)
  await client.call(
    'specs.knowledgeConnections.create',
    { params: { orgId: team.orgId }, body: { kind: 'sharepoint', name: 'Contoso', tenant: 'fabrikam.onmicrosoft.test', clientId: app.clientId, credential: { secret: app.secret }, places: [`https://fabrikam.sharepoint.com${site}`] } },
    { idempotencyKey: randomUUID() },
  )

  await test.step('the name of the column: a shown name with a space is refused at its field; the card says what is read', async () => {
    const open = page.locator('[data-connection-action="owner"]')
    await openShown(page, team, `/o/${team.orgSlug}/settings/connections`, open)
    await press(open)
    const form = page.locator('dialog[data-settings-dialog="connection-owner"]')
    const field = form.locator('[data-connection-owner-field]')
    await field.fill('Doc owner')
    await press(form.getByRole('button', { name: en('web.settings.connections.save') }))
    await expect(form.getByRole('alert')).toHaveText(en('web.settings.connections.days.noName'))
    await expect(field).toBeFocused()
    await expectNoSeriousViolations(page)
    await narrow(page)
    await field.fill('DocOwner')
    await field.press('Enter')
    await expect(form).toHaveCount(0)
    await expect(page.locator('[data-connection-owner]')).toContainText('DocOwner')
    await expectNoSeriousViolations(page)
  })

  await test.step('after the first run: the member with that address, and the team of the site for the rest', async () => {
    const knowledge = `${specsPaths.project(team.orgSlug, project.key)}/knowledge`
    const place = page.locator('dialog[data-settings-dialog="choose-place"]')
    await openShown(page, team, connectPath(knowledge), page.locator('[data-knowledge-connect]'))
    await page.locator('[data-knowledge-connect]').click()
    await place.getByRole('button', { name: `Handbook ${tag}`, exact: true }).click()
    await place.getByRole('button', { name: en('specs.knowledge.places.chooseOf', { name: 'Documents' }) }).click()
    await place.locator('[data-choose-count]').click()
    await expect(place.locator('[data-counted-total]')).toHaveText(/^2 files, /, { timeout: 60_000 })
    // SRC-6: everyone who opens the place reads the files (./specs-knowledge-readers.e2e.ts has the other answers)
    await place.locator('[data-choice="readers:everyone"]').check()
    await place.locator('[data-readers-sure]').check()
    await place.locator('[data-choose-start]').click()
    await openFile(page, 'Lamps.md')
    const name = (await client.call('orgs.members.list', { params: { orgId: team.orgId }, query: {} })).items.find((m) => m.userId === userIdOf(team, EDITOR))!.displayName!
    await expect(async () => {
      await page.reload()
      await expect(keptBy(page, 'Lamps.md')).toHaveText(`Kept by ${name}`, { timeout: 3000 })
    }).toPass({ timeout: 90_000 })
    await expect(row(page, 'Lamps.md').locator('[data-knowledge-owner-by]')).toHaveText(en('specs.knowledge.owner.bySource'))
    await openFile(page, 'Chairs.md')
    await expect(keptBy(page, 'Chairs.md')).toHaveText(`Kept by Handbook ${tag} Owners`)
    await expect(row(page, 'Chairs.md').locator('[data-knowledge-owner-by]')).toHaveText(en('specs.knowledge.owner.bySourceNoAccount'))
    // no address is on the page
    expect(await panel(page).innerText()).not.toContain('@')
    await expectNoSeriousViolations(page)
  })
})
