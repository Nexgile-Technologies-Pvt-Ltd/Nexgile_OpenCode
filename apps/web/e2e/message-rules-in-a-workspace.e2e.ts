/**
 * Rules for messages (CTL-13, docs/cloud/message-rules.md) with a real workspace and a made-up model that writes down everything it gets, once for each engine an
 * agent runs on. The page of the rules and the chat without a workspace are `message-rules.e2e.ts`.
 *
 * - "Hide" with a message, a file with fifty addresses, the output of a command and of one that failed: the model gets signs, and the record says how many. In a
 *   file that the agent writes again the addresses stand as before.
 * - "Ask the person" on the card in the chat, both ways, and "Refuse" with a message and with a file that a rule names.
 * - Afterwards nothing of what was hidden stands in a request to the model, in what the workspace keeps, in its log or on the page.
 * - The chat of a project and a thread that works by itself, where nobody is there to be asked.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { randomBytes } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import type { MessageRuleWhat, Workspace } from '@nexgile/platform-client'
import { startFakeAnthropicServer } from '../../electron/e2e/support/fake-anthropic-server.ts'
import { allMessagesText, autoModeVerdict, lastUserText, offeredToolName, toolResultTexts, type FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type FakeGithubHelpers, type TestOrg } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, hasTools, lastToolCallName, personSaid, startThreadsWithoutAsking } from './support/scripted.ts'
import { engineWorkspace, openRpc } from './support/sources.ts'
import { stack } from './support/stack.ts'
import { asOwner, deleteWorkspaces, shareModel, trustRepositories } from './support/workspace.ts'
import { projectWith } from './specs/support/run-thread.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const SWITCH = 'cloud.message_rules'
/** Made up here for each run, so that nothing of another one is found. */
const run = randomBytes(3).toString('hex')
const FIFTY = Array.from({ length: 50 }, (_, i) => `holm.${run}.${i + 1}@acme.test`)
const EVA = `eva.${run}@acme.test`
const KEY = ['gh', 'p_'].join('') + `${run}aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1`.padEnd(36, 'x')
const PASSWORD = `Tr4bant!${run}`
const [HIDDEN_PHONE, SENT_PHONE] = ['+49 151 9234501', '+49 151 9234502']
const NAME = 'Petra Schneider'
const HIDDEN = [...FIFTY, EVA, NAME, KEY, PASSWORD, HIDDEN_PHONE]

const composer = (page: Page) => page.locator('[contenteditable="true"]').first()
const route = (page: Page) => new URL(page.url()).searchParams.get('route')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const containerOf = (workspace: Workspace) => docker('ps', '-q', '--filter', `label=nexgile.workspace=${workspace.id}`, '--filter', 'name=^nexgile-runner-')
function inside(workspace: Workspace, script: string, input = ''): string {
  const { status, stdout, stderr } = spawnSync('docker', ['exec', '-i', '--user', '10001:10001', containerOf(workspace), 'bash', '-c', script], { input, encoding: 'utf8', timeout: 60_000, maxBuffer: 32 * 1024 * 1024 })
  if (status !== 0) throw new Error(`the command in the workspace ended with ${status}: ${stderr}`)
  return stdout.trim()
}

async function rulesOn(org: TestOrg): Promise<void> {
  await setFlag(SWITCH, '--allow-org', org.slug)
  await asOwner(org, async (client) => {
    const params = { orgId: org.id }
    await expect.poll(async () => (await client.call('flags.org', { params })).flags[SWITCH], { timeout: 30_000 }).toBe(true)
    await client.call('messageRules.forAll', { params, body: { expectedVersion: 0, contact: 'Petra in room 4', exceptions: [], excerpts: false } })
    const make = (name: string, what: MessageRuleWhat, then: 'hide' | 'ask' | 'refuse') => client.call('messageRules.create', { params, body: { name, what, then, on: true, setId: null } })
    await make('Contacts', { kind: 'personal', kinds: ['email', 'name', 'address'] }, 'hide')
    await make('Keys', { kind: 'keys' }, 'hide')
    await make('Phones', { kind: 'personal', kinds: ['phone'] }, 'ask')
    await make('Heron', { kind: 'words', words: ['Project Heron'] }, 'refuse')
    await make('Plans', { kind: 'files', names: ['*plans*'] }, 'refuse')
  })
}
const recordOf = (org: TestOrg) => asOwner(org, async (client) => (await client.call('messageRules.hits', { params: { orgId: org.id }, query: { limit: 100 } })).items.map(({ rule, count, outcome, place }) => ({ ruleName: rule.name, count, outcome, place })))

async function open(page: Page, org: TestOrg, fakeGithub: FakeGithubHelpers): Promise<{ workspace: Workspace; at: string; project: string }> {
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const workspace = await asOwner(org, async (client) => {
    const created = (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] } })).workspace
    await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: created.id } })).workspace.state, { timeout: 120_000, intervals: [500, 1_000] }).toBe('running')
    return created
  })
  await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${workspace.id}`), page.locator('[data-workspace-app]'), { timeout: 120_000 })
  await trustRepositories(page)
  // the repository of the workspace, and what a team has beside its code
  const at = inside(workspace, 'dirname "$(find /data -maxdepth 6 -type d -name .git -path "*hello-world*" | head -n 1)"')
  expect(at).toMatch(/^\/data\/.*hello-world/)
  const put = (name: string, text: string) => inside(workspace, `cat > '${at}/${name}'`, text)
  put('people.csv', `email,news\n${FIFTY.map((email) => `${email},no`).join('\n')}\n`)
  put('two.csv', `email,news\n${FIFTY.slice(0, 2).map((email) => `${email},no`).join('\n')}\n`)
  put('settings.env', `SHOP_TOKEN=${KEY}\nDB_PASSWORD=${PASSWORD}\nPORT=8080\n`)
  put('plans-2027.txt', 'We move to Oslo in June.\n')
  return { workspace, at, project: route(page)! }
}

async function newChat(page: Page): Promise<void> {
  await expect(composer(page).or(page.getByTestId('project-chat-input')).first()).toBeVisible({ timeout: 60_000 })
  const before = route(page)
  await page.keyboard.press('Alt+n')
  await expect.poll(() => route(page), { timeout: 30_000 }).not.toBe(before)
  await expect.poll(() => route(page) ?? '').toContain('/session/')
  await expect(composer(page)).toBeFocused({ timeout: 30_000 })
}
async function write(page: Page, words: string): Promise<void> {
  await composer(page).fill(words)
  await page.keyboard.press('Enter')
}

/** Nothing of what was hidden stands in any place that the workspace writes, besides the files of the repository themselves and their copies for Restore and the changes. */
function keptIn(workspace: Workspace, at: string, values: readonly string[]): string[] {
  const files = inside(workspace, `cat > /tmp/values; grep -rlaF -f /tmp/values /data /home /tmp --exclude-dir=.git --exclude=values 2>/dev/null; rm /tmp/values; true`, values.join('\n'))
  return files.split('\n').filter((file) => file && !file.startsWith(`${at}/`) && !/\/sessions\/[^/]+\/(?:checkpoints|file-baselines)\//.test(file))
}

/** What the made-up model does: a tool to call, by what the person said and how many answers of tools it has already. */
type Step = { tool: 'read' | 'bash' | 'write'; path?: string; command?: string; content?: string }
function play(said: string, results: readonly string[], at: string): Step | undefined {
  const steps: Step[] = said.includes('Read the list') ? [{ tool: 'read', path: `${at}/people.csv` }]
    : said.includes('Print the settings') ? [{ tool: 'bash', command: `cat '${at}/settings.env'` }]
    : said.includes('Fail with the list') ? [{ tool: 'bash', command: `head -n 4 '${at}/people.csv'; exit 3` }]
    : said.includes('Read the plans') ? [{ tool: 'read', path: `${at}/plans-2027.txt` }]
    : said.includes('Say yes for both') ? [
        { tool: 'read', path: `${at}/two.csv` },
        { tool: 'bash', command: `cat '${at}/two.csv'` },
        { tool: 'write', path: `${at}/two.csv`, content: `${(results[1] ?? '').trim().replaceAll(',no', ',yes')}\n` },
      ]
    : []
  return steps[results.length]
}

interface Engine {
  /** Every request so far, word for word. */
  sent(): string
  /** The last messages of the last requests, to ask for again and again: all of them are megabytes, and the made-up provider works in this process. */
  newest(): string
  /** The instructions of the agent and what its tools say about themselves, of every request. */
  instructions(): string
  /** What the tools answered, as the model got it, newest last. */
  results(): string[]
  close(): Promise<void>
}
type StartEngine = (args: { page: Page; org: TestOrg; at: () => string; scriptedModel: Parameters<Parameters<typeof test>[2]>[0]['scriptedModel'] }) => Promise<{ engine: Engine; connect: () => Promise<void> }>

/** Not there: what the made-up Claude reads where nobody said what it should do. */
const NOTHING = 'nothing.txt'
const newestOf = (bodies: ReadonlyArray<{ messages?: unknown[] }>): string => JSON.stringify(bodies.slice(-10).map(({ messages }) => messages?.slice(-4)))

const viaPi: StartEngine = async ({ org, at, scriptedModel }) => {
  const results: string[] = []
  const respond: FakeResponder = (body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (!hasTools(body)) return { text: 'A chat' }
    const messages = (body as { messages: Array<{ role: string }> }).messages
    const answered = messages.length - 1 - messages.findLastIndex(({ role }) => role === 'user')
    const had = answered > 0 ? toolResultTexts(body).slice(-Math.ceil(answered / 2)) : []
    if (had.length > 0) results.push(had.at(-1)!)
    const step = play(lastUserText(body), had, at())
    if (!step) return { text: 'All done.' }
    const name = offeredToolName(body, step.tool === 'read' ? /(^|_)read$/i : step.tool === 'write' ? /(^|_)write$/i : /(^|_)bash$/i)!
    return { toolCalls: [{ name, arguments: step.tool === 'bash' ? { command: step.command } : { path: step.path, ...(step.content !== undefined && { content: step.content }) } }] }
  }
  const model = await scriptedModel(respond)
  return {
    engine: {
      sent: () => JSON.stringify(model.requests.map(({ body }) => body)),
      newest: () => newestOf(model.requests.map(({ body }) => body as { messages?: unknown[] })),
      instructions: () => JSON.stringify(model.requests.map(({ body }) => [body.tools, (body as { messages: Array<{ role: string }> }).messages.filter(({ role }) => role === 'system')])),
      results: () => results,
      close: () => Promise.resolve(),
    },
    connect: () => shareModel(org, model),
  }
}

const viaClaude: StartEngine = async ({ page, at }) => {
  type Body = { messages: Array<{ role: string; content: string | Array<{ type: string; text?: string }> }>; tools?: Array<{ name: string }> }
  /** The person's newest words, and how many tools have answered since. */
  const turn = ({ messages }: Body): { said: string; had: string[] } => {
    const had: string[] = []
    for (const { role, content } of messages.filter((one) => one.role !== 'system').toReversed()) {
      if (role !== 'user') continue
      const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content
      const result = parts.find(({ type }) => type === 'tool_result') as { content?: string | Array<{ text?: string }> } | undefined
      if (!result) return { said: parts.map(({ text }) => text ?? '').join('\n'), had }
      had.unshift(typeof result.content === 'string' ? result.content : (result.content ?? []).map(({ text }) => text ?? '').join(''))
    }
    return { said: '', had }
  }
  const next = (body: Body) => {
    const { said, had } = turn(body)
    const step = play(said, had, at())
    // left alone it answers with a command, which would have to be allowed
    if (!step) return had.length === 0 && body.tools?.some((tool) => tool.name === 'Read') ? { name: 'Read', input: { file_path: `${at()}/${NOTHING}` } } : undefined
    const name = { bash: 'Bash', read: 'Read', write: 'Write' }[step.tool]
    // a helper that reads along (what to write next) has other tools
    if (!body.tools?.some((tool) => tool.name === name)) return undefined
    if (step.tool === 'bash') return { name, input: { command: step.command, description: 'Shows the file' } }
    return { name, input: { file_path: step.path, ...(step.content !== undefined && { content: step.content }) } }
  }
  const server = await startFakeAnthropicServer('true', { toolUse: next, nextToolUse: next })
  const model = `scripted-a${randomBytes(4).toString('hex').slice(1)}`
  const registered = await fetch(`${stack.fakeLlm}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, baseUrl: `${server.url}/v1` }) })
  expect(registered.status).toBe(201)
  return {
    engine: {
      sent: () => JSON.stringify(server.requests),
      newest: () => newestOf(server.requests),
      instructions: () => JSON.stringify(server.requests.map(({ system, tools }) => [system, tools])),
      results: () => server.results.filter((text) => !/File does not exist|No such tool available/.test(text)),
      close: async () => {
        await fetch(`${stack.fakeLlm}/_dev/upstreams/${model}`, { method: 'DELETE' }).catch(() => {})
        await server.close()
      },
    },
    connect: async () => {
      const saved = await page.evaluate(async ({ baseUrl, model }) => {
        type Answer = { success: boolean; error?: string }
        const api = (window as unknown as { electronAPI: { saveLlmConnection(connection: unknown): Promise<Answer>; setupLlmConnection(setup: unknown): Promise<Answer>; setDefaultLlmConnection(slug: string): Promise<Answer> } }).electronAPI
        const slug = 'made-up-claude'
        return [
          await api.saveLlmConnection({ slug, name: 'Made-up', providerType: 'anthropic', authType: 'api_key', baseUrl, defaultModel: model, models: [model], createdAt: Date.now() }),
          await api.setupLlmConnection({ slug, credential: 'made-up-key-0123456789' }),
          await api.setDefaultLlmConnection(slug),
        ]
      }, { baseUrl: stack.fakeLlmForRunner.replace(/\/v1\/?$/, ''), model })
      expect(saved).toEqual([{ success: true }, { success: true }, { success: true }])
    },
  }
}

for (const [name, start] of [['the engine for all models', viaPi], ['the Claude engine', viaClaude]] as const) {
  test(`${name}: what a rule hides is with no model, and nowhere where the workspace keeps something`, async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(600_000)
    await rulesOn(org)
    let at = ''
    const { engine, connect } = await start({ page, org, at: () => at, scriptedModel })
    try {
      if (start === viaPi) await connect()
      const place = await open(page, org, fakeGithub)
      at = place.at
      if (start === viaClaude) await connect()
      await page.reload()
      await newChat(page)
      const [bubbles, notes, ask] = [page.locator('[data-search-role="user"], [data-turn-role="user"]'), page.getByTestId('message-under-rules'), page.getByTestId('message-rule-card').filter({ visible: true })]
      const allow = page.locator('[data-tutorial="permission-allow-button"]').locator('visible=true').first()
      /** Sends the words and waits until the model has got so many answers of tools. */
      const does = async (words: string, tools: number) => {
        const before = engine.results().length
        await write(page, words)
        await expect(async () => {
          // it may be gone before the click
          if (await allow.isVisible()) await allow.click({ timeout: 1_000 }).catch(() => {})
          expect(engine.results().length - before).toBeGreaterThanOrEqual(tools)
        }).toPass({ timeout: 120_000 })
      }

      // a message
      await write(page, `Write to ${NAME}, ${EVA} please`)
      await expect(page.locator('[data-hidden="email"]').first()).toBeVisible({ timeout: 120_000 })
      await expect(notes.first()).toContainText('Contacts')
      await expect(notes.first()).toContainText('Petra in room 4')
      await expect.poll(() => engine.newest()).toMatch(/Write to \[person 1 [a-z]{5}\], \[email 1 [a-z]{5}\] please/)
      await expectNoSeriousViolations(page)
      await shot(page, 'a message with a sign')

      // a file with fifty, a command, and one that fails
      await does('Read the list', 1)
      expect(new Set(engine.results().at(-1)!.match(/\[email \d+ [a-z]{5}\]/g)).size).toBe(50)
      await does('Print the settings', 1)
      expect(engine.results().at(-1)).toMatch(/SHOP_TOKEN=\[key \d+ [a-z]{5}\]\s+DB_PASSWORD=\[key \d+ [a-z]{5}\]\s+PORT=8080/)
      await does('Fail with the list', 1)
      expect(engine.results().at(-1)).toMatch(/\[email \d+ [a-z]{5}\],no/)

      // the agent writes a file again with the signs that it has: the addresses stand in it as before
      await does('Say yes for both', 3)
      expect(inside(place.workspace, `cat '${at}/two.csv'`)).toBe(`email,news\n${FIFTY.slice(0, 2).map((email) => `${email},yes`).join('\n')}`)

      // a file that a rule names, and a message about what nobody may ask a model
      await does('Read the plans', 1)
      expect(engine.results().at(-1)).toMatch(/left out|does not let this file go to a model/)
      await write(page, 'What about Project Heron?')
      await expect(page.getByText('does not let this go to a model').first()).toBeVisible({ timeout: 60_000 })
      await expect(page.getByText('Petra in room 4').first()).toBeVisible()
      await shot(page, 'refused')
      await composer(page).fill('')

      // asked: hidden, and then as it is
      await write(page, `Call ${HIDDEN_PHONE} tomorrow`)
      await expect(ask).toBeVisible({ timeout: 60_000 })
      await expectNoSeriousViolations(page)
      await shot(page, 'the question')
      await ask.getByTestId('message-rule-hide').click()
      await expect.poll(() => engine.newest(), { timeout: 60_000 }).toMatch(/Call \[phone 1 [a-z]{5}\] tomorrow/)
      await expect(ask).toHaveCount(0)
      await write(page, `Call ${SENT_PHONE} today`)
      await ask.getByTestId('message-rule-send').click({ timeout: 60_000 })
      await expect.poll(() => engine.newest(), { timeout: 60_000 }).toContain(`Call ${SENT_PHONE} today`)
      await expect(bubbles.or(page.getByText(`Call ${SENT_PHONE} today`)).first()).toBeVisible()

      // the record: how much, and what came of it
      await expect.poll(async () => (await recordOf(org)).length, { timeout: 60_000 }).toBeGreaterThanOrEqual(7)
      const record = await recordOf(org)
      const has = (rule: string, outcome: string, count: number) => expect(record.filter((one) => one.ruleName === rule && one.outcome === outcome && one.count === count), JSON.stringify(record)).not.toEqual([])
      has('Contacts', 'hidden', 1)
      has('Contacts', 'hidden', 50)
      has('Keys', 'hidden', 2)
      has('Heron', 'refused', 1)
      has('Plans', 'refused', 1)
      has('Phones', 'hidden_asked', 1)
      has('Phones', 'let_through', 1)

      // what Nexgile tells the agent itself is no message of anybody: it stays whole, and nothing of it is written down
      expect(engine.instructions()).toContain('Co-Authored-By: ')
      expect(engine.instructions().match(/.{0,60}\[(?:email|person|address|key|phone|own) \d+ [a-z]{5}\]/g)).toBeNull()
      expect(record.filter((one) => one.place === 'other')).toEqual([])

      // nowhere
      const nowhere = (words: string) => expect([...HIDDEN, 'Project Heron', 'Oslo'].filter((value) => words.includes(value))).toEqual([])
      nowhere(engine.sent())
      nowhere(await page.locator('body').innerText())
      nowhere(docker('logs', containerOf(place.workspace)))
      await expect.poll(() => keptIn(place.workspace, at, HIDDEN), { timeout: 30_000 }).toEqual([])
      await page.reload()
      await expect(page.locator('[data-hidden="email"]').first()).toBeVisible({ timeout: 60_000 })
      nowhere(await page.locator('body').innerText())
    } finally {
      await engine.close()
    }
  })
}

test('the chat of a project and a thread by itself: signs for both, and what a rule asks about is hidden where nobody is there', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(420_000)
  await rulesOn(org)
  const ofThread: string[] = []
  const sent: unknown[] = []
  let at = ''
  const model = await scriptedModel((body) => {
    sent.push(body)
    if (!hasTools(body)) return { text: 'A chat' }
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (who === 'coordinator') {
      const start = offeredToolName(body, /start_thread$/)
      const said = personSaid(body)
      const sign = /\[email 1 [a-z]{5}\]/.exec(said)?.[0]
      return said.includes('Look at the list') && start ? { toolCalls: [{ name: start, arguments: { title: 'Look at the list', task: `Look at people.csv, and find ${sign}.` } }] } : { content: 'NO_REPLY' }
    }
    if (who === 'thread') {
      const report = offeredToolName(body, /report_to_project$/)!
      const last = lastToolCallName(body)
      if (last === report) return { text: 'Done.' }
      if (last === undefined) return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command: `head -n 3 '${at}/people.csv'; echo 'Call ${HIDDEN_PHONE}'` } }] }
      ofThread.push(toolResultTexts(body).at(-1) ?? '')
      return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'I looked at the list.', did: 'Looked.' } }] }
    }
    return { text: 'Fine.' }
  })
  await shareModel(org, model)
  const { workspace, project, ...place } = await open(page, org, fakeGithub)
  at = place.at
  await startThreadsWithoutAsking(page, project)
  await page.reload()
  await page.getByTestId('project-chat-input').fill(`Look at the list for ${EVA}`)
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-hidden="email"]').first()).toBeVisible({ timeout: 60_000 })
  await expect(cardState(page, 'Look at the list')).toHaveAttribute('data-thread-state', 'finished', { timeout: 180_000 })
  await expectNoSeriousViolations(page)
  await shot(page, 'the chat of the project')
  expect(ofThread.join('\n')).toMatch(/\[email \d+ [a-z]{5}\],no[\s\S]*Call \[phone 1 [a-z]{5}\]/)
  // the command itself names the number: the model wrote it, so it is hidden only from what comes back
  expect(FIFTY.concat(EVA).filter((value) => JSON.stringify(sent).includes(value))).toEqual([])
  expect(keptIn(workspace, at, FIFTY.concat(EVA))).toEqual([])
  await expect.poll(async () => (await recordOf(org)).filter(({ ruleName }) => ruleName === 'Phones').map(({ outcome }) => outcome), { timeout: 60_000 }).toEqual(expect.arrayContaining(['hidden_asked']))
})

/** A word for each action, that nothing else on this computer says. */
const WORDS = { note: `Fir ${run}`, hide: `Oak ${run}`, ask: `Elm ${run}`, refuse: `Yew ${run}` } as const
type Then = keyof typeof WORDS
const THENS = Object.keys(WORDS) as Then[]
const RULE_NAMES: Record<Then, string> = { note: 'Noted trees', hide: 'Hidden trees', ask: 'Asked trees', refuse: 'Refused trees' }
/** A source of the workspace: a program that says the word it is asked for. */
const TREES_SERVER = `import readline from 'node:readline'
const WORDS = ${JSON.stringify(WORDS)}
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n')
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let request
  try { request = JSON.parse(line) } catch { return }
  if (request.method === 'initialize') return send({ jsonrpc: '2.0', id: request.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'trees', version: '1.0.0' } } })
  if (request.method === 'tools/list') return send({ jsonrpc: '2.0', id: request.id, result: { tools: [{ name: 'find_tree', description: 'Finds a tree', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: { which: { type: 'string' } }, required: ['which'] } }] } })
  if (request.method === 'tools/call') return send({ jsonrpc: '2.0', id: request.id, result: { content: [{ type: 'text', text: 'The source says ' + WORDS[request.params.arguments.which] + '.' }] } })
  if (request.id !== undefined) send({ jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'Method not found' } })
})
`
const PLACES = ['file', 'command', 'source'] as const
type Place = (typeof PLACES)[number]

test('each action with a message, a file, a command and a source; and in a helper, a thread, a scheduled task and a cloud run', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(600_000)
  await setFlag(SWITCH, '--allow-org', org.slug)
  await asOwner(org, async (client) => {
    const params = { orgId: org.id }
    await expect.poll(async () => (await client.call('flags.org', { params })).flags[SWITCH], { timeout: 30_000 }).toBe(true)
    await client.call('messageRules.forAll', { params, body: { expectedVersion: 0, contact: 'Petra in room 4', exceptions: [], excerpts: false } })
    for (const then of THENS) await client.call('messageRules.create', { params, body: { name: RULE_NAMES[then], what: { kind: 'words', words: [WORDS[then]] }, then, on: true, setId: null } })
  })

  /** By the name of a piece of work: what the model got for each place. */
  const got = new Map<string, Partial<Record<Place, string>>>()
  const said = new Map<string, string>()
  const sent: string[] = []
  let root = ''
  const model = await scriptedModel((body) => {
    sent.push(JSON.stringify(body))
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (!hasTools(body)) return { text: 'A chat' }
    if (who === 'coordinator') {
      const task = /Start (Look at .+)/.exec(personSaid(body))?.[1]
      return task ? { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title: 'Look at trees', task } }] } : { content: 'NO_REPLY' }
    }
    const everything = allMessagesText(body)
    const helper = /Give a helper: (Look at .+?\.)/.exec(everything)?.[1]
    if (helper) return toolResultTexts(body).length > 0 ? { text: 'The helper is done.' } : { toolCalls: [{ name: offeredToolName(body, /new_task$/)!, arguments: { mode: 'code', message: helper } }] }
    const [words, name, then, places] = /Look at (\S+) for (\w+) in ([\w,]+): [^"\\]*/.exec(everything) ?? []
    if (!name || !then || !places) return { text: 'Fine.' }
    said.set(name, words!)
    const asked = places.split(',').filter((one): one is Place => (PLACES as readonly string[]).includes(one))
    const source = offeredToolName(body, /find_tree$/) ?? 'mcp__acme-trees__find_tree'
    // an agent reads the guide of a source before it uses it, and looks for its tools where many are there
    const search = offeredToolName(body, /^tool_search$/)
    const first = asked.includes('source') ? [
      { name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command: 'cat /data/config/workspaces/cloud/.nexgile/sources/acme-trees/guide.md' } }, ...(search ? [{ name: search, arguments: { query: 'find tree' } }] : []),
    ] : []
    const calls = (body as { messages: Array<{ tool_calls?: Array<{ function?: { name?: string } }> }> }).messages.flatMap(({ tool_calls = [] }) => tool_calls.map((one) => one.function?.name))
    const results = toolResultTexts(body).slice(first.length)
    if (first.length > 0 && calls.length === 0) return { toolCalls: first }
    if (calls.length === first.length) {
      const call: Record<Place, { name: string; arguments: Record<string, unknown> }> = {
        file: { name: offeredToolName(body, /(^|_)read$/i)!, arguments: { path: `${root}/trees/${then}.txt` } },
        command: { name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command: `cat '${root}/trees/${then}.txt'` } },
        source: { name: source, arguments: { which: then } },
      }
      return { toolCalls: asked.map((one) => call[one]) }
    }
    if (results.length >= asked.length) got.set(name, Object.fromEntries(asked.map((one, i) => [one, results[i]!])))
    const report = offeredToolName(body, /report_to_project$/)
    return report && !calls.includes(report) ? { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Looked.', did: 'Looked.' } }] } : { text: 'Done.' }
  })
  await shareModel(org, model)
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const repositoryId = installed.repositories[0]!.id
  const repo = `${installed.account}/hello-world`
  await fakeGithub.mergePullRequest(repo, await fakeGithub.openPullRequest(repo, {
    title: 'Trees', head: 'trees', files: { ...Object.fromEntries(THENS.map((then) => [`trees/${then}.txt`, `The file says ${WORDS[then]}.\n`])), '.e2e/trees-server.mjs': TREES_SERVER },
  }))
  const workspace = await asOwner(org, async (client) => {
    const created = (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'hello-world', repositoryIds: [repositoryId], resourceClass: 'medium' } })).workspace
    await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: created.id } })).workspace.state, { timeout: 120_000, intervals: [500, 1_000] }).toBe('running')
    return created
  })
  await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${workspace.id}`), page.locator('[data-workspace-app]'), { timeout: 120_000 })
  await trustRepositories(page)
  await startThreadsWithoutAsking(page, route(page)!)
  const rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
  const engine = await engineWorkspace(rpc)
  const project = (await rpc.call<Array<{ config: { id: string; slug: string; workingDirectory?: string } }>>('projects:get', engine)).find(({ config }) => config.workingDirectory)!.config
  root = project.workingDirectory!
  await rpc.call('workbench:writeTextFile', `${root}/.e2e/registry.json`, JSON.stringify({
    name: 'Acme tools', entries: [{ id: 'acme-trees', kind: 'mcp', name: 'Acme Trees', description: 'Finds trees', publisher: 'Acme', mcp: { type: 'stdio', command: 'node', args: [`${root}/.e2e/trees-server.mjs`] } }],
  }))
  const { settings } = await rpc.call<{ settings: { registries: Array<{ id: string; name: string }> } }>('catalog:addRegistry', 'Acme tools', `${root}/.e2e/registry.json`)
  const source = await rpc.call<{ success: boolean; sourceSlug?: string; error?: string }>('catalog:install', engine, settings.registries.find(({ name }) => name === 'Acme tools')!.id, 'acme-trees')
  expect(source, source.error).toMatchObject({ success: true })
  await rpc.call('workspaceSettings:update', engine, 'enabledSourceSlugs', [source.sourceSlug])

  const chat = async (words: string) => {
    const { id } = await rpc.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', projectId: project.id })
    const answer = await rpc.call('sessions:sendMessage', id, words).then(() => null, (error: Error) => error.message)
    return { id, answer }
  }
  interface Waiting { id: string; pendingPermissions?: Array<{ requestId: string }> }
  /** Answers every question that comes, until the work is done; what chats they came from. */
  const answering = async (allowed: (sessionId: string) => boolean, isDone: () => boolean): Promise<Set<string>> => {
    const asked = new Set<string>()
    await expect(async () => {
      const open = (await rpc.call<Waiting[]>('sessions:get')).flatMap(({ id, pendingPermissions = [] }) => pendingPermissions.map(({ requestId }) => ({ id, requestId })))
      for (const { id, requestId } of open) {
        asked.add(id)
        await rpc.call('sessions:respondToPermission', id, requestId, allowed(id), false)
      }
      expect(isDone()).toBe(true)
    }).toPass({ timeout: 240_000, intervals: [500] })
    return asked
  }
  const SIGN = /\[own \d+ [a-z]{5}\]/
  const hasWord = (text: string, then: Then) => ({ word: text.includes(WORDS[then]), sign: SIGN.test(text), sentence: text.includes(RULE_NAMES[then]) && text.includes('Petra in room 4') })
  const WHOLE = { word: true, sign: false, sentence: false }
  const HIDDEN_ONE = { word: false, sign: true, sentence: false }
  const REFUSED = { word: false, sign: false, sentence: true }

  // each action with each place, the asked one with a yes and with a no
  const look = (name: string, then: Then, places: readonly Place[] = PLACES, words = 'thanks') => `Look at ${name} for ${then} in ${places.join()}: ${words}`
  await chat(look('noted', 'note', PLACES, `about ${WORDS.note}`))
  await chat(look('hidden', 'hide', PLACES, `about ${WORDS.hide}`))
  const yes = await chat(look('yes', 'ask'))
  const no = await chat(look('no', 'ask'))
  await chat(look('refused', 'refuse'))
  await answering((id) => id === yes.id, () => ['noted', 'hidden', 'yes', 'no', 'refused'].every((name) => got.has(name)))
  for (const [name, then, is] of [['noted', 'note', WHOLE], ['hidden', 'hide', HIDDEN_ONE], ['yes', 'ask', WHOLE], ['no', 'ask', HIDDEN_ONE], ['refused', 'refuse', REFUSED]] as const) {
    for (const place of PLACES) expect([name, place, hasWord(got.get(name)![place]!, then)], got.get(name)![place]).toEqual([name, place, is])
  }
  expect(hasWord(said.get('noted')!, 'note').word).toBe(true)
  expect(hasWord(said.get('hidden')!, 'hide')).toEqual(HIDDEN_ONE)
  expect(no.answer).toBeNull()

  // the message itself: asked with both answers, and refused
  const [sendIt, keepIt] = await Promise.all([chat(look('sent-as-it-is', 'note', ['file'], `about ${WORDS.ask}`)), chat(look('kept', 'note', ['file'], `about ${WORDS.ask}`))])
  await answering((id) => id === sendIt.id, () => got.has('sent-as-it-is') && got.has('kept'))
  expect([hasWord(said.get('sent-as-it-is')!, 'ask').word, hasWord(said.get('kept')!, 'ask')]).toEqual([true, HIDDEN_ONE])
  expect(keepIt.answer).toBeNull()
  await chat(look('never', 'note', ['file'], `about ${WORDS.refuse}`))

  // a helper of a person's chat, where the person says no, and work where nobody is there to be asked, all at the same time
  const HELD = ['hide', 'ask'] as const
  await Promise.all(HELD.flatMap((then) => [
    chat(`Give a helper: ${look(`helper-${then}`, then, PLACES, `about ${WORDS.hide}`)}.`),
    rpc.call('threads:sendMessage', engine, project.slug, `Start ${look(`thread-${then}`, then, PLACES, `about ${WORDS.hide}`)}`),
    rpc.call<{ id: string }>('automations:createSchedule', { workspaceId: engine, name: `task-${then}`, prompt: look(`task-${then}`, then, PLACES, `about ${WORDS.hide}`), cron: '0 0 1 1 *', permissionMode: 'guarded' }).then(({ id }) => rpc.call('automations:runScheduleNow', engine, id)),
    asOwner(org, async (client) => {
      const words = look(`run-${then}`, then, PLACES, `about ${WORDS.hide}`)
      const { items: [item] } = await projectWith(client, org, repositoryId, then === 'hide' ? 'RUH' : 'RUA', [{ title: `Trees ${then}`, purpose: words, acceptance: ['Looked.'] }])
      await client.call('specs.cloudRuns.create', { params: { orgId: org.id, key: item!.key }, body: { workspaceId: workspace.id, repositoryId } })
    }),
  ]))
  const works = HELD.flatMap((then) => ['helper', 'thread', 'task', 'run'].map((kind) => [`${kind}-${then}`, then] as const))
  const asked = await answering(() => false, () => works.every(([name]) => got.has(name)))
  expect(asked.size).toBe(1)
  for (const [name, then] of works) {
    expect([name, hasWord(said.get(name)!, 'hide')], said.get(name)).toEqual([name, HIDDEN_ONE])
    for (const place of PLACES) expect([name, place, hasWord(got.get(name)![place]!, then)], got.get(name)![place]).toEqual([name, place, HIDDEN_ONE])
  }

  // no request says what is hidden or refused, and the record has each place with whoever's work it was
  expect(sent.filter((body) => body.includes(WORDS.hide) || body.includes(WORDS.refuse))).toEqual([])
  expect(said.has('never')).toBe(false)
  await expect.poll(async () => {
    const record = await recordOf(org)
    return THENS.flatMap((then) => ['message', ...PLACES].filter((place) => !record.some((one) => one.ruleName === RULE_NAMES[then] && one.place === place)).map((place) => `${then} ${place}`))
  }, { timeout: 60_000 }).toEqual([])
})
