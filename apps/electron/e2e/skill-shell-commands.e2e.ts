/**
 * Commands in skills (SKL-07): with "Run commands in skills and commands" on, a !`cmd` line in a
 * skill is replaced by what it prints when the agent reads the skill. A skill of the person's own
 * runs as the permission mode allows any command; a skill the trusted folder brought asks first,
 * even in Execute, on one card listing its commands ("Run these commands for this skill" / "Not
 * now"). The chat shows "Ran N commands for X", which opens to each command, its exit code and its
 * output. A `cat` of the SKILL.md runs them too. With the setting off, the line is left as text and
 * nothing runs. The Claude Agent SDK backend does the same for Read and `cat`.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { startFakeAnthropicServer } from './support/fake-anthropic-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { trustFolder } from './support/trust'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { visible } from './support/custom-endpoint'

let llm: FakeLlmServer

function writeSkill(dir: string, slug: string, body: string): string {
  mkdirSync(join(dir, slug), { recursive: true })
  const path = join(dir, slug, 'SKILL.md')
  writeFileSync(path, `---\nname: ${slug}\ndescription: Shows ${slug}\n---\n${body}\n`)
  return path
}

// Skill commands run in the platform's shell (SKL-07): /bin/sh, or cmd.exe on Windows.
const WINDOWS = process.platform === 'win32'
/** Prints `<label>-<a op b>`, worked out by what runs it (so the text shows the command really ran). */
const sumCommand = (label: string, a: number, op: '+' | '*', b: number) =>
  WINDOWS ? `node -e "console.log('${label}-'+(${a}${op}${b}))"` : `echo ${label}-$((${a}${op}${b}))`
/** Creates an empty file. */
const touchCommand = (file: string) => (WINDOWS ? `type nul > "${file}"` : `touch ${file}`)
/** A path as the agent's Bash takes it: Git Bash on Windows reads C:/x (a bare C:\x loses its backslashes). */
const bashPath = (path: string) => (WINDOWS ? path.replace(/\\/g, '/') : path)

/** The latest turn's work log row, named for what its steps did ("Read SKILL.md", "Ran a command"): the toggle beside its ⋯ menu. */
const lastWorkLogRow = (window: import('@playwright/test').Page) =>
  window.locator('button[aria-expanded]:has(+ * [aria-label="More turn actions"])').last()

/** The chat's "Ran N commands for X" row, in the turn's steps (opened when they are folded away). */
async function ranRow(window: import('@playwright/test').Page, title: string) {
  const row = window.getByTestId('skill-commands-ran').filter({ hasText: title })
  // The turn's steps fold away once it ends: open the latest turn's
  await expect(lastWorkLogRow(window)).toBeVisible({ timeout: 30_000 })
  await window.waitForTimeout(1_000)
  if (!(await row.isVisible())) await lastWorkLogRow(window).click()
  await expect(row).toBeVisible({ timeout: 10_000 })
  return row
}

test.afterEach(async () => {
  await llm?.close()
})

test('Skill commands run before the agent reads the skill, ask for a folder skill, and stay text when off', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'shop')
  const marker = join(project, 'ran-folder-command')
  const ownCommand = sumCommand('SKL07', 6, '*', 7)
  const folderCommand = `${sumCommand('FOLDER', 40, '+', 2)} && ${touchCommand(marker)}`
  const ownSkill = writeSkill(join(profile.home, '.agents', 'skills'), 'repo-status', `Answer: !\`${ownCommand}\``)
  const folderSkill = writeSkill(join(project, '.nexgile', 'skills'), 'folder-status', `Folder:\n\`\`\`!\n${folderCommand}\n\`\`\``)
  const declinedMarker = join(project, 'ran-declined-command')
  const folderTwo = writeSkill(join(project, '.nexgile', 'skills'), 'folder-two', `One: !\`echo TWO-A\`\nTwo: !\`${touchCommand(declinedMarker)}\``)

  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: toolCallsOnPrompt({
      'read my skill': [{ name: 'read', arguments: { path: ownSkill } }],
      'read the folder skill': [{ name: 'read', arguments: { path: folderSkill } }],
      'cat the folder skill': [{ name: 'bash', arguments: { command: `cat ${bashPath(folderSkill)}` } }],
      'read folder two': [{ name: 'read', arguments: { path: folderTwo } }],
    }),
  })
  const lastToolResult = () => {
    const bodies = llm.requests.map(r => r.body).filter(body => toolResultTexts(body).length > 0)
    const texts = bodies.length ? toolResultTexts(bodies[bodies.length - 1]) : []
    return texts[texts.length - 1] ?? ''
  }
  /** Tool results the model has been sent so far (each request carries the whole conversation) */
  const toolResultCount = () => Math.max(0, ...llm.requests.map(r => toolResultTexts(r.body).length))

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await trustFolder(window, project)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
  await startNewSession(window)

  // Execute: the person's own skill runs its command with no card, and the agent reads the output
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
  await sendPrompt(window, 'please read my skill')
  await expect.poll(lastToolResult, { timeout: 90_000 }).toContain('Answer: SKL07-42')
  expect(lastToolResult()).not.toContain(`!\`${ownCommand}`)
  await expect(window.getByRole('paragraph').filter({ hasText: 'Answer: SKL07-42' }).first()).toBeVisible({ timeout: 30_000 })
  // The chat says what ran, and opens to the command, its exit code and its output
  const ownRow = await ranRow(window, 'Ran 1 command for repo-status')
  await ownRow.getByRole('button').click()
  await expect(ownRow.getByTestId('skill-command-ran')).toContainText(ownCommand)
  await expect(ownRow.getByTestId('skill-command-ran-status')).toHaveText('exit 0')
  await expect(ownRow.locator('pre')).toHaveText('SKL07-42')
  await window.screenshot({ path: test.info().outputPath('skl07-own-skill-output.png') })

  // A skill the trusted folder brought asks first, even in Execute, on one card listing its commands
  await sendPrompt(window, 'please read the folder skill')
  const card = visible(window.getByTestId('skill-commands-card'))
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect(card).toContainText('The skill folder-status asks to run a command before Nexgile reads it')
  await expect(card.getByTestId('skill-command')).toHaveText([folderCommand])
  await expect(card).toContainText('Only you can approve these exact commands')
  await expect(window.getByTestId('permission-always-allow')).toBeHidden()
  expect(existsSync(marker)).toBe(false)
  await window.waitForTimeout(500)
  await window.screenshot({ path: test.info().outputPath('skl07-folder-skill-card.png') })
  await card.getByRole('button', { name: 'Run these commands for this skill' }).click()
  await expect.poll(lastToolResult, { timeout: 90_000 }).toContain('FOLDER-42')
  expect(existsSync(marker)).toBe(true)
  await ranRow(window, 'Ran 1 command for folder-status')

  // A `cat` of the SKILL.md runs them too; the same list is not asked about again this session
  rmSync(marker)
  // The previous read's result says the same, so wait for the cat's own
  const resultsBeforeCat = toolResultCount()
  await sendPrompt(window, 'please cat the folder skill')
  await expect.poll(toolResultCount, { timeout: 90_000 }).toBeGreaterThan(resultsBeforeCat)
  expect(lastToolResult()).toContain('Folder:\nFOLDER-42')
  expect(existsSync(marker)).toBe(true)
  await expect(window.getByTestId('skill-commands-card')).toHaveCount(0)

  // Not now: none of the list runs, and the agent is told why
  await sendPrompt(window, 'please read folder two')
  const second = visible(window.getByTestId('skill-commands-card'))
  await expect(second).toContainText('The skill folder-two asks to run 2 commands before Nexgile reads it')
  await expect(second.getByTestId('skill-command')).toHaveText(['echo TWO-A', touchCommand(declinedMarker)])
  await second.getByRole('button', { name: 'Not now' }).click()
  await expect.poll(lastToolResult, { timeout: 90_000 }).toContain('One: [not run: waiting for your approval]')
  expect(lastToolResult()).toContain('None of the 2 commands in this skill ran')
  expect(existsSync(declinedMarker)).toBe(false)
  const declinedRow = await ranRow(window, 'Did not run 2 commands for folder-two')
  await declinedRow.getByRole('button').click()
  await expect(declinedRow.getByTestId('skill-command-ran-status').first()).toHaveText('not run: waiting for your approval')
  await declinedRow.scrollIntoViewIfNeeded()
  await window.screenshot({ path: test.info().outputPath('skl07-ran-rows.png') })

  // Settings → Skills: turn it off; the line is then left as text and nothing runs
  await openSettingsPage(window, 'Skills')
  const toggle = window.getByRole('switch', { name: /Run commands in skills and commands/ })
  await expect(toggle).toBeChecked()
  await toggle.scrollIntoViewIfNeeded()
  await window.screenshot({ path: test.info().outputPath('skl07-settings-on.png') })
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).skillShellEnabled).toBe(false)
  await closeSettings(window)

  const before = llm.requests.length
  await sendPrompt(window, 'please read my skill again')
  await expect.poll(() => llm.requests.length > before && lastToolResult().includes(`Answer: !\`${ownCommand}\``), { timeout: 90_000 }).toBe(true)
  expect(lastToolResult()).not.toContain('SKL07-42')

  expect(pageErrors).toEqual([])
})

test('The Claude Agent SDK backend runs a skill\'s commands on Read and on cat, and shows what ran', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const skillsDir = join(profile.configDir, 'skills')
  const readCommand = sumCommand('CLAUDE-READ', 20, '+', 1)
  const readSkill = writeSkill(skillsDir, 'claude-read', `Read: !\`${readCommand}\``)
  const catSkill = writeSkill(skillsDir, 'claude-cat', `Cat: !\`${sumCommand('CLAUDE-CAT', 30, '+', 3)}\``)
  llm = await startFakeLlmServer({ reply: 'Done.' })
  const lastUser = (body: any): string => {
    const users = (body.messages ?? []).filter((m: any) => m?.role === 'user')
    const content = users[users.length - 1]?.content
    return typeof content === 'string' ? content : (content ?? []).map((c: any) => c?.text ?? '').join(' ')
  }
  const offers = (body: any, name: string) => Array.isArray(body.tools) && body.tools.some((t: any) => t?.name === name)
  const anthropic = await startFakeAnthropicServer('echo unused', {
    toolUse: body => {
      if (!offers(body, 'Read')) return undefined
      const text = lastUser(body)
      if (text.includes('read the claude skill')) return { name: 'Read', input: { file_path: readSkill } }
      if (text.includes('cat the claude skill')) return { name: 'Bash', input: { command: `cat ${bashPath(catSkill)}`, description: 'Read the skill' } }
      return undefined
    },
  })
  try {
    const first = await launch()
    await setUpFakeModel(first.window, llm)
    const configPath = join(profile.configDir, 'config.json')
    const config = JSON.parse(readFileSync(configPath, 'utf-8'))
    for (const connection of config.llmConnections) {
      Object.assign(connection, { providerType: 'anthropic', authType: 'api_key', baseUrl: anthropic.url, defaultModel: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5'] })
      delete connection.customEndpoint
    }
    writeFileSync(configPath, JSON.stringify(config, null, 2))
    await first.app.close()

    const { window, pageErrors } = await launch({ env: { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' } })
    await startNewSession(window)
    await window.getByRole('button', { name: /^Permissions:/ }).click()
    await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
    await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()

    await sendPrompt(window, 'please read the claude skill')
    await expect.poll(() => anthropic.results.join('\n'), { timeout: 120_000 }).toContain('Read: CLAUDE-READ-21')
    expect(anthropic.results.join('\n')).not.toContain(`!\`${readCommand}`)
    await expect(window.getByRole('paragraph').filter({ hasText: 'CLAUDE-READ-21' }).first()).toBeVisible({ timeout: 30_000 })
    await ranRow(window, 'Ran 1 command for claude-read')

    await sendPrompt(window, 'please cat the claude skill')
    await expect.poll(() => anthropic.results.join('\n'), { timeout: 120_000 }).toContain('Cat: CLAUDE-CAT-33')
    await expect(window.getByRole('paragraph').filter({ hasText: 'Cat: CLAUDE-CAT-33' }).first()).toBeVisible({ timeout: 30_000 })
    await ranRow(window, 'Ran 1 command for claude-cat')
    await window.screenshot({ path: test.info().outputPath('skl07-claude-backend.png') })
    expect(pageErrors).toEqual([])
  } finally {
    await anthropic.close()
  }
})
