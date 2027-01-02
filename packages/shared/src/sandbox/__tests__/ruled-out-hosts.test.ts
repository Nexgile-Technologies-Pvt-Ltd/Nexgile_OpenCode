/** LST-3: who hears that the rules of a chat (CTL-6) kept one of its commands from an address: only the rules' own refusals count, not those of the settings. */
import { afterEach, expect, it } from 'bun:test'
import { connect } from 'node:net'
import { type RulesInForce, setRulesOfSessions } from '../../rule-sets/in-force.ts'
import { onRefusedWork, type RefusedWork } from '../../rule-sets/refused-work.ts'
import { SessionSandbox, type SessionSandboxOptions } from '../session-sandbox.ts'
import { normalizeSandboxSettings } from '../settings.ts'

afterEach(() => {
  setRulesOfSessions(null)
  onRefusedWork(null)
})
const ONLY: RulesInForce = { rules: { network: ['npm.test'] }, saidBy: { network: ['Careful'] } }
const reaches = (options: Partial<SessionSandboxOptions>, network: 'open' | 'blocked' = 'open') => {
  const sandbox = new SessionSandbox({ sessionId: 'one', loadSettings: () => normalizeSandboxSettings({ enabled: true, network }), ...options })
  return ['npm.test', 'evil.test'].filter((host) => (sandbox as unknown as { egressAllowed(host: string, port: number): unknown }).egressAllowed(host, 443) === true)
}

it('the rules of its own chat: whoever listens in this process', () => {
  setRulesOfSessions((id) => (id === 'one' ? ONLY : null))
  const told: RefusedWork[] = []
  onRefusedWork((one) => { told.push(one) })
  expect(reaches({})).toEqual(['npm.test'])
  expect(told).toEqual([{ by: 'rules', what: 'network', sessionId: 'one', host: 'evil.test' }])
  expect([reaches({ sessionId: 'other' }), reaches({ rulesOf: false })]).toEqual([['npm.test', 'evil.test'], ['npm.test', 'evil.test']])
  // the settings refuse everything: for the host that the rules allow nobody hears of a rule
  expect(reaches({}, 'blocked')).toEqual([])
  expect(told.map(({ host }) => host)).toEqual(['evil.test', 'evil.test'])
})

it('rules that somebody else says: that one, or nobody', () => {
  const [here, told]: [string[], RefusedWork[]] = [[], []]
  onRefusedWork((one) => { told.push(one) })
  expect(reaches({ rulesOf: () => ONLY, onRuledOut: (host) => { here.push(host) } })).toEqual(['npm.test'])
  expect(reaches({ rulesOf: () => ONLY })).toEqual(['npm.test'])
  expect([here, told]).toEqual([['evil.test'], []])
})

const answerTo = (port: number, request: string) => new Promise<string>((resolve, reject) => {
  let got = ''
  const socket = connect(port, '127.0.0.1', () => socket.write(request))
  socket.setEncoding('utf8').on('data', (part) => { got += part }).on('error', reject).on('close', () => resolve(got))
})

// "Not on the allow-list" sent a person to the page where the address already stood
it('whoever is kept from an address reads which rules do it; what the settings refuse is said as before', async () => {
  const askedOf = async (held: RulesInForce | null, network: 'open' | 'blocked', request: string) => {
    setRulesOfSessions(() => held)
    const sandbox = new SessionSandbox({ sessionId: 'one', loadSettings: () => normalizeSandboxSettings({ enabled: true, network }) })
    try {
      return await answerTo(await sandbox.getEgressProxyPort(), request)
    } finally {
      await sandbox.dispose()
    }
  }
  const page = 'GET http://evil.test/a HTTP/1.1\r\nHost: evil.test\r\nConnection: close\r\n\r\n'
  const tunnel = 'CONNECT evil.test:443 HTTP/1.1\r\nHost: evil.test:443\r\n\r\n'
  const words = 'The rules that hold here do not let it reach evil.test (set of rules: Careful). An owner or admin of the organisation can add this address to those rules in Settings > Rule sets.'
  for (const request of [page, tunnel]) {
    const answer = await askedOf(ONLY, 'open', request)
    expect(answer).toMatch(/^HTTP\/1\.1 403 /)
    expect(answer.split('\r\n\r\n')[1]).toContain(words)
    expect(answer.toLowerCase()).toContain('x-nexgile-egress-reason: not_allowed')
    const bySettings = await askedOf(null, 'blocked', request)
    expect(bySettings).toMatch(/^HTTP\/1\.1 403 /)
    expect(bySettings).not.toContain('rules that hold here')
  }
  // nobody can add an address to rules that the workspace has not got yet
  const notYet = await askedOf({ ...ONLY, saidBy: {}, because: 'this workspace has not got its rules yet' }, 'open', page)
  expect(notYet).toContain('do not let it reach evil.test (this workspace has not got its rules yet).')
  expect(notYet).not.toContain('Settings >')
})
