/**
 * AUTO-1.1 and AUTO-1.2 without a database (agent-turn.ts, actor.ts): what an automation's `agent_prompt` turn may call
 * through the Specs MCP server, what it keeps for a person, what it lists, the reasons it is told, and whom its changes
 * are recorded as.
 */
import { describe, expect, test } from 'bun:test'
import { specsActorOf } from '../actor.ts'
import { automationHidesTool, automationHoldsCall, automationRefusalScope, automationToolPolicy, automationToolRefusal, confirmUnavailable, NO_NOTES, turnHidesTool, turnToolRefusal, type AgentTurnRef, type AutomationTurnRef } from '../agent-turn.ts'
import { SPECS_MCP_CHAT_ONLY_TOOLS } from '@nexgile/platform-client/mcp-tools'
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
  test("a running run: Allow is called, Deny is hidden and refused with the automation's reason, Confirm is listed and its calls kept for a person", () => {
    const t = turn()
    expect(automationToolRefusal(t, 'comment_on_document')).toBeNull()
    expect(automationToolRefusal(t, 'read_spec_document')).toBeNull()
    expect(automationToolRefusal(t, 'add_comment')).toBe('The automation "Design review" does not allow add_comment (its tool settings say Deny). Do not call it; say in your answer what you would have done.')
    // AUTO-1.2: Confirm is not refused; its call is held
    expect(automationToolRefusal(t, 'suggest_spec_change')).toBeNull()
    expect([automationHoldsCall(t, 'suggest_spec_change'), automationHoldsCall(t, 'comment_on_document'), automationHoldsCall(t, 'add_comment')]).toEqual([true, false, false])
    expect(confirmUnavailable(t, 'suggest_spec_change')).toBe(
      'The automation "Design review" needs a person\'s approval for suggest_spec_change, and approvals cannot be asked for here. Put what you would have done in your answer instead.',
    )
    expect([automationHidesTool(t, 'add_comment'), automationHidesTool(t, 'suggest_spec_change'), automationHidesTool(t, 'comment_on_document')]).toEqual([true, false, false])
    // a tool the run does not name (a tool added after the run started) is Deny
    expect([automationToolPolicy(t, 'list_feedback_themes'), automationHidesTool(t, 'list_feedback_themes')]).toEqual(['deny', true])
    expect(automationToolPolicy(t, 'constructor')).toBe('deny')
  })

  test('RPO-8: propose_document is kept for a person, also when the run says Allow; hidden and refused as Deny when the run does not name it', () => {
    const tool = 'propose_document'
    expect([automationToolPolicy(turn(), tool), automationHidesTool(turn(), tool), automationHoldsCall(turn(), tool)]).toEqual(['deny', true, false])
    expect(automationToolRefusal(turn(), tool)).toBe('The automation "Design review" does not allow propose_document (its tool settings say Deny). Do not call it; say in your answer what you would have done.')
    for (const policy of ['confirm', 'allow'] as const) {
      const t = turn(automation({ tools: { [tool]: policy } }))
      expect([automationToolPolicy(t, tool), automationHidesTool(t, tool), automationToolRefusal(t, tool), automationHoldsCall(t, tool)]).toEqual(['confirm', false, null, true])
    }
    const approved = turn(automation({ runStatus: 'waiting', approved: true, tools: { [tool]: 'confirm' } }))
    expect([automationToolRefusal(approved, tool), automationHoldsCall(approved, tool)]).toEqual([null, false])
    // an ended run says that first; a person's own turn may propose
    expect(automationToolRefusal(turn(automation({ runStatus: 'done', tools: { [tool]: 'confirm' } })), tool)).toBe('This automation run has ended; nothing more can be done from it.')
    expect(automationToolRefusal(turn(null), tool)).toBeNull()
  })

  test("the chat's other proposal tools (AGT-2.2, TST-2) are never an automation's: hidden and refused with why, whatever the run's tools say", () => {
    const reason = (tool: string) => `${tool} makes a proposal for the person reading the chat to apply, and nobody reads an automation's chat. Do not call it; say in your answer what you would have proposed.`
    for (const tool of ['propose_work_items', 'propose_rename', 'propose_move', 'propose_delete', 'propose_test_cases']) {
      expect([automationToolRefusal(turn(), tool), automationHidesTool(turn(), tool)]).toEqual([reason(tool), true])
      // a run whose stored tools name one as Allow still may not call it
      expect(automationToolRefusal(turn(automation({ tools: { [tool]: 'allow' } })), tool)).toBe(reason(tool))
    }
    // an ended run says that first
    expect(automationToolRefusal(turn(automation({ runStatus: 'done' })), 'propose_move')).toBe('This automation run has ended; nothing more can be done from it.')
    // a person's own turn may propose
    expect(automationToolRefusal(turn(null), 'propose_move')).toBeNull()
  })

  test("AGT-8: the web tools are never an automation's: hidden and refused with why, whatever the run's tools say, approved or not", () => {
    for (const tool of ['search_web', 'read_web_page']) {
      const reason = `${tool} reaches the web for a person who asks in the chat, and an automation's run does not search the web. Do not call it; answer from the project's sources.`
      expect([automationToolRefusal(turn(), tool), automationHidesTool(turn(), tool)]).toEqual([reason, true])
      expect(automationToolRefusal(turn(automation({ tools: { [tool]: 'allow' } })), tool)).toBe(reason)
      expect(automationToolRefusal(turn(automation({ tools: { [tool]: 'allow' }, approved: true })), tool)).toBe(reason)
      expect(automationToolRefusal(turn(null), tool)).toBeNull()
    }
  })

  test("GRN-2: the Questions card is never an automation's: hidden and refused, telling the agent to comment instead", () => {
    const reason = "Nobody reads an automation's chat to answer questions. Do not call ask_questions: leave each question as a comment on the document or work item it is about, if you may comment, or put it in your answer."
    expect([automationToolRefusal(turn(), 'ask_questions'), automationHidesTool(turn(), 'ask_questions')]).toEqual([reason, true])
    expect(automationToolRefusal(turn(automation({ tools: { ask_questions: 'allow' } })), 'ask_questions')).toBe(reason)
    expect(automationToolRefusal(turn(automation({ runStatus: 'done' })), 'ask_questions')).toBe('This automation run has ended; nothing more can be done from it.')
    expect(automationToolRefusal(turn(null), 'ask_questions')).toBeNull()
  })

  test("GRN-1.1: a guided workflow's progress is never an automation's: hidden and refused, approved or not, whatever the run's tools say", () => {
    const reason = (tool: string) => `${tool} keeps the progress of a guided workflow followed with the person reading the chat, and nobody reads an automation's chat. Do not call it.`
    for (const tool of ['get_workflow_state', 'set_workflow_state']) {
      expect([automationToolRefusal(turn(), tool), automationHidesTool(turn(), tool)]).toEqual([reason(tool), true])
      expect(automationToolRefusal(turn(automation({ tools: { [tool]: 'allow' } })), tool)).toBe(reason(tool))
      expect(automationToolRefusal(turn(automation({ runStatus: 'waiting', approved: true, tools: { [tool]: 'confirm' } })), tool)).toBe(reason(tool))
      expect(automationToolRefusal(turn(automation({ runStatus: 'done' })), tool)).toBe('This automation run has ended; nothing more can be done from it.')
      // a person's own turn follows the workflow
      expect([automationToolRefusal(turn(null), tool), automationHidesTool(turn(null), tool)]).toEqual([null, false])
    }
  })

  test("TST-5: file_bug is never an automation's (its policy cannot name it): hidden and refused as Deny; a person's turn has it", () => {
    expect([automationToolPolicy(turn(), 'file_bug'), automationHidesTool(turn(), 'file_bug')]).toEqual(['deny', true])
    expect(automationToolRefusal(turn(), 'file_bug')).toBe('The automation "Design review" does not allow file_bug (its tool settings say Deny). Do not call it; say in your answer what you would have done.')
    expect(automationHoldsCall(turn(), 'file_bug')).toBe(false)
    expect([automationToolRefusal(turn(null), 'file_bug'), automationHidesTool(turn(null), 'file_bug')]).toEqual([null, false])
  })

  test("IMP-10: report_security_finding is every automation's, whatever its tools say: listed, called and never held; not once the run ended or is gone", () => {
    const tool = 'report_security_finding'
    for (const tools of [{}, { [tool]: 'deny' }, { [tool]: 'confirm' }] as Array<AutomationTurnRef['tools']>) {
      const t = turn(automation({ tools }))
      expect([automationToolPolicy(t, tool), automationHidesTool(t, tool), automationToolRefusal(t, tool), automationHoldsCall(t, tool)]).toEqual(['allow', false, null, false])
    }
    expect(automationToolRefusal(turn(automation({ runStatus: 'done' })), tool)).toBe('This automation run has ended; nothing more can be done from it.')
    expect(automationToolRefusal(turn(automation({ runStatus: null })), tool)).toBe('This automation run is gone (the automation was deleted); nothing more can be done from it.')
    expect(automationToolRefusal(turn(null), tool)).toBeNull()
  })

  test("LRN-3: note_for_next_run goes with the automation's notes, whatever its tools say: never held, hidden from a run without notes and from every other chat", () => {
    const tool = 'note_for_next_run'
    for (const tools of [{}, { [tool]: 'deny' }, { [tool]: 'confirm' }] as Array<AutomationTurnRef['tools']>) {
      const t = turn(automation({ tools, keepsNotes: true }))
      expect([automationToolPolicy(t, tool), turnHidesTool(t, tool), turnToolRefusal(t, tool), automationHoldsCall(t, tool)]).toEqual(['allow', false, null, false])
    }
    // a Test, or the switch "Do not keep notes"
    const without = turn(automation({ tools: { [tool]: 'allow' } }))
    expect([automationToolPolicy(without, tool), turnHidesTool(without, tool), turnToolRefusal(without, tool)]).toEqual(['deny', true, NO_NOTES])
    expect(turnToolRefusal(turn(automation({ runStatus: 'succeeded', keepsNotes: true })), tool)).toBe('This automation run has ended; nothing more can be done from it.')
    // a person who goes on with the chat of a run, and one in any other chat
    const after = { ...turn(null), afterRun: { automationId: AUTOMATION, runId: RUN } }
    expect([turnHidesTool(after, tool), turnToolRefusal(after, tool)]).toEqual([false, null])
    for (const t of [turn(null), null]) expect([turnHidesTool(t, tool), turnToolRefusal(t, tool)]).toEqual([true, expect.stringContaining('belongs to no run of an automation')])
    expect([turnHidesTool(null, 'comment_on_document'), turnToolRefusal(turn(null), 'comment_on_document')]).toEqual([false, null])
  })

  test('LRN-4: the tools of Improve our skills go with its runs, whatever their tools say: each answer has its own, and nothing else has any', () => {
    const [reads, notes, proposes] = ['read_learning_places', 'note_learning_patterns', 'propose_improvement'] as const
    const tools = { [notes]: 'deny', [proposes]: 'confirm' } as AutomationTurnRef['tools']
    const of = (learning: 'reading' | 'proposing' | undefined) => {
      const t = turn(automation({ tools, ...(learning ? { learning } : {}) }))
      return [reads, notes, proposes].map((tool) => [automationToolPolicy(t, tool), turnHidesTool(t, tool), automationHoldsCall(t, tool)])
    }
    const [has, not] = [['allow', false, false], ['deny', true, false]]
    expect(of('reading')).toEqual([has, has, not] as never)
    expect(of('proposing')).toEqual([has, not, has] as never)
    expect(of(undefined)).toEqual([not, not, not] as never)
    const why = (over: Partial<AutomationTurnRef>, tool: string) => turnToolRefusal(turn(automation(over)), tool)
    expect(why({ learning: 'reading' }, proposes)).toContain('The reading is not done')
    expect(why({ learning: 'proposing' }, notes)).toContain('The reading is done')
    for (const tool of [reads, notes, proposes]) {
      expect(why({}, tool)).toContain('"Improve our skills"')
      expect(why({ learning: 'reading', runStatus: 'succeeded' }, tool)).toBe('This automation run has ended; nothing more can be done from it.')
      for (const t of [turn(null), null, { ...turn(null), afterRun: { automationId: AUTOMATION, runId: RUN } }]) expect([turnHidesTool(t, tool), turnToolRefusal(t, tool)]).toEqual([true, expect.stringContaining('"Improve our skills"')])
    }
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

  test('AUTO-1.2: an approved call runs while its run runs or waits, whatever its policy, and is never held again; not once the run ended', () => {
    for (const runStatus of ['running', 'waiting']) {
      const approved = turn(automation({ runStatus, approved: true }))
      expect(automationToolRefusal(approved, 'suggest_spec_change')).toBeNull()
      expect(automationHoldsCall(approved, 'suggest_spec_change')).toBe(false)
    }
    // a running run's own turn: a waiting run calls nothing (its answer ended)
    expect(automationToolRefusal(turn(automation({ runStatus: 'waiting' })), 'read_spec_document')).toBe('This automation run has ended; nothing more can be done from it.')
    for (const runStatus of ['canceled', 'succeeded', 'failed']) {
      expect(automationToolRefusal(turn(automation({ runStatus, approved: true })), 'suggest_spec_change')).toBe('This automation run has ended; nothing more can be done from it.')
    }
    expect(automationToolRefusal(turn(automation({ runStatus: null, approved: true })), 'suggest_spec_change')).toBe('This automation run is gone (the automation was deleted); nothing more can be done from it.')
    // AGT-2.2's proposal tools and GRN-2's ask_questions are never an automation's, approved or not (nor AGT-8's web
    // tools, with their own reason, tested above)
    for (const tool of SPECS_MCP_CHAT_ONLY_TOOLS.filter((t) => t !== 'search_web' && t !== 'read_web_page' && t !== 'propose_document')) {
      expect(automationToolRefusal(turn(automation({ runStatus: 'waiting', approved: true, tools: { [tool]: 'confirm' } })), tool)?.toLowerCase()).toContain("nobody reads an automation's chat")
    }
    expect(automationToolRefusal(turn(automation({ runStatus: 'running', approved: true, tools: { ask_questions: 'confirm' } })), 'ask_questions')).toStartWith("Nobody reads an automation's chat to answer questions.")
  })

  test("a person's turn and any other client: none of this applies", () => {
    for (const t of [turn(null), null]) {
      expect(automationToolRefusal(t, 'add_comment')).toBeNull()
      expect(automationToolPolicy(t, 'add_comment')).toBeNull()
      expect(automationHidesTool(t, 'add_comment')).toBe(false)
      expect(automationHoldsCall(t, 'suggest_spec_change')).toBe(false)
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
