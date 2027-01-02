/** The form of a hook as one value, and two changes of one hook in one. */
import { describe, expect, test } from 'bun:test'
import type { HookDefinition } from '@nexgile/shared/hooks/types'
import { bothHooks, hookDraftOf, hookInputOf, sameHook } from '../hook-draft'

const hook: HookDefinition = { version: 1, name: 'Lint', enabled: true, trigger: 'preToolUse', matcher: ['write', '@mcp'], action: { type: 'shell', command: 'bun run lint' }, timeout: 60, confirm: { message: 'Now?' } }

describe('what Save sends', () => {
  test('what the form began from, and what it does not show as the file has it', () => {
    expect(hookInputOf(hookDraftOf(hook))).toEqual({ name: 'Lint', enabled: true, trigger: 'preToolUse', matcher: ['write', '@mcp'], action: { type: 'shell', command: 'bun run lint' }, timeout: 60, confirm: { message: 'Now?' } })
  })
  test('a new one begins empty', () => {
    expect(hookInputOf(hookDraftOf())).toEqual({ name: '', enabled: true, trigger: 'manual', action: { type: 'shell', command: '' }, timeout: 60 })
  })
})

describe('two changes of one hook', () => {
  const begun = hookDraftOf(hook)
  test('the command of one, the switch of the other', () => {
    const both = bothHooks(begun, { ...begun, command: 'bun run lint --fix' }, hookDraftOf({ ...hook, enabled: false }))!
    expect(hookInputOf(both)).toMatchObject({ enabled: false, action: { type: 'shell', command: 'bun run lint --fix' } })
    expect(both.stored?.enabled).toBe(false)
  })
  test('two other commands: a choice', () => {
    expect(bothHooks(begun, { ...begun, command: 'a' }, hookDraftOf({ ...hook, action: { type: 'shell', command: 'b' } }))).toBeNull()
  })
  test('a space at the end is no change', () => {
    expect(sameHook(begun, { ...begun, command: 'bun run lint ' })).toBe(true)
  })
})
