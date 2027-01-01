import { describe, expect, test } from 'bun:test'
import type { Computer } from '@nexgile/platform-client'
import { computersForSources, isNarrower, mayKey } from '../computers-model'

const computer = (name: string, isThere: boolean): Computer => ({
  id: crypto.randomUUID(), name, system: 'windows', isThere, mayWrite: true, mayRun: true, until: '2027-01-02T18:00:00.000Z', usedAt: null,
} as Computer)

describe('the computers in the list of a chat’s sources (CLI-7)', () => {
  test('those that can be reached stand first, in their order otherwise', () => {
    const { shown, more } = computersForSources({ reach: 'read', computers: [computer('A', false), computer('B', true), computer('C', false)] })
    expect([shown.map(({ name }) => name), more]).toEqual([['B', 'A', 'C'], 0])
  })

  test('three show, and the rest is counted', () => {
    const { shown, more } = computersForSources({ reach: 'commands', computers: ['A', 'B', 'C', 'D', 'E'].map((name) => computer(name, name === 'E')) })
    expect([shown.map(({ name }) => name), more]).toEqual([['E', 'A', 'B'], 2])
  })

  test('none where the organisation allows nothing, although a computer is still in the list', () => {
    expect(computersForSources({ reach: 'off', computers: [computer('A', true)] })).toEqual({ shown: [], more: 0 })
  })
})

describe('what the cloud may do at a computer', () => {
  test('never more than the rule lets through', () => {
    const all = { mayWrite: true, mayRun: true }
    expect([mayKey(all, 'commands'), mayKey(all, 'write'), mayKey(all, 'read')]).toEqual(['cloud.computers.may.all', 'cloud.computers.may.write', 'cloud.computers.may.read'])
    expect([mayKey({ mayWrite: false, mayRun: true }, 'commands'), mayKey({ mayWrite: false, mayRun: true }, 'write')]).toEqual(['cloud.computers.may.readRun', 'cloud.computers.may.read'])
  })

  test('a rule is narrower only when it allows less', () => {
    expect([isNarrower('commands', 'write'), isNarrower('write', 'commands'), isNarrower('read', 'read'), isNarrower('read', 'off')]).toEqual([true, false, false, true])
  })
})
