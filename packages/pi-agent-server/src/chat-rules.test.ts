import { afterEach, expect, it } from 'bun:test'
import { connect } from 'node:net'
import type { BashOperations } from '@earendil-works/pi-coding-agent'
import { NO_RULES } from '../../shared/src/rule-sets/in-force.ts'
import { SessionSandbox } from '../../shared/src/sandbox/session-sandbox.ts'
import { normalizeSandboxSettings } from '../../shared/src/sandbox/settings.ts'
import { chatRules, refusedAddress, setChatRules, withoutTakenAway } from './chat-rules.ts'
import { createWebFetchTool } from './tools/web-fetch.ts'

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
  setChatRules({ ...NO_RULES, without: [] })
})
const only = (...network: string[]) => ({ rules: { network }, saidBy: { network: ['Strict'] }, without: [] })
const ONLY = only('8.8.8.8', '*.example.com:8443')

/** Pages that lead on: numeric public hosts need no name server, and nothing leaves this machine. */
function pages(leads: Record<string, string>): string[] {
  const asked: string[] = []
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    let at = String(input)
    for (;;) {
      asked.push(at)
      const to = leads[at]
      if (!to) return new Response(`The text of ${at}`, { headers: { 'content-type': 'text/plain' } })
      if (init?.redirect === 'manual') return new Response(null, { status: 302, headers: { location: to } })
      at = new URL(to, at).href
    }
  }) as unknown as typeof fetch
  return asked
}
const get = async (url: string) => {
  const { content, isError } = await createWebFetchTool(() => null, refusedAddress).execute('one', { url }, undefined, undefined, undefined as never)
  return { text: JSON.stringify(content), isError: isError === true }
}

it('holds the addresses that it was told last, for the proxy of the sandbox', () => {
  expect(chatRules().rules).toEqual({})
  setChatRules(ONLY)
  expect(chatRules().rules).toEqual(ONLY.rules)
  setChatRules(only())
  expect(chatRules().rules).toEqual({ network: [] })
})

// As `getSessionSandbox` of index.ts makes it. Once the sandbox took these rules in another shape than they had: it refused the Git host too, as "not on the allow-list"
it('lets a command reach what the rules name, and says which rules keep it from the rest', async () => {
  using there = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('the page') })
  const told: string[] = []
  const sandbox = new SessionSandbox({
    sessionId: 'one', rulesOf: chatRules, onRuledOut: (host) => { told.push(host) }, loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'open' }),
  })
  const proxy = await sandbox.getEgressProxyPort()
  // over the proxy whatever NO_PROXY says
  const read = () => new Promise<string>((done, failed) => {
    let text = ''
    const socket = connect(proxy, '127.0.0.1', () => socket.write(`GET http://127.0.0.1:${there.port}/ HTTP/1.1\r\nHost: 127.0.0.1:${there.port}\r\nConnection: close\r\n\r\n`))
    socket.setEncoding('utf8').on('data', (part) => { text += part }).on('error', failed).on('close', () => done(text))
  })
  try {
    setChatRules(only(`127.0.0.1:${there.port}`))
    expect(await read()).toContain('the page')
    setChatRules(ONLY)
    expect(await read()).toContain(`The rules that hold here do not let it reach 127.0.0.1:${there.port} (set of rules: Strict).`)
    setChatRules({ ...NO_RULES, without: [] })
    expect(await read()).toContain('the page')
    expect(told).toEqual(['127.0.0.1'])
  } finally {
    await sandbox.dispose()
  }
})

it('does not follow a page to an address that the rules do not allow, and does not ask it', async () => {
  const asked = pages({ 'https://8.8.8.8/one': '/two', 'https://8.8.8.8/two': 'https://1.1.1.1/three' })
  expect(await get('https://8.8.8.8/one')).toMatchObject({ text: expect.stringContaining('leads to another site: https://1.1.1.1/three'), isError: false })
  asked.length = 0
  setChatRules(ONLY)
  expect(await get('https://8.8.8.8/one')).toEqual({ text: expect.stringContaining('it leads to 1.1.1.1, an address that the rules of this chat do not allow (set of rules: Strict)'), isError: true })
  expect(asked).toEqual(['https://8.8.8.8/one', 'https://8.8.8.8/two'])
  expect((await get('https://8.8.8.8/two-pages-on')).isError).toBe(false)
  // The program that knows whose chat it is hears which host it was, and of none that is allowed (LST-3)
  const told: string[] = []
  const refusal = refusedAddress((host) => { told.push(host) })!
  expect([refusal(new URL('https://8.8.8.8/one')), refusal(new URL('https://a.example.com:8443/x')), refusal(new URL('https://1.1.1.1:8443/three?key=1'))]).toEqual([undefined, undefined, expect.stringContaining('it leads to 1.1.1.1:8443')])
  expect(told).toEqual(['1.1.1.1'])
  pages({ 'https://8.8.8.8/one': '/two' })
  expect((await get('https://8.8.8.8/one')).text).toContain('The text of https://8.8.8.8/two')
})

it('looks at each step for addresses of the machine and its network, and ends where a page leads in a circle', async () => {
  setChatRules(only('8.8.8.8', '127.0.0.1'))
  let asked = pages({ 'https://8.8.8.8/one': 'http://127.0.0.1/keys' })
  expect(await get('https://8.8.8.8/one')).toMatchObject({ text: expect.stringContaining('private/reserved'), isError: true })
  expect(asked).toHaveLength(1)
  asked = pages({ 'https://8.8.8.8/one': '/one' })
  expect(await get('https://8.8.8.8/one')).toMatchObject({ text: expect.stringContaining('without an end'), isError: true })
  expect(asked.length).toBeLessThan(25)
})

it('starts a command without the secrets that were taken away, whoever gives it its environment', async () => {
  const given: Array<NodeJS.ProcessEnv | undefined> = []
  const operations = withoutTakenAway({ exec: async (_command, _cwd, { env }) => { given.push(env); return { exitCode: 0 } } } satisfies BashOperations)
  const run = (env?: NodeJS.ProcessEnv) => operations.exec('env', '/', { onData: () => {}, ...(env && { env }) })
  process.env.RULED_OUT = 'made-up'
  try {
    await run()
    setChatRules({ ...NO_RULES, without: ['RULED_OUT', 'NEVER_THERE'] })
    await run()
    await run({ RULED_OUT: 'made-up', KEPT: 'yes' })
    setChatRules({ ...NO_RULES, without: [] })
    await run({ RULED_OUT: 'made-up' })
  } finally {
    delete process.env.RULED_OUT
  }
  expect(given[0]).toBeUndefined()
  expect(given[1]).toMatchObject({ PATH: process.env.PATH! })
  expect(given[1]).not.toHaveProperty('RULED_OUT')
  expect(given.slice(2)).toEqual([{ KEPT: 'yes' }, { RULED_OUT: 'made-up' }])
})
