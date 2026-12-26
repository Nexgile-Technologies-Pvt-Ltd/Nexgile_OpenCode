/**
 * RUN-23 (#584): the sign-in a Pi subprocess starts with. In the cloud (a key broker is set), a GitHub Copilot sign-in
 * reaches Pi's Copilot client as a stand-in Copilot token that names the grant's API host with the grant's token after
 * it, never running out and with no GitHub token; the subprocess's environment names that host for the key proxy. A
 * grant the stand-in cannot name, or any other sign-in, is refused before anything starts, and the grant revoked. On
 * the desktop the sign-in goes to the subprocess as it is.
 *
 * The subprocess is a shell script standing in for the runtime: it writes its environment and what it is sent (the
 * init message, as JSON lines) to files.
 */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PiAgent } from '../pi-agent.ts'
import type { BackendConfig } from '../backend/types.ts'
import { KeyBrokerRefusal, keyProxyUrlFor, setAgentKeyBroker, type AgentKeyBroker, type AgentKeyGrantRequest } from '../key-broker.ts'

const dir = mkdtempSync(join(tmpdir(), 'run23-signin-grant-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
afterEach(() => setAgentKeyBroker(null))

const PROXY = `http://127.0.0.1:41234/k/${'b2'.repeat(16)}`
const TOKEN = `nxkp_${'G'.repeat(43)}`
const GITHUB_TOKEN = `ghu_${'h'.repeat(36)}`
const COPILOT_TOKEN = `tid=${'q'.repeat(32)};exp=2000000000;sku=monthly_subscriber_quota;proxy-ep=proxy.individual.githubcopilot.com;st=dotcom;chat=1;8kp=1:${'z'.repeat(64)}`

let runs = 0

/** A stand-in for the runtime that records its environment and its input. */
function fakeRuntime(): { script: string; env: string; input: string } {
  const run = join(dir, `run-${++runs}`)
  const script = `${run}.sh`
  writeFileSync(script, `#!/bin/sh\nenv > '${run}.env'\nexec cat > '${run}.input'\n`)
  chmodSync(script, 0o755)
  return { script, env: `${run}.env`, input: `${run}.input` }
}

function config(piAuthProvider: string, runtimePath: string): BackendConfig {
  return {
    provider: 'pi',
    connectionSlug: 'run23-signin',
    authType: 'oauth',
    runtime: { piAuthProvider, paths: { piServer: join(dir, 'pi-server.js'), node: runtimePath, interceptor: join(dir, 'interceptor.cjs') } },
    workspace: { id: 'ws-test', name: 'Test Workspace', rootPath: dir } as any,
    session: { id: `session-run23-${runs}`, workspaceRootPath: dir, createdAt: Date.now(), lastUsedAt: Date.now() } as any,
    isHeadless: true,
  } as BackendConfig
}

function agentWith(provider: string, runtimePath: string): PiAgent {
  const agent = new PiAgent(config(provider, runtimePath))
  // The connection's saved sign-in, as the credential store gives it (the runner reads it; on the desktop, the agent)
  agent.getPiAuth = async () => ({ provider, credential: { type: 'oauth', access: COPILOT_TOKEN, refresh: GITHUB_TOKEN, expires: Date.now() + 25 * 60_000 } }) as never
  return agent
}

function broker(hosts: string[]): AgentKeyBroker & { requests: AgentKeyGrantRequest[]; revoked: number } {
  const b = {
    requests: [] as AgentKeyGrantRequest[],
    revoked: 0,
    async grant(req: AgentKeyGrantRequest) {
      b.requests.push(req)
      return { token: TOKEN, proxyUrl: PROXY, hosts, proxied: (url: string) => keyProxyUrlFor(url, PROXY, new Set(hosts)), revoke: () => { b.revoked++ } }
    },
  }
  return b
}

/** The init message the subprocess got, once it is there. */
async function initOf(input: string): Promise<{ init: Record<string, any>; raw: string }> {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const raw = existsSync(input) ? readFileSync(input, 'utf-8') : ''
    const line = raw.split('\n').find(l => l.includes('"type":"init"'))
    if (line) return { init: JSON.parse(line), raw }
    await Bun.sleep(20)
  }
  throw new Error('the subprocess got no init message')
}

// The runtime's stand-in is a shell script, which Windows does not run (the cloud runner, where the stand-in sign-in
// matters, is Linux; on the desktop the sign-in goes through as it is)
describe.skipIf(process.platform === 'win32')('the sign-in a Pi subprocess starts with (RUN-23)', () => {
  it('in the cloud, a GitHub Copilot sign-in is a stand-in naming the grant\'s API host with its token: no Copilot or GitHub token', async () => {
    const b = broker(['api.individual.githubcopilot.com'])
    setAgentKeyBroker(b)
    const runtime = fakeRuntime()
    const agent = agentWith('github-copilot', runtime.script)
    agent.spawnSubprocess().catch(() => {})
    try {
      const { init, raw } = await initOf(runtime.input)
      expect(b.requests).toEqual([expect.objectContaining({ connectionSlug: 'run23-signin', backend: 'pi', piProvider: 'github-copilot' })])
      expect(init.piAuth).toEqual({
        provider: 'github-copilot',
        credential: { type: 'oauth', access: `proxy-ep=proxy.individual.githubcopilot.com;${TOKEN}`, refresh: '', expires: Number.MAX_SAFE_INTEGER },
      })
      const env = readFileSync(runtime.env, 'utf-8')
      expect(env).toContain('NEXGILE_KEY_PROXY_HOSTS=api.individual.githubcopilot.com\n')
      expect(env).toContain(`NEXGILE_KEY_PROXY_URL=${PROXY}\n`)
      for (const secret of [GITHUB_TOKEN, COPILOT_TOKEN, 'q'.repeat(32), 'z'.repeat(64)]) {
        expect(raw).not.toContain(secret)
        expect(env).not.toContain(secret)
      }
    } finally {
      agent.destroy()
    }
  })

  it('in the cloud, a grant the stand-in cannot name is refused before anything starts, and revoked', async () => {
    for (const hosts of [['api.individual.githubcopilot.com', 'api.business.githubcopilot.com'], ['api.openai.com']]) {
      const b = broker(hosts)
      setAgentKeyBroker(b)
      const runtime = fakeRuntime()
      const agent = agentWith('github-copilot', runtime.script)
      const error = await agent.spawnSubprocess().catch((e: unknown) => e)
      expect(error).toBeInstanceOf(KeyBrokerRefusal)
      expect((error as Error).message).toBe('The cloud could not route this GitHub Copilot connection through the runner\'s key proxy.')
      expect(b.revoked).toBe(1)
      expect(existsSync(runtime.env)).toBe(false)
      agent.destroy()
    }
  })

  it('in the cloud, any other sign-in is refused before anything starts: its refresh token would reach the agent', async () => {
    const b = broker(['api.example-signin.test'])
    setAgentKeyBroker(b)
    const runtime = fakeRuntime()
    const agent = agentWith('example-signin', runtime.script)
    const error = await agent.spawnSubprocess().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(KeyBrokerRefusal)
    expect((error as Error).message).toBe('This sign-in cannot go through the runner\'s key proxy, so the cloud cannot keep it out of the agent.')
    expect(b.revoked).toBe(1)
    expect(existsSync(runtime.env)).toBe(false)
    agent.destroy()
  })

  it('on the desktop (no broker), the sign-in goes to the subprocess as it is', async () => {
    const runtime = fakeRuntime()
    const agent = agentWith('github-copilot', runtime.script)
    agent.spawnSubprocess().catch(() => {})
    try {
      const { init } = await initOf(runtime.input)
      expect(init.piAuth.credential).toMatchObject({ type: 'oauth', access: COPILOT_TOKEN, refresh: GITHUB_TOKEN })
      expect(readFileSync(runtime.env, 'utf-8')).not.toContain('NEXGILE_KEY_PROXY_HOSTS=')
    } finally {
      agent.destroy()
    }
  })

  it('in the cloud, a new address of the connection asks for a new start: the grant the subprocess holds is for the old one (dev39, #1111)', async () => {
    const b = broker(['models.example.test'])
    setAgentKeyBroker(b)
    const runtime = fakeRuntime()
    const agent = agentWith('github-copilot', runtime.script)
    agent.getPiAuth = async () => ({ provider: 'example', credential: { type: 'api_key', key: 'sk-example' } }) as never
    const at = (baseUrl: string, model: string) => ({ model, runtime: { baseUrl } })
    await agent.updateRuntimeConfig(at('https://models.example.test/wrong/v1', 'one'))
    agent.spawnSubprocess().catch(() => {})
    const sent: unknown[] = []
    agent.requestRuntimeConfigUpdate = async update => { sent.push(update); return true }
    try {
      await initOf(runtime.input)
      expect(await agent.updateRuntimeConfig(at('https://models.example.test/v1', 'one'))).toBe(false)
      expect(sent).toEqual([])
      // Another model at the same address goes to the running subprocess, as before
      expect(await agent.updateRuntimeConfig(at('https://models.example.test/wrong/v1', 'two'))).toBe(true)
      expect(sent).toHaveLength(1)
    } finally {
      agent.destroy()
    }
  })
})
