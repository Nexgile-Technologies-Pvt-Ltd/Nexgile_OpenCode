/** CTL-6: which rules hold for what asks: a chat, work that has no chat yet, a terminal with more than one person at it. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { getExtraCommandEnv, getSecretCommandEnv, extraCommandEnvKey, setExtraCommandEnv, setPlainCommandEnv } from '../../agent/extra-env.ts'
import { forChat, forWorkFrom, hostAllowedByRules, rulesOfSession, type RulesInForce, setRulesOfSessions, sharingRefusal, underRules } from '../in-force.ts'
import type { HeldRules, SharingReach } from '../join.ts'
import { onRefusedWork, type RefusedWork } from '../refused-work.ts'

const said = (rules: HeldRules, name = 'Strict'): RulesInForce => ({ rules, saidBy: Object.fromEntries(Object.keys(rules).map((kind) => [kind, [name]])) })
let sessions: Record<string, RulesInForce | null>
let work: Record<string, RulesInForce | null>
beforeEach(() => {
  sessions = { '': said({ secrets: ['NPM_*', 'DB_URL'] }, 'Payments'), help: said({ secrets: ['NPM_*'] }), none: said({ secrets: [] }), free: null }
  work = {}
  setRulesOfSessions((id) => sessions[id ?? ''] ?? null, (from) => work[from.join()] ?? null)
  setExtraCommandEnv(() => ({ NPM_TOKEN: 'npm-1', DB_URL: 'db-1', PAY_KEY: 'pay-1' }))
  setPlainCommandEnv(() => ({ PAY_MODE: 'test' }))
})
afterEach(() => {
  setRulesOfSessions(null)
  setExtraCommandEnv(null)
  setPlainCommandEnv(null)
})

describe('secrets', () => {
  const names = () => Object.keys(getSecretCommandEnv()).sort()

  test('a command has those that the rules of its chat allow, and what is no secret in any case', () => {
    expect(names()).toEqual(['DB_URL', 'NPM_TOKEN'])
    expect(forChat('help', names)).toEqual(['NPM_TOKEN'])
    expect(forChat('none', getExtraCommandEnv)).toEqual({ PAY_MODE: 'test' })
    expect(forChat('free', names)).toEqual(['DB_URL', 'NPM_TOKEN', 'PAY_KEY'])
    expect(underRules({ secrets: ['PAY_KEY'] }, names)).toEqual(['PAY_KEY'])
    expect(underRules({}, names)).toHaveLength(3)
    setRulesOfSessions(null)
    expect(names()).toHaveLength(3)
  })

  test('what an agent was started with is another thing as soon as its rules give it other secrets, and only then', () => {
    const key = () => forChat('help', extraCommandEnvKey)
    const before = key()
    expect(forChat('help', extraCommandEnvKey)).toBe(before)
    sessions.help = said({ secrets: ['NPM_TOKEN'] })
    expect(key()).toBe(before)
    sessions.help = said({ secrets: ['DB_*'] })
    expect(key()).not.toBe(before)
  })

  test('whose rules are asked about does not stay after an error, nor does one inside another change the outer one', () => {
    expect(() => forChat('none', () => { throw new Error('no') })).toThrow('no')
    expect(names()).toEqual(['DB_URL', 'NPM_TOKEN'])
    expect(forChat('none', () => [names(), forChat('help', names), names()])).toEqual([[], ['NPM_TOKEN'], []])
  })
})

test('who names its chat is not answered for another one', () => {
  expect(forChat('help', () => rulesOfSession('none'))).toEqual({ secrets: [] })
  work['person:a'] = said({ mode: 'safe' })
  expect(forWorkFrom(['person:a'], () => rulesOfSession(null))).toEqual({ mode: 'safe' })
  expect(forWorkFrom(['person:b'], () => rulesOfSession(null))).toEqual({})
})

test('sharing: as far as the rules say and no further, and the sentence names the set', () => {
  const reaches: SharingReach[] = ['workspace', 'people', 'org', 'public']
  const refused = (most?: SharingReach | 'nobody') => {
    work['person:a'] = most ? said({ sharing: most }) : null
    return reaches.filter((reach) => sharingRefusal(['person:a'], reach))
  }
  expect([refused(), refused('public'), refused('org'), refused('people'), refused('workspace'), refused('nobody')]).toEqual([
    [], [], ['public'], ['org', 'public'], ['people', 'org', 'public'], reaches,
  ])
  expect(sharingRefusal(['person:a'], 'people')).toBe('The rules do not let you share this (set of rules: Strict).')
  const told: RefusedWork[] = []
  onRefusedWork((one) => { told.push(one) })
  refused('workspace')
  onRefusedWork(null)
  // for whom, once for each of the three that go too far (LST-3)
  expect(told).toEqual(['people', 'org', 'public'].map(() => ({ by: 'rules', what: 'sharing', from: ['person:a'] })))
  expect(sharingRefusal(['person:a'], 'people')).toBe('The rules do not let you share this so far (set of rules: Strict).')
  setRulesOfSessions(null)
  expect(sharingRefusal(['person:a'], 'public')).toBeUndefined()
})

test('hosts: a name, everything below a name, a port; the case and a dot at the end change nothing', () => {
  const at = (network: string[] | undefined, host: string, port = 443) => hostAllowedByRules({ network }, host, port)
  expect([at(undefined, 'any.test'), at([], 'any.test')]).toEqual([true, false])
  expect([at(['npm.test'], 'NPM.test.'), at(['npm.test'], 'a.npm.test'), at(['npm.test'], 'evil-npm.test'), at(['npm.test'], 'npm.test.evil.org')]).toEqual([true, false, false, false])
  expect([at(['*.npm.test'], 'a.b.npm.test'), at(['*.npm.test'], 'npm.test'), at(['*.npm.test'], 'evilnpm.test')]).toEqual([true, true, false])
  expect([at(['npm.test:8443'], 'npm.test', 8443), at(['npm.test:8443'], 'npm.test')]).toEqual([true, false])
})
