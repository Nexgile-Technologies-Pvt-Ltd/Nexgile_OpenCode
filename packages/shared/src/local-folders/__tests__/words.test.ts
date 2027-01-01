/** What the desktop app says about folders of this computer for the cloud (CLI-7). */
import { describe, expect, it } from 'bun:test'
import type { TFunction } from 'i18next'
import en from '../../i18n/locales/en.json'
import { COMPUTER_NOS } from '@nexgile/platform-client/computer-line'
import type { FolderCallKind, FolderReach } from '../index.ts'
import { agoWords, callWords, cameWords, END_WORDS, holds, NO_WORDS, untilWords } from '../words.ts'

const words = en as Record<string, string>
const t = ((key: string, values: Record<string, unknown> = {}) => {
  const found = words[key] ?? words[`${key}_${values.count === 1 ? 'one' : 'other'}`]
  if (found === undefined) throw new Error(`no words for ${key}`)
  return found.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
}) as unknown as TFunction

describe('what an organisation allows', () => {
  it('holds everything before it, and nothing after it', () => {
    const all: FolderReach[] = ['off', 'read', 'write', 'commands']
    expect(all.map((reach) => all.filter((needed) => holds(reach, needed)).length)).toEqual([1, 2, 3, 4])
  })
})

describe('until when', () => {
  const now = new Date(2027, 0, 31, 18, 0)
  it('names today and tomorrow, also over the end of a month', () => {
    expect(untilWords(new Date(2027, 0, 31, 23, 59).getTime(), t, now)).toMatch(/^today, /)
    expect(untilWords(new Date(2027, 1, 1, 0, 0).toISOString(), t, now)).toMatch(/^tomorrow, /)
    expect(untilWords(new Date(2027, 1, 1, 18, 0).getTime(), t, now)).toMatch(/^tomorrow, /)
  })
  it('names the day of anything later', () => {
    const said = untilWords(new Date(2027, 1, 7, 18, 0).getTime(), t, now)
    expect(said).toContain('February')
    expect(said).toContain('7')
  })
})

describe('how long ago', () => {
  const now = new Date(2027, 0, 5, 12, 0).getTime()
  const ago = (minutes: number) => agoWords(now - minutes * 60_000, t, now)
  it('counts minutes for an hour, then gives the time, then the day', () => {
    expect([ago(0), ago(0.9), ago(1), ago(2), ago(59.9)]).toEqual(['just now', 'just now', '1 minute ago', '2 minutes ago', '59 minutes ago'])
    expect(ago(60)).toMatch(/11.00/)
    expect(ago(24 * 60)).toMatch(/Jan.*12.00|12.00.*Jan/)
  })
  it('a clock that was set back gives no minutes below zero', () => expect(ago(-30)).toBe('just now'))
})

describe('what a chat did', () => {
  it('says each kind of call, done and not done', () => {
    const kinds: FolderCallKind[] = ['folders', 'list', 'read', 'search', 'write', 'run']
    const done = kinds.map((kind) => callWords({ kind, about: 'Reports/budget.xlsx', state: 'done' }, t))
    const wanted = kinds.map((kind) => callWords({ kind, about: 'Reports/budget.xlsx', state: 'no' }, t))
    expect(new Set([...done, ...wanted]).size).toBe(12)
    expect(done[2]).toBe('Read Reports/budget.xlsx')
    expect(wanted[4]).toBe('Wanted to change Reports/budget.xlsx')
  })
  it('gives the name of the file alone where there is little room, but never a part of a command', () => {
    expect(callWords({ kind: 'read', about: 'C:\\Work\\Reports\\budget.xlsx', state: 'done' }, t, true)).toBe('Read budget.xlsx')
    expect(callWords({ kind: 'list', about: 'Reports/2026/', state: 'done' }, t, true)).toBe('Listed 2026')
    expect(callWords({ kind: 'run', about: 'rm -r build/old', state: 'done' }, t, true)).toBe('Ran rm -r build/old')
    expect(callWords({ kind: 'read', about: '/', state: 'done' }, t, true)).toBe('Read /')
  })
  it('says what came of it only when it is not simply done', () => {
    expect(cameWords({ state: 'done' }, t)).toBeNull()
    expect(cameWords({ state: 'done', exitCode: 0 }, t)).toBeNull()
    expect(cameWords({ state: 'done', exitCode: 2 }, t)).toBe('It ended with an error (2).')
    expect(cameWords({ state: 'done', exitCode: null }, t)).toBe('It took too long and was ended.')
    expect(cameWords({ state: 'unknown' }, t)).toContain('Nobody knows')
    expect(cameWords({ state: 'running' }, t)).toBe('It is under way.')
  })
  it('has words for every no that the cloud hears, and for one that this app does not know yet', () => {
    for (const why of COMPUTER_NOS) expect(cameWords({ state: 'no', why }, t)).toBeTruthy()
    expect(cameWords({ state: 'no', why: 'a_new_one' }, t)).toBe('It did not work.')
  })
})

it('every end and every no has words', () => {
  for (const key of [...Object.values(END_WORDS), ...Object.values(NO_WORDS)]) expect(words[key], key).toBeTruthy()
})
