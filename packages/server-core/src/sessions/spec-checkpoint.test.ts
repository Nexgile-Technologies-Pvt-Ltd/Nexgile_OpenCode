import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeSpecCheckpointReply } from '@nexgile/shared/specs/checkpoint'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { runSpecCheckpoint, specCompletionRefusal } from './session-manager/spec-checkpoint.ts'
import { setSessionRuntimeHooks } from './session-manager/runtime.ts'

// spec_checkpoint (Spec mode), as the Coding Agent's SpecCheckpointTool runs it
const REQUIREMENTS = '# Requirements: Cart\n\n## Requirement 1: Add items\n\n### Acceptance Criteria\n\n1. WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart\n2. WHEN a shopper removes an item THE SYSTEM SHALL drop it from the cart\n'
const DESIGN = '# Design: Cart\n\n## Overview\n\nA cart.\n\n## Components\n\nCartStore.\n'
const BROKEN = '# Requirements: Cart\n\n## Requirement 1: Add items\n\n### Acceptance Criteria\n\nThe cart works.\n'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  setSessionRuntimeHooks({ specTasks: undefined })
})

type Asked = { question: string; suggestions: Array<{ answer: string }>; approval?: boolean; spec?: Record<string, unknown> }

function setup(options: { mode?: string; answers?: Array<{ action: string; text?: string }> } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'spec-checkpoint-'))
  dirs.push(root)
  const workspace = { id: 'ws_spec', name: 'Spec', rootPath: root, createdAt: Date.now() }
  const sm = new SessionManager()
  const internals = sm as unknown as { sessions: Map<string, unknown>; persistSession: (m: unknown) => void; sendEvent: (e: unknown) => void }
  internals.persistSession = () => {}
  internals.sendEvent = () => {}
  const managed = createManagedSession({ id: 's_spec', modeSlug: options.mode ?? 'spec', workingDirectory: root }, workspace as never)
  internals.sessions.set(managed.id, managed)
  const asked: Asked[] = []
  const answers = [...(options.answers ?? [])]
  ;(sm as unknown as { askUserQuestion: (m: unknown, q: Asked) => Promise<unknown> }).askUserQuestion = async (_m, q) => {
    asked.push(q)
    return answers.shift() ?? { action: 'dismiss' }
  }
  const specDir = join(root, '.nexgile', 'specs', 'cart')
  mkdirSync(specDir, { recursive: true })
  const write = (file: string, text: string) => writeFileSync(join(specDir, file), text)
  const run = (phase: string, spec = 'cart') => runSpecCheckpoint.call(sm, managed, { spec, phase })
  const workflow = () => JSON.parse(readFileSync(join(specDir, 'workflow.json'), 'utf8')) as { flow: string; approvals: Record<string, unknown> }
  return { sm, managed, asked, root, specDir, write, run, workflow }
}

describe('spec_checkpoint (Coding Agent parity)', () => {
  it('echoes preview comments in chat while returning them through the checkpoint, without queueing a turn', async () => {
    const review = { choice: 'keepRefining' as const, feedback: 'Keep the other requirements unchanged.', comments: [{ quote: 'show it in the cart', comment: 'Explain the empty state.' }] }
    const { sm, managed, write, run } = setup({ answers: [{ action: 'answer', text: encodeSpecCheckpointReply(review) }] })
    const events: unknown[] = []
    ;(sm as unknown as { sendEvent: (event: unknown) => void }).sendEvent = event => events.push(event)
    write('requirements.md', REQUIREMENTS)
    const result = await run('requirements')
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.error)
    expect(result.text).toContain('<review_comments>')
    expect(result.text).toContain('Explain the empty state.')
    expect(managed.messages).toHaveLength(1)
    expect(managed.messages[0]!.role).toBe('user')
    expect(managed.messages[0]!.content).toContain('Review of .nexgile/specs/cart/requirements.md')
    expect(managed.messages[0]!.content).toContain('> show it in the cart')
    expect(managed.messages[0]!.content).toContain('Explain the empty state.')
    expect(managed.messages[0]!.content).not.toContain('specCheckpoint')
    expect(managed.messageQueue).toHaveLength(0)
    expect(events).toEqual([expect.objectContaining({ type: 'user_message', status: 'accepted', message: managed.messages[0] })])
  })

  it('is refused outside Spec mode', async () => {
    const { run, asked } = setup({ mode: 'code' })
    const result = await run('requirements')
    expect(result).toEqual({ ok: false, error: 'spec_checkpoint is only available in Spec mode, and this task is in code mode. Do not call it here.' })
    expect(asked).toHaveLength(0)
  })

  it('refuses a bad name or phase, a missing file, a folder and a symbolic link, asking nothing', async () => {
    const { run, asked, specDir, root } = setup()
    expect(await run('requirements', 'Cart!')).toEqual({ ok: false, error: '"Cart!" is not a spec name: use lower-case letters, digits and hyphens, such as shopping-cart.' })
    expect(await run('summary')).toEqual({ ok: false, error: '"summary" is not a phase. Use requirements, bugfix, design or tasks.' })
    expect(await run('requirements')).toEqual({ ok: false, error: '.nexgile/specs/cart/requirements.md does not exist. Write the requirements document first, then call spec_checkpoint again.' })
    mkdirSync(join(specDir, 'design.md'))
    expect(await run('design')).toEqual({ ok: false, error: expect.stringContaining('is not a regular file') })
    writeFileSync(join(root, 'elsewhere.md'), REQUIREMENTS)
    symlinkSync(join(root, 'elsewhere.md'), join(specDir, 'requirements.md'))
    expect(await run('requirements')).toEqual({ ok: false, error: expect.stringContaining('is not a regular file') })
    expect(asked).toHaveLength(0)
  })

  it('refuses a document not changed in this chat', async () => {
    const { run, write, specDir, managed } = setup()
    write('requirements.md', REQUIREMENTS)
    const old = (Date.now() - 60 * 60 * 1000) / 1000
    utimesSync(join(specDir, 'requirements.md'), old, old)
    managed.messages.push({ id: 'm1', role: 'user', content: 'Spec a cart', timestamp: Date.now() } as never)
    expect(await run('requirements')).toEqual({ ok: false, error: '.nexgile/specs/cart/requirements.md has not been changed in this task, so there is nothing new to review. Write or revise it first, then call spec_checkpoint again.' })
  })

  it('refuses a spec with lint errors, listing them', async () => {
    const { run, write, asked } = setup()
    write('requirements.md', BROKEN)
    const result = await run('requirements') as { ok: false; error: string }
    expect(result.ok).toBe(false)
    expect(result.error).toStartWith('.nexgile/specs/cart/requirements.md cannot be reviewed yet: the spec has errors.')
    expect(result.error).toContain('SPEC112')
    expect(asked).toHaveLength(0)
  })

  it('shows the card, records the workflow, and Proceed approves the phase on the spec page', async () => {
    const { run, write, asked, workflow, managed, specDir } = setup({ answers: [{ action: 'answer', text: 'Proceed to design' }] })
    write('requirements.md', REQUIREMENTS)
    const result = await run('requirements')
    expect(asked).toHaveLength(1)
    expect(asked[0]!.question).toBe('The requirements of spec cart are ready for review. Open it to read it, then Proceed or ask for a revision.')
    expect(asked[0]!.approval).toBe(true)
    expect(asked[0]!.suggestions.map(s => s.answer)).toEqual(['Proceed to design', 'Analyze requirements', 'Keep refining'])
    expect(asked[0]!.spec).toMatchObject({ name: 'cart', phase: 'requirements', path: '.nexgile/specs/cart/requirements.md', absolutePath: join(specDir, 'requirements.md'), counts: { requirements: 1, criteria: 2 }, warnings: [] })
    expect(result).toEqual({ ok: true, text: 'The user approved requirements.md. Write design.md next, then call spec_checkpoint with phase design.' })
    expect(workflow().flow).toBe('requirements-first')
    expect(Object.keys(workflow().approvals)).toEqual(['requirements'])
    expect(managed.specReviews?.[join(specDir, 'requirements.md')]).toMatchObject({ spec: 'cart', phase: 'requirements', relative: '.nexgile/specs/cart/requirements.md' })
  })

  it('reads the workflow of a design written first, and offers Derive requirements', async () => {
    const { run, write, asked, workflow } = setup({ answers: [{ action: 'answer', text: 'Derive requirements' }] })
    write('design.md', DESIGN)
    const result = await run('design')
    expect(asked[0]!.question).toContain('derive the requirements from it')
    expect(asked[0]!.suggestions.map(s => s.answer)).toEqual(['Derive requirements', 'Keep refining'])
    expect(asked[0]!.spec).toMatchObject({ counts: { sections: 2 } })
    expect(result).toEqual({ ok: true, text: 'The user approved design.md. Derive requirements.md from it next, then call spec_checkpoint with phase requirements.' })
    expect(workflow().flow).toBe('design-first')
    expect(Object.keys(workflow().approvals)).toEqual(['design'])
  })

  it('Keep refining with words sends them, and the same document is not asked about again until it changes', async () => {
    const reply = encodeSpecCheckpointReply({ choice: 'keepRefining', feedback: 'Add a requirement for discounts' })
    const { run, write, asked, managed } = setup({ answers: [{ action: 'answer', text: reply }, { action: 'answer', text: 'Proceed to design' }] })
    write('requirements.md', REQUIREMENTS)
    const first = await run('requirements')
    expect(first).toEqual({
      ok: true,
      text: 'The user wants changes to requirements.md before going on; their words are below. Revise requirements.md as they ask, then call spec_checkpoint with phase requirements again.\n\n<user_message>\nAdd a requirement for discounts\n</user_message>',
    })
    expect(managed.specReviews).toBeUndefined()
    expect(await run('requirements')).toEqual({ ok: false, error: '.nexgile/specs/cart/requirements.md has not changed since the user asked for a revision. Make the changes they asked for, then call spec_checkpoint again.' })
    write('requirements.md', `${REQUIREMENTS}3. WHEN a shopper enters a code THE SYSTEM SHALL apply the discount\n`)
    expect(await run('requirements')).toMatchObject({ ok: true })
    expect(asked).toHaveLength(2)
  })

  it('a bare Keep refining asks the agent to ask; own words are read as free text', async () => {
    const { run, write } = setup({ answers: [{ action: 'answer', text: 'Keep refining' }, { action: 'answer', text: 'What about guests?' }] })
    write('requirements.md', REQUIREMENTS)
    expect((await run('requirements')) as { text: string }).toMatchObject({ ok: true, text: expect.stringContaining('did not say which. Ask them what to change with ask_followup_question') })
    write('requirements.md', `${REQUIREMENTS}\n`)
    const free = await run('requirements') as { text: string }
    expect(free.text).toStartWith('The user answered the checkpoint in their own words (below) instead of choosing an option.')
    expect(free.text).toEndWith('<user_message>\nWhat about guests?\n</user_message>')
  })

  it('an unanswered checkpoint does not go on; a stopped turn is an error', async () => {
    const { run, write } = setup({ answers: [{ action: 'dismiss' }, { action: 'cancel' }] })
    write('requirements.md', REQUIREMENTS)
    expect(await run('requirements')).toEqual({ ok: true, text: expect.stringContaining('Nobody answered the checkpoint') })
    expect(await run('requirements')).toEqual({ ok: false, error: 'The user stopped the turn before answering the checkpoint.' })
  })

  it('an approved document changed by the agent goes back through its checkpoint first, offering Stop here', async () => {
    const { run, write, asked, managed, sm } = setup({ answers: [{ action: 'answer', text: 'Proceed to design' }, { action: 'answer', text: 'Stop here' }] })
    write('requirements.md', REQUIREMENTS)
    await run('requirements')
    // The agent edits the approved document, then asks about the design
    managed.messages.push({ id: 't1', role: 'tool', toolName: 'Edit', toolInput: { file_path: join(managed.workingDirectory!, '.nexgile/specs/cart/requirements.md') }, timestamp: Date.now() + 1 } as never)
    write('requirements.md', `${REQUIREMENTS}3. WHEN a shopper empties the cart THE SYSTEM SHALL show an empty cart\n`)
    write('design.md', DESIGN)
    expect(await run('design')).toEqual({
      ok: false,
      error: 'The user approved .nexgile/specs/cart/requirements.md at an earlier checkpoint, and it has changed since. Call spec_checkpoint with spec cart and phase requirements first, so the user reviews the change, then call spec_checkpoint for .nexgile/specs/cart/design.md again.',
    })
    expect(specCompletionRefusal.call(sm, managed)).toContain('Call spec_checkpoint with spec cart and phase requirements before you finish')
    const back = await run('requirements')
    expect(asked[1]!.question).toBe('requirements.md of spec cart has changed since you approved it. Open it to review it again, then go on, stop here, or ask for a revision.')
    expect(asked[1]!.spec).toMatchObject({ returned: true })
    expect(asked[1]!.suggestions.map(s => s.answer)).toEqual(['Proceed to design', 'Analyze requirements', 'Stop here', 'Keep refining'])
    expect((back as { text: string }).text).toStartWith('The user stopped here: requirements.md stays as it is now.')
    expect(specCompletionRefusal.call(sm, managed)).toBeUndefined()
  })

  it('a change the user made themselves is theirs and asks nothing again', async () => {
    const { run, write, managed, sm } = setup({ answers: [{ action: 'answer', text: 'Proceed to design' }] })
    write('requirements.md', REQUIREMENTS)
    await run('requirements')
    write('requirements.md', `${REQUIREMENTS}\n`)
    expect(specCompletionRefusal.call(sm, managed)).toBeUndefined()
  })

  it('Run required tasks runs them through the spec page, and a running spec refuses its tasks', async () => {
    const runs: unknown[] = []
    let running = false
    setSessionRuntimeHooks({
      specTasks: {
        isRunning: () => running,
        run: async (input) => { runs.push(input); return 'Run started: 2 tasks.' },
      },
    })
    const tasks = '# Tasks: Cart\n\n- [ ] 1. Build the cart\n  - _Requirements: 1.1, 1.2_\n'
    const { run, write, asked, root, workflow } = setup({ answers: [{ action: 'answer', text: 'Run required tasks' }] })
    write('requirements.md', REQUIREMENTS)
    write('tasks.md', tasks)
    const result = await run('tasks')
    expect(asked[0]!.suggestions.map(s => s.answer)).toEqual(['Done, run later', 'Run required tasks', 'Run all tasks (incl. optional)', 'Keep refining'])
    expect((result as { text: string }).text).toStartWith('The user chose to run the tasks. Run started: 2 tasks.')
    // A spec whose first checkpoint is its tasks is a Quick spec (the agent's spec.json)
    expect(workflow().flow).toBe('quick')
    expect(runs).toEqual([{ workspaceId: 'ws_spec', workspaceRootPath: root, projectRoot: root, specName: 'cart', includeOptional: false }])
    running = true
    write('tasks.md', `${tasks}\n`)
    expect(((await run('tasks')) as { error: string }).error).toStartWith('Spec cart is running')
  })

  it('an approved document that is gone asks whether the removal stands', async () => {
    const { run, write, asked, managed, specDir } = setup({ answers: [{ action: 'answer', text: 'Proceed to design' }, { action: 'answer', text: 'Accept the removal' }] })
    write('requirements.md', REQUIREMENTS)
    await run('requirements')
    rmSync(join(specDir, 'requirements.md'))
    expect(await run('requirements')).toEqual({ ok: true, text: expect.stringContaining('accepted that .nexgile/specs/cart/requirements.md is gone') })
    expect(asked[1]!.suggestions.map(s => s.answer)).toEqual(['Accept the removal', 'Write it again'])
    expect(managed.specReviews).toBeUndefined()
    expect(existsSync(join(specDir, 'workflow.json'))).toBe(true)
  })
})
