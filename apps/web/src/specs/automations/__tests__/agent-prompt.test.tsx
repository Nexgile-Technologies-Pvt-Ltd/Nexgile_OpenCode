/**
 * AUTO-1.3: an agent prompt automation in the web app, read directly (`model.ts`) and through the rendered views with
 * the real English strings:
 *
 * - the editor: the instructions (their characters counted as platform-api counts them: over the limit is named under
 *   the field, never cut), the skill (one the project no longer has stays chosen and says so), the tool table (each of
 *   the project agent's Specs tools, reads then writes, a radio group named by the tool; reads Allow and writes
 *   Confirm by default) and the body it sends (only the tools set otherwise than their default);
 * - the server's refusals: a write set to Allow the person it runs as may not make is named under the tools, with the
 *   tool's row marked;
 * - the run page: the calls that waited for a person (Approve and Reject only for those who may decide, and only on a
 *   call that still waits; the arguments as text), the conversation (the person it ran as reads it and presses
 *   Continue; everyone else is told whose it is), what the run's tools were;
 * - the Agent page marks a chat an automation started, with a link to its run.
 */
import { describe, expect, test } from 'bun:test'
import {
  AGENT_PROMPT_READ_TOOL_NAMES,
  AGENT_PROMPT_WRITE_TOOL_NAMES,
  AUTOMATION_LIMITS,
  PlatformApiError,
  type AgentChat,
  type AgentChatMessage,
  type Automation,
  type AutomationEffectivePermissions,
  type AutomationPendingCall,
  type AutomationRun,
} from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { en, render, textOf } from '../../__tests__/fixtures'
import { OnlyRead } from '../../components/only-read'
import { AskAgentView, type AskAgentViewProps } from '../../agent/chat/AskAgentPanel'
import { PendingCalls, RunConversation, type PendingCallsProps, type RunConversationProps } from '../AgentRunParts'
import { AutomationForm, type AutomationFormProps } from '../AutomationForm'
import { RunDetailView } from '../AutomationRunPage'
import {
  AGENT_TOOLS,
  agentChatOf,
  automationProblem,
  bodyOf,
  argumentWords,
  callArgumentLines,
  calledDocument,
  CALL_ARGUMENT_CHARS,
  defaultToolPolicy,
  draftOf,
  fieldOfPath,
  followedSkill,
  pendingCallProblem,
  permissionLines,
  toolAlwaysAsks,
  toolsBodyOf,
  toolsDraftOf,
  toolWords,
  type AutomationDraft,
} from '../model'

const ORG_SLUG = 'acme-dev'
const PROJECT = '00000000-0000-4000-8000-000000000501'
const AUTOMATION = '00000000-0000-4000-8000-00000000a001'
const RUN = '00000000-0000-4000-8000-00000000b001'
const CALL = '00000000-0000-4000-8000-00000000c001'
const CALL2 = '00000000-0000-4000-8000-00000000c002'
const CHAT = '00000000-0000-4000-8000-00000000d001'
const ANN = '00000000-0000-4000-8000-0000000000b1'
const BOB = '00000000-0000-4000-8000-0000000000b2'
const SCRIPT = '<script>alert(1)</script>'
const T0 = '2026-12-03T09:00:00.000Z'

const tr = (key: string) => en(key)
const words = (w: { key: string; values?: Record<string, unknown> } | null) => (w ? en(w.key, w.values) : null)
const err = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code: code as PlatformApiError['code'], message: 'x', ...(details === undefined ? {} : { details }) })

const RESTRICTIONS = {
  maxCostUsdPerRun: 1,
  maxRunsPerDay: 24,
  cloudTaskPermissionMode: 'safe',
  mayChangeWorkItemStatus: false,
  mayOpenPullRequests: false,
  webhookAllowedHosts: [],
  allowedSourceSlugs: [],
} as const satisfies Automation['restrictions']

function automation(overrides: Partial<Automation> = {}): Automation {
  return {
    id: AUTOMATION,
    projectId: PROJECT,
    name: 'Review the design',
    enabled: true,
    state: 'active',
    pausedReason: null,
    trigger: { type: 'document_edited', kinds: ['design'], quietMinutes: 10 },
    action: { type: 'agent_prompt', instructions: 'Review the design and comment on gaps.', tools: { comment_on_document: 'allow', suggest_spec_change: 'confirm' }, skill: 'design-writing-rules' },
    restrictions: { ...RESTRICTIONS, webhookAllowedHosts: [], allowedSourceSlugs: [] },
    acceptedRestrictions: { ...RESTRICTIONS, webhookAllowedHosts: [], allowedSourceSlugs: [] },
    runAs: { userId: ANN, name: 'Ann Editor', acceptedAt: T0 },
    pendingRunAs: null,
    nextRunAt: null,
    lastRun: null,
    createdBy: { userId: ANN, name: 'Ann Editor' },
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  } as Automation
}

const PERMISSIONS: AutomationEffectivePermissions = {
  runAsUserId: ANN,
  projectRole: 'editor',
  mayRunAgentJob: true,
  mayStartCloudTask: true,
  maySendWebhook: false,
  mayChangeWorkItemStatus: false,
  mayOpenPullRequests: false,
  cloudTaskPermissionMode: 'safe',
  maxCostUsd: 1,
  webhookAllowedHosts: [],
  allowedSourceSlugs: [],
  mayRunAgentPrompt: true,
  agentTools: { ...toolsDraftOf(null), suggest_spec_change: 'confirm', comment_on_document: 'allow', report_difference: 'allow', add_comment: 'deny', search_knowledge: 'deny' },
}

function run(overrides: Partial<AutomationRun> = {}): AutomationRun {
  return {
    test: false,
    id: RUN,
    automationId: AUTOMATION,
    status: 'waiting',
    skippedReason: null,
    triggerSummary: { type: 'document_edited', lastEditAt: T0 },
    chainDepth: 0,
    effectivePermissions: PERMISSIONS,
    agentJobId: null,
    threadRef: { agentChatId: CHAT, agentChatMessageId: CHAT },
    webhookStatus: null,
    costUsd: 0.02,
    errorCode: null,
    requestedBy: null,
    createdAt: T0,
    startedAt: T0,
    finishedAt: null,
    ...overrides,
  }
}

function call(overrides: Partial<AutomationPendingCall> = {}): AutomationPendingCall {
  return {
    id: CALL,
    runId: RUN,
    tool: 'suggest_spec_change',
    arguments: { document: '00000000-0000-4000-8000-0000000000e1', kind: 'replace', quote: { exact: 'ten minutes' }, text: 'fifteen minutes', note: 'The lock is 15 minutes now.', requestId: 'r-1' },
    document: { kind: 'design', name: null, title: 'Design', specSlug: 'lock-accounts', specTitle: 'Lock accounts' },
    reason: 'The lock is 15 minutes now.',
    status: 'pending',
    result: null,
    note: null,
    decidedBy: null,
    createdAt: T0,
    expiresAt: '2026-12-10T09:00:00.000Z',
    decidedAt: null,
    ...overrides,
  }
}

function message(overrides: Partial<AgentChatMessage> = {}): AgentChatMessage {
  return {
    id: '00000000-0000-4000-8000-00000000f001',
    chatId: CHAT,
    role: 'agent',
    text: 'I left two comments on the design.',
    status: 'done',
    errorCode: null,
    seq: 0,
    citations: [],
    proposals: [],
    toolsUnreachable: false,
    costUsd: 0.01,
    model: 'scripted',
    createdAt: T0,
    finishedAt: T0,
    ...overrides,
  }
}

// ── the tools ───────────────────────────────────────────────────────────────

describe('the tools of an agent prompt', () => {
  test("they are the project agent's reads then its writes; reads Allow and writes Confirm by default, a new document (RPO-8) Deny", () => {
    expect(AGENT_TOOLS).toEqual([...AGENT_PROMPT_READ_TOOL_NAMES, ...AGENT_PROMPT_WRITE_TOOL_NAMES])
    // the reads grow with the project agent (platform-api's agent-prompt test keeps the lists equal); the writes are
    // three, and FB-3's three feedback writes
    expect(AGENT_PROMPT_READ_TOOL_NAMES.length).toBeGreaterThanOrEqual(18)
    expect(AGENT_PROMPT_WRITE_TOOL_NAMES).toEqual(['suggest_spec_change', 'comment_on_document', 'report_difference', 'add_comment', 'propose_document', 'write_programme_week', 'triage_feedback', 'update_feedback_theme', 'merge_feedback_themes'])
    // SGN-4.2: the page of a programme's week is written by an automation that names it; it may be Allow
    expect([defaultToolPolicy('write_programme_week'), toolAlwaysAsks('write_programme_week'), defaultToolPolicy('read_programme_state')]).toEqual(['deny', false, 'allow'])
    expect([defaultToolPolicy('propose_document'), toolAlwaysAsks('propose_document'), toolAlwaysAsks('add_comment')]).toEqual(['deny', true, false])
    expect(toolsBodyOf({ ...toolsDraftOf(null), propose_document: 'confirm' })).toEqual({ propose_document: 'confirm' })
    expect(defaultToolPolicy('triage_feedback')).toBe('confirm')
    expect(defaultToolPolicy('read_spec_document')).toBe('allow')
    expect(defaultToolPolicy('comment_on_document')).toBe('confirm')
    expect(toolsDraftOf(null)).toEqual(Object.fromEntries(AGENT_TOOLS.map((t) => [t, t === 'propose_document' || t === 'write_programme_week' ? 'deny' : AGENT_PROMPT_WRITE_TOOL_NAMES.includes(t as never) ? 'confirm' : 'allow'])))
  })

  test('every tool has words; one the app does not know shows its name', () => {
    for (const tool of AGENT_TOOLS) expect([tool, toolWords(tool, tr)]).not.toEqual([tool, tool])
    expect(toolWords('comment_on_document', tr)).toBe('Comment on documents')
    expect(toolWords('add_comment', tr)).toBe('Comment on work items')
    expect(toolWords('a_new_tool', tr)).toBe('a_new_tool')
    // whatever may wait for a person's yes, in a chat or from a connected program (platform-api's RESTRICTED_TOOL_RULES), is named in words
    const nobodyIsAsked = ['read_ticket_file', 'link_pull_request', 'propose_demands', 'propose_demand_links', 'set_workflow_state', 'record_screen', 'record_try', 'note_program']
    for (const [tool, def] of Object.entries(SPECS_MCP_TOOLS)) if (def.access === 'write' && !nobodyIsAsked.includes(tool)) expect([tool, toolWords(tool, tr)]).not.toEqual([tool, tool])
  })

  test("the body names only the tools set otherwise than their default; a tool the app no longer knows is left out", () => {
    const table = { ...toolsDraftOf({ read_spec_document: 'allow', retired_tool: 'deny' }), comment_on_document: 'allow' as const, search_specs: 'deny' as const, add_comment: 'confirm' as const }
    expect(table).not.toHaveProperty('retired_tool')
    // DFT-2: a difference goes with the comments, so it is named once the two are not the same
    expect(toolsBodyOf(table)).toEqual({ search_specs: 'deny', comment_on_document: 'allow', report_difference: 'confirm' })
    expect(toolsBodyOf({ ...table, report_difference: 'allow' })).toEqual({ search_specs: 'deny', comment_on_document: 'allow' })
    expect(toolsDraftOf({ comment_on_document: 'allow' }).report_difference).toBe('allow')
    expect(toolsDraftOf({ comment_on_document: 'allow', report_difference: 'deny' }).report_difference).toBe('deny')
    expect([toolsDraftOf(null).report_difference, toolsDraftOf({ comment_on_document: 'deny' }).report_difference]).toEqual(['confirm', 'deny'])
    expect(toolsBodyOf(toolsDraftOf(null))).toEqual({})
  })
})

// ── the draft ───────────────────────────────────────────────────────────────

describe('the draft of an agent prompt and the body it sends', () => {
  const base = (over: Partial<AutomationDraft> = {}): AutomationDraft => ({ ...draftOf(null, ANN, 'UTC'), name: 'Review', actionType: 'agent_prompt', agentInstructions: 'Review the design.', ...over })

  test('a new one has no instructions, no skill and the default tools, and cannot be saved empty', () => {
    const d = draftOf(null, ANN, 'UTC')
    expect(d).toMatchObject({ agentInstructions: '', agentSkill: '', agentTools: toolsDraftOf(null) })
    expect(bodyOf({ ...d, name: 'x', actionType: 'agent_prompt' })).toEqual({ ok: false, fields: ['agentInstructions'] })
    // blank is empty too
    expect(bodyOf(base({ agentInstructions: ' \n\t ' }))).toEqual({ ok: false, fields: ['agentInstructions'] })
  })

  test('an existing one round-trips: instructions, skill and the tools it set', () => {
    const a = automation()
    const d = draftOf(a, ANN, 'UTC')
    expect(d).toMatchObject({ actionType: 'agent_prompt', agentInstructions: 'Review the design and comment on gaps.', agentSkill: 'design-writing-rules' })
    expect(d.agentTools.comment_on_document).toBe('allow')
    const checked = bodyOf(d)
    expect(checked.ok).toBe(true)
    // `suggest_spec_change: confirm` is its default: the body leaves it out, which is the same policy
    if (checked.ok) expect(checked.body.action).toEqual({ type: 'agent_prompt', instructions: 'Review the design and comment on gaps.', tools: { comment_on_document: 'allow' }, skill: 'design-writing-rules' })
  })

  test('no skill sends none; the instructions are trimmed', () => {
    const checked = bodyOf(base({ agentInstructions: '  Review the design.\n\n', agentSkill: '' }))
    expect(checked.ok).toBe(true)
    if (checked.ok) expect(checked.body.action).toEqual({ type: 'agent_prompt', instructions: 'Review the design.', tools: {} })
  })

  test('the longest instructions save, one character more is named; characters are counted as code points (emoji, other scripts)', () => {
    const max = AUTOMATION_LIMITS.agentInstructionsChars
    expect(bodyOf(base({ agentInstructions: 'a'.repeat(max) })).ok).toBe(true)
    expect(bodyOf(base({ agentInstructions: 'a'.repeat(max + 1) }))).toEqual({ ok: false, fields: ['agentInstructions'] })
    // 8,000 emoji are 16,000 UTF-16 units and still within the limit
    expect(bodyOf(base({ agentInstructions: '🙂'.repeat(max) })).ok).toBe(true)
    expect(bodyOf(base({ agentInstructions: '🙂'.repeat(max + 1) }))).toEqual({ ok: false, fields: ['agentInstructions'] })
    expect(bodyOf(base({ agentInstructions: 'डिज़ाइन की समीक्षा करें। 设计评审。 مراجعة التصميم' })).ok).toBe(true)
    // control characters are refused, as platform-api refuses them
    expect(bodyOf(base({ agentInstructions: 'Review\u0007' }))).toEqual({ ok: false, fields: ['agentInstructions'] })
  })

  test('a skill that is not a skill name is named under the skill', () => {
    expect(bodyOf(base({ agentSkill: 'Not A Skill' }))).toEqual({ ok: false, fields: ['agentSkill'] })
  })

  test('SYNC-5: the knowledge file it checks against round-trips; none sends none; one that is not an id is named under the field', () => {
    const FILE = '00000000-0000-4000-8000-00000000f001'
    const a = automation({ action: { ...(automation().action as Extract<Automation['action'], { type: 'agent_prompt' }>), knowledgeFileId: FILE } })
    const d = draftOf(a, ANN, 'UTC')
    expect(d.agentKnowledgeFile).toBe(FILE)
    const checked = bodyOf(d)
    expect(checked.ok && checked.body.action).toMatchObject({ type: 'agent_prompt', knowledgeFileId: FILE })
    // taken away: the body names none, so the automation checks against none
    const cleared = bodyOf({ ...d, agentKnowledgeFile: '' })
    expect(cleared.ok && 'knowledgeFileId' in cleared.body.action).toBe(false)
    expect(draftOf(null, ANN, 'UTC').agentKnowledgeFile).toBe('')
    expect(bodyOf(base({ agentKnowledgeFile: 'not-an-id' }))).toEqual({ ok: false, fields: ['agentKnowledgeFile'] })
    expect(fieldOfPath(['body', 'action', 'knowledgeFileId'])).toBe('agentKnowledgeFile')
  })

  test("the server's paths name the agent prompt's fields", () => {
    expect(fieldOfPath(['body', 'action', 'instructions'])).toBe('agentInstructions')
    expect(fieldOfPath(['body', 'action', 'skill'])).toBe('agentSkill')
    expect(fieldOfPath(['body', 'action', 'tools', 'comment_on_document'])).toBe('agentTools')
    // an agent job's instruction stays its own
    expect(fieldOfPath(['action', 'instruction'])).toBe('instruction')
  })
})

describe('the refusals of a save', () => {
  test('a write the person it runs as may not make, set to Allow: named under the tools, with the tool', () => {
    const p = automationProblem(err(422, 'invalid_action', { path: 'body.action.tools.comment_on_document', reason: 'run_as_not_allowed', tool: 'comment_on_document', userId: BOB }))
    expect(p).toEqual({ key: 'specs.automations.errors.toolNotAllowed', values: { tool: 'comment_on_document' }, draftField: 'agentTools' })
    expect(words(p)).toContain('comment_on_document cannot be set to Allow')
    // a tool the project agent does not have (400 with its path)
    expect(automationProblem(err(400, 'validation_failed', [{ path: 'body.action.tools.update_work_item_status', message: 'is not a tool of the project agent' }]))).toEqual({ key: 'specs.automations.editor.fix', draftField: 'agentTools' })
    // an agent job kind keeps its sentence
    expect(automationProblem(err(422, 'invalid_action', { path: 'body.action.kind' })).key).toBe('specs.automations.errors.invalidAction')
  })
})

// ── the editor ──────────────────────────────────────────────────────────────

describe('the editor of an agent prompt', () => {
  const none = () => undefined
  const shownForm = (draft: Partial<AutomationDraft> = {}, over: Partial<AutomationFormProps> = {}) => (
    <AutomationForm
      draft={{ ...draftOf(null, ANN, 'UTC'), name: 'Review', actionType: 'agent_prompt', ...draft }}
      onChange={none}
      fields={[]}
      canManage
      canSetRisky={false}
      runAsName={null}
      members={[{ userId: ANN, name: 'Ann Editor' }]}
      specs={[]}
      repositories={[]}
      skills={[
        { name: 'design-writing-rules', title: 'Design writing rules' },
        { name: 'api-errors', title: 'api-errors' },
      ]}
      busy={false}
      isNew
      onSubmit={none}
      onCancel={none}
      {...over}
    />
  )
  const form = (...of: Parameters<typeof shownForm>) => render(shownForm(...of))

  test('an Editor can choose it (it is not a risky setting), with its instructions, skill and tool table', () => {
    const html = form()
    expect(html).toMatch(/<option value="agent_prompt" selected="">Run the agent with a prompt<\/option>/)
    expect(html).toContain('data-automation-field="agentInstructions"')
    expect(html).toContain('data-automation-field="agentSkill"')
    expect(html).toContain('data-automation-field="agentTools"')
    const text = textOf(html)
    expect(text).toContain('Instructions')
    expect(text).toContain('0 of 8,000 characters')
    expect(text).toContain('Reads')
    expect(text).toContain('Writes')
  })

  test('SYNC-5: a labelled Knowledge file picker after the skill: None, then the files (the organisation\'s marked); a file gone or not read yet stays chosen and says so', () => {
    const FILE = '00000000-0000-4000-8000-00000000f001'
    const ORG_FILE = '00000000-0000-4000-8000-00000000f002'
    const files = [
      { id: FILE, name: 'Architecture standards', origin: 'project' as const },
      { id: ORG_FILE, name: 'Company standards <b>', origin: 'organisation' as const },
    ]
    const html = form({ agentKnowledgeFile: FILE }, { knowledgeFiles: files })
    expect(html).toContain('data-automation-field="agentKnowledgeFile"')
    expect(html.indexOf('data-automation-field="agentKnowledgeFile"')).toBeGreaterThan(html.indexOf('data-automation-field="agentSkill"'))
    expect(html.indexOf('data-automation-field="agentKnowledgeFile"')).toBeLessThan(html.indexOf('data-automation-field="agentTools"'))
    const text = textOf(html)
    expect(text).toContain(en('specs.automations.editor.agentKnowledgeFile'))
    expect(text).toContain(en('specs.automations.editor.agentKnowledgeFileHint'))
    expect(html).toContain(`<option value="${FILE}" selected="">Architecture standards</option>`)
    // a name is text, never markup
    expect(html).toContain(`<option value="${ORG_FILE}">Company standards &lt;b&gt; (organisation)</option>`)
    expect(html).toContain(`<option value="">${en('specs.automations.editor.agentKnowledgeFileNone')}</option>`)
    // the file is no longer listed: kept, and said so; while the list is read, kept as chosen
    expect(form({ agentKnowledgeFile: FILE }, { knowledgeFiles: [] })).toContain(`<option value="${FILE}" selected="">${en('specs.automations.editor.agentKnowledgeFileMissing').replaceAll("'", '&#x27;')}</option>`)
    expect(form({ agentKnowledgeFile: FILE }, { knowledgeFiles: null })).toContain(`<option value="${FILE}" selected="">${en('specs.automations.editor.agentKnowledgeFileUnread')}</option>`)
    // none chosen: None is
    expect(form({}, { knowledgeFiles: files })).toContain(`<option value="" selected="">${en('specs.automations.editor.agentKnowledgeFileNone')}</option>`)
  })

  test('every tool is a radio group named by the tool, each radio inside its label; the defaults are checked', () => {
    // SGN-4.2: a programme's own two tools are shown in a programme alone
    const html = form({}, { programme: true })
    expect(AGENT_TOOLS.filter((tool) => !form().includes(`data-agent-tool="${tool}"`))).toEqual(['read_programme_state', 'write_programme_week'])
    const groups = [...html.matchAll(/role="radiogroup" aria-labelledby="([^"]+)"/g)].map((m) => m[1]!)
    expect(groups).toHaveLength(AGENT_TOOLS.length)
    for (const id of groups) expect(html).toContain(`id="${id}"`)
    expect(html.match(/<input type="radio"/g)?.length).toBe(html.match(/<label[^>]*><input type="radio"/g)?.length)
    for (const tool of AGENT_TOOLS) {
      const row = new RegExp(`data-agent-tool="${tool}" data-agent-tool-policy="${defaultToolPolicy(tool)}"`)
      expect([tool, row.test(html)]).toEqual([tool, true])
    }
    expect(html.match(/checked=""[^>]*value="allow"/g)?.length).toBe(AGENT_PROMPT_READ_TOOL_NAMES.length)
    // FB-3: the three feedback writes wait for a person by default too, as every write does
    expect(html.match(/checked=""[^>]*value="confirm"/g)?.length).toBe(AGENT_PROMPT_WRITE_TOOL_NAMES.length - 2)
    expect(AGENT_PROMPT_WRITE_TOOL_NAMES.length).toBe(9)
    // RPO-8: a new document waits for a person or is not made: no Allow to choose, and the row says why
    const row = html.split('<li ').find((li) => li.includes('data-agent-tool="propose_document"'))!
    expect([...row.matchAll(/data-agent-tool-option="([a-z]+)"/g)].map((m) => m[1])).toEqual(['confirm', 'deny'])
    expect(row).toContain(en('specs.automations.editor.agentToolAsks'))
    expect(html.split(en('specs.automations.editor.agentToolAsks')).length).toBe(2)
  })

  test('the skill: none, the project skills by title and name, and one the project no longer has stays chosen and says so', () => {
    const html = form({ agentSkill: 'old-review-rules' })
    const text = textOf(html)
    expect(text).toContain('Design writing rules (design-writing-rules)')
    expect(html).toContain('<option value="api-errors">api-errors</option>')
    expect(html).toMatch(/<option value="old-review-rules" selected="">old-review-rules \(no longer in this project\)<\/option>/)
    // while the skills are read, the chosen one shows by its name only
    expect(form({ agentSkill: 'old-review-rules' }, { skills: null })).toMatch(/<option value="old-review-rules" selected="">old-review-rules<\/option>/)
  })

  test('a built-in skill that was deleted and added back is chosen under the name the automation holds, not called missing; a skill of exactly that name comes first', () => {
    const copy = { name: 'decision-log-2', title: 'Decision log', source: 'builtin/decision-log' }
    const html = form({ agentSkill: 'decision-log' }, { skills: [copy, { name: 'api-errors', title: 'api-errors', source: null }] })
    expect(html).toContain('<option value="decision-log" selected="">Decision log (decision-log-2)</option>')
    expect(html).not.toContain('no longer in this project')
    // chosen for nothing, the copy is offered under its own name
    expect(form({ agentSkill: '' }, { skills: [copy] })).toContain('<option value="decision-log-2">Decision log (decision-log-2)</option>')
    const own = { name: 'decision-log', title: 'Our log', source: null }
    expect(followedSkill('decision-log', [copy, own])).toBe(own)
    // with another name now, it is the one that the automation means; the copy that came back, too
    const renamed = { ...own, name: 'our-log', formerNames: ['decision-log'] }
    expect(followedSkill('decision-log', [copy, renamed])).toBe(renamed)
    expect(followedSkill('decision-log', [own, renamed])).toBe(own)
    expect(followedSkill('decision-log', [{ ...copy, name: 'our-decisions', formerNames: ['decision-log-2'] }])?.name).toBe('our-decisions')
    expect(form({ agentSkill: 'decision-log' }, { skills: [renamed] })).toContain('<option value="decision-log" selected="">Our log (our-log)</option>')
    // another skill's copy, a skill the team wrote, and a copy that was never called so are not taken for it
    for (const other of [{ ...copy, source: 'builtin/decision' }, { ...copy, source: null }, { ...copy, name: 'our-decisions' }, { ...copy, name: 'decision-log-23' }]) expect(followedSkill('decision-log', [other])).toBeNull()
    expect(followedSkill('', [copy])).toBeNull()
  })

  test('over-long instructions say so beside the count; the text is never cut (no maxlength)', () => {
    const html = form({ agentInstructions: 'a'.repeat(AUTOMATION_LIMITS.agentInstructionsChars + 3) })
    expect(html).toContain('data-agent-instructions-count="over"')
    expect(textOf(html)).toContain('8,003 of 8,000 characters: shorten the instructions to save.')
    expect(html).not.toMatch(/data-automation-field="agentInstructions"[^>]*maxlength/i)
    expect(html).not.toMatch(/maxlength="[^"]*"[^>]*data-automation-field="agentInstructions"/i)
  })

  test("the server's refusal is under the tools, and the tool's row is marked", () => {
    const html = form({}, { fields: ['agentTools'], toolProblem: 'comment_on_document' })
    expect(textOf(html)).toContain('Check Tools.')
    expect(html).toMatch(/data-agent-tool="comment_on_document"[^>]*>.*?role="radiogroup"[^>]*aria-invalid="true"/s)
    expect(html.match(/aria-invalid="true"/g)?.length).toBe(1)
  })

  test('a reader sees the tools but cannot change them', () => {
    const html = form({}, { canManage: false, programme: true })
    expect(html.match(/<input type="radio"[^>]*disabled=""[^>]*data-agent-tool-option/g)?.length).toBe(AGENT_TOOLS.length * 3 - 1)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-agent-tools-defaults/)
  })

  test('a reader who opens the address of a new automation reads who adds one, not that they may read it', () => {
    expect(textOf(form({}, { canManage: false }))).toContain('Editors, admins and owners here add automations.')
    const existing = textOf(form({}, { canManage: false, isNew: false }))
    expect(existing).toContain('You can read this automation.')
    expect(existing).not.toContain('add automations')
  })

  test('where the system of the project was switched off nobody is named who could change it (RPL-9)', () => {
    const html = textOf(render(<OnlyRead.Provider value>{shownForm({}, { canManage: false, isNew: false })}</OnlyRead.Provider>))
    expect(html).toContain('This project can only be read.')
    expect(html).not.toContain('here change it')
  })

  test('names, instructions and skill names are text, never markup', () => {
    const html = form({ agentInstructions: SCRIPT, agentSkill: 'x' }, { skills: [{ name: 'x', title: SCRIPT }] })
    expect(html).not.toContain('<script>')
  })
})

// ── the run page ────────────────────────────────────────────────────────────

describe("a run's calls that waited for a person", () => {
  const calls = (over: Partial<PendingCallsProps> = {}) => render(<PendingCalls orgSlug={ORG_SLUG} projectKey="BIL" calls={[call()]} canDecide deciding={null} problem={null} onApprove={() => undefined} onReject={() => undefined} {...over} />)

  test('the arguments as text, without the note (the reason) and the request id; a long value is cut; a quote as its words, a list line by line', () => {
    const lines = callArgumentLines(call().arguments)
    expect(lines).toEqual([
      { name: 'document', value: '00000000-0000-4000-8000-0000000000e1' },
      { name: 'kind', value: 'replace' },
      { name: 'quote', value: 'ten minutes' },
      { name: 'text', value: 'fifteen minutes' },
    ])
    expect(callArgumentLines({ newTheme: { title: 'Export' } })).toEqual([{ name: 'newTheme', value: 'title: Export' }])
    const long = callArgumentLines({ text: '🙂'.repeat(CALL_ARGUMENT_CHARS + 5) })[0]!.value
    expect([...long]).toHaveLength(CALL_ARGUMENT_CHARS + 1)
    expect(long.endsWith('…')).toBe(true)
    expect(callArgumentLines(null)).toEqual([])
    expect(callArgumentLines({ targets: [{ question: 'answer-time', answers: { people: '50' } }, { question: 'load' }], notRelevant: [], quote: { exact: 'ten', prefix: 'after ' } })).toEqual([
      { name: 'targets', value: '- question: answer-time\n  answers:\n    people: 50\n- question: load' },
      { name: 'quote', value: 'ten' },
    ])
    expect([argumentWords('quote', tr), argumentWords('takenOn', tr), argumentWords('waitsForPlan', tr), argumentWords('undo', tr)]).toEqual(['Passage in the document', 'Taken on', 'Waits for plan', 'Undo'])
  })

  test('an assumption that the agent proposes reads as words, and what it concerns by its place, not by an id', () => {
    const lines = callArgumentLines(
      { kind: 'assumption', assumed: 'Each order is a subject of the policy.', ifWrong: 'The role check.', howToCheck: 'The platform team', concerns: [{ place: 'Data Models', documentId: '00000000-0000-4000-8000-0000000000e1' }, { documentId: '00000000-0000-4000-8000-0000000000e2' }] },
      { words: (name) => argumentWords(name, tr) },
    )
    expect(lines.map((line) => argumentWords(line.name, tr))).toEqual(['Kind', 'What we assume', 'What changes if it is wrong', 'How it can be checked', 'What it concerns'])
    // one that is named by nothing else keeps its id
    expect(lines.at(-1)!.value).toBe('- Place: Data Models\n- Document id: 00000000-0000-4000-8000-0000000000e2')
  })

  test('the code that a suggestion rests on reads as file and lines, with the lines themselves', () => {
    const lines = callArgumentLines(
      { evidence: [{ path: 'src/late.ts', rule: '1.3', quote: 'const LATE_DAYS = 365', lineFrom: 14 }, { path: 'src/flags.ts', lineFrom: 233, lineTo: 236 }] },
      { words: (name) => argumentWords(name, tr) },
    )
    expect(lines.map((line) => argumentWords(line.name, tr))).toEqual(['Evidence in the code'])
    expect(lines[0]!.value).toBe('- src/late.ts:14 (1.3)\n  const LATE_DAYS = 365\n- src/flags.ts:233–236')
  })

  test('DFT-2: a difference that waits for a person reads as the documents by their names, the lines with their file and commit, and what the agent thinks', () => {
    const [requirements, repository] = ['00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000f1']
    const code = { repository, commit: 'a1b2c3d4'.repeat(5), path: 'jobs/clear-baskets.ts', line: 14, extract: 'const KEEP_DAYS = 60', value: '60 days' }
    const args = {
      project: 'BIL',
      question: 'How long is a basket kept?',
      documents: [{ document: requirements, quote: 'The shop SHALL keep a saved basket for 90 days.', value: '90 days' }],
      code: [code, { ...code, repository: 'acme/shop' }],
      opinion: { side: 'text', reason: '60 days appears in no document.' },
    }
    const html = calls({ calls: [call({ tool: 'report_difference', document: null, arguments: args, names: [{ id: requirements, name: 'Saved basket · Requirements' }] })] })
    const text = textOf(html)
    for (const shown of [
      'Report differences between code and documents',
      'How long is a basket kept?',
      'Document: Saved basket · Requirements',
      'jobs/clear-baskets.ts:14 (a1b2c3d) const KEEP_DAYS = 60',
      'acme/shop: jobs/clear-baskets.ts:14 (a1b2c3d)',
      'What the agent thinks Side that is right: text Reason: 60 days appears in no document.',
    ])
      expect(text.replace(/\s+/g, ' ')).toContain(shown)
    for (const id of [requirements, repository]) expect(html).not.toContain(id)
    // a document that is gone keeps its id
    expect(calls({ calls: [call({ tool: 'report_difference', document: null, arguments: args })] })).toContain(requirements)
  })

  test("FB-3: a triage call speaks of the feedback, not of a work item and a document; the names inside a new theme are words too", () => {
    const words = (name: string) => argumentWords(name, tr, 'triage_feedback')
    expect([words('item'), words('quote'), words('coveredBy')]).toEqual(['Feedback item', 'Words of the feedback', 'Work item that covers it'])
    expect(callArgumentLines({ newTheme: { title: 'Maintenance', description: 'No alarm' } }, { words })).toEqual([{ name: 'newTheme', value: 'Title: Maintenance\nDescription: No alarm' }])
    const text = textOf(calls({ calls: [call({ tool: 'triage_feedback', document: null, arguments: { project: 'BIL', item: 'FB-5', newTheme: { title: 'Maintenance' }, quote: 'in maintenance until tomorrow' } })] }))
    for (const shown of ['Feedback item FB-5', 'New theme Title: Maintenance', 'Words of the feedback in maintenance until tomorrow']) expect(text).toContain(shown)
    for (const wrong of ['Work item', 'newTheme', 'Passage in the document']) expect(text).not.toContain(wrong)
    // FDB-1: the further wishes of the message, each with its theme and its words
    const further = { also: [{ theme: 'THM-4', quote: 'in the evening' }, { newTitle: 'Dark mode', quote: 'too bright' }] }
    expect(argumentWords('also', tr, 'triage_feedback')).toBe('What else it asks for')
    expect(callArgumentLines(further, { words })).toEqual([{ name: 'also', value: '- Theme: THM-4\n  Words of the feedback: in the evening\n- New theme: Dark mode\n  Words of the feedback: too bright' }])
  })

  test('the document a call is about is named and linked, not shown as an id; one that is gone keeps the id', () => {
    const html = calls()
    expect(textOf(html)).toContain('Document Lock accounts · Design')
    expect(html).toContain('href="/o/acme-dev/specs/BIL/s/lock-accounts/design"')
    expect(html).not.toContain('0000000000e1')
    expect(textOf(calls({ calls: [call({ document: null })] }))).toContain('00000000-0000-4000-8000-0000000000e1')
    const own = calledDocument({ kind: 'system_design', name: 'billing-service', title: SCRIPT, specSlug: null, specTitle: null }, ORG_SLUG, 'BIL', tr)
    expect(own).toEqual({ label: SCRIPT, href: '/o/acme-dev/specs/BIL/design/billing-service' })
    const contract = calledDocument({ kind: 'contract', name: 'invoices.openapi.yaml', title: 'invoices.openapi.yaml', specSlug: 'invoices', specTitle: null }, ORG_SLUG, 'BIL', tr)
    expect(contract).toEqual({ label: 'invoices · invoices.openapi.yaml', href: '/o/acme-dev/specs/BIL/s/invoices' })
  })

  test('who may decide: a waiting call with Approve and Reject, its reason and arguments', () => {
    const html = calls()
    const text = textOf(html)
    expect(text).toContain('Calls waiting for a person')
    expect(text).toContain('The run goes on once you approve or reject the call.')
    expect(text).toContain('Suggest changes to documents')
    expect(text).toContain('Why the agent asked The lock is 15 minutes now.')
    expect(text).toContain('fifteen minutes')
    expect(text).toContain('It expires')
    expect(html).toContain('data-run-call-approve=""')
    expect(html).toContain('data-run-call-reject=""')
    expect(html).not.toContain('r-1')
  })

  test('anyone else reads the call (no arguments or reason reach them) with no buttons', () => {
    const html = calls({ canDecide: false, calls: [call({ arguments: null, reason: null })] })
    expect(textOf(html)).toContain('The person it runs as, or an admin of the project, approves or rejects the call.')
    expect(html).not.toContain('data-run-call-approve')
    expect(html).not.toContain('data-run-call-reject')
    expect(html).not.toContain('data-run-call-arguments')
    expect(html).not.toContain('data-run-call-reason')
  })

  test('a decided call has no buttons and says who decided and what came of it', () => {
    const html = calls({
      calls: [
        call({ status: 'approved', decidedBy: { userId: ANN, name: 'Ann Editor' }, decidedAt: T0, result: { code: 'ok', text: 'Suggested the change; it waits for a person to accept it.' } }),
        call({ id: CALL2, tool: 'comment_on_document', status: 'rejected', decidedBy: null, decidedAt: T0, note: 'Not now.' }),
        call({ id: '00000000-0000-4000-8000-00000000c003', status: 'failed', decidedBy: { userId: BOB, name: null }, decidedAt: T0, result: { code: 'forbidden', text: 'The person may not suggest here.' } }),
        call({ id: '00000000-0000-4000-8000-00000000c004', status: 'expired', decidedAt: T0 }),
      ],
    })
    const text = textOf(html)
    expect(html).not.toContain('data-run-call-approve')
    expect(text).toContain('Each call the agent asked to make was decided.')
    expect(text).toContain('by Ann Editor.')
    expect(text).toContain('What the tool answered Suggested the change; it waits for a person to accept it.')
    expect(text).toContain('Note to the agent Not now.')
    expect(text).toContain('Approved, then refused')
    expect(text).toContain('Why the tool refused it The person may not suggest here.')
    expect(text).toContain('by Deleted account.'.replace('Deleted account', en('specs.automations.person.deleted')))
    expect(text).toContain('Expired')
    expect(html).toContain(`data-run-call="${CALL2}" data-run-call-status="rejected"`)
  })

  test('while one decision is sent, every button waits; the problem shows under its call', () => {
    const html = calls({ calls: [call(), call({ id: CALL2 })], deciding: CALL, problem: { callId: CALL2, problem: { key: 'specs.automations.call.errors.decided' } } })
    expect(html.match(/<button[^>]*disabled=""[^>]*data-run-call-(approve|reject)=""/g)?.length).toBe(4)
    expect(textOf(html)).toContain('Approving…')
    expect(html).toMatch(new RegExp(`data-run-call="${CALL2}".*data-run-call-problem="specs.automations.call.errors.decided"`, 's'))
    expect(textOf(html)).toContain('Someone decided this call already.')
  })

  test('arguments, reasons and notes are text, never markup', () => {
    const html = calls({ calls: [call({ reason: SCRIPT, arguments: { text: SCRIPT }, status: 'rejected', note: SCRIPT, decidedAt: T0 })] })
    expect(html).not.toContain('<script>')
    expect(textOf(html)).toContain(SCRIPT)
  })

  test('the sentence of a failed Approve or Reject', () => {
    expect(pendingCallProblem(err(409, 'conflict', { reason: 'decided' }))).toEqual({ key: 'specs.automations.call.errors.decided' })
    expect(pendingCallProblem(err(409, 'conflict', { reason: 'expired' }))).toEqual({ key: 'specs.automations.call.errors.expired' })
    expect(pendingCallProblem(err(409, 'conflict', { reason: 'run_ended' }))).toEqual({ key: 'specs.automations.call.errors.runEnded' })
    expect(words(pendingCallProblem(err(403, 'forbidden')))).toContain('or an admin or owner of the project')
    expect(words(pendingCallProblem(err(400, 'validation_failed')))).toBe('The note can be at most 1000 characters.')
    // anything else as the Specs pages word it
    expect(pendingCallProblem(err(404, 'not_found')).key).not.toStartWith('specs.automations.')
  })
})

describe("a run's conversation", () => {
  const conversation = (over: Partial<RunConversationProps> = {}) =>
    render(<RunConversation orgSlug={ORG_SLUG} projectKey="NEX" chatId={CHAT} isOwner ownerName="Ann Editor" chat={{ status: 'ready', messages: [message({ role: 'person', text: 'Short question' }), message()] }} onRetry={() => undefined} {...over} />)

  test('whose it is: the person it ran as, from what the run was allowed (else the automation)', () => {
    expect(agentChatOf(run(), automation())).toEqual({ chatId: CHAT, ownerId: ANN })
    expect(agentChatOf(run({ effectivePermissions: null }), automation({ runAs: { userId: BOB, name: 'Bob', acceptedAt: T0 } }))).toEqual({ chatId: CHAT, ownerId: BOB })
    expect(agentChatOf(run({ threadRef: { cloudRunId: RUN } }), automation())).toBeNull()
    expect(agentChatOf(run({ threadRef: null }), automation())).toBeNull()
  })

  test('its owner reads it and presses Continue, which opens it on the Agent page', () => {
    const html = conversation()
    const text = textOf(html)
    expect(text).toContain('This run is a conversation of yours with the project\'s agent.')
    expect(text).toContain('To the agent Short question')
    expect(text).toContain('The agent I left two comments on the design.')
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/ask?chat=${CHAT}"`)
    expect(html).toContain('data-run-conversation-continue=""')
  })

  test("the automation's long first message is folded; an answer that failed says so", () => {
    const html = conversation({ chat: { status: 'ready', messages: [message({ role: 'person', text: 'x'.repeat(700) }), message({ status: 'failed', errorCode: 'turn_failed', text: '' })] } })
    expect(html).toMatch(/<details><summary[^>]*>A message of 700 characters<\/summary>/)
    expect(html).toContain('data-answer-status="failed"')
  })

  test('anyone else is told whose it is: no messages, no Continue', () => {
    const html = conversation({ isOwner: false, chat: { status: 'loading' } })
    expect(textOf(html)).toContain('This run\'s conversation belongs to Ann Editor, the person it ran as. Only they can open it.')
    expect(html).not.toContain('data-run-conversation-continue')
    expect(html).not.toContain('data-run-conversation-messages')
    // the automation runs as someone else now: the person it ran as, unnamed
    expect(textOf(conversation({ isOwner: false, ownerName: null }))).toContain("This run's conversation belongs to the person it ran as. Only they can open it.")
  })

  test('deleted: said, with nothing to continue; a failed read offers Try again', () => {
    const gone = conversation({ chat: { status: 'gone' } })
    expect(textOf(gone)).toContain('The conversation was deleted.')
    expect(gone).not.toContain('data-run-conversation-continue')
    const failed = conversation({ chat: { status: 'error', problem: { key: 'specs.errors.network' } } })
    expect(failed).toContain('data-run-conversation-problem="specs.errors.network"')
    expect(textOf(failed)).toContain('Try again')
  })

  test('messages are text, never markup', () => {
    const html = conversation({ chat: { status: 'ready', messages: [message({ role: 'person', text: SCRIPT }), message({ text: `Look ${SCRIPT}` })] } })
    expect(html).not.toContain('<script>')
  })
})

describe('the run page of an agent prompt', () => {
  test('what its tools were: those that wait for a person and those it may not use, by name', () => {
    const lines = permissionLines(PERMISSIONS, tr, () => null).slice(-3)
    expect(lines.map((l) => [en(l.key), l.value])).toEqual([
      ["The project's agent", 'Yes'],
      ['Tools that wait for a person', 'Suggest changes to documents, Triage feedback items, Change feedback themes, Merge feedback themes'],
      ['Tools it may not use', 'Search the knowledge base, Comment on work items, Create system design documents'],
    ])
    // SGN-4.2: a programme's run names its own tools too
    expect(permissionLines(PERMISSIONS, tr, () => null, true).at(-1)?.value).toBe('Search the knowledge base, Comment on work items, Create system design documents, Write the page about the week, which a person sends')
    const allAllowed = permissionLines({ ...PERMISSIONS, agentTools: Object.fromEntries(AGENT_TOOLS.map((t) => [t, 'allow'])) }, tr, () => null).slice(-2)
    expect(allAllowed.map((l) => l.value)).toEqual(['None', 'None'])
    // the server leaves a tool that must be named out of the run's tools: it was Deny, and the page says so
    const { propose_document: _p, write_programme_week: _w, ...named } = PERMISSIONS.agentTools!
    expect(permissionLines({ ...PERMISSIONS, agentTools: named }, tr, () => null).at(-1)?.value).toBe('Search the knowledge base, Comment on work items, Create system design documents')
    // a run of another action names none of these
    const { mayRunAgentPrompt: _a, agentTools: _b, ...older } = PERMISSIONS
    expect(permissionLines(older, tr, () => null).map((l) => l.key)).not.toContain('specs.automations.run.permToolsConfirm')
  })

  test('the calls and the conversation sit between what the run did and what it was allowed', () => {
    const html = render(
      <RunDetailView
        orgSlug={ORG_SLUG}
        projectKey="NEX"
        run={run()}
        automation={automation()}
        orgPause={null}
        work={{ job: null, specSlug: null, cloudRun: null }}
        calls={{ orgSlug: ORG_SLUG, projectKey: 'NEX', calls: [call()], canDecide: true, deciding: null, problem: null, onApprove: () => undefined, onReject: () => undefined }}
        conversation={{ orgSlug: ORG_SLUG, projectKey: 'NEX', chatId: CHAT, isOwner: true, ownerName: 'Ann Editor', chat: { status: 'ready', messages: [message()] }, onRetry: () => undefined }}
      />,
    )
    const calls = html.indexOf('data-run-calls')
    const talk = html.indexOf('data-run-conversation=')
    const allowed = html.indexOf('data-run-permissions')
    expect(calls).toBeGreaterThan(html.indexOf('data-run-field="cost"'))
    expect(talk).toBeGreaterThan(calls)
    expect(allowed).toBeGreaterThan(talk)
    expect(textOf(html)).toContain('Agent with a prompt')
  })
})

// ── the Agent page ──────────────────────────────────────────────────────────

describe("the Agent page's chat an automation started", () => {
  const chat = (automationRef: AgentChat['automation']): AgentChat => ({ id: CHAT, projectId: PROJECT, title: 'Review the design', context: null, automation: automationRef, messageCount: 2, streaming: false, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: T0, updatedAt: T0 })
  const view = (c: AgentChat) => {
    const props: AskAgentViewProps = {
      state: { chats: [c], chatId: CHAT, messages: [message()], draft: '', skill: null, busy: false, opening: false, problem: null, references: [], files: [], notices: [] },
      place: { orgSlug: ORG_SLUG, projectKey: 'NEX' },
      locale: 'en',
      confirmingDelete: null,
      onOpen: () => undefined,
      onDraft: () => undefined,
      onSend: () => undefined,
      onCancel: () => undefined,
      onAskDelete: () => undefined,
      onDelete: () => undefined,
      onApply: () => undefined,
    }
    return render(<AskAgentView {...props} />)
  }

  test('says which automation started it, with a link to its run', () => {
    const html = view(chat({ id: AUTOMATION, name: 'Review the design', runId: RUN }))
    expect(textOf(html)).toContain('Started by the automation Review the design.')
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/automations/runs/${RUN}"`)
    // the run deleted (after 90 days): no link
    const old = view(chat({ id: AUTOMATION, name: 'Review the design', runId: null }))
    expect(old).toContain('data-chat-automation=')
    expect(old).not.toContain('data-chat-automation-run')
    // a person's own chat: nothing
    expect(view(chat(null))).not.toContain('data-chat-automation')
  })
})
