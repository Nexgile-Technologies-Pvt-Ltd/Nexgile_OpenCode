/** LST-3: who hears that the rules of a chat (CTL-6) kept one of its commands from an address: only the rules' own refusals count, not those of the settings. */
import { afterEach, expect, it } from 'bun:test'
import { setRulesOfSessions } from '../../rule-sets/in-force.ts'
import type { HeldRules } from '../../rule-sets/join.ts'
import { onRefusedWork, type RefusedWork } from '../../rule-sets/refused-work.ts'
import { SessionSandbox, type SessionSandboxOptions } from '../session-sandbox.ts'
import { normalizeSandboxSettings } from '../settings.ts'

afterEach(() => {
  setRulesOfSessions(null)
  onRefusedWork(null)
})
const ONLY: HeldRules = { network: ['npm.test'] }
const reaches = (options: Partial<SessionSandboxOptions>, network: 'open' | 'blocked' = 'open') => {
  const sandbox = new SessionSandbox({ sessionId: 'one', loadSettings: () => normalizeSandboxSettings({ enabled: true, network }), ...options })
  return ['npm.test', 'evil.test'].filter((host) => (sandbox as unknown as { egressAllowed(host: string, port: number): boolean }).egressAllowed(host, 443))
}

it('the rules of its own chat: whoever listens in this process', () => {
  setRulesOfSessions((id) => (id === 'one' ? { rules: ONLY, saidBy: {} } : null))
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
