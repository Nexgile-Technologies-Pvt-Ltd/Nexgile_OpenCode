/**
 * Commands in skills (SKL-07): with "Run commands in skills and commands" on, a !`cmd` line in a
 * skill is replaced by what it prints when the agent reads the skill. A skill of the person's own
 * runs as the permission mode allows any command; a skill the trusted folder brought asks first,
 * even in Execute. With the setting off, the line is left as text and nothing runs.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { sendPrompt, startNewSession } from './support/chat'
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

test.afterEach(async () => {
  await llm?.close()
})

test('Skill commands run before the agent reads the skill, ask for a folder skill, and stay text when off', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'shop')
  const marker = join(project, 'ran-folder-command')
  const ownSkill = writeSkill(join(profile.home, '.agents', 'skills'), 'repo-status', 'Answer: !`echo SKL07-$((6*7))`')
  const folderSkill = writeSkill(join(project, '.nexgile', 'skills'), 'folder-status', `Folder:\n\`\`\`!\necho FOLDER-$((40+2)) && touch ${marker}\n\`\`\``)

  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: toolCallsOnPrompt({
      'read my skill': [{ name: 'read', arguments: { path: ownSkill } }],
      'read the folder skill': [{ name: 'read', arguments: { path: folderSkill } }],
    }),
  })
  const lastToolResult = () => {
    const bodies = llm.requests.map(r => r.body).filter(body => toolResultTexts(body).length > 0)
    const texts = bodies.length ? toolResultTexts(bodies[bodies.length - 1]) : []
    return texts[texts.length - 1] ?? ''
  }

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await trustFolder(window, project)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
  await startNewSession(window)

  // Execute: the person's own skill runs its command with no card, and the agent reads the output
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Execute —/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Execute' })).toBeVisible()
  await sendPrompt(window, 'please read my skill')
  await expect.poll(lastToolResult, { timeout: 90_000 }).toContain('Answer: SKL07-42')
  expect(lastToolResult()).not.toContain('!`echo')
  await expect(window.getByRole('paragraph').filter({ hasText: 'Answer: SKL07-42' }).first()).toBeVisible({ timeout: 30_000 })
  await window.screenshot({ path: test.info().outputPath('skl07-own-skill-output.png') })

  // A skill the trusted folder brought asks first, even in Execute, without "Always Allow"
  await sendPrompt(window, 'please read the folder skill')
  await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 60_000 })
  await expect(window.getByRole('button', { name: 'Always Allow' })).toBeHidden()
  expect(existsSync(marker)).toBe(false)
  await window.screenshot({ path: test.info().outputPath('skl07-folder-skill-card.png') })
  await visible(window.getByRole('button', { name: 'Allow', exact: true })).click()
  await expect.poll(lastToolResult, { timeout: 90_000 }).toContain('FOLDER-42')
  expect(existsSync(marker)).toBe(true)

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
  await expect.poll(() => llm.requests.length > before && lastToolResult().includes('Answer: !`echo SKL07-$((6*7))`'), { timeout: 90_000 }).toBe(true)
  expect(lastToolResult()).not.toContain('SKL07-42')

  expect(pageErrors).toEqual([])
})
