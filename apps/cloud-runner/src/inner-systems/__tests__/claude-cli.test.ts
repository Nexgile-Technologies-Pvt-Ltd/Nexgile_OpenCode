/**
 * MCH-12 (#2337): the Claude CLI makes the sandbox of its commands itself, so the systems reach them through a `bwrap` of ours that it finds first on
 * its PATH. That hangs on how the CLI does it (the name, the order of its options, the port of its proxy inside), so the real CLI is run here, with a
 * model that is made up: it has the CLI run commands, and answers "done". A new version of the CLI that does it another way fails here.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { RunnerSystems } from '@nexgile/platform-client/internal'
import { getDefaultOptions } from '@nexgile/shared/agent'
import { detectSandboxBackend, normalizeSandboxSettings, SandboxSystems, SessionSandbox } from '@nexgile/shared/sandbox'
import { TunnelFailed } from '@nexgile/tunnel'
import { dockerFiles, prepareFolder } from '../../containers/folder.ts'
import { InnerSystems } from '../index.ts'

const canRun = process.platform === 'linux' && (await detectSandboxBackend()).kind === 'bwrap' && ['socat', 'node'].every((p) => Bun.which(p) !== null)
if (!canRun) console.log('[inner-systems] no bubblewrap, socat or Node.js here: the Claude CLI is not tried')

const work = mkdtempSync(join(tmpdir(), 'nx-cli-'))
const folder = join(work, 'systems')
const docker = dockerFiles(join(work, 'docker'))
const before = process.env.NEXGILE_SANDBOX_SYSTEMS
const CLOSED = 'wiki.acme.internal is not open for this workspace. Ask Adam Admin.'
let list: RunnerSystems = { version: 'none', open: [], closed: [], authorities: [], openers: [] }
let echo: net.Server
let systems: InnerSystems
let sandbox: SessionSandbox

beforeAll(async () => {
  for (const name of ['code', 'home']) mkdirSync(join(work, name))
  process.env.NEXGILE_SANDBOX_SYSTEMS = folder
  echo = net.createServer((socket) => (socket.on('error', () => undefined), socket.pipe(socket)))
  await new Promise<void>((resolve) => echo.listen(0, '127.0.0.1', resolve))
  prepareFolder(docker)
  systems = new InnerSystems({
    folder,
    dockerPorts: docker.ports,
    runtime: Bun.which('node') ?? process.execPath,
    token: () => 'nrs_test',
    api: { baseUrl: 'http://platform.test', call: (async () => list) as never },
    personOf: () => null,
    open: async ({ host }) => {
      if (host !== 'queue.acme.internal') throw new TunnelFailed('not_open', CLOSED)
      return net.connect({ port: (echo.address() as net.AddressInfo).port, host: '127.0.0.1', allowHalfOpen: true })
    },
  })
  sandbox = new SessionSandbox({
    sessionId: 'chat-1',
    homeDir: join(work, 'home'),
    configDir: join(work, 'config'),
    loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: ['allowed.example'] }),
    systems: new SandboxSystems(folder, 'chat-1'),
  })
})
afterAll(async () => {
  if (before === undefined) delete process.env.NEXGILE_SANDBOX_SYSTEMS
  else process.env.NEXGILE_SANDBOX_SYSTEMS = before
  echo.close()
  await sandbox.dispose()
  await systems.stop()
  rmSync(work, { recursive: true, force: true })
})

/** One chat in which the model has these commands run, one after the other; `between` happens before each. */
async function chat(commands: string[], between: (i: number) => Promise<void>): Promise<string[]> {
  const results: string[] = []
  const model = Bun.serve({
    port: 0,
    async fetch(req) {
      if (!new URL(req.url).pathname.endsWith('/messages')) return Response.json({ input_tokens: 1 })
      const body = (await req.json()) as { model: string; tools?: { name: string }[]; messages: { content: string | { type: string; tool_use_id?: string; content?: unknown }[] }[] }
      // the CLI puts messages of its own behind an answer, and may ask about one more than once
      const result = body.messages.flatMap(({ content }) => (typeof content === 'string' ? [] : content.filter((c) => c.type === 'tool_result'))).at(-1)
      const next = result ? Number(result.tool_use_id!.slice(1)) + 1 : 0
      if (result) results[next - 1] = typeof result.content === 'string' ? result.content : JSON.stringify(result.content)
      const command = body.tools?.some((t) => t.name === 'Bash') ? commands[next] : undefined
      if (command) await between(next)
      const events: [string, object][] = [
        ['message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
        ['content_block_start', { index: 0, content_block: command ? { type: 'tool_use', id: `t${next}`, name: 'Bash', input: {} } : { type: 'text', text: '' } }],
        ['content_block_delta', { index: 0, delta: command ? { type: 'input_json_delta', partial_json: JSON.stringify({ command, description: 'try' }) } : { type: 'text_delta', text: 'done' } }],
        ['content_block_stop', { index: 0 }],
        ['message_delta', { delta: { stop_reason: command ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }],
        ['message_stop', {}],
      ]
      return new Response(events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  try {
    const { env: _env, pathToClaudeCodeExecutable, ...rest } = getDefaultOptions()
    const variables = Object.fromEntries(Object.entries(_env ?? {}).filter(([name]) => !/proxy|_CA_|CERT|^(?:ANTHROPIC|CLAUDE)|JAVA/i.test(name)))
    for await (const _ of query({
      prompt: 'go',
      options: {
        ...rest,
        ...(pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable } : {}),
        cwd: join(work, 'code'),
        permissionMode: 'default',
        canUseTool: async (_name, input) => ({ behavior: 'allow', updatedInput: input }),
        settingSources: [],
        maxTurns: commands.length + 1,
        env: { ...variables, HOME: join(work, 'home'), CLAUDE_CONFIG_DIR: join(work, 'home', '.claude'), ANTHROPIC_BASE_URL: `http://127.0.0.1:${model.port}`, ANTHROPIC_API_KEY: 'made-up', IS_SANDBOX: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
        sandbox: { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: false, network: { httpProxyPort: await sandbox.getEgressProxyPort(), allowLocalBinding: true, allowAllUnixSockets: true }, filesystem: { allowWrite: [work], denyRead: [docker.root], allowRead: [docker.shared] } },
      },
    })) {
      // what the model was told is what counts
    }
  } finally {
    await model.stop(true)
  }
  return results
}

test.if(canRun)('a system that is opened during a chat is there for its next command, and gone when it is closed', async () => {
  const command = 'grep -c queue.acme.internal /etc/hosts; (exec 3<>/dev/tcp/queue.acme.internal/5672 && echo hello >&3 && read -r got <&3 && echo "got $got") 2>/dev/null || echo none; curl -s http://wiki.acme.internal/; echo "port ${HTTPS_PROXY##*:}"'
  const open: RunnerSystems = { version: 'one', open: [{ hosts: ['queue.acme.internal'], port: 5672, kind: 'tcp' }], closed: [{ hosts: ['wiki.acme.internal'], port: 80, kind: 'http' }], authorities: [], openers: ['Adam Admin'] }
  const got = await chat([command, command, command], async (i) => {
    if (i > 0) list = i === 1 ? open : { ...open, version: 'none' }
    await systems.onHeartbeat(i === 1 ? 'one' : undefined)
  })
  const none = '0\nnone\nBlocked by the Nexgile sandbox network policy: this host is not on the allow-list.\nport 3128'
  // the sentence is the answer's body, and once more on the error output for programs that show no body
  expect(got.map((text) => text.trim())).toEqual([none, `1\ngot hello\n${CLOSED}\n${CLOSED}\nport 3127`, none])
}, 90_000)

// MCH-5: the socket of the workspace's Docker, and an open port of a container that began during the chat
test.if(canRun)('a container\'s port is reached as localhost while it is open, and Docker itself through its socket alone', async () => {
  const engine = Bun.serve({ unix: docker.socket, fetch: () => new Response('OK') })
  const own = net.createServer().listen(docker.api)
  const ports = net.createServer({ allowHalfOpen: true }, (socket) => {
    socket.on('error', () => undefined)
    socket.once('data', (line) => socket.end(line.toString() === 'PORT 18123\n' ? 'OK\nfrom the container\n' : 'ERR\n'))
  })
  try {
    const command = `(exec 3<>/dev/tcp/127.0.0.1/18123 && cat <&3) 2>/dev/null || echo closed; curl -s --unix-socket ${docker.socket} http://docker/_ping; echo; ls ${docker.root}; echo "port \${HTTPS_PROXY##*:} \${NEXGILE_SANDBOX_DOCKER_PORTS:-none}"`
    const got = await chat([command, command, command], async (i) => {
      if (i === 1) {
        await new Promise<void>((resolve) => ports.listen(docker.portsSocket, resolve))
        writeFileSync(join(docker.ports, '18123'), '')
      }
      if (i === 2) {
        rmSync(join(docker.ports, '18123'))
        rmSync(docker.portsSocket)
      }
    })
    const none = 'closed\nOK\nshared\nport 3128 none'
    expect(got.map((text) => text.trim())).toEqual([none, 'from the container\nOK\nshared\nport 3127 none', none])
  } finally {
    ports.close()
    own.close()
    await engine.stop(true)
  }
}, 90_000)
