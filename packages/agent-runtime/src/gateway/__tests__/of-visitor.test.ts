/** The gate before each read for a person without an account (#2177). The check of a package says the same before the release; this holds when a package came another way. */
import { describe, expect, test } from 'bun:test'
import type { PublicAgent } from '@nexgile/agent-spec/public-agents'
import { type Asks, gateOfVisitor, isNothing } from '../of-visitor.ts'
import type { VisitorDesk } from '../parts.ts'

const open = { tools: [{ use: 'read:search-help' }, { use: 'read:get-order', proof: { email: 'email' } }, { use: 'rule:sending-costs' }] } as unknown as PublicAgent
const scope = { areaId: 'finance', runId: 'r', caseId: 'c' } as Asks['request']['scope']
const VISITOR = { id: 'v', conversation: 'k' } as unknown as NonNullable<Awaited<ReturnType<VisitorDesk['of']>>>
/** What the desk was asked, and whom it lets through. */
function desk(values: readonly unknown[], isThere = true) {
  const asked: unknown[] = []
  const visitors: VisitorDesk = {
    of: async () => (isThere ? VISITOR : null),
    hasProven: async (_, { value }) => (asked.push(value), values.includes(value)),
    noteRead: async (_, { isNothing: none }) => void asked.push(none ? 'nothing' : 'something'),
  }
  return { visitors, asked }
}
const gate = (kind: 'read' | 'action' | 'rule', id: string, visitors: VisitorDesk | undefined, more: Partial<Pick<Asks, 'isTest'>> & { isTry?: boolean } = {}) =>
  gateOfVisitor(open, { request: { tool: { kind, id } as Asks['request']['tool'], scope }, run: { isTry: more.isTry ?? false }, isTest: more.isTest ?? false, visitors })
const why = (work: Promise<unknown>) => work.then(() => 'let through', (error: { code?: string }) => error.code)

describe('a tool that its package does not name for everybody', () => {
  test.each([['action', 'book-refund'], ['read', 'list-customers'], ['rule', 'search-help'], ['read', 'Get-Order'], ['read', 'get-order '], ['read', '']] as const)('%s:%s is none, for a visitor, in a try and in a test', async (kind, id) => {
    const { visitors, asked } = desk(['nora@visitor.test'])
    for (const more of [{}, { isTry: true }, { isTest: true }]) expect(await why(gate(kind, id, visitors, more))).toBe('not_named')
    expect(await why(gate(kind, id, undefined))).toBe('not_named')
    expect(asked).toEqual([])
  })
})

describe('an answer about a person', () => {
  test('goes on only when the visitor has proven that they are this one', async () => {
    const { visitors, asked } = desk(['nora@visitor.test'])
    const there = (await gate('read', 'get-order', visitors))!
    expect(await why(there.holds({ email: 'nora@visitor.test' }))).toBe('let through')
    for (const other of [{ email: 'omar@visitor.test' }, { email: null }, {}, undefined]) expect(await why(there.holds(other as never))).toBe('needs_proof')
    expect(asked).toEqual(['nora@visitor.test', 'omar@visitor.test', null, undefined, undefined])
  })

  test('is shown to nobody when no visitor is there, and the made-up one to whoever tries or tests the package', async () => {
    const { visitors } = desk([], false)
    expect(await why(gate('read', 'get-order', visitors))).toBe('needs_proof')
    expect(await why(gate('read', 'get-order', undefined))).toBe('needs_proof')
    for (const more of [{ isTry: true }, { isTest: true }]) expect(await gate('read', 'get-order', visitors, more)).toBeNull()
  })

  test('needs no proof where the tool gives the same to everybody', async () => {
    const { visitors, asked } = desk([])
    expect(await why((await gate('read', 'search-help', visitors))!.holds({ email: 'nora@visitor.test' }))).toBe('let through')
    expect(asked).toEqual([])
  })
})

test('a question without an answer is one for which nothing was found', () => {
  expect([null, [], { hits: [] }, { hits: [], more: [] }].map((output) => isNothing(output as never))).toEqual([true, true, true, true])
  expect([{ hits: [1] }, { hits: [], more: [1] }, { status: 'sent' }, {}, 0, ''].map((output) => isNothing(output as never))).toEqual([false, false, false, false, false, false])
})
