/**
 * SKL-06 (#183): built-in, organisation and subfolder skills, end to end.
 *
 * - A skill in apps/web/.nexgile/skills is offered only when the agent works on files in
 *   apps/web: a read of apps/api/server.ts brings nothing, a read of apps/web/src/page.tsx
 *   brings the skill after the tool's result (`<skills_offered>`), and Settings → Skills lists
 *   it under Subfolders' skills.
 * - Organisation skills sync from the configured repository (a git repository reached with
 *   file://) and show the commit; Settings lists the skill it brings.
 * - A skill of yours with a built-in skill's name shows the built-in one as Replaced under
 *   Included with Nexgile.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { newChat, sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { openSettingsPage } from './support/settings-dialog'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'
import { trustFolder } from './support/trust'

const shots = process.env.SKL06_SCREENSHOTS

let llm: ToolCallLlmServer

test.afterEach(async () => {
  await llm?.close()
})

function writeSkill(dir: string, name: string, description: string): void {
  mkdirSync(join(dir, name), { recursive: true })
  writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`)
}

/** An organisation skills repository on "the organisation's server": a bare git repository. */
function makeOrgRepository(home: string): { url: string; sha: string } {
  const work = join(home, 'org-work')
  const bare = join(home, 'org-skills.git')
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Org', GIT_AUTHOR_EMAIL: 'org@example.com', GIT_COMMITTER_NAME: 'Org', GIT_COMMITTER_EMAIL: 'org@example.com' }
  mkdirSync(work, { recursive: true })
  execFileSync('git', ['init', '--quiet', '-b', 'main'], { cwd: work })
  writeSkill(join(work, 'skills'), 'org-style', 'Our house style for every change.')
  execFileSync('git', ['add', '-A'], { cwd: work })
  execFileSync('git', ['commit', '--quiet', '-m', 'Organisation skills'], { cwd: work, env })
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: work, encoding: 'utf8' }).trim()
  execFileSync('git', ['clone', '--quiet', '--bare', work, bare])
  return { url: `file://${bare}`, sha }
}

/** Every request body sent to the model as text. */
const requestTexts = () => llm.requests.map(request => JSON.stringify(request))

test('SKL-06: subfolder skills wait for their files, organisation skills sync, built-in skills show Replaced', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const project = join(profile.home, 'demo')
  writeSkill(join(project, 'apps', 'web', '.nexgile', 'skills'), 'release-notes', 'Write the web app release notes (WEB-RELEASE-NOTES).')
  mkdirSync(join(project, 'apps', 'web', 'src'), { recursive: true })
  mkdirSync(join(project, 'apps', 'api'), { recursive: true })
  writeFileSync(join(project, 'apps', 'web', 'src', 'page.tsx'), 'export const Page = () => null\n')
  writeFileSync(join(project, 'apps', 'api', 'server.ts'), 'export const server = 1\n')
  // A skill of yours named as a built-in one: ~/.nexgile/skills/wcag-audit
  writeSkill(join(profile.configDir, 'skills'), 'wcag-audit', 'Our own accessibility checklist.')
  const org = makeOrgRepository(profile.home)

  llm = await startToolCallLlmServer({
    rules: [
      { match: 'read the api server', tool: 'read', arguments: { path: join(project, 'apps', 'api', 'server.ts') } },
      { match: 'read the web page', tool: 'read', arguments: { path: join(project, 'apps', 'web', 'src', 'page.tsx') } },
    ],
  })

  const first = await launch()
  await setUpCustomEndpoint(first.window, llm.baseUrl)
  await first.app.close()
  const appConfig = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const wsConfigPath = join(appConfig.workspaces[0]!.rootPath, 'config.json')
  const wsConfig = JSON.parse(readFileSync(wsConfigPath, 'utf-8')) as { defaults?: Record<string, unknown> }
  wsConfig.defaults = { ...wsConfig.defaults, workingDirectory: project }
  writeFileSync(wsConfigPath, JSON.stringify(wsConfig, null, 2))

  const { window, pageErrors } = await launch()
  await trustFolder(window, project)
  await newChat(window)

  // AC 1: nothing about apps/web until the agent works on a file there
  await sendMessage(window, 'please read the api server')
  await expect(window.getByText(/TOOL RESULT:/).first()).toBeVisible({ timeout: 60_000 })
  expect(requestTexts().some(text => text.includes('WEB-RELEASE-NOTES'))).toBe(false)

  await sendMessage(window, 'please read the web page')
  await expect(window.getByText(/TOOL RESULT:/).nth(1)).toBeVisible({ timeout: 60_000 })
  const offered = requestTexts().filter(text => text.includes('<skills_offered>'))
  expect(offered.length).toBeGreaterThan(0)
  expect(offered[0]).toContain('apps-web:release-notes')
  expect(offered[0]).toContain('WEB-RELEASE-NOTES')
  expect(offered[0]).toContain('files in apps/web/')

  // Settings → Skills
  await openSettingsPage(window, 'Skills')
  const nested = window.getByTestId('skills-nested')
  await expect(nested.locator('[data-skill-row="apps-web:release-notes"]')).toBeVisible({ timeout: 30_000 })
  await expect(nested.locator('[data-skill-row="apps-web:release-notes"] [data-skill-paths]')).toHaveText('Only for files in apps/web/')

  // AC 3: the built-in wcag-audit is Replaced by yours; the others are listed with their files
  const builtin = window.getByTestId('skills-builtin')
  await expect(builtin.locator('[data-skill-row="wcag-audit"][data-skill-replaced]')).toBeVisible()
  await expect(builtin.locator('[data-skill-row="wcag-audit"] [data-skill-badge="replaced"]')).toHaveText('Replaced')
  await expect(builtin.locator('[data-skill-row="wcag-audit"] [data-skill-badge="replaced"]')).toHaveAttribute('title', 'Another skill named wcag-audit is used instead of this one.')
  await expect(builtin.locator('[data-skill-row="abap-review"] [data-skill-paths]')).toHaveText('Offered for files matching **/*.{abap,ABAP}')
  await expect(window.locator('[data-skill-row="wcag-audit"]:not([data-skill-replaced])')).toContainText('Our own accessibility checklist.')

  // AC 2: add the organisation's repository; it syncs and shows the commit
  await expect(window.getByTestId('org-skills-none')).toBeVisible()
  const form = window.getByTestId('org-skills-add')
  await form.getByRole('textbox', { name: 'Repository URL' }).fill(org.url)
  await form.getByRole('button', { name: 'Add and sync' }).click()
  const repo = window.getByTestId('org-skills-repositories').locator(`[data-org-repository="${org.url}"]`)
  await expect(repo).toHaveAttribute('data-org-status', 'ok', { timeout: 60_000 })
  await expect(repo.locator('[data-org-status-line]')).toContainText(`${org.sha.slice(0, 7)}, synced `)
  await expect(repo.locator('[data-org-skills]')).toHaveText('Skills: org-style')
  await expect(window.getByTestId('org-skills-list').locator('[data-skill-row="org-style"]')).toBeVisible()
  if (shots) await window.screenshot({ path: join(shots, 'skl06-org-skills.png'), fullPage: true })

  // Sync now: up to date, the same commit
  await window.getByTestId('org-skills-sync').click()
  await expect(window.getByTestId('org-skills-sync')).toHaveText('Sync now', { timeout: 60_000 })
  await expect(repo.locator('[data-org-status-line]')).toContainText(org.sha.slice(0, 7))

  if (shots) {
    await nested.scrollIntoViewIfNeeded()
    await window.screenshot({ path: join(shots, 'skl06-subfolder-skills.png') })
    await builtin.scrollIntoViewIfNeeded()
    await window.screenshot({ path: join(shots, 'skl06-builtin-replaced.png') })
  }

  expect(pageErrors).toEqual([])
})
