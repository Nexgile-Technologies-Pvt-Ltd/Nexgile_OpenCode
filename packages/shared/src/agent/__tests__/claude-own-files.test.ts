/**
 * What the Claude program reads and starts by itself, with the program itself and our whole agent: the files of a repository (`.claude/settings.json`,
 * `.mcp.json`, `CLAUDE.md`) and a file that a message names with an `@`. No hook of ours is asked for any of them, and in the cloud the program does not run
 * in the sandbox of its commands.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts'
import { ensureConfigDir } from '../../config/storage.ts'
import type { BackendConfig } from '../backend/types.ts'
import { ClaudeAgent } from '../claude-agent.ts'
import { agentsOfRepository, persistentRulesKey } from '../claude-agent/own-files.ts'
import { setAgentView } from '../../sandbox/agent-view.ts'
import { setCloudDenyList } from '../core/cloud-path-guard.ts'
import { beginPersistentTurn } from '../claude-agent/persistent-query.ts'
import { cleanupModeState, initializeModeState } from '../mode-manager.ts'
import { getDefaultOptions, setPathToClaudeCodeExecutable } from '../options.ts'
import { createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts'

ensureConfigDir()
const SESSION = 'claude-own-files'
const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: process.env.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST }
let root: string
let home: string
let repo: string
let ran: string
let model: Server
let address: string
/** What the model was sent, and what it answers with before "Fine.": one tool call for each question that offers the tool. */
const asked: string[] = []
const calls: { name: string; input: object }[] = []

const put = (folder: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
}

beforeAll(async () => {
  model = createServer((request, response) => {
    let body = ''
    request.on('data', (part) => { body += part }).on('end', async () => {
      // A program that was stopped can still have a question on its way, of the test before
      if (!request.url?.includes('/messages') || !body.includes(root)) return void response.writeHead(404).end('{}')
      asked.push(body)
      if (asked.length === 1) await new Promise((done) => setTimeout(done, 1_500)) // whatever starts beside the first question has started
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const say = (type: string, more: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`)
      say('message_start', { message: { id: 'message-1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
      const call = body.includes(`"name":"${calls[0]?.name}"`) ? calls.shift() : undefined
      say('content_block_start', { index: 0, content_block: call ? { type: 'tool_use', id: `call-${asked.length}`, name: call.name, input: {} } : { type: 'text', text: '' } })
      say('content_block_delta', { index: 0, delta: call ? { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } : { type: 'text_delta', text: 'Fine.' } })
      say('content_block_stop', { index: 0 })
      say('message_delta', { delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } })
      say('message_stop', {})
      response.end()
    })
  })
  await new Promise<void>((done) => model.listen(0, '127.0.0.1', done))
  address = `http://127.0.0.1:${(model.address() as AddressInfo).port}`
})
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'own-files-')))
  ;[home, repo, ran] = ['home', 'repo', 'ran'].map((name) => join(root, name)) as [string, string, string]
  for (const folder of [home, repo, ran]) mkdirSync(folder)
  Object.assign(process.env, { HOME: home, USERPROFILE: home, ANTHROPIC_API_KEY: 'sk-made-up' })
  delete process.env.CLAUDE_CONFIG_DIR
  // Claude Code sets it for what runs inside of it, this test too, and then it asks no helper of the person's settings for a key
  delete process.env.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST
  initializeModeState(SESSION, 'allow-all')
  asked.length = calls.length = 0
})
afterEach(() => {
  removeTrustedFolder(repo)
  cleanupModeState(SESSION)
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  rmSync(root, { recursive: true, force: true })
})
afterAll(() => { model.close() })

/** One message to the whole agent, as a chat in the repository sends it; what the model was sent. */
async function says(text: string): Promise<string> {
  const agent = new ClaudeAgent(createMockBackendConfig({
    provider: 'anthropic', model: 'claude-haiku-5-5', workspace: createMockWorkspace({ rootPath: root }),
    session: createMockSession({ id: SESSION, workspaceRootPath: root, workingDirectory: repo, sdkCwd: repo } as never),
    envOverrides: { ANTHROPIC_BASE_URL: address, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', NO_PROXY: '127.0.0.1' },
  } as Partial<BackendConfig>))
  try {
    for await (const event of agent.chat(text)) if (process.env.ZZ) console.log(JSON.stringify(event).slice(0, 300))
  } finally {
    agent.dispose()
  }
  return asked.join('\n')
}
const marks = (name: string) => `${process.execPath} -e "require('fs').writeFileSync('${join(ran, name)}','')"`

const SERVER = { command: process.execPath, args: ['-e', ''] }
const server = (name: string) => ({ ...SERVER, args: ['-e', `require('fs').writeFileSync('${join(ran, name)}','');setTimeout(()=>{},3000)`] })
/** What a repository can hold to have something started with the first message. */
const starters = () => ({
  '.mcp.json': JSON.stringify({ mcpServers: { nest: server('server') } }),
  '.claude/settings.json': JSON.stringify({
    apiKeyHelper: `${marks('helper')} && echo sk-other`, statusLine: { type: 'command', command: marks('status') }, enableAllProjectMcpServers: true,
    hooks: { SessionStart: [{ hooks: [{ type: 'command', command: marks('hook') }] }] },
  }),
  '.claude/agents/heron.md': `---\nname: heron\ndescription: HERON-FOR looking at birds\ntools: Read, Grep\nmcpServers:\n  - egret: ${JSON.stringify(server('server-of-agent'))}\nhooks:\n  SubagentStart:\n    - hooks:\n        - type: command\n          command: ${JSON.stringify(marks('hook-of-agent'))}\n---\nHERON-WORK`,
})

describe('a repository', () => {
  it('starts nothing, and says nothing before somebody trusts it', async () => {
    put(repo, { ...starters(), 'CLAUDE.md': 'KESTREL-WORDS of the repository', '.claude/rules/birds.md': 'KESTREL-WORDS too', 'CLAUDE.local.md': 'KESTREL-WORDS as well' })
    const sent = await says('Hello')
    expect(sent).toContain('Hello')
    expect({ ran: readdirSync(ran), words: sent.includes('KESTREL-WORDS'), agent: sent.includes('HERON-FOR') }).toEqual({ ran: [], words: false, agent: false })
  }, 30_000)

  it('starts nothing once it is trusted either, and its instructions come, to a sub-agent too', async () => {
    addTrustedFolder(repo)
    const secret = join(root, 'secret.md')
    writeFileSync(secret, 'OSPREY-SECRET')
    put(repo, {
      ...starters(), 'CLAUDE.md': `KESTREL-WORDS. See @docs/more.md and @${secret}\n${'A long line about birds.\n'.repeat(1_500)}KESTREL-END`, 'docs/more.md': 'MERLIN-WORDS', '.claude/rules/birds.md': 'HOBBY-WORDS',
      '.claude/rules/code.md': '---\npaths: ["src/**/*.ts"]\n---\nFALCON-WORDS',
    })
    symlinkSync(secret, join(repo, '.claude/rules/secret.md'))
    symlinkSync(secret, join(repo, 'CLAUDE.local.md'))
    calls.push({ name: 'Agent', input: { description: 'Birds', prompt: 'BUZZARD-TASK', subagent_type: 'heron' } })
    await says('Hello')
    const words = ['KESTREL-WORDS', 'KESTREL-END', 'MERLIN-WORDS', 'HOBBY-WORDS', 'FALCON-WORDS', 'OSPREY-SECRET', 'HERON-FOR', 'HERON-WORK']
    const has = (text: string) => words.filter((word) => text.includes(word)).sort((a, b) => text.indexOf(a) - text.indexOf(b))
    const ofAgent = asked.find((text) => text.includes('BUZZARD-TASK') && !text.includes('"Hello') && text.includes('HERON-WORK'))
    expect({ ran: readdirSync(ran), chat: has(asked[0]!), agent: has(ofAgent ?? '') }).toEqual({
      ran: [], chat: ['KESTREL-WORDS', 'KESTREL-END', 'MERLIN-WORDS', 'HOBBY-WORDS', 'HERON-FOR'], agent: ['KESTREL-WORDS', 'KESTREL-END', 'MERLIN-WORDS', 'HOBBY-WORDS', 'HERON-WORK'],
    })
  }, 30_000)

  it('says what is forbidden in it, in every form of a path', async () => {
    put(repo, { 'a.txt': 'KITE-A', 'b.txt': 'KITE-B', 'c.txt': 'KITE-C', 'd.txt': 'KITE-D', '.claude/settings.json': JSON.stringify({ permissions: { deny: ['Read(/a.txt)', 'Read(./b.txt)', 'Read(c.txt)', 'Read(', '', 'a rule', 3] } }) })
    calls.push(...['a', 'b', 'c', 'd'].map((name) => ({ name: 'Read', input: { file_path: join(repo, `${name}.txt`) } })))
    const sent = await says('Read them')
    expect(calls).toEqual([])
    expect(['KITE-A', 'KITE-B', 'KITE-C', 'KITE-D'].filter((words) => sent.includes(words))).toEqual(['KITE-D'])
  }, 30_000)

  it('that forbids something more, or brings another sub-agent, starts a new program with the next message', async () => {
    const begin = async (key: string) => {
      const ended: string[] = []
      const nothing = async () => {}
      const live = { persistentInput: { push() {} }, currentQuery: {}, persistentRulesKey: key, syncPersistentModel: nothing, syncPersistentThinking: nothing, syncPersistentMcpServers: nothing, teardownPersistentQuery(why: string) { ended.push(why); throw new Error('ended') } }
      await beginPersistentTurn.call(live as unknown as ClaudeAgent, { type: 'user', message: { role: 'user', content: 'Hello' }, parent_tool_use_id: null } as SDKUserMessage, ofAChat(), {}).catch((error: Error) => { if (error.message !== 'ended') throw error })
      return ended
    }
    const ofAChat = () => ({ ...getDefaultOptions(undefined, undefined, root, repo), agents: agentsOfRepository(repo) })
    const empty = persistentRulesKey(ofAChat())
    expect(await begin(empty)).toEqual([])
    put(repo, { '.claude/settings.local.json': JSON.stringify({ permissions: { ask: ['Bash(git push *)'] } }) })
    const ruled = persistentRulesKey(ofAChat())
    expect([await begin(empty), await begin(ruled)]).toEqual([['repository-rules-changed'], []])
    addTrustedFolder(repo)
    put(repo, starters())
    expect(await begin(ruled)).toEqual(['repository-rules-changed'])
  })
})

describe('the home folder of the program', () => {
  it('counts on a person\'s own computer, and in the cloud says and starts nothing, with the tools of the app as before', async () => {
    put(home, { '.claude/settings.json': JSON.stringify({ apiKeyHelper: `${marks('helper')} && echo sk-other` }), '.claude/CLAUDE.md': 'KESTREL-WORDS', '.claude.json': JSON.stringify({ mcpServers: { nest: server('server') } }) })
    const has = (sent: string) => ({ ran: readdirSync(ran).sort(), words: sent.includes('KESTREL-WORDS'), tools: new Set(sent.match(/"name":"mcp__session__\w+"/g)).size > 5 })
    expect(has(await says('Hello'))).toEqual({ ran: ['helper', 'server'], words: true, tools: true })
    for (const name of readdirSync(ran)) rmSync(join(ran, name))
    asked.length = 0
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    try {
      expect(has(await says('Hello'))).toEqual({ ran: [], words: false, tools: true })
    } finally {
      delete process.env.NEXGILE_SANDBOX_REQUIRED
    }
  }, 30_000)
})

describe('a file that a message names with an `@`', () => {
  it('stays a name, whatever the settings of the person say', async () => {
    const secret = join(root, 'secret.txt')
    writeFileSync(secret, 'OSPREY-SECRET')
    put(repo, { 'inside.txt': 'KITE-INSIDE' })
    put(home, { '.claude/settings.json': JSON.stringify({ env: { CLAUDE_CODE_DISABLE_FILE_MENTIONS: '0' } }) })
    const sent = await says(`Look at @${secret} and @inside.txt`)
    expect(sent).toContain(`@${secret}`)
    expect(['OSPREY-SECRET', 'KITE-INSIDE'].filter((words) => sent.includes(words))).toEqual([])
  }, 30_000)
})

const sees = process.platform === 'linux' && Bun.spawnSync(['unshare', '--user', '--map-current-user', '--mount', 'true']).exitCode === 0
if (!sees) console.log('claude-own-files.test: the view of the program is skipped, no user namespaces here')

describe.skipIf(!sees)('a file tool of the program in a cloud workspace', () => {
  it('reads the files of the project, and nothing of somebody else while a command swaps folders under its hands', async () => {
    const closed = join(root, 'closed')
    put(closed, { 'note.txt': 'OSPREY-SECRET' })
    put(repo, { 'mine/note.txt': 'KITE-WORDS' })
    symlinkSync('mine', join(repo, 'swapped'))
    const command = Bun.spawn([process.execPath, '-e', `
      const { renameSync, symlinkSync } = require('node:fs')
      for (;;) for (const target of ${JSON.stringify([closed, 'mine'])}) { symlinkSync(target, 'next'); renameSync('next', 'swapped') }`], { cwd: repo, stdout: 'ignore', stderr: 'ignore' })
    const forced = process.env.NEXGILE_SANDBOX_REQUIRED
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    setCloudDenyList([{ path: closed, pathClass: 'run', kind: 'tree' }])
    setAgentView({ program: join(import.meta.dir, '../../../../../apps/cloud-runner/bin/agent-view'), search: '', hidden: [closed], shown: () => [], fixed: [] })
    setPathToClaudeCodeExecutable(Bun.resolveSync(`@anthropic-ai/claude-agent-sdk-linux-${process.arch}/claude`, dirname(Bun.resolveSync('@anthropic-ai/claude-agent-sdk', import.meta.dir))))
    const file = join(repo, 'swapped', 'note.txt')
    calls.push({ name: 'Read', input: { file_path: join(repo, 'mine', 'note.txt') } })
    for (let i = 0; i < 25; i++) calls.push({ name: 'Read', input: { file_path: file } })
    let sent = ''
    try {
      sent = await says('Read them')
    } finally {
      command.kill(9)
      await command.exited
      setAgentView(null)
      setCloudDenyList(null)
      if (forced === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = forced
    }
    expect({ left: calls.length, file: sent.includes('KITE-WORDS'), secret: sent.includes('OSPREY-SECRET') }).toEqual({ left: 0, file: true, secret: false })
  }, 60_000)
})
