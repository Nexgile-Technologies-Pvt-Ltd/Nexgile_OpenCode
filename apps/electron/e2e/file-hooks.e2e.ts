/**
 * File hooks (E7-3, MSH-20): OpenCode's older hook files with a File Create or
 * File Save trigger move into hooks.json as PostFileCreate / PostFileSave
 * hooks, which run when the agent's own file tools create or change a matching
 * file.
 *
 * KR-86   each with a glob matcher: a command hook runs with the event's JSON
 *         (the file in `file.path`) on stdin, an agent hook with `newChat`
 *         starts a chat about the file, non-matching files and disabled hooks
 *         do nothing, and runs show in the Hooks panel.
 * MSH-20  the files are migrated once the folder is trusted, the Hooks panel
 *         shows the report ("Agent edits only"), and a file changed on disk by
 *         someone else no longer fires the hooks.
 *
 * Hook commands are small Node scripts, so they run the same on every platform.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { approveProjectHooks, trustFolder } from './support/trust'
import { lastUserText, startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt } from './support/setup'

const NODE = process.execPath.includes('bun') ? 'node' : process.execPath
const REVIEW_PROMPT = 'Review the changed doc FILE_HOOK_REVIEW'
const EDIT_PROMPT = 'FILE_HOOK_EDITS: write the files'

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm.close()
})

function readLines(path: string): string[] {
  return existsSync(path) ? readFileSync(path, 'utf-8').split('\n').filter(Boolean) : []
}

test('File Create and Save hooks, migrated into hooks.json, run for the agent\'s edits of matching files', async ({ launch, profile }) => {
  const project = join(profile.home, 'project')
  mkdirSync(join(project, 'src'), { recursive: true })
  mkdirSync(join(project, 'docs'), { recursive: true })
  writeFileSync(join(project, 'src', 'existing.ts'), 'export const a = 1\n')
  writeFileSync(join(project, 'docs', 'guide.md'), '# Guide\n')

  llm = await startFakeLlmServer({
    reply: 'Reviewed the doc.',
    respond: toolCallsOnPrompt({
      [EDIT_PROMPT]: [
        { name: 'write', arguments: { path: join(project, 'src', 'new.ts'), content: 'export const b = 2\n' } },
        { name: 'edit', arguments: { path: join(project, 'src', 'existing.ts'), edits: [{ oldText: 'a = 2', newText: 'a = 3' }] } },
        { name: 'write', arguments: { path: join(project, 'notes.txt'), content: 'no hook matches this\n' } },
        { name: 'write', arguments: { path: join(project, 'docs', 'guide.md'), content: '# Guide\n\nMore.\n' } },
      ],
    }),
  })

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceDir = join(workspacesDir, workspaceSlug!, '.nexgile')
  const workspaceConfigPath = join(workspaceDir, 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  // Older hook files, as a project had them before hooks.json
  const logFile = join(profile.home, 'file-hooks.log')
  const script = join(profile.home, 'log-event.js')
  writeFileSync(script, `
    let input = ''
    process.stdin.on('data', c => input += c).on('end', () => {
      const payload = JSON.parse(input)
      require('fs').appendFileSync(${JSON.stringify(logFile)}, process.env.NEXGILE_HOOK_ID + ' ' + payload.hook_event_name + ' ' + payload.file.path + '\\n')
    })
  `)
  const command = `"${NODE}" "${script}"`
  const hooksDir = join(project, '.nexgile', 'hooks')
  mkdirSync(hooksDir, { recursive: true })
  const hook = (id: string, definition: Record<string, unknown>) =>
    writeFileSync(join(hooksDir, `${id}.json`), JSON.stringify({ version: 1, ...definition }, null, 2))
  hook('ts-created', { name: 'TS created', trigger: 'fileCreate', matcher: 'src/**/*.ts', action: { type: 'shell', command } })
  hook('ts-saved', { name: 'TS saved', trigger: 'fileSave', matcher: ['*.ts'], action: { type: 'shell', command } })
  hook('disabled', { name: 'Disabled', enabled: false, trigger: 'fileSave', action: { type: 'shell', command } })
  hook('review-doc', { name: 'Review docs', trigger: 'fileSave', matcher: 'docs/**/*.md', action: { type: 'agent', prompt: REVIEW_PROMPT } })

  // Trusting the folder moves them into hooks.json; then the user approves them (MSH-15)
  await trustFolder(window, project)
  await openCustomizeEntry(window, 'Hooks')
  const report = window.getByTestId('hook-migration-report')
  await expect(report).toBeVisible({ timeout: 30_000 })
  await expect(report).toContainText('4 hooks moved into')
  await report.getByRole('button', { name: 'Details' }).click()
  await expect(report.locator('[data-migration-item="ts-saved"]')).toContainText('File Save → PostFileSave')
  await expect(report.locator('[data-migration-item="ts-saved"] [data-migration-change="agentEditsOnly"]')).toContainText('Agent edits only')
  await expect(report.locator('[data-migration-item="review-doc"]')).toContainText('newChat')
  const hooksJson = JSON.parse(readFileSync(join(project, '.nexgile', 'hooks.json'), 'utf-8'))
  expect(hooksJson.hooks.map((h: { id: string; event: string }) => [h.id, h.event])).toEqual([
    ['disabled', 'PostFileSave'], ['review-doc', 'PostFileSave'], ['ts-created', 'PostFileCreate'], ['ts-saved', 'PostFileSave'],
  ])
  expect(existsSync(join(project, '.nexgile', 'hooks.migrated', 'ts-saved.json'))).toBe(true)
  await approveProjectHooks(window, project)

  // A change on disk by someone else fires nothing now (FileChanged is for that)
  writeFileSync(join(project, 'src', 'existing.ts'), 'export const a = 2\n')

  // Execute, so the agent's writes go through without a prompt
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await sendPrompt(window, EDIT_PROMPT)
  await expect(window.getByText(/^Tool result:/).first()).toBeVisible({ timeout: 90_000 })

  await expect.poll(() => readLines(logFile), { timeout: 30_000 }).toEqual(expect.arrayContaining([
    'ts-created PostFileCreate src/new.ts',
    'ts-saved PostFileSave src/existing.ts',
  ]))
  await new Promise(r => setTimeout(r, 1_000))
  const lines = readLines(logFile)
  expect(lines.filter(line => line.includes('notes.txt'))).toEqual([])
  expect(lines.filter(line => line.startsWith('disabled'))).toEqual([])
  // A created file fires PostFileCreate only, and the disk edit before the chat fired nothing
  expect(lines.filter(line => line.includes('src/new.ts'))).toEqual(['ts-created PostFileCreate src/new.ts'])
  expect(lines.filter(line => line.includes('src/existing.ts'))).toEqual(['ts-saved PostFileSave src/existing.ts'])

  // Agent hook with newChat: the doc's save starts a chat with the hook's prompt and the file
  await expect.poll(() => llm.requests.some(r => lastUserText(r.body).includes(REVIEW_PROMPT)), { timeout: 60_000 }).toBe(true)
  const request = llm.requests.find(r => lastUserText(r.body).includes(REVIEW_PROMPT))!
  expect(lastUserText(request.body)).toContain('<file_hook event="PostFileSave" path="docs/guide.md">')
  await expect(window.getByRole('option', { name: /Review docs/ }).first()).toBeVisible({ timeout: 30_000 })

  // The runs show on the hook's page in the Hooks panel
  await expect.poll(() => readLines(join(workspaceDir, 'hooks-history.jsonl')).map(line => JSON.parse(line)).some(run => run.hookId === 'review-doc' && run.actionType === 'agent' && run.sessionId), { timeout: 15_000 }).toBe(true)
  const history = readLines(join(workspaceDir, 'hooks-history.jsonl')).map(line => JSON.parse(line))
  expect(history.some(run => run.hookId === 'ts-saved' && run.trigger === 'fileSave' && run.filePath === 'src/existing.ts' && run.ok)).toBe(true)
  await openCustomizeEntry(window, 'Hooks')
  await window.locator('[data-list-role="hooks"]').getByRole('listitem').filter({ hasText: 'TS saved' }).click()
  await expect(window.getByText('src/existing.ts').first()).toBeVisible({ timeout: 15_000 })

  expect(pageErrors).toEqual([])
})
