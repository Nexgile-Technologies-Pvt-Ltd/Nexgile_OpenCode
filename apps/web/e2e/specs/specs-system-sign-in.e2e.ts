/**
 * Another system over MCP where each person signs in (docs/specs/other-systems.md, "Each person signs in"), on the local stack and its
 * made-up library of another company (`infra/dev/fake-documents.ts`), whose page lists its people:
 *
 * - An Owner connects it. While it lets no program register itself, the form says what the company's IT does, with the address that people
 *   are sent back to. Then it is connected, the Owner signs in there in a window that closes by itself, and chooses what the agent may do.
 *   An Editor refuses there, signs in, and signs out on the project's Knowledge page. A sign-in that the library ends is said on the
 *   Owner's card. No token and no code is in the browser.
 * - A browser that blocks the window shows a link, and the page behind it changes all the same.
 * - With runner containers: a spec that begins with the library. The person signs in where it begins, and the agent finds what this person
 *   may see there and nothing else.
 *
 * axe on the pages and dialogs, and nothing scrolls sideways at 320 px. The library is one for all tests, so they run one by one.
 */
import type { Locator, Page } from '@playwright/test'
import { SYSTEM_CALLBACK_PATH } from '@nexgile/platform-client'
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { browserStorageText, en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { shareConnection } from './support/chat-turns.ts'
import { addProjectMember, clientOf, createProject, expect, HAS_NEW_SCREENS, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

test.describe.configure({ mode: 'serial' })

const EDITOR = 'editor@acme.test'
const LIBRARY = 'https://mcp.northwind.test/library'
const NAME = 'Northwind library'
/** Where its people sign in, in a window of their browser. */
const LIBRARY_PAGE = new URL(stack.fakeDocuments).origin

const w = (key: string, values?: Record<string, string | number>) => en(`web.settings.connections.mcp.${key}`, values)
const k = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.systems.${key}`, values)
const s = (key: string, values?: Record<string, string | number>) => en(`web.systemSignIn.${key}`, values)
const connections = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/connections`
const knowledge = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => page.locator(`[data-connection-field="${name}"]`)
const card = (page: Page) => page.locator('[data-connection]')
const row = (page: Page) => page.locator(`[data-knowledge-system="${NAME}"]`)

interface AtTheLibrary {
  calls: Array<{ tool: string; arguments: Record<string, unknown>; person: string | null }>
}
/** A command to the library; it answers what was asked there, and as whom. */
async function atTheLibrary(command: Record<string, unknown>): Promise<AtTheLibrary> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/signins`, { method: 'POST', body: JSON.stringify(command) })
  expect(answer.ok).toBe(true)
  return (await answer.json()) as AtTheLibrary
}

/** Presses `button` and answers as `person` on the library's page; null: the person does not allow it. The window closes by itself. */
async function signIn(page: Page, button: Locator, person: string | null): Promise<void> {
  const opened = page.waitForEvent('popup')
  await button.click()
  const window = await opened
  await expect(window.getByRole('heading', { level: 1 })).toHaveText('Sign in to Northwind')
  const closed = window.waitForEvent('close')
  await window.getByRole('link', { name: person ?? 'Do not allow it', exact: true }).click()
  await closed
}

async function expectNoOverflow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 780 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })
}

test('an Owner connects a library where each person signs in, and an Editor signs in on the project\'s page', async ({ page, browser, specsTeam, consoleGuard, requestGuard }) => {
  test.setTimeout(180_000)
  requestGuard.allow(LIBRARY_PAGE)
  // Refused while the library lets no program register itself
  consoleGuard.allow(/\/knowledge-connections$/)
  consoleGuard.allow(/status of 4\d\d/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')

  await openShown(page, team, `${connections(team)}?connect=mcp`, dialog(page, 'connect'))
  const form = dialog(page, 'connect')
  await expect(page.locator('[data-choice="proof:people"]')).toBeChecked()
  await field(page, 'name').fill(NAME)
  await field(page, 'address').fill(LIBRARY)
  const client = form.locator('[data-connection-client]')
  await expect(field(page, 'clientId')).toBeHidden()
  const connect = form.getByRole('button', { name: en('web.settings.connections.connect'), exact: true })
  await atTheLibrary({ registers: false })
  try {
    await connect.click()
    await expect(client).toContainText(w('clientNeeded'))
  } finally {
    await atTheLibrary({ registers: true })
  }
  await expect(field(page, 'clientId')).toBeVisible()
  await expect(client.locator('[data-told="redirect"]')).toContainText(`${new URL(page.url()).origin}${SYSTEM_CALLBACK_PATH}`)
  await expectNoSeriousViolations(page)
  await expectNoOverflow(page)
  await connect.click()

  // The Owner signs in there first: only then does the library say what it can do
  const first = dialog(page, 'connection-sign-in')
  await expect(first).toContainText(w('signInTitle', { name: NAME }))
  await expect(form).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await expectNoOverflow(page)
  await signIn(page, first.locator('[data-connection-sign-in]'), 'Olivia Owner')
  const tools = dialog(page, 'connection-tools')
  await expect(tools).toContainText(w('connectedTitle', { name: NAME }))
  await expect(first).toHaveCount(0)
  await expect(tools.locator('[data-tool="search"]').getByRole('switch')).toBeChecked()
  await expect(tools.locator('[data-tool="change_document"]').getByRole('switch')).toHaveCount(0)
  await tools.locator('[data-tools-save]').click()
  await expect(tools).toHaveCount(0)
  await expect(card(page).locator('[data-connection-people="1"]')).toHaveText(w('peopleWithYou_one'))
  await expectNoSeriousViolations(page)
  await expectNoOverflow(page)
  const kept = await browserStorageText(page)
  for (const secret of ['made-up-access', 'made-up-refresh', 'code=']) expect(kept).not.toContain(secret)

  // The project's agent may ask there
  await openShown(page, team, knowledge(team, 'SHP'), row(page))
  await row(page).getByRole('switch').click()
  await expect(row(page)).toHaveAttribute('data-knowledge-system-on', 'true')
  await expect(row(page).locator('[data-system-sign-in="done"]')).toHaveText(s('signOut'))
  await expect(row(page)).toContainText('Search policies')

  // The Editor says no there, then yes, and signs out again
  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, knowledge(team, 'SHP'), row(editor))
  await expect(row(editor)).toContainText(k('signInNeeded'))
  await expect(row(editor).getByRole('switch')).toHaveCount(0)
  await expectNoSeriousViolations(editor)
  const button = row(editor).locator('[data-system-sign-in]')
  await signIn(editor, button, null)
  await expect(row(editor).getByRole('alert')).toHaveText(s('done.denied'))
  await expectNoSeriousViolations(editor)
  await signIn(editor, button, 'Eddie Editor')
  await expect(row(editor)).toContainText(s('done.ok'))
  await expect(row(editor)).toContainText('Search policies')
  await expect(button).toHaveText(s('signOut'))
  await expectNoSeriousViolations(editor)
  await expectNoOverflow(editor)
  await button.click()
  await expect(button).toHaveText(s('signIn'))
  await expect(row(editor)).toContainText(k('signInNeeded'))

  // The library signs the Owner out: the next check finds it
  await openShown(page, team, connections(team), card(page))
  await expect(card(page).locator('[data-connection-people]')).toHaveText(w('peopleWithYou_one'))
  await atTheLibrary({ signOut: 'Olivia Owner' })
  await card(page).locator('[data-connection-action="check"]').click()
  await expect(card(page).locator('[data-connection-finding="sign-in"]')).toHaveText(w('signInEnded'))
  await expectNoSeriousViolations(page)
  await signIn(page, card(page).locator('[data-connection-action="signIn"]'), 'Olivia Owner')
  await expect(card(page).locator('[data-connection-action="signOut"]')).toBeVisible()
  await expect(card(page).locator('[data-connection-finding="sign-in"]')).toHaveCount(0)
})

test('a browser that blocks the window: a link leads there, and the page behind it changes all the same', async ({ page, browser, specsTeam, requestGuard }) => {
  test.setTimeout(120_000)
  requestGuard.allow(LIBRARY_PAGE)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  const { connection } = await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'mcp', name: NAME, address: LIBRARY, credential: { people: {} } } })
  await clientOf(team).call('specs.systems.set', { params: { orgId: team.orgId, projectId: project.id, connectionId: connection.id }, body: { on: true } })
  await page.addInitScript(() => {
    window.open = () => null
  })
  await openShown(page, team, knowledge(team, 'SHP'), row(page))
  await row(page).locator('[data-system-sign-in]').click()
  await expect(row(page)).toContainText(s('blocked'))
  await expectNoSeriousViolations(page)
  const opened = page.context().waitForEvent('page')
  await row(page).getByRole('link', { name: s('continue') }).click()
  const tab = await opened
  const closed = tab.waitForEvent('close')
  await tab.getByRole('link', { name: 'Victor Viewer', exact: true }).click()
  await closed
  await expect(row(page).locator('[data-system-sign-in="done"]')).toBeVisible()

  // The page it closes on, in a tab that no script may close: how it ended, in words of its own
  const last = await page.context().newPage()
  for (const [result, words] of [['ok', 'ok'], ['denied', 'denied'], ['expired', 'expired'], ['wrong_account', 'wrongAccount'], ['signed_out', 'signedOut'], ['error', 'error']] as const) {
    await last.goto(`${stack.web}/oauth/done?kind=system&result=${result}`)
    await expect(last.getByRole('heading', { level: 1 })).toHaveText(s(`doneTitle.${words}`))
    await expect(last.locator('[data-oauth-done]')).toContainText(s(`done.${words}`))
    await expect(last.locator('[data-oauth-done-close]')).toBeVisible()
    await expectNoSeriousViolations(last)
  }
})

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('a spec begins with the library: the agent finds what the person who signed in may see there, and nothing else', async ({ page, browser, specsTeam, scriptedModel, requestGuard }) => {
    test.setTimeout(300_000)
    requestGuard.allow(LIBRARY_PAGE)
    const team = await specsTeam(browser, [])
    await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'mcp', name: NAME, address: LIBRARY, credential: { people: {} } } })
    const answers: string[] = []
    // on the new screens the agent asks the library in its chat, before it proposes a page
    const model = await scriptedModel((body) => {
      const isChat = HAS_NEW_SCREENS && offeredToolName(body, /__propose_document$/) !== undefined
      if (!isChat && !lastUserText(body).includes('# Specs agent job')) return undefined
      const name = offeredToolName(body, /read_connected_system$/)
      if (!name) return { content: 'The tool is not here.' }
      const ask = (args: Record<string, unknown>) => ({ toolCalls: [{ name, arguments: args }] })
      const results = toolResultTexts(body)
      answers.splice(0, answers.length, ...results)
      if (lastMessageRole(body) === 'user') return ask({ system: NAME, tool: 'search', arguments: { query: 'payment supplier data' } })
      if (results.length === 1) return ask({ system: NAME, tool: 'read_document', arguments: { id: 'POL-31' } })
      if (isChat) return { content: 'You may read one policy there, POL-20.' }
      return { content: `Here is the document.\n\n\`\`\`\`markdown\n${DRAFTED}\`\`\`\`\n` }
    }, { reply: 'ok' })
    await shareConnection(team, model)
    const before = (await atTheLibrary({})).calls.length

    await openShown(page, team, `${stack.web}/o/${team.orgSlug}/specs/start`, page.locator('[data-spec-start-go]:enabled'))
    await page.getByRole('textbox', { name: en('specs.start.title') }).fill('Payments are approved by the right people.')
    await page.locator('[data-already="documents"]').click()
    await page.locator('[data-spec-systems] [data-spec-system]', { hasText: NAME }).click()
    const offer = page.locator('[data-spec-system-sign-in]')
    await expect(offer).toContainText(en('specs.start.systems.signIn', { name: NAME }))
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await signIn(page, offer.locator('[data-system-sign-in]'), 'Eddie Editor')
    await expect(offer).toContainText(s('done.ok'))
    await expectNoSeriousViolations(page)
    await page.locator('[data-spec-start-go]').click()
    if (HAS_NEW_SCREENS) await expect(page.locator('main')).toContainText('You may read one policy there, POL-20.', { timeout: 180_000 })
    else {
      await expect(page).toHaveURL((url) => /\/s\/payments-are-approved/.test(url.pathname), { timeout: 60_000 })
      await expect(page.locator('[data-agent-panel] [data-agent-job-status="succeeded"]')).toBeVisible({ timeout: 180_000 })
      await expect(page.locator('[data-spec-editor]')).toContainText('more than 10,000 euros')
    }

    // Eddie may see one policy there: the others are not found, and one of them cannot be read
    expect(answers[0]).toContain('POL-20')
    expect(answers[0]).not.toMatch(/POL-12|POL-31/)
    expect(answers[1]).not.toContain('POL-31 ')
    expect((await atTheLibrary({})).calls.slice(before).map((call) => [call.person, call.tool])).toEqual([['Eddie Editor', 'search'], ['Eddie Editor', 'read_document']])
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
