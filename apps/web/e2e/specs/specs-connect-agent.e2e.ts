/**
 * HND-04's Connect a coding agent page on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - the Specs home links to it; picking Cursor shows its `.cursor/mcp.json` snippet with this stack's own `/mcp`
 *   address, **Copy** puts it on the clipboard (Chromium reads it back) and says "Copied" in a polite live region;
 * - "Use an API token instead" shows the token form, which reads Cursor's `NEXGILE_MCP_AUTH` (Cursor does not read a
 *   variable ending in _TOKEN) and links to the API tokens page;
 *   Zed, whose documentation shows no token form, keeps its sign-in snippet and says why;
 * - a work item's "Work on this in your editor" opens the page, with Claude Code's line from the verification record;
 * - with the picker, the snippet and the token form open, the page has no serious or critical axe issue (WCAG 2.2 AA);
 * - CAG-2: **Download the skill** saves `nexgile-work-item.zip`, the skill folder the Skills Library is seeded with, and
 *   says so in a polite live region (twice in a row gives the same bytes); each listed agent shows its folder, its
 *   steps and its documentation; at 320 px nothing scrolls sideways, and the section passes axe; by keyboard alone the
 *   button downloads.
 */
import { readFileSync } from 'node:fs'
import type { Download, Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { connectSnippets, skillInstalls, WORK_ITEM_SKILL_FOLDER, WORK_ITEM_SKILL_ZIP } from '@nexgile/platform-client/connect-snippets'
import { workItemSkillFiles } from '@nexgile/spec-model/skills/coding-agent/work-item-skill'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { inItemMenu } from './support/item-screen.ts'
import { clientOf, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'

const connectPath = (orgSlug: string) => `${specsPaths.home(orgSlug)}/connect-agent`
const snippet = (page: Page) => page.locator('[data-connect-agent-snippet]')
const setup = (page: Page) => page.locator('[data-connect-agent-setup]')

test('Cursor: the snippet holds this cloud’s /mcp, Copy copies it and says so, the token form reads NEXGILE_MCP_AUTH; axe passes', async ({ page, browser, browserName, context, specsTeam }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  const team = await specsTeam(browser, [])
  await page.goto(specsPaths.home(team.orgSlug))
  await page.locator('[data-connect-agent-link]').click()
  await expect(page).toHaveURL(new RegExp(`${connectPath(team.orgSlug)}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('specs.connectAgent.title'))

  // the four required clients come first
  const picker = page.getByLabel(en('specs.connectAgent.clientLabel'))
  expect(await picker.locator('option').evaluateAll((options) => options.slice(0, 4).map((o) => (o as HTMLOptionElement).value))).toEqual(['claude-code', 'cursor', 'vscode-copilot', 'codex-cli'])
  await picker.selectOption('cursor')
  await expect(setup(page)).toHaveAttribute('data-connect-agent-setup', 'cursor:oauth')
  // the platform's own resource (PLATFORM_PUBLIC_URL/mcp), the address its tokens are for
  await expect(page.locator('[data-connect-agent-url]')).toHaveText(/^https?:\/\/[^/]+\/mcp$/)
  const shown = await page.locator('[data-connect-agent-url]').textContent()
  await expect(snippet(page)).toContainText(`"url": "${shown}"`)
  await expect(page).toHaveURL(/\?client=cursor$/)

  await page.locator('[data-connect-agent-copy]').click()
  const status = page.locator('[data-connect-agent-copied]')
  await expect(status).toHaveAttribute('aria-live', 'polite')
  await expect(status).toHaveAttribute('role', 'status')
  if (browserName === 'chromium') {
    await expect(status).toHaveText(en('specs.connectAgent.copied'))
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied).toContain(shown!)
    expect(JSON.parse(copied).mcpServers['nexgile-specs'].url).toBe(shown)
  }

  // the token form
  await page.locator('[data-connect-agent-token-switch]').check()
  await expect(setup(page)).toHaveAttribute('data-connect-agent-setup', 'cursor:token')
  await expect(snippet(page)).toContainText('${env:NEXGILE_MCP_AUTH}')
  await expect(setup(page).locator('[data-connect-agent-signin]')).toContainText('NEXGILE_MCP_AUTH')
  await expect(page.locator('[data-connect-agent-tokens-link]')).toHaveAttribute('href', '/account/api-tokens')
  await expect(page.locator('[data-connect-agent-copied]')).toHaveText('')
  await expectNoSeriousViolations(page)

  // Zed has no token form: its sign-in snippet stays, and the page says why
  await picker.selectOption('zed')
  await expect(setup(page)).toHaveAttribute('data-connect-agent-setup', 'zed:oauth')
  await expect(page.locator('[data-connect-agent-token-switch]')).toBeDisabled()
  await expect(page.locator('[data-connect-agent-no-token]')).toHaveText(en('specs.connectAgent.noTokenForm', { client: 'Zed' }))
  await expect(snippet(page)).not.toContainText('NEXGILE_TOKEN')
})

test('a work item’s "Work on this in your editor" opens the page with the verification line', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Agent target', key: 'CA' })
  await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Wire the login form' } })
  await page.goto(specsPaths.item(team.orgSlug, 'CA', 'CA-1'))
  await expect(page.locator('[data-work-item]')).toHaveAttribute('data-work-item', 'CA-1')
  await inItemMenu(page, '[data-item-connect-agent]')
  await expect(page).toHaveURL(new RegExp(`${connectPath(team.orgSlug)}$`))
  await expect(setup(page)).toHaveAttribute('data-connect-agent-setup', 'claude-code:oauth')
  // "Verified with Claude Code <version> …" while its OAuth row of the record is under 90 days old, then "Not verified yet"
  const { verified } = connectSnippets({ mcpUrl: `${stack.web}/mcp`, auth: 'oauth' })[0]!
  const line = page.locator('[data-connect-agent-verified]')
  await expect(line).toHaveAttribute('data-connect-agent-verified', verified ? 'yes' : 'no')
  await expect(line).toContainText(verified ? `Claude Code ${verified.version}` : en('specs.connectAgent.notVerified'))
  await expect(page.locator('[data-connect-agent-last]')).toHaveAttribute('data-connect-agent-last', 'never')
  await expectNoSeriousViolations(page)
})

/** The files of a downloaded zip, by path. */
function zipFiles(download: Download): Promise<Record<string, string>> {
  return savedAt(download).then((path) => Object.fromEntries(Object.entries(unzipSync(readFileSync(path))).map(([name, bytes]) => [name, strFromU8(bytes)])))
}

test('CAG-2: Download the skill saves the skill folder as a zip and says so; every agent has its install steps; 320 px, keyboard and axe', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await page.goto(`${connectPath(team.orgSlug)}?client=codex-cli`)
  const section = page.locator('[data-connect-agent-skill]')
  await expect(section).toHaveAttribute('data-connect-agent-skill', 'codex-cli')
  await expect(section.getByRole('heading', { level: 2 })).toHaveText(en('specs.connectAgent.skill.heading'))
  const status = section.locator('[data-connect-agent-skill-status]')
  await expect(status).toHaveAttribute('role', 'status')
  await expect(status).toHaveAttribute('aria-live', 'polite')
  await expect(status).toHaveText('')

  // The zip holds exactly the folder the library is seeded with
  const button = section.locator('[data-connect-agent-skill-download]')
  const [first] = await Promise.all([page.waitForEvent('download'), button.click()])
  expect(first.suggestedFilename()).toBe(WORK_ITEM_SKILL_ZIP)
  const files = await zipFiles(first)
  expect(files).toEqual(Object.fromEntries(workItemSkillFiles().map((f) => [`${WORK_ITEM_SKILL_FOLDER}/${f.path}`, f.text])))
  await expect(status).toHaveText(en('specs.connectAgent.skill.downloaded', { file: WORK_ITEM_SKILL_ZIP }))
  // A second press (as a double click) gives a second, identical file
  const [second] = await Promise.all([page.waitForEvent('download'), button.click()])
  expect(readFileSync(await savedAt(second))).toEqual(readFileSync(await savedAt(first)))

  // Each agent: its project folder in the steps, its documentation
  const picker = page.getByLabel(en('specs.connectAgent.clientLabel'))
  for (const install of skillInstalls()) {
    await picker.selectOption(install.client)
    await expect(section).toHaveAttribute('data-connect-agent-skill', install.client)
    await expect(section.getByRole('heading', { level: 3 })).toHaveText(en('specs.connectAgent.skill.installHeading', { client: install.displayName }))
    const steps = section.locator('[data-connect-agent-skill-steps] li')
    await expect(steps).toHaveCount(install.steps.length)
    await expect(steps.nth(0)).toContainText(WORK_ITEM_SKILL_ZIP)
    await expect(section.locator('[data-connect-agent-skill-steps]')).toContainText(install.projectDir)
    if (install.personalDir) await expect(section.locator('[data-connect-agent-skill-steps]')).toContainText(install.personalDir)
    if (install.invoke) await expect(section.locator('[data-connect-agent-skill-steps]')).toContainText(install.invoke)
    await expect(section.locator('[data-connect-agent-skill-docs]')).toHaveAttribute('href', install.docsUrl)
    await expect(section.locator('[data-connect-agent-skill-docs]')).toHaveAttribute('rel', 'noreferrer noopener')
  }

  // 320 px wide: nothing scrolls sideways, the button is whole on screen; then keyboard only, and axe
  await page.setViewportSize({ width: 320, height: 720 })
  await picker.selectOption('claude-code')
  await button.scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  const box = (await button.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(320)
  await page.reload()
  await expect(section.locator('[data-connect-agent-skill-status]')).toHaveText('')
  await section.locator('[data-connect-agent-skill-download]').focus()
  const [byKeyboard] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')])
  expect(byKeyboard.suggestedFilename()).toBe(WORK_ITEM_SKILL_ZIP)
  await expectNoSeriousViolations(page)
})
