/**
 * Managed settings (issue #79): an organization's policy (here the policy file
 * named by NEXGILE_MANAGED_SETTINGS_FILE, which the app reads like the macOS MDM
 * profile, Windows Group Policy and /etc/nexgile/managed-settings.json) sets the
 * default permission mode, whether Bypass permissions may be used, the model and
 * MCP server allow-lists, team steering and the update channel, and wins over the
 * user's settings.
 *
 * Each test first sets the app up without a policy (as a user would before IT
 * deploys one), then relaunches it with the policy in place.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { agentTurnRequests, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { closeSettings, openSettingsPage, switchSettingsPage } from './support/settings-dialog'
import { openCustomizeEntry, transcriptMessage } from './support/setup'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'
import { writeEnvReportMcpServer } from './support/env-report-mcp-server'
import { steeringRow } from './support/steering'

const ALLOWED = 'fake-model'
const ALLOWED_MINI = 'fake-mini'
const BLOCKED = 'fake-blocked'
const REPLY = 'Reply under the managed policy.'
const TEAM_MARKER = 'TEAM-STEER-79: follow the company rules.'

let folder: string

test.beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'nexgile-managed-'))
})

test.afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
})

function writePolicy(policy: Record<string, unknown>): Record<string, string> {
  const file = join(folder, 'managed-settings.json')
  writeFileSync(file, JSON.stringify(policy, null, 2))
  return { NEXGILE_MANAGED_SETTINGS_FILE: file }
}

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath
}

test.describe('models, permission mode, team steering and update channel', () => {
  let llm: FakeLlmServer

  test.beforeEach(async () => {
    llm = await startFakeLlmServer({ reply: REPLY, models: [BLOCKED, ALLOWED, ALLOWED_MINI] })
  })

  test.afterEach(async () => {
    await llm.close()
  })

  test('the policy wins over the user\'s settings and is shown as locked', async ({ launch }) => {
    test.setTimeout(240_000)
    // Without a policy: a connection whose default model the organization will not allow
    const first = await launch()
    await setUpCustomEndpoint(first.window, llm.baseUrl, `${BLOCKED}, ${ALLOWED}, ${ALLOWED_MINI}`)
    await expect(first.window.getByRole('button', { name: new RegExp(`^${BLOCKED}`) })).toBeVisible()
    await first.app.close()
    const requestsBeforePolicy = llm.requests.length

    const env = writePolicy({
      defaultPermissionMode: 'explore',
      allowedModels: [ALLOWED, 'fake-mi*'],
      teamSteering: [{ name: 'team-rules', content: `---\ninclusion: always\n---\n${TEAM_MARKER}` }],
      updateChannel: 'beta',
    })
    const { window, pageErrors } = await launch({ env })

    // A new chat starts in the managed mode, on an allowed model (the default is not allowed)
    await window.locator('[data-tutorial="new-chat-button"]').first().click()
    await expect(window.getByRole('button', { name: 'Permissions: Plan' })).toBeVisible()
    const modelButton = window.getByRole('button', { name: new RegExp(`^${ALLOWED}\\b`) })
    await expect(modelButton).toBeVisible()

    // The model picker lists only allowed models
    await modelButton.click()
    await expect(visible(window.getByRole('menuitem', { name: /^Fake mini/ }))).toBeVisible()
    await expect(window.getByRole('menuitem', { name: /^Fake blocked/ })).toHaveCount(0)
    await window.keyboard.press('Escape')
    await expect(window.getByRole('menu')).toBeHidden()

    // The chat runs on the allowed model, with the team steering in the agent's context
    await sendMessage(window, 'Hello under the policy')
    await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })
    const turns = agentTurnRequests(llm.requests, 'Hello under the policy')
    expect(turns.length).toBeGreaterThan(0)
    expect(turns.map(r => r.body?.model)).toEqual(turns.map(() => ALLOWED))
    expect(JSON.stringify(turns[0]!.body)).toContain(TEAM_MARKER)
    // No request (chat, title, summary) ever went to the blocked model
    const underPolicy = () => llm.requests.slice(requestsBeforePolicy).filter(r => r.method === 'POST')
    await expect.poll(() => underPolicy().length).toBeGreaterThan(1)
    expect(underPolicy().filter(r => r.body?.model === BLOCKED)).toEqual([])

    // The main process refuses a blocked model even when asked directly
    const refusal = await window.evaluate(async (blocked) => {
      const api = (globalThis as unknown as { electronAPI: {
        getSessions(): Promise<Array<{ id: string; workspaceId: string }>>
        setSessionModel(id: string, workspaceId: string, model: string | null): Promise<void>
      } }).electronAPI
      const [session] = await api.getSessions()
      try {
        await api.setSessionModel(session!.id, session!.workspaceId, blocked)
        return 'accepted'
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    }, BLOCKED)
    expect(refusal).toContain(`Your organisation does not allow the model "${BLOCKED}"`)

    // Settings > Enterprise lists each managed setting and where it comes from
    await openSettingsPage(window, 'Enterprise')
    await expect(window.getByText('Managed settings', { exact: true })).toBeVisible()
    await expect(window.getByTestId('managed-setting-defaultPermissionMode')).toHaveText('Plan')
    await expect(window.getByTestId('managed-setting-allowedModels')).toHaveText(`${ALLOWED}, fake-mi*`)
    await expect(window.getByTestId('managed-setting-teamSteering')).toHaveText('team-rules')
    await expect(window.getByTestId('managed-setting-updateChannel')).toHaveText('Beta')
    await expect(window.getByText(`From ${env.NEXGILE_MANAGED_SETTINGS_FILE}`).first()).toBeVisible()
    await expect(window.getByTestId('managed-settings-problem')).toHaveCount(0)

    // The update channel and the workspace default mode are locked to the policy
    await switchSettingsPage(window, 'App')
    const channel = window.getByTestId('update-channel')
    await expect(channel).toHaveAttribute('data-channel', 'beta')
    await expect(channel).toHaveAttribute('data-managed', 'true')
    await expect(window.getByText('Set by your organisation (managed settings).', { exact: true })).toBeVisible()
    await switchSettingsPage(window, 'Permissions')
    await expect(window.getByText('Set by your organisation (managed settings). New chats start with these permissions.')).toBeVisible()
    await closeSettings(window)

    // Steering panel: the team file is listed first and is read-only
    await openCustomizeEntry(window, 'Steering')
    const list = window.getByRole('group', { name: 'Steering files' })
    await expect(list.getByText('Team', { exact: true })).toBeVisible()
    await steeringRow(window, 'team-rules', 'Always', 'team').click()
    await expect(window.getByTestId('steering-team-readonly')).toBeVisible()
    await expect(window.getByRole('textbox', { name: 'Content' })).toHaveAttribute('readonly', '')
    await expect(window.getByRole('textbox', { name: 'Content' })).toHaveValue(TEAM_MARKER)
    await expect(window.getByRole('button', { name: 'Delete steering file' })).toHaveCount(0)
    await expect(window.getByRole('button', { name: 'Save steering file' })).toHaveCount(0)

    expect(pageErrors).toEqual([])
  })

  test('Bypass permissions can be forbidden: a chat that ran with it goes on in Auto, and nobody can choose it', async ({ launch }, testInfo) => {
    test.setTimeout(240_000)
    const permissions = (window: import('@playwright/test').Page, level: string) => window.getByRole('button', { name: `Permissions: ${level}`, exact: true })
    const option = (window: import('@playwright/test').Page, level: string) => window.getByRole('option', { name: new RegExp(`^${level}(?![a-z])`) })

    // Without a policy: a chat that runs with it
    const first = await launch()
    await setUpCustomEndpoint(first.window, llm.baseUrl, `${ALLOWED}, ${ALLOWED_MINI}`)
    await first.window.getByRole('button', { name: /^Permissions:/ }).click()
    await option(first.window, 'Bypass permissions').click()
    await expect(permissions(first.window, 'Bypass permissions')).toBeVisible()
    await sendMessage(first.window, 'Hello before the policy')
    await expect(transcriptMessage(first.window, REPLY)).toBeVisible({ timeout: 90_000 })
    await first.app.close()

    const { window, pageErrors } = await launch({ env: writePolicy({ allowBypassPermissions: false }) })
    // The app opens on the chat of before, now in Auto
    await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 60_000 })
    await expect(permissions(window, 'Auto')).toBeVisible()

    // Its picker has the other levels only, and so has a new chat's
    for (const chat of ['saved', 'new']) {
      if (chat === 'new') await window.locator('[data-tutorial="new-chat-button"]').first().click()
      await window.getByRole('button', { name: /^Permissions:/ }).click()
      for (const level of ['Manual', 'Edit automatically', 'Plan', 'Auto']) await expect(option(window, level)).toBeVisible()
      await expect(option(window, 'Bypass permissions')).toHaveCount(0)
      if (chat === 'new') await window.screenshot({ path: testInfo.outputPath('bypass-picker.png') })
      await option(window, 'Manual').click()
      await expect(permissions(window, 'Manual')).toBeVisible()
    }

    // The main process refuses it even when asked directly
    const refusal = await window.evaluate(async () => {
      const api = (globalThis as unknown as { electronAPI: {
        getSessions(): Promise<Array<{ id: string }>>
        sessionCommand(id: string, command: { type: 'setPermissionMode'; mode: string }): Promise<void>
      } }).electronAPI
      const [session] = await api.getSessions()
      try {
        await api.sessionCommand(session!.id, { type: 'setPermissionMode', mode: 'allow-all' })
        return 'accepted'
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    })
    expect(refusal).toContain('Your organisation does not allow Bypass permissions')

    // Settings say so
    await openSettingsPage(window, 'Enterprise')
    await expect(window.getByTestId('managed-setting-allowBypassPermissions')).toHaveText('Not allowed, Auto at most')
    await switchSettingsPage(window, 'Permissions')
    await expect(window.getByTestId('bypass-forbidden')).toBeVisible()
    await window.screenshot({ path: testInfo.outputPath('bypass-settings.png') })
    await closeSettings(window)
    expect(pageErrors).toEqual([])
  })

  test('a broken policy value is reported and the rest still applies', async ({ launch }) => {
    const first = await launch()
    await setUpCustomEndpoint(first.window, llm.baseUrl, `${ALLOWED}, ${ALLOWED_MINI}`)
    await first.app.close()

    const env = writePolicy({ defaultPermissionMode: 'whatever', allowedModels: [ALLOWED] })
    const { window, pageErrors } = await launch({ env })
    await openSettingsPage(window, 'Enterprise')
    await expect(window.getByTestId('managed-settings-problem')).toContainText('"whatever" is not a permission mode')
    await expect(window.getByTestId('managed-setting-allowedModels')).toHaveText(ALLOWED)
    await expect(window.getByTestId('managed-setting-defaultPermissionMode')).toHaveCount(0)
    await closeSettings(window)
    expect(pageErrors).toEqual([])
  })

  test('without a policy nothing is managed', async ({ launch }) => {
    const { window, pageErrors } = await launch({ env: { NEXGILE_MANAGED_SETTINGS_FILE: join(folder, 'missing.json') } })
    await setUpCustomEndpoint(window, llm.baseUrl, `${BLOCKED}, ${ALLOWED}`)
    await openSettingsPage(window, 'Enterprise')
    await expect(window.getByTestId('managed-settings-none')).toBeAttached()
    await switchSettingsPage(window, 'App')
    await expect(window.getByTestId('update-channel')).toHaveAttribute('data-managed', 'false')
    await closeSettings(window)
    await window.getByRole('button', { name: new RegExp(`^${BLOCKED}`) }).click()
    await expect(visible(window.getByRole('menuitem', { name: /^Fake model/ }))).toBeVisible()
    await window.keyboard.press('Escape')
    await expect(window.getByRole('menu')).toBeHidden()
    expect(pageErrors).toEqual([])
  })
})

test.describe('MCP server allow-list', () => {
  let llm: ToolCallLlmServer

  test.beforeEach(async () => {
    llm = await startToolCallLlmServer({
      rules: [
        { match: 'test the blocked source', tool: 'mcp__session__source_test', arguments: { sourceSlug: 'blocked-tools', autoEnable: false } },
        { match: 'test the allowed source', tool: 'mcp__session__source_test', arguments: { sourceSlug: 'allowed-tools', autoEnable: false } },
      ],
    })
  })

  test.afterEach(async () => {
    await llm.close()
  })

  function addSource(root: string, slug: string, name: string, script: string): void {
    const dir = join(root, 'sources', slug)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'config.json'), JSON.stringify({
      id: `${slug}_1`, slug, name, type: 'mcp', provider: 'fake', enabled: true,
      mcp: { transport: 'stdio', command: 'node', args: [script], authType: 'none' },
    }, null, 2))
  }

  test('a server outside the allow-list is marked blocked and never started', async ({ launch, profile }) => {
    test.setTimeout(240_000)
    const first = await launch()
    await setUpCustomEndpoint(first.window, llm.baseUrl)
    await first.app.close()
    const script = writeEnvReportMcpServer(folder)
    const root = workspaceRoot(profile.configDir)
    addSource(root, 'allowed-tools', 'Allowed tools', script)
    addSource(root, 'blocked-tools', 'Blocked tools', script)

    const env = writePolicy({ allowedMcpServers: ['allowed-*'] })
    const { window, pageErrors } = await launch({ env })

    // Sources list: only the blocked one carries the badge
    await openCustomizeEntry(window, 'Sources')
    await expect(window.getByTestId('source-blocked-by-organization')).toHaveCount(1)
    await window.getByText('Blocked tools', { exact: true }).first().click()
    await expect(window.getByRole('heading', { name: 'Blocked tools', level: 2 })).toBeVisible()
    await expect(window.getByTestId('source-blocked-alert')).toContainText('not on your organisation\'s allow-list')
    await window.getByText('Allowed tools', { exact: true }).first().click()
    await expect(window.getByRole('heading', { name: 'Allowed tools', level: 2 })).toBeVisible()
    await expect(window.getByTestId('source-blocked-alert')).toHaveCount(0)

    // The agent's source_test: the blocked server is refused without starting, the allowed one connects
    await window.locator('[data-tutorial="new-chat-button"]').first().click()
    await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
    await sendMessage(window, 'please test the blocked source')
    await expect(visible(window.getByText(/TOOL RESULT: /))).toBeVisible({ timeout: 90_000 })
    expect(llm.toolResults.join('\n')).toContain('Your organisation does not allow the MCP server')

    await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 30_000 })
    await sendMessage(window, 'please test the allowed source')
    await expect.poll(() => llm.toolResults.length, { timeout: 90_000 }).toBeGreaterThan(1)
    const allowedResult = llm.toolResults[llm.toolResults.length - 1]!
    expect(allowedResult).not.toContain('does not allow')
    expect(allowedResult).toContain('report')

    expect(pageErrors).toEqual([])
  })
})
