/** DOR-4 (#2309): nobody approves in a chat what the chat does not show whole, and never a merge. */
import { describe, expect, it } from 'bun:test'
import { answerOutsideAskRequest, OUTSIDE_ASK_MAX, OUTSIDE_ASKS_MAX, outsideAsks } from '../outside-asks.ts'
import type { ThreadAsk } from '../types.ts'

const AT = '2026-12-31T10:00:00.000Z'
const ask = (over: Partial<ThreadAsk> = {}): ThreadAsk => ({ id: 'req_1', at: AT, kind: 'bash', tool: 'Bash', command: 'npm test', description: 'Run npm test', ...over })
const one = (over: Partial<ThreadAsk> = {}, never = false) => outsideAsks([ask(over)], () => never)[0]!

describe('what a thread asks to approve, as a chat shows it', () => {
  it('is the whole command, and why it is asked', () => {
    expect(one()).toEqual({ id: 'req_1', action: 'run', what: 'npm test', reason: 'Run npm test' })
    const long = `echo ${'x'.repeat(1_000)}`
    expect(one({ command: long, description: undefined })).toEqual({ id: 'req_1', action: 'run', what: long })
  })

  it('is a tool with everything that it is called with', () => {
    const call = { kind: 'mcp_mutation', tool: 'mcp__linear__create_issue', command: undefined, description: undefined }
    expect(one({ ...call, arguments: [{ name: 'title', value: 'Broken' }, { name: 'team', value: 'shop' }] })).toEqual({ id: 'req_1', action: 'use', what: 'mcp__linear__create_issue\ntitle: Broken\nteam: shop' })
    expect(one({ ...call, arguments: [{ name: 'body', value: 'The first part', more: 900 }] })).toMatchObject({ what: 'mcp__linear__create_issue', inApp: true })
  })

  it.each<[string, Partial<ThreadAsk>]>([
    ['a file', { kind: 'file_write', tool: 'Write', command: 'src/a.ts' }],
    ['an administrator', { kind: 'admin_approval', command: 'sudo true' }],
    ['a review', { kind: 'supervised_review' }],
    ['the commands of a skill', { kind: 'skill_commands' }],
    ['somebody’s own computer', { kind: 'computer_use' }],
    ['a kind that nobody knows', { kind: 'something_new' }],
    ['what asks each time', { alwaysAsk: 'permanent deletion' }],
    ['a long command', { command: 'x'.repeat(OUTSIDE_ASK_MAX + 1) }],
    ['a command with a secret', { command: `curl -H "Authorization: Bearer ghp_${'a1B2'.repeat(9)}" https://api.example.test` }],
    ['a tool that merges', { kind: 'mcp_mutation', tool: 'mcp__github__merge_pull_request' }],
  ])('is only in the app for %s', (_, over) => {
    const { inApp, what } = one(over)
    expect(inApp).toBe(true)
    expect(what).not.toContain('a1B2a1B2')
    expect(what.length).toBeLessThanOrEqual(200)
  })

  it('is only in the app for a command that nothing covers', () => {
    expect(one({}, true).inApp).toBe(true)
  })

  it('is at most so many', () => {
    expect(outsideAsks(Array.from({ length: 30 }, (_, i) => ask({ id: `req_${i}` })), () => false)).toHaveLength(OUTSIDE_ASKS_MAX)
  })
})

it('an answer is one of three, for one question of one thread', () => {
  for (const answer of ['approve', 'allow_thread', 'deny']) expect(answerOutsideAskRequest.safeParse({ id: 'o1', askId: 'req_1', answer }).success).toBe(true)
  for (const bad of [{}, { id: 'o1', askId: 'req_1' }, { id: 'o1', askId: 'req_1', answer: 'merge' }, { id: '', askId: 'a', answer: 'deny' }]) expect(answerOutsideAskRequest.safeParse(bad).success).toBe(false)
})
