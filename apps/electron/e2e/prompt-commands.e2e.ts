/**
 * Built-in prompt commands (MSH-08): `/init`, `/review`, `/security-review`, `/create-skill`.
 *
 * - The `/` menu lists them with descriptions and argument hints.
 * - `/init` in a repo without AGENTS.md has the agent create one starting with "# AGENTS.md".
 * - `/review staged` gives the model only the staged changes.
 * - `/security-review quick` gives the model scanner findings with severities.
 * - `/create-skill --from-chat` asks the model to draft from the chat and ask before writing.
 * - A project command file or steering file named `review` does not replace `/review`.
 * - The transcript shows each command as typed.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, transcriptMessage } from './support/setup'

const AWS_KEY = ['AKIA', 'IOSFODNN7EXAMPLE'].join('')

let llm: FakeLlmServer
let respond: ((body: any) => FakeTurn | undefined) | undefined

test.beforeEach(async () => {
  respond = undefined
  llm = await startFakeLlmServer({ reply: 'Sure, on it.', respond: body => respond?.(body) })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd })
}

async function clearComposer(window: Page): Promise<void> {
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await expect(composer(window)).toHaveText('')
}

async function send(window: Page, text: string): Promise<void> {
  await clearComposer(window)
  await window.keyboard.type(text)
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(composer(window)).toHaveText('')
}

const agentTurns = () => llm.requests.filter(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0)
/** The model's last request whose user message holds `marker` */
const turnWith = (marker: string) => agentTurns().filter(r => lastUserText(r.body).includes(marker)).pop()

test('prompt commands: /init, /review staged, /security-review quick, /create-skill --from-chat', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'shop')
  // A repo with a commit, one staged change, one unstaged change and a planted key
  write(join(project, 'package.json'), '{ "name": "shop", "scripts": { "test": "bun test" } }\n')
  write(join(project, 'src', 'cart.ts'), 'export const total = 1\n')
  write(join(project, 'src', 'orders.ts'), 'export const orders = []\n')
  git(project, 'init', '-q', '-b', 'main')
  git(project, 'add', '.')
  git(project, 'commit', '-q', '-m', 'first')
  write(join(project, 'src', 'cart.ts'), 'export const total = 2 // STAGED-CHANGE-5d1\n')
  git(project, 'add', 'src/cart.ts')
  write(join(project, 'src', 'orders.ts'), 'export const orders = [1] // UNSTAGED-CHANGE-8a2\n')
  write(join(project, 'src', 'config.ts'), `export const awsKey = "${AWS_KEY}"\n`)
  // Files named review must not replace the command
  write(join(project, '.nexgile', 'commands', 'review.md'), '---\ndescription: Not the review command\n---\nCOMMAND-FILE-REVIEW\n')
  write(join(project, '.nexgile', 'steering', 'review.md'), '---\ninclusion: manual\ndescription: Not the review command\n---\nSTEERING-REVIEW-RULES\n')

  respond = (body) => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    const user = lastUserText(body)
    if (lastMessageRole(body) === 'tool') return { content: 'INIT-DONE: I wrote AGENTS.md.' }
    if (user.includes('<command name="init">')) {
      return { toolCalls: [{ name: 'bash', arguments: { command: "printf '# AGENTS.md\\n\\nRun the tests with bun test.\\n' > AGENTS.md" } }] }
    }
    if (user.includes('<command name="review"')) return { content: 'REVIEW-DONE: [Low] src/cart.ts:1 — total changed.' }
    if (user.includes('<command name="security-review"')) return { content: 'SECURITY-DONE: [Critical] src/config.ts:1 — AWS key in the code.' }
    if (user.includes('<command name="create-skill"')) return { content: 'SKILL-DRAFT: here is the draft. Write it to .agents/skills/refactor-cart/SKILL.md?' }
    return undefined
  }

  const { window } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Execute —/ }).click()

  // The menu lists the four commands with their hints; the files named review add no entry
  await clearComposer(window)
  await window.keyboard.type('/')
  const menu = window.getByRole('listbox', { name: 'Slash commands' })
  for (const id of ['init', 'review', 'security-review', 'create-skill']) {
    await expect(menu.locator(`[data-slash-command="prompt:${id}"]`)).toBeVisible()
  }
  await expect(menu.locator('[data-slash-command="prompt:review"]')).toContainText('[uncommitted|staged|unpushed|branch|commit|pr] [guidance]')
  await window.keyboard.type('review')
  // One /review to choose; the project file is only listed as not used (MSH-10)
  await expect(menu.locator('[role="option"]:not([aria-disabled="true"])').filter({ hasText: /^\/review\b/ })).toHaveCount(1)
  await expect(menu.locator('[data-slash-command^="file:review@"]')).toContainText('Not used: the built-in /review comes first')
  await expect(menu.locator('[data-slash-command="steering:review"]')).toHaveCount(0)
  await window.screenshot({ path: test.info().outputPath('prompt-commands-menu.png') })
  await window.keyboard.press('Escape')

  // /init: the agent is asked to create AGENTS.md starting with "# AGENTS.md", and does
  expect(existsSync(join(project, 'AGENTS.md'))).toBe(false)
  await send(window, '/init')
  await expect(transcriptMessage(window, 'INIT-DONE: I wrote AGENTS.md.')).toBeVisible({ timeout: 90_000 })
  expect(lastUserText(turnWith('<command name="init">')!.body)).toContain('The file starts with the line "# AGENTS.md".')
  expect(readFileSync(join(project, 'AGENTS.md'), 'utf-8')).toMatch(/^# AGENTS\.md\n/)
  // The transcript shows the command as typed
  await expect(transcriptMessage(window, '/init')).toBeVisible()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 30_000 })

  // /review staged: only the staged diff; the command file and steering file named review are not used
  await send(window, '/review staged')
  await expect(transcriptMessage(window, 'REVIEW-DONE')).toBeVisible({ timeout: 60_000 })
  const review = JSON.stringify(turnWith('<command name="review"')!.body)
  expect(review).toContain('STAGED-CHANGE-5d1')
  expect(review).not.toContain('UNSTAGED-CHANGE-8a2')
  expect(review).not.toContain('COMMAND-FILE-REVIEW')
  expect(review).not.toContain('STEERING-REVIEW-RULES')
  await expect(transcriptMessage(window, '/review staged')).toBeVisible()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 30_000 })

  // /security-review quick: scanner findings with severities reach the model
  await send(window, '/security-review quick')
  await expect(transcriptMessage(window, 'SECURITY-DONE')).toBeVisible({ timeout: 60_000 })
  const security = lastUserText(turnWith('<command name="security-review"')!.body)
  expect(security).toContain('<command name="security-review" depth="quick">')
  expect(security).toContain('- [Critical] src/config.ts:1 (secret.aws-access-key): AWS access key in the code')
  expect(security).toContain('[Critical|High|Medium|Low]')
  await window.screenshot({ path: test.info().outputPath('prompt-commands-security.png') })
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 30_000 })

  // /create-skill --from-chat: drafts from the chat and asks before writing; nothing is written
  await send(window, '/create-skill --from-chat')
  await expect(transcriptMessage(window, 'SKILL-DRAFT')).toBeVisible({ timeout: 60_000 })
  const skill = lastUserText(turnWith('<command name="create-skill"')!.body)
  expect(skill).toContain('Draft it from this chat')
  expect(skill).toContain(`${join(project, '.agents', 'skills')}/<slug>/SKILL.md`)
  expect(skill).toContain('Do not write any file until the user says yes')
  expect(existsSync(join(project, '.agents', 'skills'))).toBe(false)
  await window.screenshot({ path: test.info().outputPath('prompt-commands-create-skill.png') })
})
