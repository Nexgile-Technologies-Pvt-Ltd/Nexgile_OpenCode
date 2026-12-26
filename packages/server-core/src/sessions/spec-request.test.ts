import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { approveSpecPhase, checkSpecWriteGate, createSpec } from '@nexgile/shared/specs'
import { setSpecDefaultWorkflow } from '@nexgile/shared/config/storage'
import { CONFIG_FILE } from '@nexgile/shared/config/storage/config-file'
import { formatSpecRequestContext, prepareSpecRequest, settleSpecApprovalAnswer, settleSpecWorkflowChoice, SPEC_WORKFLOW_QUESTION_CONTEXT, specNameFromRequest } from './session-manager/spec-request.ts'

const dirs: string[] = []
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-spec-request-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A config.json for the setting, restored afterwards. */
function withConfigFile(): () => void {
  const saved = existsSync(CONFIG_FILE) ? readFileSync(CONFIG_FILE, 'utf-8') : null
  mkdirSync(dirname(CONFIG_FILE), { recursive: true })
  if (saved === null) writeFileSync(CONFIG_FILE, JSON.stringify({ workspaces: [], activeWorkspaceId: null }))
  return () => { if (saved === null) rmSync(CONFIG_FILE, { force: true }); else writeFileSync(CONFIG_FILE, saved) }
}

// The KR-66 and E5-2 tests below are of a Requirements-First spec; the Ask default has its own tests
let restoreConfig: () => void = () => {}
beforeEach(() => { restoreConfig = withConfigFile(); setSpecDefaultWorkflow('requirements-first') })
afterEach(() => { setSpecDefaultWorkflow('ask'); restoreConfig() })

type Pushed = { channel: string; args: unknown[] }

function setup(agentId: string | undefined, userMessages: number) {
  const workspaceRoot = tmp()
  const pushed: Pushed[] = []
  const manager = { eventSink: (channel: string, _target: unknown, ...args: unknown[]) => pushed.push({ channel, args }) }
  const managed = {
    id: 's1',
    agentId,
    workspace: { id: 'ws1', rootPath: workspaceRoot },
    workingDirectory: undefined as string | undefined,
    messages: Array.from({ length: userMessages }, () => ({ role: 'user' })),
  } as Record<string, unknown>
  const run = (message: string, options?: Record<string, unknown>) =>
    prepareSpecRequest.call(manager as never, managed as never, message, options as never)
  return { workspaceRoot, pushed, managed, run }
}

describe('specNameFromRequest', () => {
  it('uses the first words without mentions or markup', () => {
    expect(specNameFromRequest('Add a **dark mode** toggle to the settings page please')).toBe('Add a dark mode toggle to')
    expect(specNameFromRequest('[file:a.ts] fix <b>login</b>')).toBe('fix login')
  })
})

describe('prepareSpecRequest (KR-66: "Spec" in chat)', () => {
  it('creates a feature spec from the first message of a Spec agent session', () => {
    const { workspaceRoot, pushed, managed, run } = setup('spec', 1)
    const context = run('Dark mode toggle for the editor')
    const dir = join(workspaceRoot, '.nexgile', 'specs', 'dark-mode-toggle-for-the-editor')
    expect(existsSync(join(dir, 'requirements.md'))).toBe(true)
    expect(readFileSync(join(dir, 'requirements.md'), 'utf-8')).toContain('Dark mode toggle for the editor')
    expect(context).toContain('<spec_request type="feature" name="dark-mode-toggle-for-the-editor"')
    expect(context).toContain(dir)
    expect(pushed).toEqual([{ channel: 'specs:changed', args: ['ws1', workspaceRoot] }])
    // A retry of the same turn reuses the spec
    expect(run('Dark mode toggle for the editor')).toBe(context)
    expect(managed.specRequestName).toBe('dark-mode-toggle-for-the-editor')
  })

  it('creates a bugfix spec when the request is a bug', () => {
    const { workspaceRoot, run } = setup('spec', 1)
    const context = run('Login crashes on empty password', { specType: 'bugfix' })
    expect(existsSync(join(workspaceRoot, '.nexgile', 'specs', 'login-crashes-on-empty-password', 'bugfix.md'))).toBe(true)
    expect(context).toContain('type="bugfix"')
    expect(context).toContain('bugfix.md')
  })

  it('does nothing for other agents, later messages, hidden messages and spec mentions', () => {
    expect(setup(undefined, 1).run('Build a thing')).toBeNull()
    expect(setup('my-custom-agent', 1).run('Build a thing')).toBeNull()
    expect(setup('spec', 2).run('Build a thing')).toBeNull()
    expect(setup('spec', 1).run('Build a thing', { hidden: true })).toBeNull()
    const { workspaceRoot, run } = setup('spec', 1)
    createSpec(workspaceRoot, 'existing', 'feature')
    expect(run('Write the documents of [spec:existing]')).toBeNull()
  })

  it('starts a spec from the first message in Spec, Bug Fix and Quick Spec modes too (MSH-02)', () => {
    const spec = setup(undefined, 1)
    spec.managed.modeSlug = 'spec'
    expect(spec.run('Dark mode toggle')).toContain('<spec_request type="feature" name="dark-mode-toggle"')
    expect(existsSync(join(spec.workspaceRoot, '.nexgile', 'specs', 'dark-mode-toggle', 'requirements.md'))).toBe(true)
    const bugfix = setup(undefined, 1)
    bugfix.managed.modeSlug = 'bugfix'
    expect(bugfix.run('Login crashes')).toContain('type="bugfix"')
    const code = setup(undefined, 1)
    code.managed.modeSlug = 'code'
    expect(code.run('Dark mode toggle')).toBeNull()
  })

  it('formats the context for the agent', () => {
    const text = formatSpecRequestContext('a"b', 'feature', '/p/.nexgile/specs/ab')
    expect(text).toContain('name="a&quot;b"')
    expect(text).toContain('requirements.md')
  })
})

describe('prepareSpecRequest with the Bug Fix agent (E5-5, KR-71)', () => {
  it('always starts a bugfix spec with bugfix.md, the fix design and the fix tasks', () => {
    const { workspaceRoot, run } = setup('bugfix', 1)
    const context = run('Export crashes on empty notes')
    expect(context).toContain('<spec_request type="bugfix" name="export-crashes-on-empty-notes"')
    const dir = join(workspaceRoot, '.nexgile', 'specs', 'export-crashes-on-empty-notes')
    const bugfix = readFileSync(join(dir, 'bugfix.md'), 'utf-8')
    for (const heading of ['## Summary', '## Current Behaviour', '### Steps to Reproduce', '## Expected Behaviour', '## Unchanged Behaviour', '## Root Cause']) {
      expect(bugfix).toContain(heading)
    }
    expect(bugfix).toContain('Export crashes on empty notes')
    expect(existsSync(join(dir, 'requirements.md'))).toBe(false)
    expect(readFileSync(join(dir, 'design.md'), 'utf-8')).toContain('## Regression Risk')
    expect(readFileSync(join(dir, 'tasks.md'), 'utf-8')).toContain('- [ ] 1. Write a failing test that reproduces the bug')
  })
})

describe('spec workflow turns (E5-2: approval gates)', () => {
  it('binds the session that writes a new spec, and a short approval reply approves the current document', () => {
    const { workspaceRoot, pushed, managed, run } = setup('spec', 1)
    run('Dark mode toggle for the editor')
    const dir = join(workspaceRoot, '.nexgile', 'specs', 'dark-mode-toggle-for-the-editor')
    expect(JSON.parse(readFileSync(join(dir, 'workflow.json'), 'utf-8'))).toMatchObject({ flow: 'requirements-first', sessionId: 's1' })

    const messages = managed.messages as Array<Record<string, unknown>>
    messages.push({ role: 'assistant', content: 'I wrote requirements.md. Please review it and approve it.' }, { role: 'user', content: 'looks good' })
    pushed.length = 0
    const context = run('Looks good, go ahead')
    expect(context).toContain('<spec_gate spec="dark-mode-toggle-for-the-editor" approved="requirements.md" next="design.md">')
    expect(context).toContain('Write .nexgile/specs/dark-mode-toggle-for-the-editor/design.md')
    expect(JSON.parse(readFileSync(join(dir, 'workflow.json'), 'utf-8')).approvals.requirements).toBeDefined()
    expect(pushed).toEqual([{ channel: 'specs:changed', args: ['ws1', workspaceRoot] }])
  })

  // Seen with a real model: the reply counted as feedback only, design.md was refused, and the agent searched the disk for a way to approve
  it('takes "approved with a change, go on" as the approval, and has the change made first', () => {
    const { workspaceRoot, managed, run } = setup('spec', 1)
    run('Dark mode toggle for the editor')
    const messages = managed.messages as Array<Record<string, unknown>>
    messages.push({ role: 'assistant', content: 'Please review requirements.md.' }, { role: 'user', content: '' })
    const context = run('Approved with one change: keep at most ten searches, not five. Then go on with the design.')
    expect(context).toContain('approved="requirements.md" next="design.md"')
    expect(context).toContain('names changes to requirements.md, make those there first')
    expect(context!.indexOf('make those there first')).toBeLessThan(context!.indexOf('Write .nexgile/specs/dark-mode-toggle-for-the-editor/design.md'))
    const state = JSON.parse(readFileSync(join(workspaceRoot, '.nexgile', 'specs', 'dark-mode-toggle-for-the-editor', 'workflow.json'), 'utf-8'))
    expect(Object.keys(state.approvals)).toEqual(['requirements'])
  })

  it('does not treat feedback, or a reply to a question that asked for no review, as an approval', () => {
    const { workspaceRoot, managed, run } = setup('spec', 1)
    run('Dark mode toggle for the editor')
    const messages = managed.messages as Array<Record<string, unknown>>
    messages.push({ role: 'assistant', content: 'Please review requirements.md.' }, { role: 'user', content: '' })
    expect(run('Looks good but change requirement 2')).toBeNull()
    messages.push({ role: 'assistant', content: 'Should the toggle also follow the OS theme?' }, { role: 'user', content: '' })
    expect(run('yes')).toBeNull()
    const state = JSON.parse(readFileSync(join(workspaceRoot, '.nexgile', 'specs', 'dark-mode-toggle-for-the-editor', 'workflow.json'), 'utf-8'))
    expect(state.approvals).toEqual({})
  })

  // Bug Fix asked "Does the bug analysis look correct? Shall I proceed to write design.md?"; the
  // answer came back as a tool result, the gate stayed shut, and the agent went looking for a way in
  describe("an answer to the agent's own review question", () => {
    const question = {
      question: 'Does the bug analysis look correct? Shall I proceed to write design.md?',
      suggestions: [{ answer: 'Yes, the analysis is correct — write design.md' }, { answer: 'Adjust something first (tell me what)' }],
    }
    function bugfixSpec() {
      const s = setup(undefined, 1)
      s.managed.modeSlug = 'bugfix'
      s.run('Free shipping is not applied at 50 dollars')
      const dir = join(s.workspaceRoot, '.nexgile', 'specs', 'free-shipping-is-not-applied-at')
      // The agent writes bugfix.md after the spec was created
      const written = (file: string) => { writeFileSync(join(dir, file), '# filled in\n'); const later = new Date(Date.now() + 5000); utimesSync(join(dir, file), later, later) }
      const approvals = () => JSON.parse(readFileSync(join(dir, 'workflow.json'), 'utf-8')).approvals
      const answer = (text: string, q = question) => settleSpecApprovalAnswer.call({ eventSink: () => {} } as never, s.managed as never, q, text)
      return { ...s, dir, written, approvals, answer }
    }

    it('approves the document, as a chat reply would, and names the next one', () => {
      const spec = bugfixSpec()
      spec.written('bugfix.md')
      const note = spec.answer('Yes, the analysis is correct — write design.md')
      expect(note).toContain('<spec_gate spec="free-shipping-is-not-applied-at" approved="bugfix.md" next="design.md">')
      expect(note).toContain("The user's answer approves bugfix.md")
      expect(spec.approvals().bugfix).toBeDefined()
      // The user's own words count too
      const other = bugfixSpec()
      other.written('bugfix.md')
      expect(other.answer('Approved, go ahead')).toContain('approved="bugfix.md"')
      const changed = bugfixSpec()
      changed.written('bugfix.md')
      expect(changed.answer('Approved. Say "at least 50 dollars" in the expected behaviour, then continue')).toContain('names changes to bugfix.md, make those there first')
    })

    it('is no approval with a reservation, an unrelated question, or nothing written to approve', () => {
      const spec = bugfixSpec()
      spec.written('bugfix.md')
      expect(spec.answer('Adjust something first (tell me what)')).toBeUndefined()
      expect(spec.answer('Yes, add a test for the weight too')).toBeUndefined() // typed, not offered
      expect(spec.answer('Yes, use integer cents', { question: 'Should the fix keep money in integer cents?', suggestions: [{ answer: 'Yes, use integer cents' }] })).toBeUndefined()
      expect(spec.answer('Yes, but fix the root cause section', { ...question, suggestions: [{ answer: 'Yes, but fix the root cause section' }] })).toBeUndefined()
      expect(spec.approvals()).toEqual({})
      // Approved on the page, then "I approved it": design.md is still the starter, so it stays unapproved
      approveSpecPhase(spec.workspaceRoot, 'free-shipping-is-not-applied-at', 'bugfix')
      expect(spec.answer('Done — I clicked Approve, proceed to design.md')).toBeUndefined()
      expect(Object.keys(spec.approvals())).toEqual(['bugfix'])
      // Not a spec-writing session
      const code = setup(undefined, 1)
      code.managed.modeSlug = 'code'
      expect(settleSpecApprovalAnswer.call({ eventSink: () => {} } as never, code.managed as never, question, 'Yes, the analysis is correct — write design.md')).toBeUndefined()
    })
  })

  it('binds an existing spec mentioned in a spec-writing session', () => {
    const { workspaceRoot, run } = setup('spec', 1)
    createSpec(workspaceRoot, 'existing', 'feature', { flow: 'design-first', designLevel: 'low-level' })
    expect(run('Write the documents of [spec:existing]')).toBeNull()
    const state = JSON.parse(readFileSync(join(workspaceRoot, '.nexgile', 'specs', 'existing', 'workflow.json'), 'utf-8'))
    expect(state).toMatchObject({ flow: 'design-first', designLevel: 'low-level', sessionId: 's1' })
  })
})

// Seen with a real model: a chat about a spec's tests corrected design.md and was refused tasks.md. The refusal said that a
// reply approves; "I approve design.md." was that reply, and the next write was refused again
describe('an approval in a chat that did not write the spec', () => {
  function refusedChat(names: string[] = ['late-notice']) {
    const { workspaceRoot, pushed, managed, run } = setup(undefined, 1)
    const dirOf = (name: string) => join(workspaceRoot, '.nexgile', 'specs', name)
    const messages = managed.messages as Array<Record<string, unknown>>
    for (const name of names) {
      createSpec(workspaceRoot, name, 'feature', { flow: 'requirements-first' })
      approveSpecPhase(workspaceRoot, name, 'requirements')
      const gate = checkSpecWriteGate('Write', { file_path: join(dirOf(name), 'tasks.md'), content: '- [ ] 1. x' }, workspaceRoot)
      expect(gate.blocked).toBe(true)
      messages.push({ role: 'tool', content: '', toolResult: (gate as { reason: string }).reason, isError: true })
    }
    messages.push({ role: 'assistant', content: 'design.md is corrected. Please approve it, then I change tasks.md.' }, { role: 'user', content: '' })
    pushed.length = 0
    const approvals = (name = names[0]!) => Object.keys(JSON.parse(readFileSync(join(dirOf(name), 'workflow.json'), 'utf-8')).approvals)
    return { workspaceRoot, pushed, messages, run, approvals, dirOf }
  }

  it('is recorded for the document that the refused write waits for, and the write goes through', () => {
    const { workspaceRoot, pushed, run, approvals, dirOf } = refusedChat()
    const context = run('I approve design.md.')
    expect(context).toContain('<spec_gate spec="late-notice" approved="design.md">')
    expect(context).toContain('go on with the write that was refused')
    expect(approvals()).toEqual(['requirements', 'design'])
    expect(checkSpecWriteGate('Write', { file_path: join(dirOf('late-notice'), 'tasks.md'), content: 'x' }, workspaceRoot).blocked).toBe(false)
    expect(pushed).toEqual([{ channel: 'specs:changed', args: ['ws1', workspaceRoot] }])
  })

  it('is none when it holds back, names another document, answers something else or could mean two specs', () => {
    const { messages, run, approvals } = refusedChat()
    expect(run('Looks good, but change the queue name first')).toBeNull()
    expect(run('I approve requirements.md')).toBeNull()
    messages.push({ role: 'assistant', content: 'Which queue name do you want?' }, { role: 'user', content: '' })
    expect(run('ok')).toBeNull()
    // A refusal of an earlier turn is not what this reply is about
    messages.push({ role: 'assistant', content: 'Please review the test I wrote.' }, { role: 'user', content: '' })
    expect(run('looks good')).toBeNull()
    expect(approvals()).toEqual(['requirements'])

    const two = refusedChat(['late-notice', 'coach-tickets'])
    expect(two.run('approved')).toBeNull()
    expect(two.approvals('coach-tickets')).toEqual(['requirements'])
  })
})

describe('Quick Spec agent (E5-6)', () => {
  it('starts a feature spec with the quick flow (no gates) and asks for all three documents', () => {
    const { workspaceRoot, run } = setup('quick-spec', 1)
    const context = run('Export notes as PDF')
    const dir = join(workspaceRoot, '.nexgile', 'specs', 'export-notes-as-pdf')
    expect(JSON.parse(readFileSync(join(dir, 'workflow.json'), 'utf-8'))).toMatchObject({ flow: 'quick', sessionId: 's1' })
    expect(context).toContain('<spec_request type="feature" flow="quick"')
    expect(context).toContain('without stopping for approval')
  })
})


describe('New spec workflow setting (Coding Agent specDefaultWorkflow)', () => {
  const flowOf = (workspaceRoot: string, name: string) => JSON.parse(readFileSync(join(workspaceRoot, '.nexgile', 'specs', name, 'workflow.json'), 'utf-8')).flow

  it('a feature spec in Spec mode follows the setting', () => {
    setSpecDefaultWorkflow('quick')
    const quick = setup('spec', 1)
    expect(quick.run('Export the report as CSV')).toContain('<spec_request type="feature" flow="quick"')
    expect(flowOf(quick.workspaceRoot, 'export-the-report-as-csv')).toBe('quick')

    setSpecDefaultWorkflow('design-first')
    const design = setup('spec', 1)
    const context = design.run('Export the report as CSV')
    expect(context).toContain('<spec_request type="feature" flow="design-first"')
    expect(context).toContain('Write design.md first')
    expect(flowOf(design.workspaceRoot, 'export-the-report-as-csv')).toBe('design-first')

    setSpecDefaultWorkflow('requirements-first')
    const requirements = setup('spec', 1)
    expect(requirements.run('Export the report as CSV')).toContain('<spec_request type="feature" name=')
    expect(flowOf(requirements.workspaceRoot, 'export-the-report-as-csv')).toBe('requirements-first')
  })

  it('Ask: nothing is created; the agent asks, and the spec follows the workflow picked', () => {
    setSpecDefaultWorkflow('ask')
    const { workspaceRoot, managed, run } = setup('spec', 1)
    const manager = { eventSink: () => {} }
    expect(run('Export the report as CSV')).toBe(SPEC_WORKFLOW_QUESTION_CONTEXT)
    expect(SPEC_WORKFLOW_QUESTION_CONTEXT).toContain('ask with ask_followup_question, suggesting the workflows with your recommendation first, each suggestion exactly one of: Requirements-First, Design-First, Quick, Bugfix.')
    expect(existsSync(join(workspaceRoot, '.nexgile', 'specs'))).toBe(false)
    // A retry of the turn asks again
    expect(run('Export the report as CSV')).toBe(SPEC_WORKFLOW_QUESTION_CONTEXT)
    const note = settleSpecWorkflowChoice.call(manager as never, managed as never, 'Design-First')
    expect(note).toContain('<spec_request type="feature" flow="design-first" name="export-the-report-as-csv"')
    expect(flowOf(workspaceRoot, 'export-the-report-as-csv')).toBe('design-first')
    expect(managed.specRequestName).toBe('export-the-report-as-csv')
    // Answered once
    expect(settleSpecWorkflowChoice.call(manager as never, managed as never, 'Quick')).toBeUndefined()
  })

  it('Ask: Bugfix starts a bugfix spec; an answer that names none, or none at all, is Requirements-First; words in the next message count', () => {
    setSpecDefaultWorkflow('ask')
    const manager = { eventSink: () => {} }
    const bug = setup('spec', 1)
    bug.run('Export crashes on empty reports')
    expect(settleSpecWorkflowChoice.call(manager as never, bug.managed as never, 'Bugfix')).toContain('<spec_request type="bugfix"')
    const vague = setup('spec', 1)
    vague.run('Export the report as CSV')
    expect(settleSpecWorkflowChoice.call(manager as never, vague.managed as never, 'whatever you think')).toContain('<spec_request type="feature" name=')
    const nobody = setup('spec', 1)
    nobody.run('Export the report as CSV')
    expect(settleSpecWorkflowChoice.call(manager as never, nobody.managed as never, undefined)).toContain('<spec_request type="feature" name=')
    const words = setup('spec', 1)
    words.run('Export the report as CSV')
    ;(words.managed.messages as unknown[]).push({ role: 'assistant' }, { role: 'user' })
    expect(words.run('Quick, please')).toContain('flow="quick"')
    expect(flowOf(words.workspaceRoot, 'export-the-report-as-csv')).toBe('quick')
  })

  it('a workflow the message names wins; a bug fix is still a Bugfix spec', () => {
    setSpecDefaultWorkflow('quick')
    const named = setup('spec', 1)
    expect(named.run('Export the report as CSV, requirements first')).toContain('<spec_request type="feature" name=')
    const bug = setup('spec', 1)
    expect(bug.run('Export crashes on empty reports', { specType: 'bugfix' })).toContain('<spec_request type="bugfix"')
    setSpecDefaultWorkflow('ask')
    const designNamed = setup('spec', 1)
    expect(designNamed.run('Design-first spec for CSV export')).toContain('flow="design-first"')
  })
})
