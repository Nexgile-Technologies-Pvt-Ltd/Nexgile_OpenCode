/** A source's tools: the Access column says what the tool's rule does, as Settings → Permissions says it (#1118). */
import { expect, it } from 'bun:test'
import type { McpToolWithPermission } from '../../../../shared/types'
import { buildToolsData } from '../tool-rows'

const access = (tool: Partial<McpToolWithPermission>) => buildToolsData([{ name: 'fee_of', allowed: false, ...tool }])[0]!.permission

it('follows the tool\'s own rule, whatever the tool does', () => {
  for (const allowed of [true, false]) {
    expect(access({ allowed, rule: 'allow' })).toBe('allowed')
    expect(access({ allowed, rule: 'ask' })).toBe('requires-permission')
    expect(access({ allowed, rule: 'deny' })).toBe('blocked')
  }
})

it('follows another rule or a preset where that one decides the tool', () => {
  expect(access({ rule: 'allow', effectiveRule: { effect: 'deny', description: 'fees · *' } })).toBe('blocked')
  expect(access({ allowed: true, effectiveRule: { effect: 'ask', description: 'Everything (preset)' } })).toBe('requires-permission')
})

it('says of a tool without a rule whether it only reads', () => {
  expect(access({ allowed: true })).toBe('allowed')
  expect(access({ allowed: false })).toBe('requires-permission')
})
