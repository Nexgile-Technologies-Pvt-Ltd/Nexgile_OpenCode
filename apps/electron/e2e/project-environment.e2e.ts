/**
 * PRJ-07: a project's environment. A secret set on the project reaches a shell command
 * the agent runs in a project session, and is found nowhere in plain text: not in
 * config.json, not in any file of the profile, not in the app's log. Run on the project
 * page starts the app in the project's folder with the variables and the base port,
 * and shows the address it prints.
 */
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, transcriptMessage } from './support/chat'
import { startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { findSessionDirs } from './support/session-dirs'
import { closeProjectSettings, newProjectChat, openProjectSettings } from './support/project-page'
import { isWritten } from './support/files'

const SECRET = `s3cret-${Math.random().toString(36).slice(2)}-value`
const TRIGGER = 'Show the project variables'
const PORT = 41000 + Math.floor(Math.random() * 2000)

let llm: FakeLlmServer
let outFile = ''

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Done.',
    // The command names the variables, never the secret's value
    respond: body => toolCallsOnPrompt({ [TRIGGER]: [{ name: 'bash', arguments: { command: `printenv SHOP_TOKEN > "${outFile}"; printenv SHOP_MODE >> "${outFile}"; echo written` } }] })(body),
  })
})

test.afterEach(async () => {
  await llm.close()
})

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath
}

function projectConfig(configDir: string): { id: string; slug: string; environment?: Record<string, unknown> } {
  const projectsDir = join(workspaceRoot(configDir), 'projects')
  const [slug] = readdirSync(projectsDir)
  return JSON.parse(readFileSync(join(projectsDir, slug!, 'config.json'), 'utf-8'))
}

/** Every file under `dir` whose bytes contain `needle` (as UTF-8). */
function filesContaining(dir: string, needle: string, skip: string[] = []): string[] {
  const hits: string[] = []
  const walk = (d: string) => {
    let entries: string[] = []
    try { entries = readdirSync(d) } catch { return }
    for (const name of entries) {
      const p = join(d, name)
      if (skip.includes(p)) continue
      let st
      try { st = statSync(p) } catch { continue }
      if (st.isDirectory()) walk(p)
      else if (st.size < 50_000_000) {
        try { if (readFileSync(p).includes(needle)) hits.push(p) } catch { /* unreadable */ }
      }
    }
  }
  walk(dir)
  return hits
}

test('PRJ-07: a project secret reaches a session\'s shell command but no file or log, nor a session outside the project; Run starts the app and shows its address', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors, mainLog } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  // Inside the project's folder: Execute mode runs it without asking
  outFile = join(folder, 'env-out.txt')

  // A project on a folder.
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await expect(dialog.getByTestId('before-you-start').getByText('The folder can be read')).toBeVisible()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'shop' })).toBeVisible()

  // Settings → Environment: a variable, the commands and the port, then a secret.
  await openProjectSettings(window, 'environment')
  const env = window.getByTestId('project-environment')
  await env.getByRole('button', { name: 'Add variable' }).click()
  await env.getByRole('textbox', { name: 'Name of variable 1' }).fill('SHOP_MODE')
  await env.getByRole('textbox', { name: 'Value of variable 1' }).fill('staging')
  await env.getByPlaceholder('bun run dev').fill(
    `node -e "require('http').createServer((q,s)=>s.end('mode='+process.env.SHOP_MODE+' token='+(process.env.SHOP_TOKEN?'set':'missing'))).listen(+process.env.PORT,()=>console.log('  Local:   http://localhost:'+process.env.PORT+'/'))"`,
  )
  await env.getByPlaceholder('3000').fill(String(PORT))
  // A reserved name is refused on the spot.
  await env.getByRole('button', { name: 'Add variable' }).click()
  await env.getByRole('textbox', { name: 'Name of variable 2' }).fill('PATH')
  await expect(env.getByText("The app uses this name; a workstream can't set it")).toBeVisible()
  await expect(env.getByRole('button', { name: 'Save environment' })).toBeDisabled()
  await env.getByRole('button', { name: 'Remove variable PATH' }).click()
  await env.getByRole('button', { name: 'Save environment' }).click()
  await expect(window.getByText('Environment saved')).toBeVisible()

  await env.getByRole('textbox', { name: 'Secret name' }).fill('SHOP_TOKEN')
  await env.getByLabel('Secret value').fill(SECRET)
  await env.getByRole('button', { name: 'Add secret' }).click()
  await expect(env.getByRole('list', { name: 'Secrets' }).getByText('SHOP_TOKEN')).toBeVisible()
  await expect(env.getByLabel('Secret value')).toHaveValue('')
  await env.getByRole('button', { name: 'Save environment' }).scrollIntoViewIfNeeded()
  await screenshot(window, 'prj07-1-environment')

  const saved = projectConfig(profile.configDir)
  expect(saved.environment).toMatchObject({
    variables: [{ name: 'SHOP_MODE', value: 'staging' }],
    secretNames: ['SHOP_TOKEN'],
    basePort: PORT,
  })
  expect(JSON.stringify(saved)).not.toContain(SECRET)

  // Run (above the project chat) starts the app in the project's folder and shows the address it printed.
  await closeProjectSettings(window)
  const run = window.getByTestId('project-run')
  await run.getByRole('button', { name: 'Run', exact: true }).click()
  const address = run.getByTestId('project-run-address')
  await expect(address).toHaveText(`http://localhost:${PORT}/`, { timeout: 30_000 })
  await screenshot(window, 'prj07-2-running')
  const page = await (await fetch(`http://localhost:${PORT}/`)).text()
  expect(page).toBe('mode=staging token=set')
  await run.getByRole('button', { name: 'Output' }).click()
  await expect(run.getByLabel('Output of the command')).toContainText(`Local:   http://localhost:${PORT}/`)
  await run.getByRole('button', { name: 'Stop' }).click()
  await expect(run.getByRole('status')).not.toContainText('Running at', { timeout: 15_000 })
  await expect(run.getByRole('button', { name: 'Run', exact: true })).toBeVisible()

  // A session in the project: the agent's shell command sees the variable and the secret.
  const before = new Set(findSessionDirs(profile.configDir))
  // A new session in the project: New chat in its Threads panel
  await newProjectChat(window)
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await sendPrompt(window, TRIGGER)
  // printenv reads the environment, so the app asks even in Execute mode
  const allow = window.getByRole('button', { name: 'Yes', exact: true })
  if (await allow.waitFor({ timeout: 20_000 }).then(() => true, () => false)) await allow.click()
  await expect(transcriptMessage(window, /^Tool result:/)).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => isWritten(outFile), { timeout: 30_000 }).toBe(true)
  expect(readFileSync(outFile, 'utf-8')).toBe(`${SECRET}\nstaging\n`)
  const sessionDir = findSessionDirs(profile.configDir).find(d => !before.has(d))!
  expect(JSON.parse(readFileSync(join(sessionDir, 'session.jsonl'), 'utf-8').split('\n')[0]!).projectId).toBe(saved.id)
  await screenshot(window, 'prj07-3-session')

  // PRJ-07-13: a session outside the project runs the same command and sees neither.
  rmSync(outFile, { force: true })
  const beforeOutside = new Set(findSessionDirs(profile.configDir))
  await window.locator('[data-tutorial="new-chat-button"]').first().click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await expect.poll(() => findSessionDirs(profile.configDir).filter(d => !beforeOutside.has(d)).length, { timeout: 20_000 }).toBe(1)
  const outsideDir = findSessionDirs(profile.configDir).find(d => !beforeOutside.has(d))!
  expect(JSON.parse(readFileSync(join(outsideDir, 'session.jsonl'), 'utf-8').split('\n')[0]!).projectId ?? null).toBeNull()
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await sendPrompt(window, TRIGGER)
  const allowOutside = window.getByRole('button', { name: 'Yes', exact: true })
  if (await allowOutside.waitFor({ timeout: 20_000 }).then(() => true, () => false)) await allowOutside.click()
  await expect.poll(() => existsSync(outFile), { timeout: 60_000 }).toBe(true)
  await expect.poll(() => readFileSync(outFile, 'utf-8'), { timeout: 10_000 }).toBe('')

  // Nowhere in plain text: no file of the profile (config.json, sessions, logs, local
  // storage; the credential store is encrypted) other than the command's own output,
  // and not in the app's log.
  const base = dirname(profile.home)
  expect(filesContaining(base, SECRET, [outFile])).toEqual([])
  expect(mainLog.join('')).not.toContain(SECRET)

  expect(pageErrors).toEqual([])
})
