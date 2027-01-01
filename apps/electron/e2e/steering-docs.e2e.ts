/**
 * Generate steering docs (E6-2), end to end.
 *
 * KR-96  "Generate steering docs" in the Steering panel writes product.md,
 *        tech.md and structure.md to `.nexgile/steering/` from the project's
 *        README, manifests and folders, starts a chat in which the agent
 *        explores the project and completes them, and the docs then reach every
 *        chat as `always` steering. Existing docs are kept unless replaced.
 *
 * The app runs the Pi backend against the fake model; the model is scripted
 * to rewrite product.md with Pi's `write` tool when asked to complete the docs.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { trustFolder } from './support/trust'
import { agentTurnRequests, lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt } from './support/setup'
import { steeringRow } from './support/steering'

const REFINED = 'GEN-REFINED-PRODUCT-7a1: a todo app for small teams.'

let llm: FakeLlmServer
let productPath = ''

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: (body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      if (!lastUserText(body).includes('Generate the steering docs for this project')) return undefined
      if (lastMessageRole(body) === 'user') {
        return { toolCalls: [{ name: 'write', arguments: { path: productPath, content: `---\ninclusion: always\n---\n# Product\n\n${REFINED}\n` } }] }
      }
      return { content: 'Completed product.md, tech.md and structure.md.' }
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

test('Generate steering docs writes product, tech and structure docs and the agent completes them', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // A small project: the workspace's default working directory
  const project = join(profile.home, 'todo-app')
  // Project steering files load only from trusted folders (#15)
  await trustFolder(window, project)
  write(join(project, 'package.json'), JSON.stringify({
    name: 'todo-app',
    description: 'GEN-DESC-3f2 Shared todo lists for small teams',
    packageManager: 'pnpm@9.0.0',
    scripts: { dev: 'vite', build: 'vite build', test: 'vitest run', lint: 'eslint .' },
    dependencies: { react: '^18.0.0' },
    devDependencies: { vite: '^5.0.0', vitest: '^1.0.0', typescript: '^5.0.0' },
  }, null, 2))
  write(join(project, 'README.md'), '# Todo app\n\nGEN-README-9c0 Plan the week together.\n')
  write(join(project, 'src', 'App.tsx'), 'export function App() { return null }\n')
  write(join(project, 'src', 'components', 'List.tsx'), 'export function List() { return null }\n')
  write(join(project, 'tests', 'app.test.ts'), 'export {}\n')
  const steeringDir = join(project, '.nexgile', 'steering')
  productPath = join(steeringDir, 'product.md')
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  // No steering yet: the empty Steering panel offers "Generate steering docs"
  await openCustomizeEntry(window, 'Steering')
  await window.getByRole('button', { name: 'Generate steering docs' }).first().click()
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByText('product.md')).toBeVisible()
  await expect(dialog.getByRole('switch', { name: 'Then ask the agent to explore the codebase and complete them' })).toBeChecked()
  await dialog.getByRole('button', { name: 'Generate', exact: true }).click()
  await expect(dialog).toBeHidden()

  // The drafts are written from the project files, as always steering
  for (const doc of ['product', 'tech', 'structure']) {
    await expect.poll(() => existsSync(join(steeringDir, `${doc}.md`))).toBe(true)
  }
  const tech = readFileSync(join(steeringDir, 'tech.md'), 'utf-8')
  expect(tech).toContain('inclusion: always')
  expect(tech).toContain('React')
  expect(tech).toContain('Vite')
  expect(tech).toContain('Package manager / build tool: pnpm')
  expect(tech).toContain('`test` (package.json): `vitest run`')
  const structure = readFileSync(join(steeringDir, 'structure.md'), 'utf-8')
  expect(structure).toContain('`src/`: source code')
  expect(structure).toContain('`tests/`: tests')
  expect(structure).toContain('components/')

  // A chat starts in which the agent explores the project and completes the docs
  // The agent's request (it offers tools): the emoji-reaction request quotes the message too
  await expect.poll(() => agentTurnRequests(llm.requests, 'Generate the steering docs for this project').length, { timeout: 60_000 }).toBeGreaterThan(0)
  const refineRequest = agentTurnRequests(llm.requests, 'Generate the steering docs for this project')[0]!
  const refineText = lastUserText(refineRequest.body)
  expect(refineText).toContain(join(steeringDir, 'tech.md'))
  // The drafts are already in the chat's context as always steering
  expect(refineText).toContain('GEN-DESC-3f2')
  // The agent's write asks first when the session would otherwise be read-only
  const allow = window.getByRole('button', { name: 'Yes', exact: true })
  await expect.poll(async () => {
    if (await allow.isVisible().catch(() => false)) await allow.click().catch(() => {})
    return existsSync(productPath) && readFileSync(productPath, 'utf-8').includes(REFINED)
  }, { timeout: 60_000, intervals: [500] }).toBe(true)
  await expect(window.getByText('Completed product.md, tech.md and structure.md.').first()).toBeVisible({ timeout: 60_000 })

  // The completed docs reach the next chat
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await sendPrompt(window, 'What is this project?')
  await expect.poll(() => agentTurnRequests(llm.requests, 'What is this project?').some(r => lastUserText(r.body).includes(REFINED)), { timeout: 60_000 }).toBe(true)

  // Generating again keeps the existing docs unless "Replace" is turned on
  await openCustomizeEntry(window, 'Steering')
  await expect(steeringRow(window, 'product', 'Always')).toBeVisible()
  await window.getByRole('button', { name: 'Generate steering docs' }).first().click()
  await expect(dialog.getByRole('switch', { name: 'Replace existing steering docs' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Generate', exact: true }).click()
  await expect(window.getByText('The steering docs already exist and were kept').first()).toBeVisible()
  expect(readFileSync(productPath, 'utf-8')).toContain(REFINED)
  // The kept docs are the person's: no chat starts in which the agent would rewrite them
  await expect(window.getByRole('textbox', { name: 'Content' })).toHaveValue(new RegExp(REFINED))
  await expect(window.getByRole('button', { name: 'Steering docs', exact: true })).toHaveCount(1)

  await window.getByRole('button', { name: 'Generate steering docs' }).first().click()
  await dialog.getByRole('switch', { name: 'Replace existing steering docs' }).click()
  await dialog.getByRole('switch', { name: 'Then ask the agent to explore the codebase and complete them' }).click()
  await dialog.getByRole('button', { name: 'Generate', exact: true }).click()
  await expect.poll(() => readFileSync(productPath, 'utf-8')).toContain('GEN-DESC-3f2')
  expect(readFileSync(productPath, 'utf-8')).not.toContain(REFINED)
  // Without the agent step, the product doc opens
  await expect(window.getByRole('textbox', { name: 'Content' })).toHaveValue(/# Product: todo-app/)

  expect(pageErrors).toEqual([])
})
