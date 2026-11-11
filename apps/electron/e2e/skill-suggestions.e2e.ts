/**
 * SKL-08 (#185): suggest skills from my work, end to end.
 *
 * With Settings → Skills → Suggest skills from my work on (the default), a task of four tool
 * calls ends with a card: "Nexgile suggests a skill: …". Nothing is written until Save: before
 * it, no skill folder exists; Review shows the draft; Save to this folder writes it to the
 * folder's .nexgile/skills, where Settings → Skills lists it. With the setting off, the next
 * task asks the model nothing and shows no card.
 *
 * A task that loaded a skill of yours can end with a suggested update to it: the card says so,
 * offers only that skill's place, Review shows the change beside the skill as it is now, and Save
 * rewrites the skill's own SKILL.md.
 *
 * Set SKL08_SCREENSHOTS to a folder to save screenshots of each step.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { newChat, sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { trustFolder } from './support/trust'

const shots = process.env.SKL08_SCREENSHOTS
const MODEL = 'fake-model'

const ANSWER = JSON.stringify({
  proposal: 'new',
  name: 'add-node-test',
  description: 'Adds a node:test test for a function and runs npm test. Use when the user asks to add a test for a function.',
  body: '# Add a node test\n\n1. Read the function in src/.\n2. Write test/<name>.test.js with node:test.\n3. Run `npm test` and fix what fails.\n4. Commit as "test: <name>".\n',
  reason: 'the user said they do this for every new function',
})

interface FakeModel { baseUrl: string; judgements: number; close(): Promise<void> }

const text = (message: any): string =>
  typeof message?.content === 'string' ? message.content : Array.isArray(message?.content) ? message.content.map((p: any) => p?.text ?? '').join('\n') : ''

/**
 * A model that reads the four files of the task one by one, then answers; and answers the skill
 * judgement (its system prompt names "the skill proposal step") with a new skill.
 */
async function startFakeModel(files: string[], answer: string = ANSWER): Promise<FakeModel> {
  let calls = 0
  const state = { judgements: 0 }
  const server: Server = createServer((req, res) => {
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0] ?? ''
      if (req.method === 'GET' && path.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model' }] }))
        return
      }
      const body = raw ? JSON.parse(raw) : {}
      const messages: any[] = Array.isArray(body.messages) ? body.messages : []
      const isJudgement = messages.some(m => (m.role === 'system' || m.role === 'developer') && text(m).includes('the skill proposal step'))
      let reply: string | null = isJudgement ? answer : 'Done.'
      let toolCall: { name: string; arguments: string } | null = null
      if (isJudgement) state.judgements++
      else if (body.stream) {
        const lastUser = messages.map(m => m.role).lastIndexOf('user')
        const results = messages.slice(lastUser + 1).filter(m => m.role === 'tool').length
        const asked = text(messages[lastUser]).includes('add a test')
        if (asked && results < files.length) {
          toolCall = { name: 'read', arguments: JSON.stringify({ path: files[results] }) }
          reply = null
        } else if (asked) reply = 'Added the test, ran npm test and committed.'
      }
      const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 1, model: MODEL, choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }], usage }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (delta: object, finish: string | null, extra: object = {}) =>
        res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: MODEL, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`)
      send({ role: 'assistant', content: '' }, null)
      if (toolCall) {
        send({ tool_calls: [{ index: 0, id: `call_${++calls}`, type: 'function', function: toolCall }] }, null)
        send({}, 'tool_calls', { usage })
      } else {
        send({ content: reply }, null)
        send({}, 'stop', { usage })
      }
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    get judgements() { return state.judgements },
    close: () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()) }),
  }
}

let llm: FakeModel | undefined

test.afterEach(async () => {
  await llm?.close()
})

test('SKL-08: a task ends with a skill suggestion; nothing is written until Save; off, none', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const project = join(profile.home, 'demo')
  mkdirSync(join(project, 'src'), { recursive: true })
  const files = ['package.json', 'src/slugify.js', 'src/index.js', 'README.md'].map(file => join(project, file))
  for (const file of files) writeFileSync(file, `// ${file}\n`)
  llm = await startFakeModel(files)

  const first = await launch()
  await setUpCustomEndpoint(first.window, llm.baseUrl, MODEL)
  await first.app.close()
  const appConfig = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const wsConfigPath = join(appConfig.workspaces[0]!.rootPath, 'config.json')
  const wsConfig = JSON.parse(readFileSync(wsConfigPath, 'utf-8')) as { defaults?: Record<string, unknown> }
  wsConfig.defaults = { ...wsConfig.defaults, workingDirectory: project }
  writeFileSync(wsConfigPath, JSON.stringify(wsConfig, null, 2))

  const { window, pageErrors } = await launch()
  await trustFolder(window, project)

  // A task of four tool calls: a card after it
  await newChat(window)
  await sendMessage(window, 'please add a test for slugify; we do this for every new function')
  await expect(window.getByText('Added the test, ran npm test and committed.').first()).toBeVisible({ timeout: 60_000 })
  const card = window.getByTestId('skill-proposal')
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect(card.getByTestId('skill-proposal-line')).toHaveText('Nexgile suggests a skill: add-node-test: Adds a node:test test for a function and runs npm test. Use when the user asks to add a test for a function.')
  expect(llm.judgements).toBe(1)
  // Nothing is written until Save
  const savedFile = join(project, '.nexgile', 'skills', 'add-node-test', 'SKILL.md')
  expect(existsSync(join(project, '.nexgile', 'skills'))).toBe(false)
  expect(existsSync(join(profile.configDir, 'skills', 'add-node-test'))).toBe(false)
  await expect(card.getByTestId('skill-proposal-save-project')).toHaveText('Save to this folder')
  await expect(card.getByTestId('skill-proposal-save-global')).toHaveText('Save for me')
  await card.scrollIntoViewIfNeeded()
  if (shots) await window.screenshot({ path: join(shots, 'skl08-card.png') })

  // Review shows the draft, read only
  await card.getByTestId('skill-proposal-review').click()
  const review = window.getByTestId('skill-proposal-review-dialog')
  await expect(review).toBeVisible()
  await expect(review.getByTestId('skill-proposal-review-draft')).toContainText('name: add-node-test')
  await expect(review.getByTestId('skill-proposal-review-draft')).toContainText('3. Run `npm test` and fix what fails.')
  if (shots) await window.screenshot({ path: join(shots, 'skl08-review.png') })
  await review.getByTestId('skill-proposal-review-close').click()
  await expect(review).toBeHidden()
  expect(existsSync(join(project, '.nexgile', 'skills'))).toBe(false)

  // Save to this folder: the draft is written, and the card says where
  await card.getByTestId('skill-proposal-save-project').click()
  await expect(card.getByTestId('skill-proposal-status')).toHaveText(`Saved to ${savedFile}`)
  await expect(card).toHaveAttribute('data-status', 'saved')
  expect(readFileSync(savedFile, 'utf-8')).toContain('description: "Adds a node:test test for a function')
  if (shots) await window.screenshot({ path: join(shots, 'skl08-saved.png') })

  // Settings → Skills lists it; turn suggestions off there
  await openSettingsPage(window, 'Skills')
  await expect(window.locator('[data-skill-row="add-node-test"]')).toBeVisible({ timeout: 30_000 })
  const toggle = window.getByRole('switch', { name: 'Suggest skills from my work' })
  await expect(toggle).toBeChecked()
  await toggle.scrollIntoViewIfNeeded()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).skillSuggestionsEnabled).toBe(false)
  if (shots) await window.screenshot({ path: join(shots, 'skl08-setting-off.png') })
  await closeSettings(window)

  // Off: the same task asks the model nothing and shows no card
  await newChat(window)
  await sendMessage(window, 'please add a test for index too')
  await expect(window.getByText('Added the test, ran npm test and committed.').first()).toBeVisible({ timeout: 60_000 })
  await window.waitForTimeout(3_000)
  await expect(window.getByTestId('skill-proposal')).toHaveCount(0)
  expect(llm.judgements).toBe(1)

  expect(pageErrors).toEqual([])
})

test('SKL-08: a task that used a skill of yours suggests an update to it; Review shows the change; Save rewrites it', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const project = join(profile.home, 'demo')
  mkdirSync(join(project, 'src'), { recursive: true })
  // The skill of yours the task loads first
  const skillFile = join(profile.configDir, 'skills', 'add-node-test', 'SKILL.md')
  mkdirSync(join(profile.configDir, 'skills', 'add-node-test'), { recursive: true })
  const before = '---\nname: add-node-test\ndescription: Adds a node:test test for a function. Use when the user asks to add a test.\n---\n\n# Add a node test\n\n1. Read the function.\n2. Write the test with node:test.\n'
  writeFileSync(skillFile, before)
  const files = [skillFile, ...['src/slugify.js', 'src/index.js', 'README.md'].map(file => join(project, file))]
  for (const file of files.slice(1)) writeFileSync(file, `// ${file}\n`)
  llm = await startFakeModel(files, JSON.stringify({
    proposal: 'update',
    name: 'add-node-test',
    description: 'Adds a node:test test for a function and runs npm test. Use when the user asks to add a test.',
    body: '# Add a node test\n\n1. Read the function.\n2. Write the test with node:test.\n3. Run `npm test` and fix what fails (UPDATED-STEP-63).\n',
    reason: 'the task also ran npm test, which the skill does not say',
  }))

  const first = await launch()
  await setUpCustomEndpoint(first.window, llm.baseUrl, MODEL)
  await first.app.close()
  const appConfig = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  const wsConfigPath = join(appConfig.workspaces[0]!.rootPath, 'config.json')
  const wsConfig = JSON.parse(readFileSync(wsConfigPath, 'utf-8')) as { defaults?: Record<string, unknown> }
  wsConfig.defaults = { ...wsConfig.defaults, workingDirectory: project }
  writeFileSync(wsConfigPath, JSON.stringify(wsConfig, null, 2))

  const { window, pageErrors } = await launch()
  await trustFolder(window, project)

  await newChat(window)
  await sendMessage(window, 'please add a test for slugify with the skill')
  await expect(window.getByText('Added the test, ran npm test and committed.').first()).toBeVisible({ timeout: 60_000 })
  const card = window.getByTestId('skill-proposal')
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect(card).toHaveAttribute('data-kind', 'update')
  await expect(card.getByTestId('skill-proposal-line')).toHaveText('Nexgile suggests a skill: add-node-test: Adds a node:test test for a function and runs npm test. Use when the user asks to add a test.')
  await expect(card).toContainText('An update to a skill you already have. Review shows the change.')
  // Only the skill's own place is offered, and nothing is written yet
  await expect(card.getByTestId('skill-proposal-save-global')).toHaveText('Save for me')
  await expect(card.getByTestId('skill-proposal-save-project')).toHaveCount(0)
  expect(readFileSync(skillFile, 'utf-8')).toBe(before)

  // Review: the change beside the skill as it is now
  await card.getByTestId('skill-proposal-review').click()
  const review = window.getByTestId('skill-proposal-review-dialog')
  await expect(review).toBeVisible()
  await expect(review).toContainText('add-node-test: suggested update')
  await expect(review).toContainText(`The change to ${skillFile}. Nothing is saved until you choose Save.`)
  await expect(review.getByTestId('skill-proposal-review-diff')).toContainText('UPDATED-STEP-63')
  if (shots) await window.screenshot({ path: join(shots, 'skl08-update-review.png') })
  await review.getByTestId('skill-proposal-review-close').click()
  await expect(review).toBeHidden()
  expect(readFileSync(skillFile, 'utf-8')).toBe(before)

  // Save rewrites the skill in place
  await card.getByTestId('skill-proposal-save-global').click()
  await expect(card.getByTestId('skill-proposal-status')).toHaveText(`Saved to ${skillFile}`)
  const after = readFileSync(skillFile, 'utf-8')
  expect(after).toContain('UPDATED-STEP-63')
  expect(after).toContain('runs npm test')
  expect(after).toContain('name: add-node-test')
  if (shots) await window.screenshot({ path: join(shots, 'skl08-update-saved.png') })

  expect(pageErrors).toEqual([])
})

