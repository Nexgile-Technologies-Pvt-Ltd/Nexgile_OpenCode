/** MCH-1: the words of the machine of a thread. */
import { describe, expect, test } from 'bun:test'
import { THREAD_MACHINE_PROBLEMS, THREAD_MACHINE_STATES } from '@nexgile/platform-client'
import { en as t } from '../../../specs/__tests__/fixtures'
import { costWords, endWords, metersOf, readyWords, sizeWords, stateWords } from '../machine-words'
import { line, load, machine } from './fixtures'

const plain = (s: string | null) => s?.replace(/[\u2066-\u2069]/g, '').replace(/\u202f|\u00a0/g, ' ') ?? null

describe('the words of a machine', () => {
  test('its size, what is in use, how soon it was ready and what it cost', () => {
    expect(sizeWords(machine(), t, 'en')).toBe('2 processors, 4 GB, 20 GB')
    expect(sizeWords(machine({ cpus: 1, memoryMiB: 1536, diskGiB: 1000 }), t, 'en')).toBe('1 processor, 1.5 GB, 1,000 GB')
    expect(metersOf(load(), t, 'en').map((m) => [m.of, m.label, m.value, Math.round(m.percent)])).toEqual([
      ['cpu', 'Processor', '71%', 71],
      ['memory', 'Memory 2.9 of 4 GB', '73%', 73],
      ['disk', 'Disk 6.1 of 20 GB', '31%', 31],
    ])
    expect(readyWords(machine(), t, 'en')).toBe('Ready in 21s, with the files and packages of the workspace')
    expect(costWords(machine(), t, 'en')).toBe('$0.04 so far')
  })

  test('what is not known has no bar, and no price is said where nobody set one', () => {
    expect(metersOf(load({ cpuPercent: null, memoryBytes: null, diskBytes: null }), t, 'en')).toEqual([])
    expect(metersOf(load({ memoryMaxBytes: 0, diskBytes: 99 * 1024 ** 3 }), t, 'en').map((m) => [m.of, m.percent])).toEqual([['cpu', 71], ['disk', 100]])
    expect([costWords(machine({ costMicroUsd: null }), t, 'en'), readyWords(machine({ readySeconds: null }), t, 'en')]).toEqual([null, null])
    expect(costWords(machine({ costMicroUsd: 0 }), t, 'en')).toBe('$0.00 so far')
  })

  test('every state and every problem has a sentence of its own; a machine that runs needs none', () => {
    for (const state of THREAD_MACHINE_STATES) {
      const words = stateWords(machine({ state }), t, 'en')
      expect([state, words === null]).toEqual([state, state === 'running'])
      expect(words ?? '').not.toContain('cloud.')
    }
    const all = THREAD_MACHINE_PROBLEMS.map((problem) => stateWords(machine({ state: 'failed', problem }), t, 'en')!)
    expect(new Set(all).size).toBe(THREAD_MACHINE_PROBLEMS.length)
    expect(all.join(' ')).not.toContain('cloud.')
  })

  test('without room it says so, and when it is tried again; it does not say that it runs', () => {
    expect(plain(stateWords(machine({ state: 'starting', problem: 'no_room', retryAt: '2026-12-30T10:05:00.000Z' }), t, 'en'))).toMatch(/^There is no room for this machine right now\. Nexgile tries again by itself at \d+:\d5 [AP]M\.$/)
  })

  test('in line: its place, how many machines work, and in about how long', () => {
    expect(plain(stateWords(machine({ state: 'waiting', line: line() }), t, 'en'))).toBe('Waits for a machine, place 1. 3 of 3 workspaces are busy. It starts by itself, in about 6 minutes.')
    expect(plain(stateWords(machine({ state: 'waiting', line: line({ max: null }) }), t, 'en'))).toBe('Waits for a machine, place 1. All workspaces are busy. It starts by itself, in about 6 minutes.')
  })

  test('what becomes of it', () => {
    expect(endWords(machine(), t, 'en')).toBe('When the thread is over: branch pushed, machine and disk deleted after 6 hours.')
    expect(endWords(machine({ isKept: true }), t, 'en')).toBe('When the thread is over: branch pushed, machine and disk kept for 30 days.')
    const over = { overAt: '2026-12-30T10:00:00.000Z', deleteAt: '2026-12-30T16:00:00.000Z' }
    expect(plain(endWords(machine(over), t, 'en'))).toMatch(/^The thread is over\. Its machine and disk are deleted on Dec 3\d, 2026, /)
    expect(plain(endWords(machine({ ...over, isKept: true }), t, 'en'))).toMatch(/^The thread is over\. Its machine and disk are kept until /)
  })
})
