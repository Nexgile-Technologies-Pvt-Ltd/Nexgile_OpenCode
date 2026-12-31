/**
 * LIV-3 (#1895), without a database: what a helper's token may call, whose limits it counts against, how many helpers an organisation
 * has, and what becomes of the runner's events before they are written.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_HELPER_LIMITS } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import {
  SPEC_AGENT_HELPER_RESULT_MAX_CHARS,
  SPEC_AGENT_HELPER_RESULT_MAX_WORDS,
  SPEC_AGENT_HELPER_TITLE_MAX_CHARS,
  SPEC_AGENT_HELPER_TOOLS,
  SPEC_AGENT_HELPERS_AT_ONCE_MAX,
  SPEC_AGENT_HELPERS_PER_ANSWER,
  type SpecAgentChatHelper,
} from '@nexgile/shared/specs/agent-helpers'
import { helperToolRefusal, turnHidesTool, turnToolRefusal, type AgentTurnRef } from '../../../mcp/agent-turn.ts'
import { SPECS_AGENT_READ_TOOLS } from '../../../mcp/client-tools.ts'
import { limitKeyOf } from '../../../mcp/limits.ts'
import type { McpPrincipal } from '../../../mcp/actor.ts'
import { issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { helperId, helperPosition, TurnHelpers } from '../helpers.ts'
import { helpersSetOf } from '../limits.ts'
import { TurnSteps } from '../steps.ts'

const agent: AgentTurnRef = { orgId: 'o', chatId: 'c', messageId: 'm' }
const helper: AgentTurnRef = { ...agent, helper: true }

test('the runner and the platform have the same limits', () => {
  expect([SPEC_AGENT_HELPERS_AT_ONCE_MAX, SPEC_AGENT_HELPERS_PER_ANSWER, SPEC_AGENT_HELPER_TITLE_MAX_CHARS, SPEC_AGENT_HELPER_RESULT_MAX_WORDS, SPEC_AGENT_HELPER_RESULT_MAX_CHARS]).toEqual([
    AGENT_CHAT_HELPER_LIMITS.atOnce,
    AGENT_CHAT_HELPER_LIMITS.perAnswer,
    AGENT_CHAT_HELPER_LIMITS.titleChars,
    AGENT_CHAT_HELPER_LIMITS.resultWords,
    AGENT_CHAT_HELPER_LIMITS.resultChars,
  ])
})

describe('the tools of a helper', () => {
  test('every one is there, only reads, and is one that the agent has itself', () => {
    for (const name of SPEC_AGENT_HELPER_TOOLS) {
      expect([name, SPECS_MCP_TOOLS[name].access]).toEqual([name, 'read'])
      expect([name, (SPECS_AGENT_READ_TOOLS as readonly string[]).includes(name)]).toEqual([name, true])
    }
    expect(new Set(SPEC_AGENT_HELPER_TOOLS).size).toBe(SPEC_AGENT_HELPER_TOOLS.length)
  })

  test('any other tool, one that nobody made yet too, is neither listed nor answered; the agent of the same answer keeps its own', () => {
    for (const name of [...Object.keys(SPECS_MCP_TOOLS), 'a_tool_of_tomorrow', 'constructor', '']) {
      const mayRead = (SPEC_AGENT_HELPER_TOOLS as readonly string[]).includes(name)
      expect([name, turnHidesTool(helper, name), turnToolRefusal(helper, name) === null]).toEqual([name, !mayRead, mayRead])
      expect(helperToolRefusal(agent, name)).toBeNull()
      expect(helperToolRefusal(null, name)).toBeNull()
    }
    expect(helperToolRefusal(helper, 'propose_document')).toBe("propose_document is not there for a helper: a helper only reads the project's documents, items and code. Nothing was done. Go on without it, and tell the agent what is missing.")
  })

  test("its token never carries the right to write, whoever asks for one", async () => {
    const never = { system: () => Promise.reject(new Error('nothing is stored')) } as never
    const input = { userId: 'u', orgId: 'o', projectId: 'p', ttlSeconds: 60, now: new Date(), turn: { chatId: 'c', messageId: 'm', helper: true as const } }
    await expect(issueInternalAgentToken(never, { ...input, scopes: ['specs:read', 'specs:write'] })).rejects.toThrow("the token of an answer's helpers only reads")
    await expect(issueInternalAgentToken(never, { ...input, scopes: ['specs:read'] })).rejects.toThrow('nothing is stored')
  })

  test('its calls count apart from those of the agent, and from those of other answers', () => {
    const principal = { kind: 'oauth', grantId: 'g' } as McpPrincipal
    expect([limitKeyOf(principal, agent), limitKeyOf(principal, helper), limitKeyOf(principal, { ...helper, messageId: 'n' })]).toEqual(['turn:m', 'turn:m:helpers', 'turn:n:helpers'])
  })
})

test('how many an organisation has: what it set, and three for one that set nothing or something that is no number of them', () => {
  expect([0, 1, 2, 3, 4].map(helpersSetOf)).toEqual([0, 1, 2, 3, 4])
  expect([undefined, null, -1, 5, 1.5, '2', true, {}, Number.NaN].map(helpersSetOf)).toEqual(Array.from({ length: 9 }, () => 3))
})

test('the ids: h1 to h8, and no other', () => {
  expect([1, 8].map(helperId).map((id) => helperPosition(id))).toEqual([1, 8])
  expect(['h0', 'h9', 'h99', 'h100', 'h', '1', 'H1', 'h1 ', 'h01'].map((id) => helperPosition(id))).toEqual(Array.from({ length: 9 }, () => null))
})

describe('what the runner tells, before it is written', () => {
  const at = (n: number, state: SpecAgentChatHelper['state'], over: Partial<SpecAgentChatHelper> = {}): SpecAgentChatHelper => ({ id: `h${n}`, title: `Part ${n}`, state, reason: null, costUsd: 0, ...over })

  test('when it began and ended: waiting has no time, one that never worked has no beginning, and after the end nothing counts', () => {
    const helpers = new TurnHelpers()
    const times = (c: ReturnType<TurnHelpers['change']>) => c && [c.startedAt, c.endedAt]
    expect(times(helpers.change(at(1, 'waiting'), 10))).toEqual([null, null])
    expect(times(helpers.change(at(1, 'running'), 20))).toEqual([20, null])
    expect(times(helpers.change(at(1, 'running', { costUsd: 1 }), 30))).toEqual([20, null])
    expect(times(helpers.change(at(1, 'done'), 40))).toEqual([20, 40])
    expect(helpers.change(at(1, 'running'), 50)).toBeNull()
    expect(helpers.change(at(1, 'failed'), 50)).toBeNull()
    expect(times(helpers.change(at(2, 'failed', { reason: 'memory' }), 60))).toEqual([null, 60])
    expect(times(helpers.change(at(3, 'stopped', { reason: 'person' }), 60))).toEqual([null, 60])
    // an event that was lost: one that is done had begun
    expect(times(helpers.change(at(4, 'done'), 70))).toEqual([70, 70])
    expect(helpers.change({ ...at(1, 'running'), id: 'h9' }, 80)).toBeNull()
  })

  test('of the changes that wait only the last of each helper is written; a write that failed is made again, without what came later', () => {
    let now = 0
    const steps = new TurnSteps(() => ++now)
    const waits = (taken: ReturnType<TurnSteps['take']>) => taken.changes.map((c) => (c.is === 'helper' ? `h${c.position} ${c.helper.state}` : c.is))
    for (const h of [at(1, 'waiting'), at(2, 'waiting'), at(1, 'running')]) steps.helper(h)
    expect([steps.pending, steps.urgent]).toEqual([true, true])
    const first = steps.take()
    expect(waits(first)).toEqual(['h2 waiting', 'h1 running'])
    expect(steps.pending).toBe(false)
    steps.step({ id: 's1', state: 'running', tool: 'search_specs', helper: 'h1' })
    steps.helper(at(1, 'done', { result: 'Found.' }))
    steps.giveBack(first)
    const second = steps.take()
    expect(waits(second)).toEqual(['h2 waiting', 'start', 'h1 done'])
    expect(second.changes.find((c) => c.is === 'start')).toMatchObject({ helper: 1 })
    // a step of a helper that the answer cannot have is the answer's own
    steps.step({ id: 's2', state: 'running', tool: 'search_specs', helper: 'h42' })
    expect('helper' in steps.take().changes[0]!).toBe(false)
  })
})
