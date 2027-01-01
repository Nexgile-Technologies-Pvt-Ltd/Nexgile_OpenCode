/**
 * Settings → Bring your setup (CLI-9), in the desktop app: the files of other tools in the repository and in the home folder of this computer are looked at,
 * ticked and taken over; a second look finds nothing new, and one that changed is offered alone.
 *
 * HOME is the test profile's home folder, so the files of the other tools are made up.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { SETUPS, writeFiles } from '../../../packages/shared/src/setup-import/__tests__/homes'
import { expectAccessible } from './support/axe'
import { sendPrompt } from './support/chat'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import type { AppProfile, LaunchOptions, RunningApp } from './support/app'
import { expect, test } from './support/fixtures'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openSettingsPage } from './support/settings-dialog'

let llm: FakeLlmServer
test.beforeEach(async () => { llm = await startFakeLlmServer({ reply: 'Sure, on it.' }) })
test.afterEach(async () => { await llm.close() })

const shot = (window: Page, name: string) => window.screenshot({ path: test.info().outputPath(name) })

/** The app with the made-up shop as the folder of its workspace, and the page open */
async function openPage(launch: (options?: LaunchOptions) => Promise<RunningApp>, profile: AppProfile, shop: string): Promise<{ window: Page; page: Locator; pageErrors: string[] }> {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const workspaces = join(profile.configDir, 'workspaces')
  const [slug] = readdirSync(workspaces)
  const config = join(workspaces, slug!, '.nexgile', 'config.json')
  const saved = JSON.parse(readFileSync(config, 'utf-8'))
  writeFileSync(config, JSON.stringify({ ...saved, defaults: { ...saved.defaults, workingDirectory: shop } }, null, 2))
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await openSettingsPage(window, 'Bring your setup')
  return { window, page: window.getByRole('dialog'), pageErrors }
}

const write = (path: string, text: string) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text) }
const group = (page: Locator, name: string) => page.getByTestId(`setup-group-${name}`)

test('looks at the files of six tools, takes over what is ticked, and offers only what changed the second time', async ({ launch, profile }) => {
  const shop = join(profile.home, 'shop')
  for (const { home, repository } of Object.values(SETUPS)) {
    writeFiles(profile.home, home, shop)
    writeFiles(shop, repository, shop)
  }
  const { window, page, pageErrors } = await openPage(launch, profile, shop)
  await expect(page.getByTestId('setup-table')).toBeVisible()
  await expect(page.getByText('Found in this repository and in your home folder. Nothing was run, and nothing was sent.')).toBeVisible()
  await shot(window, 'look.png')
  await expectAccessible(window)

  // A hook runs something: it is not ticked, and is shown word for word
  const hooks = group(page, 'hook-repository')
  await expect(hooks.getByRole('switch')).not.toBeChecked()
  await hooks.getByRole('button', { name: /^Read it/ }).click()
  const read = window.getByRole('dialog', { name: 'What would run' })
  await expect(read).toContainText('when the answer is done')
  await expect(read).toContainText('It is taken over switched off.')
  await shot(window, 'read.png')
  await expectAccessible(window)
  await window.keyboard.press('Escape')
  await expect(read).toHaveCount(0)
  await hooks.getByRole('switch').click()

  // The keys of a source are asked for, and wait until it is here
  const sources = group(page, 'source-person')
  await sources.getByRole('button', { name: /^Enter \d+ keys?$/ }).click()
  const keys = window.getByRole('dialog', { name: 'Keys of the sources' })
  const first = keys.getByLabel('Authorization').first()
  await expect(first).toHaveAttribute('type', 'password')
  await first.fill('Bearer made-up-for-this-test')
  await shot(window, 'keys.png')
  await keys.getByRole('button', { name: 'Keep for the taking over' }).click()
  await expect(sources.getByRole('button', { name: '1 key entered' })).toBeVisible()

  await page.getByTestId('setup-take').click()
  await expect(page.getByTestId('setup-outcome')).toContainText('things were taken over. Hooks, sources and commands that run something are switched off')
  await expect(page.getByTestId('setup-outcome')).not.toContainText('not taken over')
  await shot(window, 'taken.png')
  await expect(hooks).toHaveCount(0)
  const written = JSON.parse(readFileSync(join(shop, '.nexgile', 'hooks.json'), 'utf-8')) as { hooks: Array<{ enabled?: boolean }> }
  expect(written.hooks.length).toBeGreaterThan(0)
  expect(written.hooks.every(hook => hook.enabled === false)).toBe(true)
  // No key in any file that was written, the typed one included
  for (const file of [join(profile.configDir, 'mcp.json'), join(shop, '.nexgile', 'mcp.json')]) expect(existsSync(file) ? readFileSync(file, 'utf-8') : '').not.toContain('made-up')

  // The old files are as they were, and one that changes is the only one that is offered again
  expect(readFileSync(join(profile.home, '.claude', 'commands', 'lint-fix.md'), 'utf-8')).toBe(SETUPS.claude.home['.claude/commands/lint-fix.md']!)
  await expect(group(page, 'command-person')).toHaveCount(0)
  write(join(profile.home, '.claude', 'commands', 'lint-fix.md'), 'Repair it in $ARGUMENTS, gently.\n')
  await page.getByRole('button', { name: 'Look again' }).click()
  await expect(group(page, 'command-person')).toContainText('1 command')
  await expect(group(page, 'command-person')).toContainText('/lint-fix')
  await expect(group(page, 'command-person')).toContainText('1 changed there')
  await page.getByTestId('setup-take').click()
  await expect(page.getByTestId('setup-outcome')).toContainText('1 thing was taken over.')

  // A command that was taken over works
  await window.keyboard.press('Escape')
  await expect(page).toHaveCount(0)
  await sendPrompt(window, '/lint-fix src/cart.ts')
  await expect.poll(() => JSON.stringify(llm.requests.map(request => request.body)).includes('Repair it in src/cart.ts, gently.')).toBe(true)
  expect(pageErrors).toEqual([])
})

test('nothing there, and then files that nobody can take over', async ({ launch, profile }) => {
  const shop = join(profile.home, 'shop')
  mkdirSync(shop, { recursive: true })
  const { window, page } = await openPage(launch, profile, shop)
  await expect(page.getByTestId('setup-empty')).toContainText('Nothing found')
  await shot(window, 'empty.png')
  await expectAccessible(window)

  write(join(profile.home, '.claude', 'settings.json'), '{ broken')
  write(join(profile.home, '.claude', 'commands', 'big.md'), 'x'.repeat(5 * 1024 * 1024))
  await page.getByRole('button', { name: 'Look again' }).click()
  await expect(page.getByTestId('setup-quiet-broken')).toContainText('The file has a mistake in it and cannot be read.')
  await expect(page.getByTestId('setup-quiet-tooBig')).toContainText('It is too big')
  await expect(page.getByTestId('setup-take')).toBeDisabled()
})
