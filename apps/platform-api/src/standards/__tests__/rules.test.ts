/** DSI-2: which stored rule a rule of a file is, when its list was edited (`matchRules`). */
import { describe, expect, test } from 'bun:test'
import { parseStandards } from '@nexgile/spec-model/standards'
import { matchRules } from '../rules.ts'

/** Rules as they were stored: `3 Words`, one that went out of the file with a `-` before it. */
const stored = (...lines: string[]) =>
  lines.map((line, position) => {
    const [, retired, number, text] = /^(-?)(\S+) (.*)$/.exec(line)!
    return { id: `was ${line}`, number: number!, position, text: text!, level: 'must' as const, levelSet: false, retired: retired === '-' }
  })
const match = (file: string, ...before: string[]) => matchRules(parseStandards(file).rules, stored(...before)).map((r) => r?.id.slice(4) ?? 'new')

describe('matchRules', () => {
  test('a rule taken out of the middle: every rule behind it keeps its row under its new number', () => {
    expect(match('1. Passwords.\n2. Metrics.\n3. Backups.', '1 Passwords.', '2 Timeouts.', '3 Metrics.', '4 Backups.')).toEqual(['1 Passwords.', '3 Metrics.', '4 Backups.'])
  })

  test('a rule put in before others, and two that change places', () => {
    expect(match('1. Names.\n2. Passwords.\n3. Timeouts.', '1 Passwords.', '2 Timeouts.')).toEqual(['new', '1 Passwords.', '2 Timeouts.'])
    expect(match('1. Timeouts.\n2. Passwords.', '1 Passwords.', '2 Timeouts.')).toEqual(['2 Timeouts.', '1 Passwords.'])
  })

  test('new words at the same number are that rule, unless its own words stand elsewhere', () => {
    expect(match('1. Passwords of 12 characters.\n2. Timeouts.', '1 Passwords.', '2 Timeouts.')).toEqual(['1 Passwords.', '2 Timeouts.'])
    // number 2 was "Timeouts", which moved up: the words at number 2 now are nobody's
    expect(match('1. Timeouts.\n2. Metrics of every route.', '1 Passwords.', '2 Timeouts.', '3 Metrics.')).toEqual(['2 Timeouts.', 'new'])
  })

  test('a rule that went out of the file comes back by its words, at any number, and never by its number alone', () => {
    expect(match('1. Passwords.\n2. Backups.\n3. Timeouts.', '1 Passwords.', '-2 Timeouts.', '2 Backups.')).toEqual(['1 Passwords.', '2 Backups.', '-2 Timeouts.'])
    expect(match('1. Passwords.\n2. Audits.', '1 Passwords.', '-2 Timeouts.')).toEqual(['1 Passwords.', 'new'])
  })

  test('case, spaces and emphasis are the same words', () => {
    expect(match('1. every **service**  has a timeout.', '4 Every service has a timeout.')).toEqual(['4 Every service has a timeout.'])
  })

  test('the same words several times: each stored rule is taken once, the one with the number first, then the nearest that counts', () => {
    expect(match('1. Not used.\n2. Passwords.\n3. Not used.', '1 Not used.', '2 Not used.', '3 Passwords.', '4 Not used.')).toEqual(['1 Not used.', '3 Passwords.', '2 Not used.'])
    // one that counts goes before a retired one, whatever their numbers
    expect(match('5. Not used.', '-5 Not used.', '7 Not used.')).toEqual(['7 Not used.'])
    expect(match('6. Not used.', '-5 Not used.', '-6 Not used.', '-7 Not used.')).toEqual(['-6 Not used.'])
    expect(match('1. Not used.\n2. Not used.', '1 Not used.')).toEqual(['1 Not used.', 'new'])
  })

  test('two hundred rules that all moved by one are matched at once', () => {
    const before = Array.from({ length: 200 }, (_, i) => `${i + 1} Rule about part ${i + 1}.`)
    const old = Array.from({ length: 2000 }, (_, i) => `-${(i % 200) + 1} An old rule ${i}.`)
    const file = Array.from({ length: 199 }, (_, i) => `${i + 1}. Rule about part ${i + 2}.`).join('\n')
    const started = performance.now()
    expect(match(file, ...before, ...old)).toEqual(before.slice(1))
    expect(performance.now() - started).toBeLessThan(2000)
  })
})
