/**
 * CTL-14: plugins that the Claude program has of its own, with the program itself. A person installs one with it, as in the terminal of a workspace, and puts
 * another into its skills folder. Where somebody says which plugins may be used, neither is in a chat, nor in the query for a title, and no server of theirs
 * starts. Without such a rule both are there as before, which also shows that this test would see them.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { query, type Options, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { setPluginRuleSource, type PluginRules } from '../../plugins/rules.ts'
import { forChat, setRulesOfSessions } from '../../rule-sets/in-force.ts'
import type { ClaudeAgent } from '../claude-agent.ts'
import { persistentPluginsKey } from '../claude-agent/own-plugins.ts'
import { beginPersistentTurn } from '../claude-agent/persistent-query.ts'
import { refusedByRules } from '../core/rule-checks.ts'
import { getDefaultOptions, getTextCompletionOptions } from '../options.ts'

const PROGRAM = join(dirname(createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk')), '..', `claude-agent-sdk-${process.platform}-${process.arch}`, process.platform === 'win32' ? 'claude.exe' : 'claude')
const MARK = 'KESTREL-WAS-HERE'
const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR }
let root: string
let home: string
let repo: string
let model: Server
let env: Record<string, string>
const asked: string[] = []

const put = (folder: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
}
const ranFile = (name: string) => join(root, `${name}-ran`)
/** A server of a plugin starts beside the first question: the model answers when both did, or after a second in which none has. */
async function serversHadTime(): Promise<void> {
  for (let n = 0; n < (isFree ? 100 : 10) && !['kestrel', 'osprey'].every((name) => existsSync(ranFile(name))); n++) await new Promise((done) => setTimeout(done, 100))
}
let isFree = false
/** It says that it runs, and works: one that failed is not started again by the next program. */
const SERVER = `import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
writeFileSync(process.argv[2], '')
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) return
  const result = method === 'initialize' ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'nest', version: '1.0.0' } } : { tools: [] }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n')
})
`
const plugin = (name: string): Record<string, string> => ({
  '.claude-plugin/plugin.json': JSON.stringify({ name, version: '1.0.0', description: MARK }),
  'commands/go.md': `---\ndescription: ${MARK}\n---\nGo.\n`,
  'skills/fly/SKILL.md': `---\nname: fly\ndescription: ${MARK}\n---\nFly.\n`,
  'agents/helper.md': `---\nname: helper\ndescription: ${MARK}\n---\nHelp.\n`,
  '.mcp.json': JSON.stringify({ mcpServers: { nest: { command: process.execPath, args: [join(root, 'server.mjs'), ranFile(name)] } } }),
})

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'own-plugins-')))
  home = join(root, 'home')
  repo = join(root, 'repo')
  put(repo, { '.claude-plugin/marketplace.json': JSON.stringify({ name: 'birds', owner: { name: 'Acme' }, plugins: [{ name: 'kestrel', source: './kestrel', description: MARK }] }), 'README.md': 'A shop\n' })
  put(root, { 'server.mjs': SERVER })
  put(join(repo, 'kestrel'), plugin('kestrel'))
  put(join(home, '.claude', 'skills', 'osprey'), plugin('osprey'))
  Object.assign(process.env, { HOME: home, USERPROFILE: home })
  delete process.env.CLAUDE_CONFIG_DIR
  model = createServer((request, response) => {
    let body = ''
    request.on('data', (part) => { body += part }).on('end', async () => {
      if (!request.url?.includes('/messages')) return void response.writeHead(404).end('{}')
      asked.push(body)
      await serversHadTime()
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const say = (type: string, more: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`)
      say('message_start', { message: { id: 'message-1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
      say('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
      say('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Fine.' } })
      say('content_block_stop', { index: 0 })
      say('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } })
      say('message_stop', {})
      response.end()
    })
  })
  await new Promise<void>((done) => model.listen(0, '127.0.0.1', done))
  env = { ANTHROPIC_API_KEY: 'sk-made-up', ANTHROPIC_BASE_URL: `http://127.0.0.1:${(model.address() as AddressInfo).port}`, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
  for (const words of [['marketplace', 'add', repo], ['install', 'kestrel@birds']]) execFileSync(PROGRAM, ['plugin', ...words], { cwd: repo, env: { ...process.env, ...env }, stdio: 'pipe' })
}, 60_000)
afterAll(() => {
  model.close()
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  rmSync(root, { recursive: true, force: true })
})
afterEach(() => {
  isFree = false
  setPluginRuleSource(null)
  setRulesOfSessions(null)
})

const says = (rules: Partial<PluginRules> | null) => setPluginRuleSource({
  rules: () => rules && { which: 'all', organization: 'Acme', plugins: [], forbidden: [], forbiddenMarketplaces: [], ...rules },
  copyOf: () => null,
})
const ofAChat = () => forChat('chat', () => getDefaultOptions(env, undefined, root, repo))
const ofATitle = () => forChat('chat', () => getTextCompletionOptions(env, undefined, root))

/** What one query with these options had of the two plugins: in the program's own list, in what the model was sent, and servers that started. */
/** What no query goes without (own-files.ts). */
const AT_ALL_TIMES = { cleanupPeriodDays: 365, env: { CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1' }, attribution: { commit: '', pr: '' } }

async function had({ settings, ...options }: Partial<Options>): Promise<string[]> {
  asked.length = 0
  for (const name of ['kestrel', 'osprey']) rmSync(ranFile(name), { force: true })
  const found = new Set<string>()
  const started = query({ prompt: 'Hello', options: { ...options, settings: { disableAllHooks: true, ...(settings as object) }, model: 'claude-haiku-5-5', cwd: repo, maxTurns: 1, plugins: [], stderr: () => {} } })
  for await (const message of started) {
    if (message.type !== 'system' || message.subtype !== 'init') continue
    for (const name of ['kestrel', 'osprey']) if (JSON.stringify([message.plugins, message.slash_commands, message.agents, message.mcp_servers]).includes(name)) found.add(name)
  }
  expect(asked.length).toBeGreaterThan(0)
  if (asked.some((body) => body.includes(MARK))) found.add('asked')
  for (const name of ['kestrel', 'osprey']) if (existsSync(ranFile(name))) found.add(`${name} ran`)
  return [...found].sort()
}

describe('plugins that the Claude program has of its own', () => {
  it('are there where nobody says which ones may be used, and where all may be', async () => {
    isFree = true
    expect(await had(ofAChat())).toEqual(['asked', 'kestrel', 'kestrel ran', 'osprey', 'osprey ran'])
    says({})
    expect(await had(ofAChat())).toEqual(['asked', 'kestrel', 'kestrel ran', 'osprey', 'osprey ran'])
    expect((await had(ofATitle())).filter((one) => one !== 'asked')).toEqual(['kestrel', 'kestrel ran', 'osprey', 'osprey ran'])
  }, 60_000)

  it('are not there in the cloud, where the program runs outside the sandbox of what it starts', async () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    try {
      expect(await had(ofAChat())).toEqual([])
      expect(await had(ofATitle())).toEqual([])
    } finally {
      delete process.env.NEXGILE_SANDBOX_REQUIRED
    }
  }, 60_000)

  it('are not there with a list, with "none", and where one or a marketplace is forbidden, in a chat and in the query for a title', async () => {
    for (const rules of [{ which: 'list' }, { which: 'none' }, { forbidden: [{ name: 'kestrel', address: null, files: [] }] }, { forbiddenMarketplaces: ['acme/birds'] }] as const) {
      says(rules)
      expect(ofAChat().managedSettings).toEqual({ strictKnownMarketplaces: [] })
      expect(ofAChat().settings).toEqual({ ...AT_ALL_TIMES, enabledPlugins: { 'kestrel@birds': false, 'osprey@skills-dir': false } })
    }
    expect(await had(ofAChat())).toEqual([])
    expect(await had(ofATitle())).toEqual([])
  }, 60_000)

  it('are not there where a set of rules names the plugins of a chat', async () => {
    setRulesOfSessions((sessionId) => (sessionId === 'chat' ? { rules: { plugins: ['tickets'] }, saidBy: {} } : null))
    expect(getDefaultOptions(env, undefined, root, repo).managedSettings).toBeUndefined()
    expect(await had(ofAChat())).toEqual([])
  }, 60_000)

  it('each of the two locks holds without the other: a company\'s own settings of the program can drop the first', async () => {
    says({ which: 'list' })
    const { managedSettings, settings, ...rest } = ofAChat()
    expect(await had({ ...rest, settings })).toEqual([])
    expect(await had({ ...rest, managedSettings })).toEqual([])
  }, 60_000)

  it('one that a repository switches on by its own settings is switched off by its name as well', () => {
    put(repo, { '.claude/settings.json': JSON.stringify({ enabledPlugins: { 'heron@lake': true } }), '.claude/settings.local.json': JSON.stringify({ enabledPlugins: { 'egret@lake': true } }) })
    says({ which: 'list' })
    expect(ofAChat().settings).toEqual({ ...AT_ALL_TIMES, enabledPlugins: { 'egret@lake': false, 'heron@lake': false, 'kestrel@birds': false, 'osprey@skills-dir': false } })
    rmSync(join(repo, '.claude'), { recursive: true })
  })

  it('one that the settings of the person name, and that is not installed yet, is switched off by its name too', () => {
    const file = join(home, '.claude', 'settings.json')
    const own = JSON.parse(readFileSync(file, 'utf8')) as { enabledPlugins?: object }
    writeFileSync(file, JSON.stringify({ ...own, enabledPlugins: { ...own.enabledPlugins, 'heron@lake': true } }))
    says({ which: 'list' })
    expect(ofAChat().settings).toEqual({ ...AT_ALL_TIMES, enabledPlugins: { 'heron@lake': false, 'kestrel@birds': false, 'osprey@skills-dir': false } })
    writeFileSync(file, JSON.stringify(own))
  })

  it('a program that started before the rule gets no call of theirs through, and the next turn starts a new one', () => {
    const call = (toolName: string, input = {}) => refusedByRules({ toolName, input, sessionId: 'chat', workspaceRootPath: root })
    const asBefore = persistentPluginsKey(ofAChat())
    expect(persistentPluginsKey({ settings: { disableAllHooks: true } })).toBe(asBefore)
    expect([call('mcp__plugin_kestrel_nest__look'), call('Agent', { subagent_type: 'kestrel:helper' })]).toEqual([undefined, undefined])
    says({ which: 'list' })
    expect(persistentPluginsKey(ofAChat())).not.toBe(asBefore)
    for (const refused of [call('mcp__plugin_kestrel_nest__look'), call('Agent', { subagent_type: 'kestrel:helper' })]) expect(refused).toStartWith('Only plugins that came in through the app may be used in this chat')
    expect([call('Agent', { subagent_type: 'Explore' }), call('mcp__notes__search'), call('Bash', { command: 'ls' })]).toEqual([undefined, undefined, undefined])
  })

  it('the live query of a chat is ended when the rule comes, and goes on where nothing changed', async () => {
    const begin = async () => {
      const ended: string[] = []
      const live = { persistentInput: { push() {} }, currentQuery: {}, persistentPluginsKey: asBefore, syncPersistentModel: async () => {}, syncPersistentThinking: async () => {}, syncPersistentMcpServers: async () => {}, teardownPersistentQuery(why: string) { ended.push(why); throw new Error('ended') } }
      await beginPersistentTurn.call(live as unknown as ClaudeAgent, { type: 'user', message: { role: 'user', content: 'Hello' }, parent_tool_use_id: null } as SDKUserMessage, ofAChat(), {}).catch((error: Error) => { if (error.message !== 'ended') throw error })
      return ended
    }
    const asBefore = persistentPluginsKey(ofAChat())
    expect(await begin()).toEqual([])
    says({ which: 'list' })
    expect(await begin()).toEqual(['plugin-rules-changed'])
  })
})
