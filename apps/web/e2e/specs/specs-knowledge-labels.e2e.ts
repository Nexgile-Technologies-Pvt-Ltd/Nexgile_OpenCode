/**
 * SRC-15 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): what a confidentiality label lets happen to
 * a knowledge file.
 *
 * - The rules, with the keyboard alone: a Word file brings a label that nobody knows; the organisation's page says that it waits,
 *   and an Owner decides. An Owner adds a label, puts it above another and deletes one that no file has. An Editor and a Viewer
 *   read the rules and the server refuses a change of theirs. Failed requests, a name that is taken, the switch off, axe, 320 px.
 * - One file: an Editor gives it a stricter label and cannot take it back; an Owner says "Do not copy" and reads of how many
 *   files the contents go. What people find, a coding agent does not (MCP).
 * - With runner containers, a chat with a scripted model that records every request: the text of a file that is not for AI is in
 *   none of them, and the answer says how many files were left out. Another rule holds from the next question on, in both
 *   directions, also for what an earlier answer said.
 */
import { createHash, randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Locator, Page } from '@playwright/test'
import { labelledWord } from '../../../platform-api/src/knowledge/labels/__tests__/labelled-files.ts'
import { allMessagesText, lastMessageRole, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { shareConnection } from './support/chat-turns.ts'
import { editorSpec, openDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const SECRET_ID = '3f2a8c1e-5b7d-4e90-a1c2-0d9e8f7a6b5c'
const PLAN = 'Merger plan.docx'
const PLAN_SAYS = 'The quokkamerger closes in March.'
const HOURS = 'Opening hours.md'
const HOURS_SAYS = 'The shop opens at nine.'

const orgPage = (team: SpecsTeam) => `/o/${encodeURIComponent(team.orgSlug)}/settings/knowledge`
const projectPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`
const labels = (page: Page) => page.locator('[data-knowledge-labels]')
const label = (page: Page, name: string) => page.locator('[data-knowledge-label]').filter({ has: page.getByText(name, { exact: true }) })
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]').getByText(name, { exact: true }) })
const ofFile = (of: Locator) => of.locator('[data-knowledge-file-labels]')
const choice = (of: Locator, rule: string) => of.locator(`[data-knowledge-label-choice="${rule}"]`)
const status = (call: Promise<unknown>) => call.then(() => 200, (e: { status?: number }) => e.status)
const noWiderThanScreen = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)

async function press(target: Locator): Promise<void> {
  await target.focus()
  await target.press('Enter')
}

/** A file of the project that somebody uploads; answers when it is as `wanted`. */
async function put(team: SpecsTeam, projectId: string, name: string, contentType: string, bytes: Uint8Array, wanted = 'ready'): Promise<string> {
  const client = clientOf(team)
  const file = { name, contentType, sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
  const made = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body: { files: [file] } }, { idempotencyKey: randomUUID() })).uploads[0]!
  const stored = await fetch(made.url, { method: 'PUT', headers: made.headers, body: Buffer.from(bytes) })
  expect(stored.ok, `the PUT answered ${stored.status}`).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: made.objectId } })
  await expect
    .poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: made.fileId } })).file.status, { timeout: 120_000, intervals: [500] })
    .toBe(wanted)
  return made.fileId
}

const plan = () => labelledWord(PLAN_SAYS, { id: SECRET_ID, name: 'Strictly confidential' })
const text = (says: string) => Buffer.from(`# Shop\n\n${says}\n`)

/** What a coding agent of this person gets from the tools of the MCP server. */
async function askAsAgent<T>(team: SpecsTeam, page: Page, ask: (call: (name: string, args: Record<string, unknown>) => Promise<string>) => Promise<T>): Promise<T> {
  const { token } = await clientOf(team, page).call('me.apiTokens.create', { params: { orgId: team.orgId }, body: { name: 'SRC-15', scopes: ['specs:read'], expiresInDays: 1 } })
  const agent = new Client({ name: 'SRC-15', version: '1.0.0' })
  await agent.connect(new StreamableHTTPClientTransport(new URL('/mcp', stack.web), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  try {
    return await ask(async (name, args) => JSON.stringify(await agent.callTool({ name, arguments: args })))
  } finally {
    await agent.close()
  }
}

test('a Word file brings a label nobody knows: the page says that it waits and an Owner decides by keyboard; labels are added, ordered and deleted; others read the rules', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Merger', key: 'MRG', visibility: 'private' })
  await openShown(page, team, orgPage(team), page.locator('[data-knowledge-labels-empty]'))
  await expect(page.locator('[data-knowledge-labels-undecided]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await put(team, project.id, PLAN, DOCX, plan())

  await test.step('a new label waits, and Decide now leads to it', async () => {
    const waits = page.locator('[data-knowledge-labels-undecided]')
    await reloadShown(page, team, waits)
    await expect(waits).toContainText(en('specs.knowledge.labels.undecided_one', { count: 1 }))
    await press(waits.getByRole('button', { name: en('specs.knowledge.labels.decideNow') }))
    await expect(page.locator('#settings-knowledge-labels')).toBeFocused()
    const its = label(page, 'Strictly confidential')
    await expect(its).toHaveAttribute('data-knowledge-label-rule', 'none')
    await expect(its.locator('[data-knowledge-label-files]')).toHaveAttribute('data-knowledge-label-files', '1')
    await expect(its.locator('[data-knowledge-label-says]')).toHaveText(en('specs.knowledge.labels.nobody', { rule: en('specs.knowledge.labels.rule.searchOnly') }))
  })

  await test.step('Escape changes nothing; a rule for some connections needs one; a failed request keeps what was chosen', async () => {
    const its = label(page, 'Strictly confidential')
    const button = its.locator('[data-knowledge-label-change]')
    await press(button)
    await expect(choice(its, 'default')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(its.locator('[data-knowledge-label-form]')).toHaveCount(0)
    await expect(button).toBeFocused()

    await page.keyboard.press('Enter')
    await choice(its, 'connections').focus()
    await page.keyboard.press('Space')
    await expectNoSeriousViolations(page)
    await press(its.locator('[data-knowledge-label-save]'))
    await expect(its.getByRole('alert')).toHaveText(en('specs.knowledge.labels.errors.connectionNeeded'))

    await choice(its, 'search_only').focus()
    await page.keyboard.press('Space')
    consoleGuard.allow('the server responded with a status of 500')
    await page.route('**/knowledge-labels/*', (route) => (route.request().method() === 'PATCH' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'req_e2e' } }) }) : route.fallback()), { times: 1 })
    await press(its.locator('[data-knowledge-label-save]'))
    await expect(its.getByRole('alert')).toBeVisible()
    await expect(choice(its, 'search_only')).toBeChecked()
    await expect(its.locator('[data-knowledge-label-save]')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(its).toHaveAttribute('data-knowledge-label-rule', 'search_only')
    await expect(button).toBeFocused()
    await expect(page.locator('[data-knowledge-labels-undecided]')).toHaveCount(0)
  })

  await test.step('labels of one\'s own: a name in another script, one that is taken, the order, and deleting one', async () => {
    const add = page.locator('[data-knowledge-label-add]')
    const form = page.locator('form[data-knowledge-label-form]')
    const make = async (name: string, rule: string) => {
      await press(add)
      await expect(form.locator('[data-knowledge-label-name]')).toBeFocused()
      await page.keyboard.type(name)
      await choice(form, rule).focus()
      await page.keyboard.press('Space')
      await press(form.locator('[data-knowledge-label-save]'))
    }
    await press(add)
    await press(form.locator('[data-knowledge-label-save]'))
    await expect(form.getByRole('alert')).toHaveText(en('specs.knowledge.labels.errors.nameNeeded'))
    await expect(form.locator('[data-knowledge-label-name]')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(add).toBeFocused()

    await make('Nur für Vorstand 🔒 極秘', 'search_only')
    await expect(label(page, 'Nur für Vorstand 🔒 極秘')).toHaveAttribute('data-knowledge-label-rule', 'search_only')
    await expect(add).toBeFocused()
    await make('Public', 'allow')
    await expect(label(page, 'Public')).toHaveAttribute('data-knowledge-label-rule', 'allow')
    consoleGuard.allow('the server responded with a status of 409')
    await make('public', 'allow')
    await expect(form.getByRole('alert')).toHaveText(en('specs.knowledge.labels.errors.nameTaken'))
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)

    // to the top, one step at a time; the focus stays on the button until there is no way up
    const strict = label(page, 'Strictly confidential')
    const up = strict.locator('[data-knowledge-label-up]')
    await up.focus()
    for (const place of [1, 0]) {
      await page.keyboard.press('Enter')
      await expect(labels(page).locator('[data-knowledge-label]').nth(place)).toContainText('Strictly confidential')
      if (place > 0) await expect(up).toBeFocused()
    }
    await expect(up).toBeDisabled()
    await expect(strict.locator('[data-knowledge-label-down]')).toBeFocused()
    await reloadShown(page, team, labels(page))
    await expect(labels(page).locator('[data-knowledge-label]').first()).toContainText('Strictly confidential')

    // somebody deletes a label while its form is open here: the page says so, and not on the row that is gone
    await make('Short-lived', 'allow')
    const brief = label(page, 'Short-lived')
    await press(brief.locator('[data-knowledge-label-change]'))
    await clientOf(team).call('specs.knowledgeLabels.delete', { params: { orgId: team.orgId, labelId: (await brief.getAttribute('data-knowledge-label'))! } })
    consoleGuard.allow('the server responded with a status of 404')
    await press(brief.locator('[data-knowledge-label-save]'))
    await expect(page.locator('[data-knowledge-label-gone]')).toHaveText(en('specs.project.errors.notFound'))
    await expect(page.locator('[data-knowledge-label-gone]')).toBeFocused()
    await expect(brief).toHaveCount(0)

    await press(label(page, 'Public').locator('[data-knowledge-label-delete]'))
    await expect(label(page, 'Public').getByRole('button', { name: en('specs.knowledge.cancel') })).toBeFocused()
    await press(label(page, 'Public').locator('[data-knowledge-label-delete-yes]'))
    await expect(label(page, 'Public')).toHaveCount(0)
    // a label that a file has cannot go
    await expect(label(page, 'Strictly confidential').locator('[data-knowledge-label-delete]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 320, height: 720 })
    await noWiderThanScreen(page)
    await page.setViewportSize({ width: 1280, height: 800 })
  })

  await test.step('an Editor and a Viewer read the rules, and no request of theirs changes one', async () => {
    const all = await clientOf(team).call('specs.knowledgeLabels.list', { params: { orgId: team.orgId } })
    const labelId = all.labels.find((l) => l.name === 'Strictly confidential')!.id
    for (const email of [EDITOR, VIEWER]) {
      const reader = team.people[email]!.page
      await openShown(reader, team, orgPage(team), label(reader, 'Strictly confidential'))
      await expect(label(reader, 'Strictly confidential').locator('[data-knowledge-label-says]')).toHaveText(en('specs.knowledge.labels.rule.searchOnly'))
      await expect(reader.locator('[data-knowledge-label-change], [data-knowledge-label-add], [data-knowledge-label-defaults], [data-knowledge-label-up]')).toHaveCount(0)
      const as = clientOf(team, reader)
      expect(await status(as.call('specs.knowledgeLabels.update', { params: { orgId: team.orgId, labelId }, body: { rule: 'allow' } }))).toBe(403)
      expect(await status(as.call('specs.knowledgeLabels.settings', { params: { orgId: team.orgId }, body: { defaultRule: 'allow' } }))).toBe(403)
      expect(await status(as.call('specs.knowledgeLabels.create', { params: { orgId: team.orgId }, body: { name: 'Mine', origin: 'own', rule: 'allow' } }))).toBe(403)
      await expectNoSeriousViolations(reader)
    }
  })

  await test.step('the rule for new labels, and the switch off: rules hold and can change, no label is added', async () => {
    const defaults = page.locator('[data-knowledge-label-defaults]')
    await defaults.locator('[data-knowledge-label-default="allow"]').focus()
    await page.keyboard.press('Space')
    await press(defaults.locator('[data-knowledge-label-defaults-save]'))
    await expect(defaults.locator('[data-knowledge-label-saved]')).toBeFocused()
    await setFlag('specs.knowledge_labels', '--deny-org', team.orgSlug)
    try {
      await expect
        .poll(() => status(clientOf(team).call('specs.knowledgeLabels.create', { params: { orgId: team.orgId }, body: { name: `Off ${randomUUID().slice(0, 4)}`, origin: 'own', rule: 'allow' } })), { timeout: 30_000, intervals: [1_000] })
        .toBe(403)
      await openShown(page, team, orgPage(team), labels(page))
      await expect(page.locator('[data-knowledge-label-add]')).toHaveCount(0)
      const its = label(page, 'Strictly confidential')
      await press(its.locator('[data-knowledge-label-change]'))
      await choice(its, 'allow').focus()
      await page.keyboard.press('Space')
      await press(its.locator('[data-knowledge-label-save]'))
      await expect(its).toHaveAttribute('data-knowledge-label-rule', 'allow')
    } finally {
      await setFlag('specs.knowledge_labels', '--remove-deny-org', team.orgSlug)
    }
  })
})

test('an Editor gives a file a stricter label and cannot take it back; people find the file and a coding agent does not; "Do not copy" says how many files lose their contents', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHP', visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const hours = await put(team, project.id, HOURS, 'text/markdown', text(HOURS_SAYS))
  const make = (name: string, rule: 'allow' | 'search_only') => clientOf(team).call('specs.knowledgeLabels.create', { params: { orgId: team.orgId }, body: { name, origin: 'own', rule } })
  await make('Public', 'allow')
  await make('Board only', 'search_only')
  const path = projectPage(team, project.key)
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page

  await test.step('an Editor gives the label by keyboard and reads what it does', async () => {
    await openShown(editor, team, path, row(editor, HOURS))
    const at = ofFile(row(editor, HOURS))
    await press(at.locator('[data-knowledge-file-label-change]'))
    const field = at.locator('[data-knowledge-file-label-choice]')
    await expect(field).toBeFocused()
    await expectNoSeriousViolations(editor)
    await field.selectOption({ label: en('specs.knowledge.labels.option', { name: 'Board only', rule: en('specs.knowledge.labels.rule.searchOnly') }) })
    await expect(at).toContainText(en('specs.knowledge.labels.file.searchOnly'))
    await editor.setViewportSize({ width: 320, height: 720 })
    await noWiderThanScreen(editor)
    await editor.setViewportSize({ width: 1280, height: 800 })
    await press(at.locator('[data-knowledge-file-label-save]'))
    await expect(at.locator('[data-knowledge-file-label="person"]')).toHaveText('Board only')
    await expect(at).toHaveAttribute('data-knowledge-file-labels', 'search_only')
    await expect(at.locator('[data-knowledge-file-label-change]')).toBeFocused()
  })

  await test.step('neither the page nor a request of theirs gives a less strict one, or takes it away', async () => {
    const at = ofFile(row(editor, HOURS))
    await press(at.locator('[data-knowledge-file-label-change]'))
    await expect(at.locator('[data-knowledge-file-label-locked]')).toHaveText(en('specs.knowledge.labels.locked'))
    await expect(at.locator('option[value=""]')).toBeDisabled()
    await expect(at.locator('option').filter({ hasText: 'Public' })).toBeDisabled()
    await editor.keyboard.press('Escape')
    for (const as of [editor, viewer]) expect(await status(clientOf(team, as).call('specs.knowledgeLabels.setOnFile', { params: { orgId: team.orgId, fileId: hours }, body: { labelId: null } }))).toBe(403)
  })

  await test.step('a Viewer reads the label and finds the file; their coding agent does not', async () => {
    await openShown(viewer, team, path, row(viewer, HOURS))
    await expect(ofFile(row(viewer, HOURS))).toContainText(en('specs.knowledge.labels.file.searchOnly'))
    await expect(viewer.locator('[data-knowledge-file-label-change]')).toHaveCount(0)
    await viewer.locator('[data-knowledge-search]').fill('opens at nine')
    await viewer.locator('[data-knowledge-search-submit]').click()
    await expect(viewer.locator('[data-knowledge-hit]').filter({ hasText: HOURS })).toBeVisible()
    await expectNoSeriousViolations(viewer)
    await askAsAgent(team, viewer, async (call) => {
      expect(await call('search_knowledge', { project: project.key, query: 'opens at nine' })).not.toContain('nine.')
      const read = await call('read_knowledge_file', { fileId: hours })
      expect(read).toContain('kept_by_label')
      expect(read).not.toContain('nine')
    })
  })

  await test.step('an Owner says Do not copy: the page says how many files it is about, and asks once more', async () => {
    await openShown(page, team, orgPage(team), label(page, 'Board only'))
    const its = label(page, 'Board only')
    await press(its.locator('[data-knowledge-label-change]'))
    // the server asks back with 409
    consoleGuard.allow('the server responded with a status of 409')
    await choice(its, 'no_copy').focus()
    await page.keyboard.press('Space')
    await press(its.locator('[data-knowledge-label-save]'))
    await expect(its.locator('[data-knowledge-label-takes]')).toHaveAttribute('data-knowledge-label-takes', '1')
    await expect(its).toHaveAttribute('data-knowledge-label-rule', 'search_only')
    // a second Enter takes nothing away
    await expect(its.getByRole('button', { name: en('specs.knowledge.cancel') })).toBeFocused()
    await expectNoSeriousViolations(page)
    await press(its.locator('[data-knowledge-label-take]'))
    await expect(its).toHaveAttribute('data-knowledge-label-rule', 'no_copy')
    await expect
      .poll(async () => (await clientOf(team).call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: hours } })).file.status, { timeout: 60_000, intervals: [500] })
      .toBe('refused')
    await reloadShown(viewer, team, row(viewer, HOURS))
    await expect(row(viewer, HOURS)).toContainText(en('specs.knowledge.errors.refusedLabel'))
    await viewer.locator('[data-knowledge-search]').fill('opens at nine')
    await viewer.locator('[data-knowledge-search-submit]').click()
    await expect(viewer.locator('[data-knowledge-hit]')).toHaveCount(0)
    await expectNoSeriousViolations(viewer)
  })
})

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('no request of the model has the text of a file that is not for AI, and the answer says that one was left out; another rule holds from the next question on', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    const FIRST = 'When does the quokkamerger close? One.'
    const SECOND = 'When does the quokkamerger close? Two.'
    const THIRD = 'And when does the shop open? Three.'
    /** What the model got for each question, as it came. */
    const sent: Record<string, string[]> = { [FIRST]: [], [SECOND]: [], [THIRD]: [] }
    let planId = ''
    const model = await scriptedModel(
      (body) => {
        const said = allMessagesText(body)
        // the newest question: a later one brings the conversation before it
        const question = [THIRD, SECOND, FIRST].find((q) => said.includes(q))
        if (!question) return undefined
        sent[question]!.push(JSON.stringify(body))
        const tool = (name: string) => offeredToolName(body, new RegExp(`${name}$`))!
        if (lastMessageRole(body) === 'user')
          return {
            toolCalls: [
              { name: tool('search_knowledge'), arguments: { project: 'LBL', query: 'shop opens' } },
              { name: tool('search_knowledge'), arguments: { project: 'LBL', query: 'quokkamerger closes' } },
              { name: tool('read_knowledge_file'), arguments: { fileId: planId } },
            ],
          }
        return { content: JSON.stringify(body).includes(PLAN_SAYS) ? `The plan says it: ${PLAN_SAYS}` : 'I found nothing about that in what I can read.' }
      },
      { reply: 'ok' },
    )
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    const { page, consoleGuard: guard } = team.people[EDITOR]!
    for (const g of [consoleGuard, guard]) g.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(team, model)
    const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'LBL')
    planId = await put(team, target.project.id, PLAN, DOCX, plan())
    await put(team, target.project.id, HOURS, 'text/markdown', text(HOURS_SAYS))

    await openDocument(page, team, target, 'requirements')
    await page.locator('[data-side-panel-tab="agent-chat"]').click()
    const chat = page.locator('[data-agent-chat]')
    const answers = chat.locator('[data-chat-message="agent"]')
    const ask = async (question: string, nth: number) => {
      await chat.locator('[data-chat-question]').fill(question)
      await chat.locator('[data-chat-send]').click()
      await expect(answers).toHaveCount(nth, { timeout: 30_000 })
      await expect(answers.last()).toHaveAttribute('data-answer-status', 'done', { timeout: 300_000 })
      return answers.last()
    }

    await test.step('a label nobody decided on: the text is in no request, and the answer says so', async () => {
      const answer = await ask(FIRST, 1)
      await expect(answer).toContainText('I found nothing about that')
      await expect(answer.locator('[data-answer-kept-files]')).toHaveText(en('specs.agent.chat.keptFiles_one', { count: 1 }))
      await expect(answer).not.toContainText(PLAN)
      expect(sent[FIRST]!.length).toBeGreaterThan(1)
      expect(sent[FIRST]!.join('\n')).toContain(HOURS_SAYS)
      for (const hidden of [PLAN_SAYS, PLAN]) expect(sent[FIRST]!.join('\n')).not.toContain(hidden)
      await expectNoSeriousViolations(page)
      await page.setViewportSize({ width: 320, height: 720 })
      await noWiderThanScreen(page)
      await page.setViewportSize({ width: 1280, height: 800 })
    })

    const all = await clientOf(team).call('specs.knowledgeLabels.list', { params: { orgId: team.orgId } })
    const its = all.labels.find((l) => l.name === 'Strictly confidential')!
    const rule = (body: { rule: 'connections'; connections: string[] } | { rule: 'search_only' }) => clientOf(team).call('specs.knowledgeLabels.update', { params: { orgId: team.orgId, labelId: its.id }, body })

    await test.step('for this connection the next question gets it', async () => {
      const scripted = all.connections.find((c) => c.name === 'Scripted model')!
      await rule({ rule: 'connections', connections: [scripted.id] })
      const answer = await ask(SECOND, 2)
      await expect(answer).toContainText(PLAN_SAYS)
      await expect(answer.locator('[data-answer-kept-files]')).toHaveCount(0)
      expect(sent[SECOND]!.join('\n')).toContain(PLAN_SAYS)
    })

    await test.step('and not the one after a stricter rule: neither the file nor what the last answer said of it', async () => {
      await rule({ rule: 'search_only' })
      const answer = await ask(THIRD, 3)
      await expect(answer).toContainText('I found nothing about that')
      await expect(answer.locator('[data-answer-kept-files]')).toHaveText(en('specs.agent.chat.keptFiles_one', { count: 1 }))
      expect(sent[THIRD]!.length).toBeGreaterThan(0)
      expect(sent[THIRD]!.join('\n')).not.toContain(PLAN_SAYS)
      expect(sent[THIRD]!.join('\n')).toContain(SECOND)
      // people still read it
      await expect(answers.nth(1)).toContainText(PLAN_SAYS)
    })
  })
})
