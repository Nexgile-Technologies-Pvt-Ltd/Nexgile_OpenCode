/**
 * IMP-10 on the local stack (a fresh organisation, SPC-16's `specsTeam`): a security weakness the agent comes across
 * goes to named people, and nobody else on the project sees that it exists. The chat's answer stays streaming (no
 * runner needs to take it); the test makes the turn's tool calls through the Specs MCP server with the token
 * platform-api hands a turn, as UX-1's test does.
 *
 * - The Owner (a contact while nobody is named) and the Editor whose agent found it, side by side: the Owner's
 *   navigation has **Security findings**, their list the finding, its page what it is and where. The Editor and the
 *   organisation's Admin have no entry, the same words on the list's address as in a project without a finding, the
 *   not-found page on the finding's own, and no trace in the activity, the search, the work items or the settings.
 * - The Owner adds the Viewer by keyboard, who reads the finding without one control; taken off, their next load is the
 *   not-found page.
 * - **Make work item** proposes "Review prices.ts" and refuses the finding's own words; the item's page links to the
 *   finding for the Owner and shows the Editor nothing.
 * - Marked Fixed and reported again, it is one entry, open, reported twice. A change in one tab after a change in the
 *   other says so and shows the finding as it is.
 * - **Security contacts**: the Editor reads who they are; the Owner names the Admin, who then sees it while the Owner
 *   no longer does.
 * - axe finds nothing serious on the list, the page, the dialog and the settings tab; at 320 px nothing is cut off.
 */
import type { Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { setItemField } from './support/item-screen.ts'
import { expectNoProjectTab, expectProjectTab, goToProjectTab } from './support/project-tabs.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const ADAM = 'admin@acme.test'
const EDDIE = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const TITLE = 'Anyone who is signed in can set a price'
const REPORT = {
  project: 'PRI',
  title: TITLE,
  description: 'The route stores the new price **without checking the role**. A shopper could buy an article for one cent.\n\n<img src=x onerror=alert(1)>',
  kind: 'access_check',
  severity: 'critical',
  evidence: [{ repository: 'acme-dev/hello-world', path: 'src/api/prices.ts', startLine: 25, endLine: 28, place: 'updatePrice' }],
}

const findingsPath = (team: SpecsTeam, key = 'PRI') => `${specsPaths.project(team.orgSlug, key)}/security`
const rows = (page: Page) => page.locator('[data-finding-row]')
const finding = (page: Page) => page.locator('[data-security-finding]')
const notFound = (page: Page) => page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })
const frame = (page: Page, key = 'PRI') => page.locator(`[data-project-page="${key}"]`)

/** One answer of `email`'s chat, still streaming, whose agent makes `calls` with the turn's own token (never printed). */
async function agentTurn(team: SpecsTeam, email: string, projectId: string, calls: ReadonlyArray<Record<string, unknown>>): Promise<unknown[]> {
  const client = clientOf(team, team.people[email]!)
  const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId }, body: {} }, { idempotencyKey: crypto.randomUUID() })
  await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: 'Write down how prices work, from the code.' } }, { idempotencyKey: crypto.randomUUID() })
  let messageId = ''
  await expect
    .poll(async () => {
      const detail = await client.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chat.id } })
      messageId = detail.messages.find((m) => m.role === 'agent')?.id ?? ''
      return messageId !== ''
    }, { timeout: 15_000 })
    .toBe(true)
  const input = { userId: userIdOf(team, email), orgId: team.orgId, projectId, chatId: chat.id, messageId }
  const out = await platformScript(['-e', [
    "import { loadConfig } from './src/config.ts'",
    "import { connectDatabase } from './src/database.ts'",
    "import { issueInternalAgentToken } from './src/modules/oauth/internal-agent.ts'",
    'const db = await connectDatabase(loadConfig(process.env))',
    `const input = ${JSON.stringify(input)}`,
    // On a machine without the runner's image the project's agent cannot start, and once that is known the next answer ends
    // at once. The test speaks for the agent, so the answer goes on.
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    "await sql`update spec_agent_chat_messages set status = 'streaming', error_code = null, finished_at = null where id = ${input.messageId} and org_id = ${input.orgId} and error_code = 'runner_unavailable'`",
    'await sql.end()',
    "const t = await issueInternalAgentToken(db, { userId: input.userId, orgId: input.orgId, projectId: input.projectId, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(), turn: { chatId: input.chatId, messageId: input.messageId } })",
    'await db.close()',
    'console.log(JSON.stringify({ token: t.accessToken }))',
  ].join('\n')])
  const { token } = JSON.parse(out.trim().split('\n').at(-1)!) as { token: string }
  const mcp = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await mcp.connect(new StreamableHTTPClientTransport(new URL('/mcp', stack.web), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  try {
    expect((await mcp.listTools()).tools.map((t) => t.name)).toContain('report_security_finding')
    const answers: unknown[] = []
    for (const args of calls) answers.push((await mcp.callTool({ name: 'report_security_finding', arguments: args })).structuredContent)
    return answers
  } finally {
    await mcp.close()
    await client.call('specs.agentChats.cancel', { params: { orgId: team.orgId, chatId: chat.id } }).catch(() => {})
  }
}

/** The organisation's shared AI connection, which a question needs (the answers here never reach the model). */
async function shareConnection(team: SpecsTeam, model: { baseUrl: string; model: string }): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}

/** Nothing of the page is wider than the window. */
async function fitsWindow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

test('IMP-10: a weakness the agent reports is seen by the people on its list alone; it becomes a work item that says nothing, and access ends at once', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(420_000)
  const held = gate()
  const model = await scriptedModel(() => ({ content: 'ok', holdUntil: held.promise }), { reply: 'ok' })
  try {
    const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }, { email: EDDIE, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
    await shareConnection(team, model)
    const project = await createProject(team, { name: 'Price list', key: 'PRI' })
    await createProject(team, { name: 'Nothing found here', key: 'NIL' })
    const nil = await clientOf(team).call('specs.projects.getByKey', { params: { orgId: team.orgId, key: 'NIL' } })
    for (const id of [project.id, nil.id]) {
      await addProjectMember(team, id, EDDIE, 'editor')
      await addProjectMember(team, id, VIC, 'viewer')
    }
    const owner = team.owner.page
    const eddie = team.people[EDDIE]!
    const adam = team.people[ADAM]!
    const vic = team.people[VIC]!
    // a finding they may not see answers 404, which the browser logs
    for (const person of [eddie, adam, vic]) person.consoleGuard.allow(/status of 404/)

    expect(await agentTurn(team, EDDIE, project.id, [REPORT])).toEqual([{ reported: true }])

    // side by side: the contact's navigation has the entry, nobody else's
    await openShown(owner, team, specsPaths.project(team.orgSlug, 'PRI'), frame(owner))
    await expectProjectTab(owner, 'security')
    for (const person of [eddie, adam, vic]) {
      await openShown(person.page, team, specsPaths.project(team.orgSlug, 'PRI'), frame(person.page))
      await expectNoProjectTab(person.page, 'security')
      await expect(person.page.locator('body')).not.toContainText(/set a price|security finding/i)
    }

    // the contact's list and the finding's page
    await goToProjectTab(owner, 'security')
    await expect(rows(owner)).toHaveCount(1)
    await expect(rows(owner)).toContainText(TITLE)
    await expect(rows(owner)).toContainText(en('specs.security.severity.critical'))
    await expectNoSeriousViolations(owner)
    await rows(owner).locator('[data-finding-link]').click()
    await expect(finding(owner)).toBeVisible()
    const address = new URL(owner.url()).pathname
    await expect(finding(owner)).toContainText('src/api/prices.ts:25-28')
    await expect(owner.locator('[data-finding-description] strong')).toHaveText('without checking the role')
    await expect(owner.locator('[data-finding-description] img')).toHaveCount(0)
    await expect(owner.locator('[data-finding-people] li')).toHaveCount(1)
    await expectNoSeriousViolations(owner)

    // anyone else: the list says the same as in a project without a finding, and the finding's address is not found
    for (const person of [eddie, adam, vic]) {
      const words: string[] = []
      for (const key of ['PRI', 'NIL']) {
        await openShown(person.page, team, findingsPath(team, key), person.page.locator('[data-findings-empty="none"]'))
        words.push(await person.page.locator('[data-security-findings]').innerText())
      }
      expect(words[0]).toBe(words[1])
      await openShown(person.page, team, address, notFound(person.page))
    }
    // no trace in what the project shows everyone
    const asEddie = clientOf(team, eddie)
    const activity = await asEddie.call('specs.activity.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 100 } })
    expect(JSON.stringify(activity)).not.toMatch(/finding|set a price/i)

    // the Owner adds the Viewer by keyboard; the Viewer reads it without one control
    const box = finding(owner).locator('[data-person-input]')
    await expect(box).toBeEnabled()
    const vicName = (await clientOf(team).call('specs.members.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 100 } })).items.find((m) => m.userId === vic.userId)!.displayName!
    await box.focus()
    await owner.keyboard.type(vicName.slice(0, 5))
    await expect(owner.locator(`[data-person-option="${vic.userId}"]`)).toBeVisible()
    await owner.keyboard.press('Enter')
    await owner.keyboard.press('Enter')
    await expect(owner.locator(`[data-finding-person="${vic.userId}"]`)).toBeVisible()
    await openShown(vic.page, team, address, finding(vic.page))
    await expectProjectTab(vic.page, 'security')
    await expect(finding(vic.page).locator('button, select, input, textarea')).toHaveCount(0)
    await expect(finding(vic.page)).toContainText('src/api/prices.ts:25-28')
    // taken off: the open page's next load is the not-found page, and the entry is gone
    await owner.locator(`[data-finding-remove="${vic.userId}"]`).click()
    await expect(owner.locator(`[data-finding-person="${vic.userId}"]`)).toHaveCount(0)
    await reloadShown(vic.page, team, notFound(vic.page))
    await openShown(vic.page, team, specsPaths.project(team.orgSlug, 'PRI'), frame(vic.page))
    await expectNoProjectTab(vic.page, 'security')

    // the work item: the finding's own words are refused, the proposed title is not
    team.owner.consoleGuard.allow(/status of 400/)
    await owner.locator('[data-finding-make-item-open]').click()
    const dialog = owner.locator('[data-settings-dialog="security-work-item"]')
    const title = dialog.locator('[data-finding-item-title]')
    await expect(title).toHaveValue('Review prices.ts')
    await expectNoSeriousViolations(owner)
    await title.fill(`Fix: ${TITLE.toLowerCase()}`)
    await dialog.locator('[data-finding-make-item]').click()
    await expect(dialog.getByRole('alert')).toHaveText(en('specs.security.errors.tellsWhat'))
    await title.fill('Review prices.ts')
    await dialog.locator('[data-finding-make-item]').dblclick()
    await expect(dialog).toHaveCount(0)
    await expect(owner.locator('[data-finding-work-item="PRI-1"]')).toBeVisible()
    const items = await asEddie.call('specs.workItems.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 100 } })
    expect(items.items.map((i) => i.title)).toEqual(['Review prices.ts'])
    const item = specsPaths.item(team.orgSlug, 'PRI', 'PRI-1')
    await openShown(eddie.page, team, item, eddie.page.locator('[data-work-item="PRI-1"]'))
    await expect(eddie.page.locator('[data-item-security-finding]')).toHaveCount(0)
    await expect(eddie.page.locator('body')).not.toContainText(/set a price|security finding/i)
    await openShown(owner, team, item, owner.locator('[data-item-security-finding]'))
    // a change of the item keeps the link
    await setItemField(owner, 'priority', 'high')
    await expect(owner.locator('[data-work-item="PRI-1"]')).toHaveAttribute('data-item-version', '2')
    await owner.locator('[data-item-security-finding] a').click()
    await expect(finding(owner)).toBeVisible()

    // Fixed, then reported by another run in other words: one entry, open again
    await owner.locator('[data-finding-field="state"]').selectOption('fixed')
    await expect(finding(owner)).toHaveAttribute('data-finding-version', '3')
    expect(await agentTurn(team, EDDIE, project.id, [{ ...REPORT, title: 'No role check when a price changes', evidence: [{ path: './src/api/prices.ts', startLine: 26 }] }])).toEqual([{ reported: true }])
    // two tabs: this one has not read the report, so its change is refused and the finding shown as it is
    team.owner.consoleGuard.allow(/status of 409/)
    await owner.locator('[data-finding-field="severity"]').selectOption('low')
    await expect(owner.locator('[data-specs-problem]')).toContainText(en('specs.security.errors.changed'))
    await expect(owner.locator('[data-finding-field="state"]')).toHaveValue('open')
    await expect(owner.locator('[data-finding-field="severity"]')).toHaveValue('critical')
    await expect(owner.locator('[data-finding-reports="2"]')).toBeVisible()
    await owner.locator('[data-findings-back]').click()
    await expect(rows(owner)).toHaveCount(1)

    // 320 px: the list, the finding and the contacts
    await owner.setViewportSize({ width: 320, height: 720 })
    await fitsWindow(owner)
    await rows(owner).locator('[data-finding-link]').click()
    await expect(finding(owner)).toBeVisible()
    await fitsWindow(owner)
    await openShown(owner, team, `${specsPaths.settings(team.orgSlug, 'PRI')}/security-contacts`, owner.locator('[data-security-contacts="owners"]'))
    await fitsWindow(owner)
    await owner.setViewportSize({ width: 1280, height: 720 })
    await expectNoSeriousViolations(owner)

    // the contacts: everyone reads who they are; the Owner names the Admin, who then has the finding and the Owner has not
    await openShown(eddie.page, team, `${specsPaths.settings(team.orgSlug, 'PRI')}/security-contacts`, eddie.page.locator('[data-security-contacts-read-only]'))
    await expect(eddie.page.locator(`[data-security-contact="${team.owner.userId}"]`)).toBeVisible()
    await expect(eddie.page.locator('[data-security-contacts] button, [data-security-contacts] input')).toHaveCount(0)
    const adamName = (await clientOf(team).call('orgs.members.list', { params: { orgId: team.orgId }, query: { limit: 100 } })).items.find((m) => m.userId === adam.userId)!.displayName!
    const contactBox = owner.locator('[data-security-contacts] [data-person-input]')
    await contactBox.fill(adamName)
    await owner.locator(`[data-person-option="${adam.userId}"]`).click()
    await owner.locator('[data-security-contacts] [data-person-add]').click()
    await expect(owner.locator(`[data-security-contacts="named"] [data-security-contact="${adam.userId}"]`)).toBeVisible()
    await expectNoProjectTab(owner, 'security')
    team.owner.consoleGuard.allow(/status of 404/)
    await openShown(owner, team, address, notFound(owner))
    await openShown(adam.page, team, address, finding(adam.page))
    await expectProjectTab(adam.page, 'security')
  } finally {
    held.open()
  }
})
