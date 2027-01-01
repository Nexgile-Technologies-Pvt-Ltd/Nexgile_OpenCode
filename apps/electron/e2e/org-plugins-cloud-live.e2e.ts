/**
 * CTL-14 (#2394) with the real app and the local cloud stack: what an organisation says about plugins holds in the app of a person who works in a repository of it.
 *
 * 1. Somebody installs the plugin "kestrel" in the app, and its command runs. Nobody says anything about plugins, and nobody is signed in.
 * 2. The organisation forbids it, and gives "puffin" to everybody. The person signs in: within a minute the command of "kestrel" is gone, the page says who
 *    forbade it, and "puffin" works. Installed once more under another name "kestrel" is refused.
 * 3. The app starts without a network to the cloud: the same holds.
 * 4. The organisation takes "puffin" off its list, and then the switch goes off: everything is as it was before.
 *
 * Skipped unless NEXGILE_DEV_STACK_TESTS=1 with the stack running (`bun run cloud:dev`), and the switch on for acme-dev:
 *
 *   bun run admin flags set cloud.plugin_rules --enabled true --allow-org acme-dev --reason e2e --operator owner@acme.test
 *   NEXGILE_DEV_STACK_TESTS=1 xvfb-run -a bun run test:e2e org-plugins-cloud-live --trace off
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe'
import { hasCloudStack, OWNER_EMAIL, ownerSession, STACK } from './support/cloud-stack'
import { type FakeLlmServer, lastUserText, startFakeLlmServer } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'
import { stagingBrowser } from './support/staging-browser'
import { startNewSession } from './support/chat'

/** A repository that the seeds of the stack connect with acme-dev. */
const REPOSITORY = 'http://127.0.0.1:4110/acme-dev/hello-world.git'
const WITHIN = 90_000

const birdFiles = (name: string, does: string): Record<string, string> => ({
  '.claude-plugin/plugin.json': JSON.stringify({ name, version: '1.0.0', description: `What ${name} does.` }),
  'commands/go.md': `---\ndescription: Goes with ${name}.\n---\n${does}, says the command of ${name}.\n`,
  'skills/nest/SKILL.md': `---\nname: nest\ndescription: Where ${name} lives.\n---\nIt lives on a cliff, says the skill of ${name}.\n`,
})
function bird(into: string, name: string, does: string, folderName = name): string {
  const folder = join(into, folderName)
  for (const [path, text] of Object.entries(birdFiles(name, does))) {
    mkdirSync(join(folder, path, '..'), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  return folder
}

interface PluginsApi {
  getWorkspaces(): Promise<Array<{ id: string }>>
  updateWorkspaceSetting(workspaceId: string, key: string, value: unknown): Promise<void>
  installPluginFromFolder(workspaceId: string, folder: string): Promise<{ success: boolean; error?: string }>
}
const workIn = (window: Page, folder: string) => window.evaluate(async (path) => {
  const api = (globalThis as unknown as { electronAPI: PluginsApi }).electronAPI
  const [space] = await api.getWorkspaces()
  await api.updateWorkspaceSetting(space!.id, 'workingDirectory', path)
}, folder)

/** What the model hears when a new chat begins with a command: the text of the command, or what was typed where there is no such command. */
async function hears(window: Page, llm: FakeLlmServer, command: string, n: number): Promise<string> {
  const mark = `try-${n}`
  await startNewSession(window)
  await sendPrompt(window, `/${command} ${mark}`)
  let heard = ''
  await expect.poll(() => {
    const request = llm.requests.find(({ body }) => body?.stream === true && Array.isArray(body?.tools) && lastUserText(body).includes(mark))
    heard = request ? lastUserText(request.body) : ''
    return heard !== ''
  }, { timeout: 60_000 }).toBe(true)
  return heard
}

test('what the organisation says about plugins holds in the app, also without a network, and is gone with the switch', async ({ launch, profile }) => {
  test.skip(!hasCloudStack, 'needs the local cloud stack (bun run cloud:dev) and NEXGILE_DEV_STACK_TESTS=1')
  test.setTimeout(900_000)
  const pictures = process.env.E2E_SCREENSHOT_DIR
  const llm = await startFakeLlmServer({ reply: 'Done.' })
  const owner = await ownerSession()
  const headers = { origin: STACK, 'x-csrf-token': owner.csrf }
  const at = `/api/v1/orgs/${owner.orgId}`
  const made: string[] = []
  const answer = async (response: { ok(): boolean; status(): number; text(): Promise<string> }) => {
    const text = await response.text()
    expect(response.ok(), `${response.status()} ${text}`).toBe(true)
    return (text ? JSON.parse(text) : null) as { plugin: { id: string; revision: number } }
  }
  const revision = async (id: string) => (await answer(await owner.api.get(`${at}/plugins/${id}`))).plugin.revision
  const say = async (id: string, data: Record<string, unknown>) => answer(await owner.api.patch(`${at}/plugins/${id}`, { headers, data: { ...data, expectedVersion: await revision(id) } }))
  const remove = async (id: string) => owner.api.delete(`${at}/plugins/${id}?expectedVersion=${await revision(id)}`, { headers })
  /** Hands a folder over as a tar, as a person does on the page. */
  const hand = async (folder: string, name: string) => {
    const tar = execFileSync('tar', ['-C', join(folder, '..'), '-cf', '-', name], { maxBuffer: 2 ** 26 })
    const { plugin } = await answer(await owner.api.post(`${at}/plugins/from-file?fileName=${name}.tar`, { headers: { ...headers, 'content-type': 'application/x-tar' }, data: tar }))
    made.push(plugin.id)
    return plugin.id
  }
  const rules = await owner.api.get(`${at}/plugin-rules`)
  expect(rules.status(), 'the switch cloud.plugin_rules is on for acme-dev').toBe(200)

  const project = join(profile.home, 'Documents', 'hello-world')
  mkdirSync(project, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: project })
  execFileSync('git', ['remote', 'add', 'origin', REPOSITORY], { cwd: project })
  const birds = join(profile.home, 'birds')
  const kestrel = bird(birds, 'kestrel', 'Hovers over a field')
  const renamed = bird(birds, 'windhover', 'Hovers over a field', 'windhover')
  const puffin = bird(birds, 'puffin', 'Digs a hole')
  // another name, and otherwise the same files as the forbidden one
  for (const path of ['commands/go.md', 'skills/nest/SKILL.md']) writeFileSync(join(renamed, path), birdFiles('kestrel', 'Hovers over a field')[path]!)
  const install = (window: Page, folder: string) => window.evaluate(async (path) => {
    const api = (globalThis as unknown as { electronAPI: PluginsApi }).electronAPI
    const [space] = await api.getWorkspaces()
    return api.installPluginFromFolder(space!.id, path)
  }, folder)
  let n = 0

  try {
    // ── 1. nobody says anything ──
    const env = { ...stagingBrowser(profile.home, OWNER_EMAIL).env, NEXGILE_CLOUD_URL: STACK }
    const first = await launch({ env })
    await completeOnboardingWithFakeLlm(first.window, llm)
    await workIn(first.window, project)
    expect(await install(first.window, kestrel)).toMatchObject({ success: true })
    expect(await hears(first.window, llm, 'kestrel:go', n++)).toContain('Hovers over a field, says the command of kestrel')

    // ── 2. the organisation says something, and the person signs in ──
    await say(await hand(kestrel, 'kestrel'), { standing: 'forbidden' })
    const puffinId = await hand(puffin, 'puffin')
    await say(puffinId, { standing: 'everybody', use: 1 })
    await openSettingsPage(first.window, 'Account')
    const section = first.window.getByTestId('cloud-section')
    await section.getByTestId('cloud-sign-in').click()
    await expect(section.getByTestId('cloud-status')).toHaveText(`Signed in as ${OWNER_EMAIL}`, { timeout: 120_000 })
    await closeSettings(first.window)
    const since = Date.now()
    await openSettingsPage(first.window, 'Plugins')
    await expect(first.window.getByText('Acme Dev has forbidden', { exact: false }).first()).toBeVisible({ timeout: WITHIN })
    console.log(`held after ${((Date.now() - since) / 1000).toFixed(1)} s`)
    await expect(first.window.getByRole('list', { name: /Acme Dev/ }).getByText('puffin').first()).toBeVisible({ timeout: WITHIN })
    await expectAccessible(first.window)
    if (pictures) await first.window.screenshot({ path: join(pictures, 'desktop-plugins.png') })
    await closeSettings(first.window)
    expect(await hears(first.window, llm, 'kestrel:go', n++)).not.toContain('says the command of kestrel')
    await expect.poll(async () => hears(first.window, llm, 'puffin:go', n++), { timeout: WITHIN }).toContain('Digs a hole, says the command of puffin')
    for (const folder of [kestrel, renamed]) expect(await install(first.window, folder)).toMatchObject({ success: false, error: expect.stringContaining('has forbidden the plugin') })
    await first.app.close()

    // ── 3. without the cloud ──
    const second = await launch({ env: { ...env, NEXGILE_CLOUD_URL: 'http://127.0.0.1:9' } })
    expect(await hears(second.window, llm, 'kestrel:go', n++)).not.toContain('says the command of kestrel')
    await second.app.close()

    // ── 4. off the list, and the switch off ──
    const third = await launch({ env })
    expect(await hears(third.window, llm, 'puffin:go', n++)).toContain('Digs a hole, says the command of puffin')
    expect((await remove(puffinId)).status()).toBe(204)
    made.splice(made.indexOf(puffinId), 1)
    await expect.poll(async () => hears(third.window, llm, 'puffin:go', n++), { timeout: WITHIN, intervals: [5_000] }).not.toContain('says the command of puffin')
    expect(await hears(third.window, llm, 'kestrel:go', n++)).not.toContain('says the command of kestrel')
    flag('--deny-org', 'acme-dev')
    await expect.poll(async () => hears(third.window, llm, 'kestrel:go', n++), { timeout: 2 * WITHIN, intervals: [10_000] }).toContain('says the command of kestrel')
    expect(readdirSync(join(profile.configDir, 'org-plugins'))).toEqual(['heard.json'])
    expect([first.pageErrors, second.pageErrors, third.pageErrors].flat()).toEqual([])
  } finally {
    flag('--allow-org', 'acme-dev', '--remove-deny-org', 'acme-dev')
    await expect.poll(async () => (await owner.api.get(`${at}/plugin-rules`)).status(), { timeout: WITHIN }).toBe(200)
    for (const id of made) await remove(id).catch(() => null)
    await owner.api.dispose()
    await llm.close()
  }
})

/** The switch of acme-dev on the stack, which the platform reads again within half a minute. */
function flag(...change: string[]): void {
  const root = join(import.meta.dirname, '../../..')
  execFileSync('bun', ['--env-file=../../infra/.env.local', 'src/admin/cli.ts', 'flags', 'set', 'cloud.plugin_rules', ...change, '--reason', 'e2e', '--operator', OWNER_EMAIL], {
    cwd: join(root, 'apps/platform-api'), stdio: 'pipe', env: { ...process.env, NEXGILE_REPO_ROOT: root },
  })
}
