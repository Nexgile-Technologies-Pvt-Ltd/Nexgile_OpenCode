/**
 * File hooks (E7-3): hook files with a File Create, File Save or File Delete
 * trigger run when a matching file in the project changes.
 *
 * KR-86  File Create / File Save / File Delete triggers, each with a glob
 *        matcher: a shell action runs with the file in NEXGILE_FILE_PATH, an
 *        agent action starts a chat about the file, non-matching files and
 *        disabled hooks do nothing, and runs show in the Hooks panel.
 *
 * Hook commands are small Node scripts, so they run the same in sh and cmd.exe.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { approveProjectHooks, trustFolder } from './support/trust'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry } from './support/setup'

const NODE = process.execPath.includes('bun') ? 'node' : process.execPath
const REVIEW_PROMPT = 'Review the changed doc FILE_HOOK_REVIEW'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Reviewed the doc.' })
})

test.afterEach(async () => {
  await llm.close()
})

function readLines(path: string): string[] {
  return existsSync(path) ? readFileSync(path, 'utf-8').split('\n').filter(Boolean) : []
}

test('File Create, Save and Delete hooks run for files matching their globs', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // The project: the workspace's default working directory
  const project = join(profile.home, 'project')
  // Project hook files load only from trusted folders (#15)
  await trustFolder(window, project)
  mkdirSync(join(project, 'src'), { recursive: true })
  mkdirSync(join(project, 'docs'), { recursive: true })
  writeFileSync(join(project, 'src', 'existing.ts'), 'export const a = 1\n')
  writeFileSync(join(project, 'docs', 'old.md'), '# Old\n')
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceDir = join(workspacesDir, workspaceSlug!)
  const workspaceConfigPath = join(workspaceDir, 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  // A chat in the project registers it for file hooks
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('textbox').first().click()
  await window.keyboard.type('hello')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByText('Reviewed the doc.').first()).toBeVisible({ timeout: 60_000 })

  // Hook files written while the app runs (picked up without a restart)
  const logFile = join(profile.home, 'file-hooks.log')
  const script = join(profile.home, 'log-event.js')
  writeFileSync(script, `
    const path = require('path')
    const rel = path.relative(process.env.NEXGILE_PROJECT_ROOT, process.env.NEXGILE_FILE_PATH).split(path.sep).join('/')
    require('fs').appendFileSync(${JSON.stringify(logFile)}, process.env.NEXGILE_HOOK_NAME + ' ' + process.env.NEXGILE_HOOK_TRIGGER + ' ' + rel + '\\n')
  `)
  const command = `"${NODE}" "${script}"`
  const hooksDir = join(project, '.nexgile', 'hooks')
  mkdirSync(hooksDir, { recursive: true })
  const hook = (id: string, definition: Record<string, unknown>) =>
    writeFileSync(join(hooksDir, `${id}.json`), JSON.stringify({ version: 1, ...definition }, null, 2))
  hook('ts-created', { name: 'TS created', trigger: 'fileCreate', matcher: 'src/**/*.ts', action: { type: 'shell', command } })
  hook('ts-saved', { name: 'TS saved', trigger: 'fileSave', matcher: ['*.ts'], action: { type: 'shell', command } })
  hook('md-deleted', { name: 'MD deleted', trigger: 'fileDelete', matcher: 'docs/*.md', action: { type: 'shell', command } })
  hook('disabled', { name: 'Disabled', enabled: false, trigger: 'fileSave', action: { type: 'shell', command } })
  hook('review-doc', { name: 'Review docs', trigger: 'fileSave', matcher: 'docs/**/*.md', action: { type: 'agent', prompt: REVIEW_PROMPT } })
  // Project hooks run once the user approved them (MSH-15)
  await approveProjectHooks(window, project)

  // Give the watcher time to start (it checks for file hooks every few seconds)
  await expect.poll(async () => {
    writeFileSync(join(project, 'src', 'probe.ts'), `// ${Date.now()}\n`)
    await new Promise(r => setTimeout(r, 500))
    return readLines(logFile).some(line => line.includes('src/probe.ts'))
  }, { timeout: 30_000, intervals: [1_000] }).toBe(true)
  writeFileSync(logFile, '')

  // Create, save and delete, plus files no hook matches
  writeFileSync(join(project, 'src', 'new.ts'), 'export const b = 2\n')
  await expect.poll(() => readLines(logFile), { timeout: 15_000 }).toContain('TS created fileCreate src/new.ts')
  writeFileSync(join(project, 'src', 'existing.ts'), 'export const a = 3\n')
  await expect.poll(() => readLines(logFile), { timeout: 15_000 }).toContain('TS saved fileSave src/existing.ts')
  writeFileSync(join(project, 'notes.txt'), 'no hook matches this\n')
  unlinkSync(join(project, 'docs', 'old.md'))
  await expect.poll(() => readLines(logFile), { timeout: 15_000 }).toContain('MD deleted fileDelete docs/old.md')
  await new Promise(r => setTimeout(r, 1_000))
  const lines = readLines(logFile)
  expect(lines.filter(line => line.includes('notes.txt'))).toEqual([])
  expect(lines.filter(line => line.startsWith('Disabled'))).toEqual([])
  // A created .ts file is also a change of a *.ts file only once it is saved again: one event per write burst
  expect(lines.filter(line => line.includes('src/new.ts'))).toEqual(['TS created fileCreate src/new.ts'])

  // Agent action: saving a doc starts a chat with the hook's prompt and the file
  writeFileSync(join(project, 'docs', 'guide.md'), '# Guide\n') // a create: the review hook is for saves
  await new Promise(r => setTimeout(r, 1_500))
  writeFileSync(join(project, 'docs', 'guide.md'), '# Guide\n\nMore.\n')
  await expect.poll(() => llm.requests.some(r => lastUserText(r.body).includes(REVIEW_PROMPT)), { timeout: 60_000 }).toBe(true)
  const request = llm.requests.find(r => lastUserText(r.body).includes(REVIEW_PROMPT))!
  expect(lastUserText(request.body)).toContain('The file `docs/guide.md` was')
  await expect(window.getByRole('option', { name: /Review docs/ }).first()).toBeVisible({ timeout: 30_000 })

  // The runs show on the hook's page in the Hooks panel
  const history = readLines(join(workspaceDir, 'hooks-history.jsonl')).map(line => JSON.parse(line))
  expect(history.some(run => run.hookId === 'ts-saved' && run.trigger === 'fileSave' && run.filePath === 'src/existing.ts' && run.ok)).toBe(true)
  expect(history.some(run => run.hookId === 'review-doc' && run.actionType === 'agent' && run.sessionId)).toBe(true)
  await openCustomizeEntry(window, 'Hooks')
  await window.locator('[data-list-role="hooks"]').getByRole('listitem').filter({ hasText: 'TS saved' }).click()
  await expect(window.getByText('src/existing.ts').first()).toBeVisible({ timeout: 15_000 })

  expect(pageErrors).toEqual([])
})
