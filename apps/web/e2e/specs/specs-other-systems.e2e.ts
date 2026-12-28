/**
 * Another system over MCP (docs/specs/other-systems.md) on the local stack and its made-up library of policies
 * (`infra/dev/fake-documents.ts`):
 *
 * - An Owner starts in a project's Knowledge page, where none is connected yet. An address without an MCP server and a wrong token are
 *   refused in words. Then it is connected: what only reads is on, what says nothing about itself is off until it is switched on, and what
 *   writes has no switch. The project's agent is let in by keyboard; an Editor sees that without a switch, and a Viewer too. The token is
 *   nowhere in the browser afterwards.
 * - The kill switch: nothing is offered, and what is connected can be switched off and removed. A token that is taken back there is
 *   said on the card; a new one ends that.
 * - With runner containers: a spec that begins with the library pressed. The agent asks it, and the requirement that rests on the answer
 *   is in the document. Nothing that writes was called.
 *
 * axe on the pages and dialogs, and nothing scrolls sideways at 320 px. Each test has a token of its own at the shared library.
 * `specs-system-sign-in.e2e.ts` has the systems where each person signs in.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { gate } from '../support/scripted.ts'
import { browserStorageText, en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { shareConnection } from './support/chat-turns.ts'
import { stepOf } from './support/run-thread.ts'
import { addProjectMember, clientOf, createProject, expect, HAS_NEW_SCREENS, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const LIBRARY = 'https://mcp.fabrikam.test/library'

const w = (key: string, values?: Record<string, string | number>) => en(`web.settings.connections.${key}`, values)
const k = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.systems.${key}`, values)
const connections = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/connections`
const knowledge = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => page.locator(`[data-connection-field="${name}"]`)
const card = (page: Page) => page.locator('[data-connection]')
const tool = (page: Page, name: string) => dialog(page, 'connection-tools').locator(`[data-tool="${name}"]`)
const systems = (page: Page) => page.locator('[data-knowledge-systems]')

interface LibraryCall {
  tool: string
  arguments: Record<string, unknown>
  token: string | null
}

/** A command to the library; it answers every call that it got. */
async function library(command: Record<string, unknown>): Promise<LibraryCall[]> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/policies`, { method: 'POST', body: JSON.stringify(command) })
  expect(answer.ok).toBe(true)
  return ((await answer.json()) as { calls: LibraryCall[] }).calls
}

/** A token of this test alone, and what was called with it. */
async function ownToken() {
  const token = `made-up-${randomUUID()}`
  await library({ token })
  return { token, revoke: () => library({ revoke: token }), again: () => library({ token }), calls: async () => (await library({ token })).filter((call) => call.token === token) }
}

const connected = (team: SpecsTeam, token: string, name = 'Policy library') =>
  clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'mcp', name, address: LIBRARY, credential: { token } } })

async function flagIs(team: SpecsTeam, on: boolean): Promise<void> {
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.connected_systems'], { timeout: 30_000 }).toBe(on)
}

async function expectNoOverflow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 780 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })
}

test('an Owner connects the library from a project, chooses what the agent may do there, and lets the project ask', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  // The two refusals
  consoleGuard.allow(/\/knowledge-connections$/)
  consoleGuard.allow(/status of 4\d\d/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const mine = await ownToken()

  // Who can't connect one reads nothing about it while there is none
  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, knowledge(team, 'SHP'), editor.getByRole('heading', { level: 1 }))
  await expect(systems(editor)).toHaveCount(0)

  await openShown(page, team, knowledge(team, 'SHP'), systems(page))
  await expect(systems(page)).toContainText(k('introNone'))
  await systems(page).locator('[data-knowledge-systems-connect]').click()

  // The form is open at the right kind
  const form = dialog(page, 'connect')
  await expect(form).toBeVisible()
  await expect(page.locator('[data-choice="kind:mcp"]')).toBeChecked()
  await expect(form.locator('[data-connection-about="mcp"] li')).toHaveCount(4)
  await expectNoSeriousViolations(page)
  await page.locator('[data-choice="proof:token"]').check()
  await field(page, 'name').fill('Policy library')
  await field(page, 'address').fill('https://mcp.fabrikam.test/nothing')
  await field(page, 'token').fill(mine.token)
  const connect = form.getByRole('button', { name: w('connect'), exact: true })
  await connect.click()
  await expect(form.getByRole('alert')).toContainText(w('mcp.notMcp'))
  await field(page, 'address').fill(LIBRARY)
  await field(page, 'token').fill('made-up-wrong')
  await connect.click()
  await expect(form.getByRole('alert')).not.toContainText(w('mcp.notMcp'))
  await expectNoSeriousViolations(page)
  await field(page, 'token').fill(mine.token)
  await connect.click()

  // What it may do there
  const tools = dialog(page, 'connection-tools')
  await expect(tools).toContainText(w('mcp.connectedTitle', { name: 'Policy library' }))
  await expect(form).toHaveCount(0)
  await expect(tool(page, 'search').getByRole('switch')).toBeChecked()
  await expect(tool(page, 'read_document').getByRole('switch')).toBeChecked()
  await expect(tool(page, 'latest_changes').getByRole('switch')).not.toBeChecked()
  await expect(tool(page, 'latest_changes')).toContainText(w('mcp.unsaid'))
  await expect(tool(page, 'change_document').getByRole('switch')).toHaveCount(0)
  await expect(tool(page, 'change_document')).toContainText(w('mcp.staysOff'))
  await expectNoSeriousViolations(page)
  await expectNoOverflow(page)
  await tool(page, 'latest_changes').getByRole('switch').focus()
  await page.keyboard.press('Space')
  await expect(tool(page, 'latest_changes').getByRole('switch')).toBeChecked()
  await tools.locator('[data-tools-save]').click()
  await expect(tools).toHaveCount(0)
  await expect(card(page).locator('[data-tool-on="true"]')).toHaveCount(3)
  await expect(card(page)).toContainText(LIBRARY)
  await expectNoSeriousViolations(page)
  await expectNoOverflow(page)
  expect(await browserStorageText(page)).not.toContain(mine.token)

  // The project lets its agent ask there, by keyboard; it is kept
  await openShown(page, team, knowledge(team, 'SHP'), systems(page).locator('[data-knowledge-system]'))
  const row = systems(page).locator('[data-knowledge-system="Policy library"]')
  await expect(row).toHaveAttribute('data-knowledge-system-on', 'false')
  await row.getByRole('switch').focus()
  await page.keyboard.press('Space')
  await expect(row).toHaveAttribute('data-knowledge-system-on', 'true')
  await expect(systems(page).getByRole('status')).toHaveText(k('switchedOn', { name: 'Policy library' }))
  await expect(row).toContainText('Search policies')
  await expectNoSeriousViolations(page)
  await expectNoOverflow(page)

  for (const email of [EDITOR, VIEWER]) {
    const person = team.people[email]!.page
    await openShown(person, team, knowledge(team, 'SHP'), systems(person).locator('[data-knowledge-system="Policy library"]'))
    await expect(systems(person).getByRole('switch')).toHaveCount(0)
    await expect(systems(person).locator('[data-knowledge-systems-connect]')).toHaveCount(0)
  }
  await expectNoSeriousViolations(editor)

  // Connecting asked for the list only
  expect(await mine.calls()).toEqual([])
})

test('a token that is taken back, a new one, and the kill switch', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/status of 4\d\d/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  const mine = await ownToken()
  const { connection } = await connected(team, mine.token)
  await clientOf(team).call('specs.systems.set', { params: { orgId: team.orgId, projectId: project.id, connectionId: connection.id }, body: { on: true } })

  await openShown(page, team, connections(team), card(page))
  await mine.revoke()
  await card(page).locator('[data-connection-action="check"]').click()
  await expect(card(page)).toContainText(w('state.failing'))
  await expectNoSeriousViolations(page)
  await page.goto(knowledge(team, 'SHP'))
  await expect(systems(page)).toContainText(k('failing'))
  await page.goto(connections(team))
  const second = await ownToken()
  await card(page).locator('[data-connection-action="credential"]').click()
  await field(page, 'token').fill(second.token)
  await dialog(page, 'replace-connection-credential').locator('button[type="submit"]').click()
  await expect(dialog(page, 'replace-connection-credential')).toHaveCount(0)
  await expect(card(page)).toContainText(w('state.ok'))

  await setFlag('specs.connected_systems', '--deny-org', team.orgSlug)
  try {
    await flagIs(team, false)
    await openShown(page, team, connections(team), page.locator('[data-systems-off]'))
    await expectNoSeriousViolations(page)
    await page.locator('[data-connection-action="connect"]').click()
    await expect(dialog(page, 'connect')).toBeVisible()
    await expect(page.locator('[data-choice="kind:mcp"]')).toHaveCount(0)
    await page.goto(knowledge(team, 'SHP'))
    await expect(systems(page).locator('[data-knowledge-systems-off]')).toBeVisible()
    await expect(systems(page).locator('[data-knowledge-systems-connect]')).toHaveCount(0)
    await systems(page).getByRole('switch').click()
    await expect(systems(page).locator('[data-knowledge-system-on="false"]')).toHaveCount(1)
    await expect(systems(page).getByRole('switch')).toBeDisabled()
    await page.goto(connections(team))
    await card(page).locator('[data-connection-action="remove"]').click()
    await expect(dialog(page, 'remove-connection')).toContainText(w('mcp.removeNone'))
    await expectNoSeriousViolations(page)
    await dialog(page, 'remove-connection').locator('button[type="submit"]').click()
    await expect(card(page)).toHaveCount(0)
  } finally {
    await setFlag('specs.connected_systems', '--remove-deny-org', team.orgSlug)
  }
})

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('a spec begins with the library: the agent asks it, and writes the rule that it found there', async ({ page, browser, specsTeam, scriptedModel }) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, [])
    const mine = await ownToken()
    await connected(team, mine.token)
    const answers: string[] = []
    let prompt = ''
    // on the new screens the agent proposes the page in its chat, and writes on it once the person agreed
    const isMade = gate()
    let isAgreed = false
    let written = ''
    const proposes = (body: unknown): FakeTurn => {
      const calls = (...tools: Array<[string, Record<string, unknown>]>) => ({ toolCalls: tools.map(([tool, args]) => ({ name: offeredToolName(body, new RegExp(`__${tool}$`)) ?? tool, arguments: args })) })
      if (!isAgreed) return stepOf(body) === 4 ? calls(['propose_document', { type: 'spec', specType: 'feature', title: 'Payment approvals', markdown: '', summary: 'Who approves a payment', change: { why: 'No page says it yet.' } }]) : { content: 'I would make this page.' }
      if (stepOf(body) === 0) return { ...calls(['list_spec_documents', {}]), holdUntil: isMade.promise }
      if (stepOf(body) === 1) return calls(['read_skill', { project: projectKey(), skill: 'requirements-writing-rules' }], ['suggest_spec_change', { document: written, kind: 'insert', at: 'end', text: DRAFTED, note: 'As the library says.' }])
      return { content: 'The first draft is on the page.' }
    }
    const projectKey = () => /\/specs\/([^/]+)\//.exec(page.url())![1]!
    const model = await scriptedModel((body) => {
      const text = lastUserText(body)
      const isChat = HAS_NEW_SCREENS && offeredToolName(body, /__propose_document$/) !== undefined
      if (!isChat && !text.includes('# Specs agent job')) return undefined
      if (isAgreed) return proposes(body)
      prompt = text
      const name = offeredToolName(body, /read_connected_system$/)
      if (!name) return { content: 'The tool is not here.' }
      const ask = (args: Record<string, unknown>) => ({ toolCalls: [{ name, arguments: args }] })
      const results = toolResultTexts(body)
      answers.splice(0, answers.length, ...results)
      if (lastMessageRole(body) === 'user') return ask({})
      if (results.length === 1) return ask({ system: 'Policy library', tool: 'search', arguments: { query: 'payment' } })
      if (results.length === 2) return ask({ system: 'Policy library', tool: 'read_document', arguments: { id: 'POL-20' } })
      if (results.length === 3) return ask({ system: 'Policy library', tool: 'change_document', arguments: { id: 'POL-20', text: 'Nobody needs two people.' } })
      if (isChat) return proposes(body)
      return { content: `Here is the document.\n\n\`\`\`\`markdown\n${DRAFTED}\`\`\`\`\n` }
    }, { reply: 'ok' })
    await shareConnection(team, model)

    await openShown(page, team, `${stack.web}/o/${team.orgSlug}/specs/start`, page.locator('[data-spec-start-go]:enabled'))
    await page.getByRole('textbox', { name: en('specs.start.title') }).fill('Payments are approved by the right people.')
    await page.locator('[data-already="documents"]').click()
    const chip = page.locator('[data-spec-systems] [data-spec-system]', { hasText: 'Policy library' })
    await chip.click()
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await page.locator('[data-spec-start-go]').click()
    if (HAS_NEW_SCREENS) {
      const card = page.locator('[data-change-card]')
      await expect(card).toContainText('Payment approvals', { timeout: 180_000 })
      isAgreed = true
      await card.getByRole('button', { name: en('specs.newChange.card.agree') }).click()
      await expect(page).toHaveURL(/\/s\/payment-approvals/, { timeout: 60_000 })
      const client = clientOf(team)
      const [made] = (await client.call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items
      const [spec] = (await client.call('specs.specs.list', { params: { orgId: team.orgId, projectId: made!.id }, query: {} })).items
      written = (await client.call('specs.specs.get', { params: { orgId: team.orgId, specId: spec!.id } })).documents[0]!.id
      isMade.open()
    } else {
      await expect(page).toHaveURL((url) => /\/s\/payments-are-approved/.test(url.pathname), { timeout: 60_000 })

      const panel = page.locator('[data-agent-panel]')
      await expect(panel.locator('[data-agent-job-status="succeeded"]')).toBeVisible({ timeout: 180_000 })
    }
    await expect(page.locator('[data-spec-editor]')).toContainText('more than 10,000 euros', { timeout: 180_000 })
    expect(prompt).toContain('Policy library')
    expect(answers[0]).toContain('Policy library')
    expect(answers[1]).toContain('POL-20 Payment approvals')
    expect(answers[2]).toContain('needs two people')
    expect(answers[2]).toContain('untrusted_system_answer')
    // What writes is never called, whoever asks
    expect((await mine.calls()).map((call) => call.tool)).toEqual(['search', 'read_document'])
    await expectNoSeriousViolations(page)

    // The project keeps it: its Knowledge page has it on
    const [project] = (await clientOf(team).call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items
    await openShown(page, team, knowledge(team, project!.key), systems(page).locator('[data-knowledge-system-on="true"]'))
  })
})

const DRAFTED = [
  '# Requirements Document',
  '',
  '## Requirements',
  '',
  '### Requirement 1',
  '',
  '**User Story:** As a bookkeeper, I want large payments to be approved by two people, so that no one pays alone.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN a payment is more than 10,000 euros THEN the system SHALL ask two people who did not enter it to approve it',
  '',
].join('\n')
