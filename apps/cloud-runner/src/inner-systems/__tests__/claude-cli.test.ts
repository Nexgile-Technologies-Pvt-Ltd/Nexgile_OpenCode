/**
 * MCH-12 (#2337): the Claude CLI makes the sandbox of its commands itself, so the systems reach them through a `bwrap` of ours that it finds first on
 * its PATH. That hangs on how the CLI does it (the name, the order of its options, the port of its proxy inside), so the real CLI is run here, with a
 * model that is made up: it has the CLI run commands, and answers "done". A new version of the CLI that does it another way fails here.
 *
 * It starts as in a workspace, through `agent-view`: a folder that the CLI does not see itself, it cannot hand to its commands either.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { RunnerSystems } from '@nexgile/platform-client/internal'
import { getDefaultOptions } from '@nexgile/shared/agent'
import { detectSandboxBackend, normalizeSandboxSettings, SandboxSystems, SessionSandbox } from '@nexgile/shared/sandbox'
import { setAgentView, throughAgentView } from '@nexgile/shared/sandbox/agent-view'
import { ownChatPorts, SANDBOX_CHAT_PORTS_ENV } from '@nexgile/shared/sandbox/chat-ports'
import { SANDBOX_TEMP_ENV } from '@nexgile/shared/sandbox/settings'
import { TunnelFailed } from '@nexgile/tunnel'
import { agentView } from '../../agent-view.ts'
import { dockerFiles, prepareFolder } from '../../containers/folder.ts'
import { InnerSystems } from '../index.ts'

const canRun = process.platform === 'linux' && (await detectSandboxBackend()).kind === 'bwrap' && ['socat', 'node'].every((p) => Bun.which(p) !== null)
if (!canRun) console.log('[inner-systems] no bubblewrap, socat or Node.js here: the Claude CLI is not tried')

// Without the rights that the view takes away the CLI makes no sandbox for root. A runner never is root
const isRoot = process.getuid?.() === 0
const work = mkdtempSync(join(tmpdir(), 'nx-cli-'))
const folder = join(work, 'systems')
const docker = dockerFiles(join(work, 'docker'))
const chatsPorts = join(work, 'chats-ports')
const before = process.env.NEXGILE_SANDBOX_SYSTEMS
const CLOSED = 'wiki.acme.internal is not open for this workspace. Ask Adam Admin.'
let list: RunnerSystems = { version: 'none', open: [], closed: [], authorities: [], openers: [] }
let echo: net.Server
let systems: InnerSystems
let sandbox: SessionSandbox

beforeAll(async () => {
  for (const name of ['code', 'home', 'data', 'chats-ports']) mkdirSync(join(work, name))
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
  setAgentView(agentView({
    dataDir: join(work, 'data'), configDir: join(work, 'data', 'config'), homeDir: join(work, 'home'), workspaceRoot: join(work, 'code'),
    systemsFolder: folder, dockerFolder: docker.shared, chatsPortsFolder: chatsPorts,
  }))
})
afterAll(async () => {
  setAgentView(null)
  if (before === undefined) delete process.env.NEXGILE_SANDBOX_SYSTEMS
  else process.env.NEXGILE_SANDBOX_SYSTEMS = before
  echo.close()
  await sandbox.dispose()
  await systems.stop()
  rmSync(work, { recursive: true, force: true })
})

/** Without a runner that names one: the program of the SDK, where the SDK itself finds it. */
const claudeProgram = (): string => createRequire(createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk')).resolve(`@anthropic-ai/claude-agent-sdk-linux-${process.arch}/claude`)

/** One chat in which the model has these commands run, one after the other; `between` happens before each. */
async function chat(commands: string[], between: (i: number) => Promise<void>, more: Record<string, string> = {}): Promise<string[]> {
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
    const { env: _env, pathToClaudeCodeExecutable = claudeProgram(), ...rest } = getDefaultOptions()
    const variables = Object.fromEntries(Object.entries(_env ?? {}).filter(([name]) => !/proxy|_CA_|CERT|^(?:ANTHROPIC|CLAUDE)|JAVA/i.test(name)))
    const seen = isRoot ? { program: pathToClaudeCodeExecutable, env: {} } : throughAgentView(pathToClaudeCodeExecutable, 'chat-1')!
    for await (const _ of query({
      prompt: 'go',
      options: {
        ...rest,
        pathToClaudeCodeExecutable: seen.program,
        cwd: join(work, 'code'),
        permissionMode: 'default',
        canUseTool: async (_name, input) => ({ behavior: 'allow', updatedInput: input }),
        settingSources: [],
        maxTurns: commands.length + 1,
        env: { ...variables, ...seen.env, ...more, HOME: join(work, 'home'), CLAUDE_CONFIG_DIR: join(work, 'home', '.claude'), ANTHROPIC_BASE_URL: `http://127.0.0.1:${model.port}`, ANTHROPIC_API_KEY: 'made-up', IS_SANDBOX: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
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

// The same for a server that the chat started with `dev_server`: its port is in a folder of this chat alone
test.if(canRun)('a server of the chat is reached as localhost from the moment it runs, and gone when it is stopped', async () => {
  const own = ownChatPorts({ chat: 'chat-1' }, chatsPorts)!
  const ports = net.createServer({ allowHalfOpen: true }, (socket) => {
    socket.on('error', () => undefined)
    socket.once('data', (line) => socket.end(line.toString() === 'PORT 4000\n' ? 'OK\nfrom the api\n' : 'ERR\n'))
  })
  const open = async () => {
    await new Promise<void>((resolve) => ports.listen(join(own, 'ports.sock'), resolve))
    writeFileSync(join(own, '4000'), '')
  }
  const ask = '(exec 3<>/dev/tcp/127.0.0.1/4000 && cat <&3) 2>/dev/null'
  const command = `${ask} || echo closed; echo "port \${HTTPS_PROXY##*:} \${NEXGILE_SANDBOX_CHAT_PORTS:-none}"`
  // The second command runs before the server does, as tests do that run again on each change
  const waits = `echo waits; for i in $(seq 100); do ${ask} && break; sleep 0.1; done`
  const got = await chat([command, waits, command, command], async (i) => {
    if (i === 1) setTimeout(() => void open(), 1_500)
    if (i === 3) {
      rmSync(join(own, '4000'))
      rmSync(join(own, 'ports.sock'))
    }
  }, { [SANDBOX_CHAT_PORTS_ENV]: own })
  ports.close()
  const line = 'port 3127 none'
  expect(got.map((text) => text.trim())).toEqual([`closed\n${line}`, 'waits\nfrom the api', `from the api\n${line}`, `closed\n${line}`])
}, 90_000)

// A thread ends with `git add -A`: what the CLI lays over the files of a project made Git refuse it, and a branch that brings one of them could not be merged
test.if(canRun)('a command finds the project as it is, and changes each file of it', async () => {
  const code = join(work, 'code')
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Mia', '-c', 'user.email=mia@acme.test', ...args], { cwd: code, encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  mkdirSync(join(code, '.claude', 'skills', 'ship'), { recursive: true })
  writeFileSync(join(code, '.claude', 'skills', 'ship', 'SKILL.md'), 'one')
  git('add', '-A')
  git('commit', '-qm', 'One')
  git('checkout', '-qb', 'more')
  for (const [name, text] of [['.mcp.json', '{}'], ['.gitmodules', ''], ['.claude/settings.json', '{}'], ['.claude/skills/ship/SKILL.md', 'two']]) writeFileSync(join(code, name!), text!)
  git('add', '-A')
  git('commit', '-qm', 'Two')
  git('checkout', '-q', 'main')
  const as = 'git -c user.name=Mia -c user.email=mia@acme.test'
  const got = await chat([
    'ls -A; git status --short; echo "looked"',
    `echo new > total.ts && mkdir -p .vscode && echo '{}' > .vscode/settings.json && git add -A && ${as} commit -qm Three && git show --stat --format= HEAD | wc -l`,
    `${as} merge -q --no-edit more && cat .claude/skills/ship/SKILL.md; git status --short; echo " merged"`,
    // `git push -u`, a second remote, a second checkout and the installer of a hook write into `.git`
    `git init -q --bare ../host.git && git remote add host ../host.git && git push -q -u host main 2>&1 | head -3; git config branch.main.remote; git worktree add -q ../second more && ls .git/worktrees; echo '#!/bin/sh' > .git/hooks/pre-commit && ls .git/hooks/pre-commit`,
    'for f in "$HOME/.claude/settings.json" "$HOME/.gitconfig"; do (echo x > $f) 2>/dev/null && echo "open $f" || echo closed; done',
  ], async () => undefined)
  expect(got.map((text) => text.trim())).toEqual(['.claude\n.git\nlooked', '3', 'two merged', 'host\nsecond\n.git/hooks/pre-commit', 'closed\nclosed'])
}, 90_000)

// The engine told the agent of its TMPDIR; the scripts of a project, a database and a screen without a picture name `/tmp` themselves
test.if(canRun)('the commands of a chat have a /tmp of their own, which stays from one to the next', async () => {
  const own = join(work, 'of-chat')
  mkdirSync(own)
  const name = `nx-own-${process.pid}`
  const got = await chat([
    `echo one > /tmp/${name} && cat /tmp/${name}; ls -d /tmp/.nexgile-* | wc -l; (echo x > /tmp/.nexgile-claude/x) 2>/dev/null && echo open || echo closed`,
    `cat /tmp/${name}; node -e 'require("net").createServer().listen("/tmp/${name}.sock", function () { console.log("heard"); this.close() })'`,
  ], async () => undefined, { [SANDBOX_TEMP_ENV]: own })
  const folders = readdirSync('/tmp').filter((entry) => entry.startsWith('.nexgile-') && !entry.startsWith('.nexgile-work')).length
  expect(got.map((text) => text.trim())).toEqual([`one\n${folders}\nclosed`, 'one\nheard'])
  expect(existsSync(`/tmp/${name}`)).toBe(false)
  expect(readFileSync(join(own, name), 'utf8')).toBe('one\n')
}, 90_000)
