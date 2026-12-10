/**
 * SAG-03 (#439) with the real app, a real cloud and a real model: the organisation's Skills Library end to end on local
 * staging (`bun run cloud:dev`), as the issue's manual check runs it.
 *
 * 1. The desktop app signs in to staging as an Editor (Settings → Account → Nexgile Cloud) and publishes a workspace
 *    skill from its page with **Publish to Acme Dev**: "Version 1 is waiting for review". The local folder is then
 *    deleted, so from here the skill can only come from the library.
 * 2. An Admin, in the web app (Chromium), opens Specs → Skills library, finds the skill waiting with its scan report
 *    and presses **Approve**.
 * 3. In the desktop app, Settings → Skills → Organisation skills → **Install for me** turns the skill on for this
 *    person: the library syncs and the skill loads with source `org` ("Organisation: Acme Dev's Skills Library").
 * 4. A chat on DeepSeek that mentions the skill answers with the codeword only the skill holds.
 * 5. The Admin deprecates the skill in the web app; **Sync now** removes it from the desktop app.
 *
 * Skipped unless DEEPSEEK_API_KEY and NEXGILE_E2E_STAGING_URL (the staging web address, http://localhost:5180) are set;
 * the key is read from the environment and never printed. The publisher is NEXGILE_E2E_STAGING_EMAIL (default
 * editor@acme.test), the reviewer NEXGILE_E2E_STAGING_REVIEWER (default admin@acme.test), both of the seeded Acme Dev.
 *
 *   NEXGILE_E2E_STAGING_URL=http://localhost:5180 xvfb-run -a bun run test:e2e -- skills-library-cloud-live --trace off
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser, type ElectronApplication, type Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, transcriptMessage } from './support/chat'
import { allowPrompts, turnEnds } from './support/live-model'
import { DEEPSEEK_MODEL, startRealModelProxy } from './support/real-model-proxy'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { stagingBrowser } from './support/staging-browser'

const apiKey = process.env.DEEPSEEK_API_KEY
const staging = process.env.NEXGILE_E2E_STAGING_URL?.replace(/\/+$/, '')
const EDITOR = process.env.NEXGILE_E2E_STAGING_EMAIL ?? 'editor@acme.test'
const REVIEWER = process.env.NEXGILE_E2E_STAGING_REVIEWER ?? 'admin@acme.test'
const ORG_NAME = 'Acme Dev'
const ORG_SLUG = 'acme-dev'

async function screenshot(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await page.screenshot({ path: join(dir, `${name}.png`) })
}

async function openLink(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app: electronApp }, link) => {
    electronApp.emit('second-instance', { preventDefault: () => {} }, [process.execPath, link], process.cwd(), {})
  }, url)
}

function workspaceRoot(configDir: string): string {
  return JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')).workspaces[0].rootPath as string
}

/** The reviewer's web app tab: signed in through the development sign-in, the legal documents accepted. */
async function reviewerPage(browser: Browser, returnTo: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage()
  await page.goto(`${staging}/api/v1/auth/sign-in?loginHint=${encodeURIComponent(REVIEWER)}&returnTo=%2F`)
  for (let i = 0; i < 40; i++) {
    const me = await page.request.get(`${staging}/api/v1/me`, { failOnStatusCode: false })
    if (me.status() === 200) break
    if (me.status() === 403) {
      const required = (await (await page.request.get(`${staging}/api/v1/legal/required`)).json()) as { required: Array<{ document: string; version: string }>; csrfToken: string }
      if (required.required.length) {
        await page.request.post(`${staging}/api/v1/legal/accept`, { headers: { origin: staging!, 'x-csrf-token': required.csrfToken }, data: required.required.map(d => ({ document: d.document, version: d.version })) })
      }
    }
    await page.waitForTimeout(250)
  }
  await page.goto(`${staging}${returnTo}`)
  return page
}

test('SAG-03: published from the desktop, approved in the web app, installed for me, used by the agent on DeepSeek, then deprecated', async ({ launch, profile }) => {
  test.skip(!apiKey || !staging, 'needs DEEPSEEK_API_KEY and NEXGILE_E2E_STAGING_URL (bun run cloud:dev)')
  test.setTimeout(900_000)
  const suffix = randomBytes(3).toString('hex')
  const name = `release-codeword-${suffix}`
  const codeword = `ORCHID-${suffix.toUpperCase()}`
  const libraryPath = `/o/${ORG_SLUG}/specs/skills-library`
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  const browser = await chromium.launch()
  try {
    const signIn = stagingBrowser(profile.home, EDITOR)
    const { app, window, pageErrors } = await launch({ env: { ...signIn.env, NEXGILE_CLOUD_URL: staging! } })
    await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)

    // A workspace skill that holds a codeword nothing else knows
    const folder = join(workspaceRoot(profile.configDir), 'skills', name)
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'SKILL.md'), [
      '---',
      `name: ${name}`,
      'description: The codeword for the current release of the Acme app.',
      '---',
      '',
      '# Release codeword',
      '',
      `The release codeword is ${codeword}. When someone asks for the release codeword, answer with exactly ${codeword} and nothing else.`,
      '',
    ].join('\n'))

    // 1. Sign in to staging as the Editor, then publish from the skill's page
    await openSettingsPage(window, 'Account')
    const section = window.getByTestId('cloud-section')
    await expect(section.getByRole('textbox', { name: 'Cloud address' })).toHaveValue(staging!)
    await section.getByTestId('cloud-sign-in').click()
    await expect(section.getByTestId('cloud-status')).toHaveText(`Signed in as ${EDITOR}`, { timeout: 180_000 })
    await closeSettings(window)

    await openLink(app, 'nexgilecode://skills')
    await expect(window.getByText(name).first()).toBeVisible({ timeout: 30_000 })
    await openLink(app, `nexgilecode://skills/skill/${name}`)
    const publish = window.getByTestId('skill-publish')
    await expect(publish.getByTestId('skill-publish-button')).toHaveText(`Publish to ${ORG_NAME}`, { timeout: 30_000 })
    await publish.getByTestId('skill-publish-button').click()
    await expect(publish.getByTestId('skill-publish-result')).toHaveText(`Version 1 is waiting for review in ${ORG_NAME}'s Skills Library.`, { timeout: 60_000 })
    await screenshot(window, 'sag03-live-1-desktop-published')
    rmSync(folder, { recursive: true, force: true })

    // 2. The Admin approves it in the web app
    const web = await reviewerPage(browser, libraryPath)
    const row = web.locator(`[data-library-skill="${name}"]`)
    await expect(row).toBeVisible({ timeout: 30_000 })
    await expect(row.locator('[data-library-badge="pending"]')).toBeVisible()
    await row.locator('[data-library-skill-link]').click()
    await expect(web.getByRole('heading', { level: 1 })).toHaveText(name)
    const v1 = web.locator('[data-library-version="1"]')
    await expect(v1.locator('[data-library-review-badge]')).toHaveAttribute('data-library-review-badge', 'pending')
    await expect(v1.locator('[data-library-from]')).toHaveAttribute('data-library-from', 'desktop')
    await expect(v1.locator('[data-library-scan-counts]')).toHaveAttribute('data-library-scan-counts', '0/0/0')
    await v1.scrollIntoViewIfNeeded()
    await screenshot(web, 'sag03-live-2-web-skill-page')
    await v1.locator('[data-library-approve]').click()
    await expect(v1.locator('[data-library-review-badge]')).toHaveAttribute('data-library-review-badge', 'approved', { timeout: 30_000 })
    await screenshot(web, 'sag03-live-3-web-approved')

    // 3. Install for me in the desktop app: the library syncs and the skill loads with source org
    await openSettingsPage(window, 'Skills')
    const entry = window.getByTestId('org-skills-repositories').locator(`[data-org-library="${ORG_NAME}"]`)
    await expect(entry).toHaveAttribute('data-org-status', 'ok', { timeout: 60_000 })
    await entry.getByTestId('library-install-toggle').click()
    const choice = entry.locator(`[data-library-install-skill="${name}"]`)
    await expect(choice).toHaveAttribute('data-installed', 'no', { timeout: 30_000 })
    await choice.getByTestId('library-install-switch').click()
    await expect(choice).toHaveAttribute('data-installed', 'yes', { timeout: 30_000 })
    await expect(window.getByTestId('org-skills-list').locator(`[data-skill-row="${name}"]`)).toBeVisible({ timeout: 60_000 })
    await screenshot(window, 'sag03-live-4-desktop-installed')
    await closeSettings(window)
    await openLink(app, `nexgilecode://skills/skill/${name}`)
    await expect(window.getByText(`Organisation: ${ORG_NAME}'s Skills Library`)).toBeVisible({ timeout: 15_000 })
    await expect(window.getByTestId('skill-publish')).toHaveCount(0)

    // 4. A chat on DeepSeek that mentions the skill answers with its codeword
    await window.locator('[data-tutorial="new-chat-button"]').first().click()
    await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
    await window.locator('[contenteditable="true"]').first().click()
    await window.keyboard.type(`@${name}`)
    const menu = window.locator('[data-inline-menu]')
    await expect(menu).toContainText(name, { timeout: 30_000 })
    await window.keyboard.press('Enter')
    await window.keyboard.type(' What is the release codeword? Answer with the codeword only.')
    await window.getByRole('button', { name: 'Send message' }).click()
    let ended = false
    const answering = allowPrompts(window, () => ended)
    await turnEnds(window, 600_000)
    ended = true
    await answering
    await expect(transcriptMessage(window, codeword)).toBeVisible({ timeout: 30_000 })
    const sentSkill = proxy.requests.some(r => JSON.stringify(r.body ?? '').includes(codeword))
    expect(sentSkill, 'the model was given the library skill').toBe(true)
    await screenshot(window, 'sag03-live-5-desktop-answer')

    // 5. The Admin deprecates it; Sync now removes it from the desktop app
    await web.locator('[data-library-deprecate]').click()
    await web.locator('[data-library-deprecate-yes]').click()
    await expect(web.locator('[data-library-deprecated-note]')).toBeVisible({ timeout: 30_000 })
    await openSettingsPage(window, 'Skills')
    await window.getByTestId('org-skills-sync').click()
    await expect(window.getByTestId('org-skills-sync')).toHaveText('Sync now', { timeout: 60_000 })
    await expect(window.getByTestId('org-skills-list').locator(`[data-skill-row="${name}"]`)).toHaveCount(0, { timeout: 60_000 })
    await closeSettings(window)

    const calls = proxy.toolCalls().map(c => c.name)
    console.log(`[sag03-live] ${name}: published v1 from the desktop, approved by ${REVIEWER}, installed for ${EDITOR}, answered with the codeword: yes; model calls ${calls.join(', ') || 'none'}; deprecated and removed after Sync now`)
    expect(pageErrors).toEqual([])
  } finally {
    await browser.close()
    await proxy.close()
  }
})
