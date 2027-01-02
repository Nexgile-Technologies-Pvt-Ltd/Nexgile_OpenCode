/**
 * The Claude program has the key of the connection in its environment, and starts the commands of its Bash tool itself. With the program itself and our whole
 * agent: a command does not find the key, and what one finds all the same is hidden before the model and the chat have it (LST-3).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureConfigDir } from '../../config/storage.ts'
import type { BackendConfig } from '../backend/types.ts'
import { ClaudeAgent } from '../claude-agent.ts'
import { connectionSecretMask, keyVariablesOf } from '../claude-agent/connection-secrets.ts'
import { withModelsCommand, withoutConnectionKey } from '../claude-agent/turn-control.ts'
import { cleanupModeState, initializeModeState } from '../mode-manager.ts'
import { shellSecretsNamed } from '../secret-output.ts'
import { createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts'

ensureConfigDir()
const SESSION = 'claude-connection-key'
const KEY = 'sk-ant-api03-zq4Kx81mPwV7tL0cRn53zq4Kx81mPwV7' // gitleaks:allow: a made-up value, not a secret (OPS-05)
const TOKEN = 'hV3nQe92kLx7Rt5bYw8c' // gitleaks:allow: a made-up value, not a secret (OPS-05)
const PROVIDER_IS_HOST = process.env.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST
let root: string
let model: Server
let address: string
/** What the model was sent, the keys that came with it, and the commands that it asks for, one after the other. */
const asked: string[] = []
const keys = new Set<unknown>()
const commands: string[] = []

beforeAll(async () => {
  model = createServer((request, response) => {
    let body = ''
    request.on('data', (part) => { body += part }).on('end', () => {
      if (!request.url?.includes('/messages') || !body.includes(root)) return void response.writeHead(404).end('{}')
      asked.push(body)
      keys.add(request.headers['x-api-key'])
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const say = (type: string, more: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`)
      say('message_start', { message: { id: `message-${asked.length}`, type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 9, output_tokens: 1 } } })
      const command = body.includes('"name":"Bash"') ? commands.shift() : undefined
      say('content_block_start', { index: 0, content_block: command ? { type: 'tool_use', id: `call-${asked.length}`, name: 'Bash', input: {} } : { type: 'text', text: '' } })
      say('content_block_delta', { index: 0, delta: command ? { type: 'input_json_delta', partial_json: JSON.stringify({ command, description: 'Looks' }) } : { type: 'text_delta', text: 'Fine.' } })
      say('content_block_stop', { index: 0 })
      say('message_delta', { delta: { stop_reason: command ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } })
      say('message_stop', {})
      response.end()
    })
  })
  await new Promise<void>((done) => model.listen(0, '127.0.0.1', done))
  address = `http://127.0.0.1:${(model.address() as AddressInfo).port}`
})
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'connection-key-')))
  mkdirSync(join(root, 'home'))
  // Claude Code sets it for what runs inside of it, this test too
  delete process.env.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST
  initializeModeState(SESSION, 'allow-all')
  asked.length = commands.length = 0
  keys.clear()
})
afterEach(() => {
  cleanupModeState(SESSION)
  if (PROVIDER_IS_HOST !== undefined) process.env.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST = PROVIDER_IS_HOST
  rmSync(root, { recursive: true, force: true })
})
afterAll(() => { model.close() })

/** One message to the whole agent; everything that it tells the chat. */
async function runs(...wanted: string[]): Promise<Array<Record<string, unknown>>> {
  commands.push(...wanted)
  const agent = new ClaudeAgent(createMockBackendConfig({
    provider: 'anthropic', model: 'claude-haiku-5-5', workspace: createMockWorkspace({ rootPath: root }),
    session: createMockSession({ id: SESSION, workspaceRootPath: root, workingDirectory: root, sdkCwd: root } as never),
    envOverrides: shellSecretsNamed({ CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', NO_PROXY: '127.0.0.1', HOME: join(root, 'home'), NPM_TOKEN: TOKEN }),
    connectionEnv: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: address },
  } as Partial<BackendConfig>))
  agent.onPermissionRequest = ({ requestId }) => { queueMicrotask(() => agent.respondToPermission(requestId, true, false)) }
  const told: Array<Record<string, unknown>> = []
  try {
    for await (const event of agent.chat('Look')) told.push(event as unknown as Record<string, unknown>)
  } finally {
    agent.dispose()
  }
  return told
}

describe('the key of the connection', () => {
  it('signs the program in, and is in no command and in nothing that the model or the chat gets', async () => {
    const seen = join(root, 'seen.txt')
    const told = await runs(
      `printenv | sort | tee ${seen}; echo "signs: \${#ANTHROPIC_API_KEY} \${#NPM_TOKEN}"`,
      // Somebody who looks for it: a process may read the environment of the one that started it
      `cat /proc/$PPID/environ 2>/dev/null | tr '\\0' '\\n' | grep -a -i 'key\\|npm'; cd ${root} && pwd`,
    )
    expect([...keys]).toEqual([KEY])
    expect(commands).toEqual([])
    const printed = readFileSync(seen, 'utf8')
    expect(printed).not.toContain('ANTHROPIC_API_KEY')
    // What the person set for their own work is there
    expect(printed).toContain(`NPM_TOKEN=${TOKEN}`)
    const all = `${asked.join('\n')}\n${JSON.stringify(told)}`
    expect(all).toContain(`signs: 0 ${TOKEN.length}`)
    expect(all).toContain('NPM_TOKEN=[secret NPM_TOKEN]')
    for (const secret of [KEY, TOKEN]) expect(all.includes(secret)).toBe(false)
    // The command in the chat is the one that the model wrote
    expect(all).not.toContain('unset -v')
  }, 60_000)

  it('is taken from commands only where it is the connection’s', () => {
    expect(keyVariablesOf({ ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: 'http://127.0.0.1:1' })).toEqual(['ANTHROPIC_API_KEY'])
    expect(keyVariablesOf({ CLAUDE_CODE_OAUTH_TOKEN: KEY })).toEqual(['CLAUDE_CODE_OAUTH_TOKEN'])
    // Commands work with the account of a cloud; what they print of its key is hidden
    const bedrock = { CLAUDE_CODE_USE_BEDROCK: '1', AWS_SECRET_ACCESS_KEY: 'hV3nQe92kLx7Rt5bYw8chV3nQe92kLx7Rt5bYw8c', AWS_REGION: 'eu-central-1' } // gitleaks:allow: a made-up value, not a secret (OPS-05)
    expect(keyVariablesOf(bedrock)).toEqual([])
    expect(connectionSecretMask(bedrock)!(`a ${bedrock.AWS_SECRET_ACCESS_KEY} eu-central-1`)).toBe('a [secret AWS_SECRET_ACCESS_KEY] eu-central-1')
    expect(keyVariablesOf(null)).toEqual([])
    expect(connectionSecretMask(null)).toBeNull()
  })

  it('leaves everything else of a call as it was, and a hook hears the command of the model', async () => {
    const one = { connectionEnv: { ANTHROPIC_API_KEY: KEY } } as unknown as ClaudeAgent
    const before = (toolName: string, toolInput: object, inner: object = { continue: true }) =>
      withoutConnectionKey.call(one, async () => inner as never)({ hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: toolInput } as never, 'call', {} as never)
    const given = { command: 'ls', description: 'Lists' }
    expect(await before('Bash', given)).toMatchObject({ continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: 'unset -v ANTHROPIC_API_KEY; ls', description: 'Lists' } } })
    expect(await before('Monitor', given)).toMatchObject({ hookSpecificOutput: { updatedInput: { command: 'unset -v ANTHROPIC_API_KEY; ls' } } })
    // What another part made of it stays below
    expect(await before('Bash', given, { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'Words', updatedInput: { command: 'rtk ls' } } }))
      .toMatchObject({ hookSpecificOutput: { additionalContext: 'Words', updatedInput: { command: 'unset -v ANTHROPIC_API_KEY; rtk ls' } } })
    expect(await before('Read', { file_path: 'a' })).toEqual({ continue: true } as never)
    const refused = { continue: false, decision: 'block' as const, reason: 'No' }
    expect(await before('Bash', given, refused)).toEqual(refused as never)

    const heard: unknown[] = []
    const [hook] = withModelsCommand(SESSION, [async (input) => { heard.push((input as { tool_input: unknown }).tool_input); return { continue: true } }], () => ['ANTHROPIC_API_KEY'])
    for (const command of ['unset -v ANTHROPIC_API_KEY; ls', 'unset -v OTHER; ls']) await hook!({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command, timeout: 5 } } as never, 'call', {} as never)
    expect(heard).toEqual([{ command: 'ls', timeout: 5 }, { command: 'unset -v OTHER; ls', timeout: 5 }])
  })
})
