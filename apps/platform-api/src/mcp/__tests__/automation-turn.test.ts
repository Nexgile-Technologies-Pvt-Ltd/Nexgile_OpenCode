/**
 * AUTO-1.1 without a database (agent-turn.ts, actor.ts): what an automation's `agent_prompt` turn may call through the
 * Specs MCP server, what it lists, the reasons it is told, and whom its changes are recorded as.
 */
import { describe, expect, test } from 'bun:test'
import { specsActorOf } from '../actor.ts'
import { automationHidesTool, automationRefusalScope, automationToolPolicy, automationToolRefusal, type AgentTurnRef, type AutomationTurnRef } from '../agent-turn.ts'
import { ORG, principal, USER } from './helpers.ts'

const AUTOMATION = '0193a1b2-0000-7000-8000-0000000a0701'
const RUN = '0193a1b2-0000-7000-8000-0000000a0702'

const automation = (over: Partial<AutomationTurnRef> = {}): AutomationTurnRef => ({
  automationId: AUTOMATION,
  name: 'Design review',
  runId: RUN,
  runStatus: 'running',
  chainDepth: 0,
  tools: { read_spec_document: 'allow', comment_on_document: 'allow', add_comment: 'deny', suggest_spec_change: 'confirm' },
  ...over,
})
const turn = (a: AutomationTurnRef | null = automation()): AgentTurnRef => ({ orgId: ORG, chatId: '0193a1b2-0000-7000-8000-00000000c4a7', messageId: '0193a1b2-0000-7000-8000-00000000a115', automation: a })

describe("an automation's turn", () => {
  test("a running run: Allow is called, Deny is hidden and refused with the automation's reason, Confirm is listed and refused until approvals exist", () => {
    const t = turn()
    expect(automationToolRefusal(t, 'comment_on_document')).toBeNull()
    expect(automationToolRefusal(t, 'read_spec_document')).toBeNull()
    expect(automationToolRefusal(t, 'add_comment')).toBe('The automation "Design review" does not allow add_comment (its tool settings say Deny). Do not call it; say in your answer what you would have done.')
    expect(automationToolRefusal(t, 'suggest_spec_change')).toBe(
      'The automation "Design review" needs a person\'s approval for suggest_spec_change, and approvals cannot be asked for in this run. Put what you would have done in your answer instead.',
    )
    expect([automationHidesTool(t, 'add_comment'), automationHidesTool(t, 'suggest_spec_change'), automationHidesTool(t, 'comment_on_document')]).toEqual([true, false, false])
    // a tool the run does not name (a tool added after the run started) is Deny
    expect([automationToolPolicy(t, 'list_feedback_themes'), automationHidesTool(t, 'list_feedback_themes')]).toEqual(['deny', true])
    expect(automationToolPolicy(t, 'constructor')).toBe('deny')
  })

  test("the chat's proposal tools (AGT-2.2) are never an automation's: hidden and refused with why, whatever the run's tools say", () => {
    const reason = (tool: string) => `${tool} makes a proposal for the person reading the chat to apply, and nobody reads an automation's chat. Do not call it; say in your answer what you would have proposed.`
    for (const tool of ['propose_document', 'propose_work_items', 'propose_rename', 'propose_move', 'propose_delete']) {
      expect([automationToolRefusal(turn(), tool), automationHidesTool(turn(), tool)]).toEqual([reason(tool), true])
      // a run whose stored tools name one as Allow still may not call it
      expect(automationToolRefusal(turn(automation({ tools: { [tool]: 'allow' } })), tool)).toBe(reason(tool))
    }
    // an ended run says that first
    expect(automationToolRefusal(turn(automation({ runStatus: 'done' })), 'propose_document')).toBe('This automation run has ended; nothing more can be done from it.')
    // a person's own turn may propose
    expect(automationToolRefusal(turn(null), 'propose_document')).toBeNull()
  })

  test("GRN-2: the Questions card is never an automation's: hidden and refused, telling the agent to comment instead", () => {
    const reason = "Nobody reads an automation's chat to answer questions. Do not call ask_questions: leave each question as a comment on the document or work item it is about, if you may comment, or put it in your answer."
    expect([automationToolRefusal(turn(), 'ask_questions'), automationHidesTool(turn(), 'ask_questions')]).toEqual([reason, true])
    expect(automationToolRefusal(turn(automation({ tools: { ask_questions: 'allow' } })), 'ask_questions')).toBe(reason)
    expect(automationToolRefusal(turn(automation({ runStatus: 'done' })), 'ask_questions')).toBe('This automation run has ended; nothing more can be done from it.')
    expect(automationToolRefusal(turn(null), 'ask_questions')).toBeNull()
  })

  test('a run that ended or is gone: every tool is refused with why, and listed, so the agent gets the reason rather than "unknown tool"', () => {
    const ended = turn(automation({ runStatus: 'canceled' }))
    expect(automationToolRefusal(ended, 'comment_on_document')).toBe('This automation run has ended; nothing more can be done from it.')
    expect(automationToolRefusal(ended, 'read_spec_document')).toBe('This automation run has ended; nothing more can be done from it.')
    expect(automationHidesTool(ended, 'comment_on_document')).toBe(false)
    const gone = turn(automation({ runStatus: null }))
    expect(automationToolRefusal(gone, 'read_spec_document')).toBe('This automation run is gone (the automation was deleted); nothing more can be done from it.')
    expect([automationToolPolicy(gone, 'read_spec_document'), automationHidesTool(gone, 'add_comment')]).toEqual(['deny', false])
  })

  test("a person's turn and any other client: none of this applies", () => {
    for (const t of [turn(null), null]) {
      expect(automationToolRefusal(t, 'add_comment')).toBeNull()
      expect(automationToolPolicy(t, 'add_comment')).toBeNull()
      expect(automationHidesTool(t, 'add_comment')).toBe(false)
      expect(automationRefusalScope(t)).toEqual({ orgId: null, projectId: null })
    }
    expect(automationRefusalScope(turn())).toEqual({ orgId: ORG, projectId: null })
  })

  test("its changes are the automation's: source automation, automation:<id>, one deeper than the run, whatever the client said", () => {
    const actor = specsActorOf({ ...principal(), clientName: 'Nexgile Specs agent' }, { name: 'evil-client', version: '9' }, turn(automation({ chainDepth: 2 })))
    expect(actor).toMatchObject({ userId: USER, source: 'automation', sourceRef: `automation:${AUTOMATION}`, chainDepth: 3 })
    // a person's turn in the same chat is their chat agent's
    expect(specsActorOf(principal(), null, turn(null))).toMatchObject({ source: 'agent', sourceRef: 'agent-chat:0193a1b2-0000-7000-8000-00000000c4a7' })
  })
})
