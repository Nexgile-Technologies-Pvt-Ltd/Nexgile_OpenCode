import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { answerPlanWithReply, checkPlanReviewToolUse, isPlanUnchangedSinceKept } from './session-manager/plan-execution.ts'
import { setDatabasesHost } from '@nexgile/shared/databases/offered'
import { planKeepPlanningText } from '@nexgile/shared/modes/plan-review'

// MSH-01: every session has a mode, stored on the session, separate from its permission level.
const workspace = { id: 'ws_test', name: 'Test Workspace', rootPath: '/tmp/test-workspace-modes', createdAt: Date.now() }

function managerWith(session: Parameters<typeof createManagedSession>[0]) {
  const sm = new SessionManager()
  const events: unknown[] = []
  const persisted: string[] = []
  const internals = sm as unknown as {
    sessions: Map<string, ReturnType<typeof createManagedSession>>
    persistSession: (m: { id: string }) => void
    sendEvent: (e: unknown) => void
  }
  internals.persistSession = (m) => { persisted.push(m.id) }
  internals.sendEvent = (e) => { events.push(e) }
  const managed = createManagedSession(session, workspace as never)
  internals.sessions.set(managed.id, managed)
  return { sm, managed, events, persisted }
}

/** Record what the app sends the agent instead of running a turn */
function stubSendMessage(sm: SessionManager) {
  const sent: Array<{ text: string; options: unknown }> = []
  ;(sm as unknown as { sendMessage: (...args: unknown[]) => Promise<void> }).sendMessage = async (_id, text, _a, _b, options) => {
    sent.push({ text: text as string, options })
  }
  return sent
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('direct plan preview edits', () => {
  const passage = 'Convert **React** into a task tracker. **Add**, *complete*, and [delete](https://example.test) tasks in `localStorage`.'
  const quote = 'Convert React into a task tracker. Add, complete, and delete tasks in localStorage.'
  const original = '# Plan\r\n\r\n' + passage + '\r\n\r\n## Decisions\r\nKeep every decision.\r\n'
  const replacement = 'Manage tasks in `localStorage`.'
  function setup(answer = JSON.stringify({ find: passage, replace: replacement })) {
    const dir = mkdtempSync(join(tmpdir(), 'preview-direct-'))
    const path = join(dir, 'plan.md')
    writeFileSync(path, original)
    const result = managerWith({ id: 'direct-' + dir, modeSlug: 'plan', workingDirectory: dir })
    const queries: unknown[] = []
    result.managed.agent = { queryLlm: async (request: unknown) => { queries.push(request); return { text: answer } } } as never
    result.managed.messages.push({ id: 'plan', role: 'plan', content: original, planPath: path, planExit: true, timestamp: 1,
      annotations: [{ id: 'comment', schemaVersion: 1, createdAt: 1, intent: 'comment', body: [{ type: 'note', text: 'Make it shorter', format: 'plain' }], target: { source: { sessionId: result.managed.id, messageId: 'plan' }, selectors: [{ type: 'text-quote', exact: quote, prefix: '', suffix: '' }] } }],
    })
    const sent = stubSendMessage(result.sm)
    const apply = () => result.sm.editPlanPreview(result.managed.id, { type: 'planPreviewEdit', action: 'apply', messageId: 'plan', quote, instruction: 'Make it shorter', annotationId: 'comment' })
    return { ...result, path, queries, sent, apply }
  }

  it('uses one completion for bold, emphasis, links and code, updates the same message, and preserves surrounding bytes', async () => {
    const { apply, path, managed, queries, sent, events, persisted } = setup()
    expect(await apply()).toMatchObject({ canUndo: true, busy: false, replacement })
    expect(readFileSync(path, 'utf8')).toBe(original.replace(passage, replacement))
    expect(managed.messages).toHaveLength(3)
    expect(managed.messages.filter(message => message.role === 'plan')).toHaveLength(1)
    expect(managed.messages[1]).toMatchObject({ role: 'user', content: `Review of the plan in ${path}. Revise the plan by these comments, then present it again.\n\n> ${quote}\nMake it shorter` })
    expect(events).toContainEqual(expect.objectContaining({ type: 'user_message', message: managed.messages[1], status: 'accepted' }))
    expect(events.at(-1)).toMatchObject({ type: 'complete', sessionId: managed.id })
    expect(managed.messages[2]).toMatchObject({ role: 'assistant' })
    expect(managed.messages[2]!.content).toContain(`> ${replacement}`)
    expect(managed.messages[2]!.content).toContain('All text outside the selected passage is unchanged.')
    expect(persisted).toContain(managed.id)
    expect(managed.messages[0]!.content).toBe(original.replace(passage, replacement))
    expect(managed.messages[0]!.annotations?.[0]?.meta?.planPreviewAppliedAt).toBeNumber()
    expect(queries).toHaveLength(1)
    expect(sent).toEqual([])
    expect(managed.isProcessing).toBeFalsy()
  })

  it('edits an ordinary Markdown file twice, echoes in chat, and undoes on the same file without creating a Plan card', async () => {
    const state = setup()
    state.managed.messages = []
    const edit = (action: 'apply' | 'undo', selected = quote) => state.sm.editPlanPreview(state.managed.id, {
      type: 'planPreviewEdit', messageId: state.path, action, annotationId: 'external-comment', quote: selected,
      instruction: 'Make it shorter', document: { filePath: state.path, content: readFileSync(state.path, 'utf8') },
    })
    expect(await edit('apply')).toMatchObject({ replacementText: 'Manage tasks in localStorage.', content: original.replace(passage, replacement) })
    state.managed.agent = { queryLlm: async () => ({ text: JSON.stringify({ find: replacement, replace: 'Keep tasks locally.' }) }) } as never
    expect(await edit('apply', 'Manage tasks in localStorage.')).toMatchObject({ replacementText: 'Keep tasks locally.' })
    expect(readFileSync(state.path, 'utf8')).toBe(original.replace(passage, 'Keep tasks locally.'))
    expect(state.managed.messages.filter(message => message.role === 'plan')).toEqual([])
    expect(state.managed.messages.filter(message => message.role === 'user')).toHaveLength(2)
    expect(state.managed.messages.at(-1)?.content).toContain('All text outside the selected passage is unchanged.')
    expect(await edit('undo')).toMatchObject({ content: original.replace(passage, replacement), restoredComment: { id: 'external-comment', quote: 'Manage tasks in localStorage.' } })
    expect(await edit('undo')).toMatchObject({ content: original, canUndo: false })
    expect(readFileSync(state.path, 'utf8')).toBe(original)
  })

  it('saves Markdown source without a model call, refuses stale saves, and supports Undo', async () => {
    const state = setup()
    const request = { type: 'planPreviewEdit' as const, action: 'save' as const, messageId: state.path, document: { filePath: state.path, content: original, replacement: '# Edited source\n' } }
    expect(await state.sm.editPlanPreview(state.managed.id, request)).toMatchObject({ content: '# Edited source\n', canUndo: true })
    expect(readFileSync(state.path, 'utf8')).toBe('# Edited source\n')
    await expect(state.sm.editPlanPreview(state.managed.id, request)).rejects.toThrow('file changed')
    await expect(state.sm.editPlanPreview(state.managed.id, { ...request, document: { ...request.document, content: '# Edited source\n', replacement: 'x'.repeat(200001) } })).rejects.toThrow('200,000')
    expect(await state.sm.editPlanPreview(state.managed.id, { ...request, action: 'undo', document: { filePath: state.path, content: '# Edited source\n' } })).toMatchObject({ content: original, canUndo: false })
    expect(readFileSync(state.path, 'utf8')).toBe(original)
    expect(state.queries).toEqual([])
    await expect(state.sm.editPlanPreview(state.managed.id, { ...request, document: undefined })).rejects.toThrow('no editable')
  })

  it('rejects stale, non-Markdown and Spec checkpoint documents before querying the model', async () => {
    const state = setup()
    state.managed.messages = []
    const request = { type: 'planPreviewEdit' as const, action: 'apply' as const, messageId: 'file', quote, instruction: 'Shorten' }
    await expect(state.sm.editPlanPreview(state.managed.id, { ...request, document: { filePath: join(parse(state.path).root, 'nexgile-preview-denied.md'), content: original } })).rejects.toThrow('Access denied')
    await expect(state.sm.editPlanPreview(state.managed.id, { ...request, quote: '', annotationId: 'missing-selection', document: { filePath: state.path, content: original } })).rejects.toThrow('Select a passage')
    await expect(state.sm.editPlanPreview(state.managed.id, { ...request, document: { filePath: state.path, content: original + 'stale' } })).rejects.toThrow('file changed')
    await expect(state.sm.editPlanPreview(state.managed.id, { ...request, document: { filePath: state.path + '.js', content: original } })).rejects.toThrow('no editable')
    const specDir = join(state.managed.workingDirectory!, '.nexgile', 'specs', 'example')
    mkdirSync(specDir, { recursive: true })
    const spec = join(specDir, 'requirements.md')
    writeFileSync(spec, original)
    await expect(state.sm.editPlanPreview(state.managed.id, { ...request, document: { filePath: spec, content: original } })).rejects.toThrow('own checkpoint')
    state.managed.isProcessing = true
    await expect(state.sm.editPlanPreview(state.managed.id, { ...request, document: { filePath: state.path, content: original } })).rejects.toThrow('agent is working')
    expect(state.queries).toEqual([])
    expect(readFileSync(state.path, 'utf8')).toBe(original)
  })

  it('reopens an applied comment against the updated passage, including when the instruction is reused', async () => {
    const state = setup()
    await state.apply()
    let previous = replacement
    for (const next of ['Manage saved tasks in `localStorage`.', 'Manage and filter saved tasks in `localStorage`.']) {
      const applied = state.managed.messages[0]!.annotations![0]!
      const instruction = 'Elaborate this'
      state.sm.updateMessageAnnotation(state.managed.id, 'plan', 'comment', {
        body: [{ type: 'note', text: instruction, format: 'plain' }],
        meta: { ...applied.meta, followUp: { text: instruction, updatedAt: Date.now() } },
      })
      const pending = state.managed.messages[0]!.annotations![0]!
      expect(pending.meta?.planPreviewAppliedAt).toBeUndefined()
      expect(pending.meta?.planPreviewQuote).toBeUndefined()
      expect(pending.meta?.followUp).toBeUndefined()
      expect(pending.target.selectors).toEqual(applied.target.selectors)
      expect(applied.meta?.planPreviewAppliedAt).toBeNumber()
      expect(state.events.at(-1)).toMatchObject({ type: 'message_annotations_updated', annotations: [pending] })
      expect(state.persisted.at(-1)).toBe(state.managed.id)
      const selection = pending.target.selectors.find(selector => selector.type === 'text-quote')!
      expect(selection.type).toBe('text-quote')
      const quote = selection.type === 'text-quote' ? selection.exact : ''
      expect(quote).toBe(previous.replaceAll('`', ''))
      state.managed.agent = { queryLlm: async () => ({ text: JSON.stringify({ find: previous, replace: next }) }) } as never
      await state.sm.editPlanPreview(state.managed.id, { type: 'planPreviewEdit', action: 'apply', messageId: 'plan', annotationId: 'comment', quote, instruction })
      expect(readFileSync(state.path, 'utf8')).toBe(original.replace(passage, next))
      expect(state.managed.messages.filter(message => message.role === 'plan')).toHaveLength(1)
      expect(state.managed.messages[0]!.annotations).toHaveLength(1)
      expect(state.managed.messages[0]!.annotations![0]!.meta?.planPreviewAppliedAt).toBeNumber()
      previous = next
    }
  })

  it('keeps applied state for unrelated annotation updates and non-plan comments', async () => {
    const state = setup()
    await state.apply()
    const meta = structuredClone(state.managed.messages[0]!.annotations![0]!.meta)
    state.sm.updateMessageAnnotation(state.managed.id, 'plan', 'comment', { style: { color: 'blue' } })
    expect(state.managed.messages[0]!.annotations![0]!.meta).toEqual(meta)
    state.managed.messages[0]!.role = 'assistant'
    state.sm.updateMessageAnnotation(state.managed.id, 'plan', 'comment', { body: [{ type: 'note', text: 'A changed chat comment', format: 'plain' }] })
    expect(state.managed.messages[0]!.annotations![0]!.meta).toEqual(meta)
  })

  it('rejects a whole-document rewrite for a selected-text comment without retrying the model', async () => {
    const { apply, path, queries } = setup(JSON.stringify({ find: original, replace: '# Short plan' }))
    await expect(apply()).rejects.toThrow('only the selected passage')
    expect(readFileSync(path, 'utf8')).toBe(original)
    expect(queries).toHaveLength(1)
  })

  it('matches a current selection across line breaks beside inline code and formatting', async () => {
    for (const passage of ['Save to `localStorage`\nafter every round.', 'Use **bold**\nand *emphasis*\nwith [links](https://example.test).', 'First line.  \nSecond line.']) {
      const state = setup(JSON.stringify({ find: passage, replace: 'A shorter passage.' }))
      const content = `# Plan\n\n${passage}\n\n## Keep\nUnrelated details.\n`
      state.managed.messages[0]!.content = content
      writeFileSync(state.path, content)
      const quote = passage.startsWith('Save') ? 'Save to localStorage after every round.'
        : passage.startsWith('Use') ? 'Use bold and emphasis with links.' : 'First line. Second line.'
      await state.sm.editPlanPreview(state.managed.id, { type: 'planPreviewEdit', action: 'apply', messageId: 'plan', quote, instruction: 'Make it shorter' })
      expect(readFileSync(state.path, 'utf8')).toBe(content.replace(passage, 'A shorter passage.'))
      expect(state.managed.messages.filter(message => message.role === 'plan')).toHaveLength(1)
    }
  })

  it('returns a malformed-response error without changing the file or marking the comment applied', async () => {
    const { apply, path, managed } = setup('not JSON')
    await expect(apply()).rejects.toThrow('valid edit')
    expect(readFileSync(path, 'utf8')).toBe(original)
    expect(managed.messages[0]!.annotations?.[0]?.meta?.planPreviewAppliedAt).toBeUndefined()
    expect(managed.messages).toHaveLength(2)
  })

  it('rejects ambiguous selections before making a request', async () => {
    const state = setup()
    const repeated = original + '\r\n' + passage
    state.managed.messages[0]!.content = repeated
    writeFileSync(state.path, repeated)
    await expect(state.apply()).rejects.toThrow('appears more than once')
    expect(state.queries).toHaveLength(0)
  })

  it('refuses a stale preview and preserves external writes made during a completion', async () => {
    const state = setup()
    writeFileSync(state.path, original + 'External change')
    await expect(state.apply()).rejects.toThrow('changed outside')
    expect(state.queries).toHaveLength(0)
    writeFileSync(state.path, original)
    state.managed.agent = { queryLlm: async () => { writeFileSync(state.path, original + 'External change'); return { text: JSON.stringify({ find: passage, replace: replacement }) } } } as never
    await expect(state.apply()).rejects.toThrow('Nothing was overwritten')
    expect(readFileSync(state.path, 'utf8')).toBe(original + 'External change')
  })

  it('undoes only the latest preview edit and keeps comments added afterwards', async () => {
    const state = setup()
    await state.apply()
    state.managed.messages[0]!.annotations!.push({ ...state.managed.messages[0]!.annotations![0]!, id: 'new-comment' })
    expect(await state.sm.editPlanPreview(state.managed.id, { type: 'planPreviewEdit', messageId: 'plan', action: 'undo' })).toEqual({ canUndo: false, busy: false })
    expect(readFileSync(state.path, 'utf8')).toBe(original)
    expect(state.managed.messages[0]!.annotations?.[0]?.meta?.planPreviewAppliedAt).toBeUndefined()
    expect(state.managed.messages[0]!.annotations?.some(annotation => annotation.id === 'new-comment')).toBe(true)
    await state.apply()
    writeFileSync(state.path, original + 'External')
    await expect(state.sm.editPlanPreview(state.managed.id, { type: 'planPreviewEdit', messageId: 'plan', action: 'undo' })).rejects.toThrow()
    expect(readFileSync(state.path, 'utf8')).toBe(original + 'External')
  })

  it('cancels an in-flight completion, blocks duplicate edits and Proceed, and never writes a late response', async () => {
    const state = setup()
    let finish!: (value: { text: string }) => void
    state.managed.agent = { queryLlm: () => new Promise(resolve => { finish = resolve }) } as never
    const first = state.apply()
    const rejected = first.catch(error => error)
    await flush()
    expect(readFileSync(state.path, 'utf8')).toBe(original)
    expect(state.managed.messages.at(-1)?.content).toContain(`> ${quote}\nMake it shorter`)
    expect(state.events).toContainEqual(expect.objectContaining({ type: 'user_message' }))
    expect(state.events.some(event => (event as { type: string }).type === 'plan_submitted')).toBe(false)
    await expect(state.apply()).rejects.toThrow('Another edit')
    expect(() => state.sm.choosePlanExit(state.managed.id, 'plan', 'implement')).toThrow('Wait for the preview edit')
    await state.sm.editPlanPreview(state.managed.id, { type: 'planPreviewEdit', messageId: 'plan', action: 'cancel' })
    expect((await rejected).message).toContain('cancelled')
    finish({ text: JSON.stringify({ find: passage, replace: replacement }) })
    await flush()
    expect(readFileSync(state.path, 'utf8')).toBe(original)
    expect(await state.sm.editPlanPreview(state.managed.id, { type: 'planPreviewEdit', messageId: 'plan', action: 'status' })).toEqual({ canUndo: false, busy: false })
    state.managed.agent = { queryLlm: async () => ({ text: JSON.stringify({ find: passage, replace: replacement }) }) } as never
    await state.apply()
    expect(state.managed.messages.filter(message => message.role === 'user')).toHaveLength(1)
  })

  it('permits explicit overall feedback but rejects missing messages and edits while the agent is working', async () => {
    const state = setup(JSON.stringify({ find: original, replace: '# A revised plan\r\n' }))
    await expect(state.sm.editPlanPreview(state.managed.id, { type: 'planPreviewEdit', messageId: 'other', action: 'apply', instruction: 'Rewrite' })).rejects.toThrow('no editable')
    await expect(state.sm.editPlanPreview(state.managed.id, { type: 'planPreviewEdit', messageId: 'plan', action: 'apply', quote: 1 as never, instruction: 'Rewrite' })).rejects.toThrow('Invalid selected passage')
    await expect(state.sm.editPlanPreview(state.managed.id, { type: 'planPreviewEdit', messageId: 'plan', action: 'apply', annotationId: 'comment', instruction: 'Rewrite' })).rejects.toThrow('unapplied comment')
    state.managed.isProcessing = true
    await expect(state.apply()).rejects.toThrow('agent is working')
    state.managed.isProcessing = false
    await state.sm.editPlanPreview(state.managed.id, { type: 'planPreviewEdit', messageId: 'plan', action: 'apply', quote: '', instruction: 'Rewrite the whole plan' })
    expect(readFileSync(state.path, 'utf8')).toBe('# A revised plan\r\n')
    expect(state.managed.messages.find(message => message.role === 'user')?.content).toContain('Rewrite the whole plan')
  })
})

describe('selected-text plan review write boundary', () => {
  const original = '# Plan\n\nShow each saved entry with name, email and timestamp.\n\n## Validation\n\nKeep all validation rules.\n'
  const quote = 'Show each saved entry with name, email and timestamp.'
  const setup = (content = original, quotes = [quote], feedback = '') => {
    const dir = mkdtempSync(join(tmpdir(), 'plan-review-scope-'))
    const path = join(dir, 'plan.md')
    writeFileSync(path, content)
    const { managed } = managerWith({ id: 'scoped-review', modeSlug: 'plan', workingDirectory: dir })
    const review = { feedback, comments: quotes.map(quote => ({ quote, comment: 'Make it shorter' })) }
    managed.messages.push({ id: 'plan', role: 'plan', content, timestamp: 1, planPath: path, planExit: true, planDecision: 'refine', planReview: review })
    managed.messages.push({ id: 'review', role: 'user', content: planKeepPlanningText(path, review), timestamp: 2, hidden: true })
    return { managed, path, check: (name: string, input: Record<string, unknown>) => checkPlanReviewToolUse(managed, name, input) }
  }

  it('allows shortening the selected passage and rejects shortening the whole plan', () => {
    const { check, path } = setup()
    expect(check('Write', { file_path: path, content: original.replace(quote, 'Show saved entries.') })).toBeNull()
    expect(check('Write', { file_path: path, content: '# Short plan\nShow entries.\n' })).toContain('limited to the selected passages')
    expect(readFileSync(path, 'utf-8')).toBe(original)
  })

  it('checks every Edit replacement, including Pi edits arrays and replace_all', () => {
    const { check, path } = setup()
    expect(check('Edit', { file_path: path, old_string: quote, new_string: 'Show entries.' })).toBeNull()
    expect(check('Edit', { path, edits: [{ oldText: quote, newText: 'Show entries.' }, { oldText: 'Keep all validation rules.', newText: 'Skip validation.' }] })).toContain('limited to the selected passages')
    expect(check('Edit', { path, old_string: 'Validation', new_string: 'Nothing', replace_all: true })).toContain('limited to the selected passages')
    expect(check('Edit', { path, old_string: 'missing', new_string: 'new' })).toContain('exact, unique')
  })

  it('preserves unselected text between multiple selected passages', () => {
    const { check, path } = setup(original, [quote, 'Keep all validation rules.'])
    expect(check('Write', { path, content: original.replace(quote, 'Show entries.').replace('Keep all validation rules.', 'Keep validation.') })).toBeNull()
    expect(check('Write', { path, content: original.replace('## Validation', '## Different section') })).toContain('limited to the selected passages')
  })

  it('handles whitespace in source selections, rejects ambiguous selections, and preserves Markdown delimiters', () => {
    const formatted = '# Plan\r\n\r\n**Show saved\r\nentries.**\r\n\r\nKeep validation.\r\n'
    const { check, path } = setup(formatted, ['Show saved entries.'])
    expect(check('Write', { path, content: formatted.replace('Show saved\r\nentries.', 'Show entries.') })).toBeNull()
    expect(check('Write', { path, content: '# Plan\nShow entries.\n' })).toContain('limited to the selected passages')
    const ambiguous = setup('Repeat\n\nRepeat\n', ['Repeat'])
    expect(ambiguous.check('Write', { path: ambiguous.path, content: 'Short\n' })).toContain('cannot be located uniquely')
  })

  it('expands a rendered paragraph containing inline code without changing adjacent sections', () => {
    const paragraph = 'A single-page expense tracker. Add an expense (amount, category, date, optional note), view\r\nsaved expenses and the total spent. Persists in `localStorage`; no backend.'
    const content = '# Personal Expense Tracker — Plan\r\n\r\n' + paragraph + '\r\n\r\n## Decisions\r\n\r\nKeep these decisions.\r\n'
    const selection = paragraph.replace(/`/g, '').replace(/\s+/g, ' ')
    const expanded = paragraph + ' Show a clear form, saved expense list, and running total. Restore saved expenses on reload.'
    const { check, path } = setup(content, [selection])
    expect(check('Write', { path, content: content.replace(paragraph, expanded) })).toBeNull()
    expect(check('Edit', { path, old_string: paragraph, new_string: expanded })).toBeNull()
    expect(check('Write', { path, content: content.replace(paragraph, expanded).replace('Keep these decisions.', 'Changed decisions.') })).toContain('limited to the selected passages')
    expect(readFileSync(path, 'utf-8')).toBe(content)
  })

  it('preserves code delimiters for inner selections and rejects duplicate rendered passages', () => {
    const content = '# Plan\n\nStore in ``localStorage`` and keep validation.\n'
    const inner = setup(content, ['localStorage'])
    expect(inner.check('Write', { path: inner.path, content: content.replace('localStorage', 'sessionStorage') })).toBeNull()
    expect(inner.check('Write', { path: inner.path, content: content.replace('``localStorage``', 'sessionStorage') })).toContain('limited to the selected passages')
    const duplicate = setup('Store in `localStorage`.\n\nStore in localStorage.\n', ['Store in localStorage.'])
    expect(duplicate.check('Write', { path: duplicate.path, content: 'Changed' })).toContain('cannot be located uniquely')
  })

  it('refuses stale or unreadable files without overwriting external changes', () => {
    const { check, path } = setup()
    writeFileSync(path, original.replace('Keep all validation rules.', 'An external edit.'))
    expect(check('Write', { path, content: original.replace(quote, 'Show entries.') })).toContain('changed outside the selected passages')
    expect(readFileSync(path, 'utf-8')).toContain('An external edit.')
    unlinkSync(path)
    expect(check('Write', { path, content: original })).toContain('could not be read')
  })

  it('blocks alternate files, shells, delegation and connector writes but allows reading and asking questions', () => {
    const { check, path } = setup()
    expect(check('Write', { path: path + '.other.md', content: 'new' })).toContain('limited to the selected passages')
    expect(check('mcp__files__write', { path, content: original })).toContain('limited to the selected passages')
    expect(check('mcp__files__plan_exit', {})).toContain('limited to the selected passages')
    for (const name of ['Bash', 'mcp__files__write', 'mcp__session__new_task', 'mcp__session__switch_mode', 'MultiEdit']) {
      expect(check(name, {})).toContain('limited to the selected passages')
    }
    for (const name of ['Read', 'mcp__session__ask_followup_question', 'mcp__session__plan_exit']) expect(check(name, {})).toBeNull()
  })

  it('allows explicit overall feedback and does not restrict later user turns', () => {
    const overall = setup(original, [quote], 'Shorten the whole plan')
    expect(overall.check('Write', { path: overall.path, content: '# Short plan' })).toBeNull()
    const { check, managed, path } = setup()
    managed.messages.push({ id: 'next', role: 'user', content: 'Now change the whole plan', timestamp: 3 })
    expect(check('Write', { path, content: '# Short plan' })).toBeNull()
  })

  it('keeps the restriction on in-flight calls after a revised plan is presented', () => {
    const { check, managed, path } = setup()
    managed.messages.push({ id: 'revised', role: 'plan', content: original, timestamp: 3, planPath: path, planExit: true })
    expect(check('Write', { path, content: '# Short plan' })).toContain('limited to the selected passages')
  })
})

describe('session mode (MSH-01)', () => {
  it('opens sessions saved before modes existed in Code', () => {
    expect(createManagedSession({ id: 's_old' }, workspace as never).modeSlug).toBe('code')
  })

  it('opens a session saved with the legacy slug ask as chat', () => {
    expect(createManagedSession({ id: 's_ask', modeSlug: 'ask' }, workspace as never).modeSlug).toBe('chat')
    expect(createManagedSession({ id: 's_arch', modeSlug: 'architect' }, workspace as never).modeSlug).toBe('plan')
  })

  it('lists the mode with the session', () => {
    const { sm } = managerWith({ id: 's_list', modeSlug: 'ask' })
    expect(sm.getSessions('ws_test').find(s => s.id === 's_list')?.modeSlug).toBe('chat')
  })

  it('changes the mode, tells the agent, persists and emits mode_changed', () => {
    const { sm, managed, events, persisted } = managerWith({ id: 's_set' })
    const agentModes: Array<string | undefined> = []
    managed.agent = { setModeSlug: (slug: string | undefined) => { agentModes.push(slug) } } as never
    sm.setSessionMode('s_set', 'plan')
    expect(managed.modeSlug).toBe('plan')
    expect(agentModes).toEqual(['plan'])
    expect(persisted).toEqual(['s_set'])
    expect(events).toEqual([{ type: 'mode_changed', sessionId: 's_set', modeSlug: 'plan' }])
    // An empty session needs no switch notice: its first prompt is built in the new mode
    expect(managed.pendingModeSwitch).toBeUndefined()
    // Same mode again: nothing happens
    sm.setSessionMode('s_set', 'plan')
    expect(events).toHaveLength(1)
  })

  it('sends a one-time switch notice once the conversation started', () => {
    const { sm, managed } = managerWith({ id: 's_started', sdkSessionId: 'sdk-1' })
    sm.setSessionMode('s_started', 'ask')
    expect(managed.modeSlug).toBe('chat')
    expect(managed.pendingModeSwitch).toBe(true)
  })

  it('keeps the permission level when the mode changes, and the mode when the permission level changes', () => {
    const { sm, managed } = managerWith({ id: 's_indep', permissionMode: 'safe' })
    sm.setSessionMode('s_indep', 'chat')
    expect(managed.permissionMode).toBe('safe')
    sm.setSessionPermissionMode('s_indep', 'allow-all')
    expect(managed.permissionMode).toBe('allow-all')
    expect(managed.modeSlug).toBe('chat')
  })

  it('refuses a slug no mode has', () => {
    const { sm, managed } = managerWith({ id: 's_bad' })
    expect(() => sm.setSessionMode('s_bad', 'no-such-mode')).toThrow('Unknown mode')
    expect(managed.modeSlug).toBe('code')
  })

  it('refuses the hidden modes from the picker, and lets the app start them', () => {
    const { sm, managed } = managerWith({ id: 's_hidden' })
    for (const slug of ['explore', 'coordinator', 'greenfield']) {
      expect(() => sm.setSessionMode('s_hidden', slug)).toThrow('cannot be switched to')
    }
    expect(managed.modeSlug).toBe('code')
    sm.setSessionMode('s_hidden', 'coordinator', { allowHidden: true })
    expect(managed.modeSlug).toBe('coordinator')
  })
})

describe('switch_mode and plan_exit (MSH-02)', () => {
  it('switch_mode refuses hidden and unknown modes', () => {
    const { sm, managed } = managerWith({ id: 's_sw', sdkSessionId: 'sdk-1' })
    const greenfield = sm.switchSessionModeFromAgent('s_sw', 'greenfield')
    expect(greenfield.ok).toBe(false)
    expect(!greenfield.ok && greenfield.error).toContain('hidden and cannot be switched to')
    // MSH-07: the Explore helper is delegated to with new_task, never switched to
    const explore = sm.switchSessionModeFromAgent('s_sw', 'explore')
    expect(!explore.ok && explore.error).toContain('delegate the question with new_task')
    expect(sm.switchSessionModeFromAgent('s_sw', 'nope').ok).toBe(false)
    expect(managed.modeSlug).toBe('code')
  })

  it('switch_mode goes to Data only while there is a database to ask (WIS-5)', () => {
    const { sm, managed } = managerWith({ id: 's_data', sdkSessionId: 'sdk-1' })
    managed.agent = { setModeSlug: () => {} } as never
    const without = sm.switchSessionModeFromAgent('s_data', 'data-questions')
    expect(!without.ok && without.error).toContain('needs a database that this person may ask')
    expect(!without.ok && without.error.split('Modes you can switch to')[1]).not.toContain('data-questions')
    try {
      setDatabasesHost(() => true)
      const unknown = sm.switchSessionModeFromAgent('s_data', 'nope')
      expect(!unknown.ok && unknown.error).toContain('data-questions')
      expect(sm.switchSessionModeFromAgent('s_data', 'data-questions')).toEqual({ ok: true, slug: 'data-questions', name: 'Data' })
      expect(managed.modeSlug).toBe('data-questions')
    } finally { setDatabasesHost(null) }
  })

  it('switch_mode switches, and continues the task in the new mode after a running turn', () => {
    const { sm, managed, events } = managerWith({ id: 's_sw2', sdkSessionId: 'sdk-1' })
    managed.agent = { setModeSlug: () => {} } as never
    managed.isProcessing = true
    expect(sm.switchSessionModeFromAgent('s_sw2', 'debug')).toEqual({ ok: true, slug: 'debug', name: 'Debug' })
    expect(managed.modeSlug).toBe('debug')
    expect(managed.pendingModeSwitch).toBe(true)
    expect(managed.pendingModeContinuation).toEqual({ slug: 'debug', name: 'Debug' })
    expect(events).toContainEqual({ type: 'mode_changed', sessionId: 's_sw2', modeSlug: 'debug' })
    expect(sm.switchSessionModeFromAgent('s_sw2', 'debug')).toEqual({ ok: true, slug: 'debug', name: 'Debug', unchanged: true })
  })

  it('Proceed switches to Code, out of Explore, and the agent is told to implement the plan file', async () => {
    const { sm, managed, events } = managerWith({ id: 's_plan', modeSlug: 'plan', sdkSessionId: 'sdk-1', permissionMode: 'safe', previousPermissionMode: 'guarded' } as never)
    managed.agent = { setModeSlug: () => {}, setPermissionMode: () => {} } as never
    const sent = stubSendMessage(sm)
    managed.messages.push({ id: 'plan-1', role: 'plan', content: '# Plan', timestamp: 1, planPath: '/p/plan.md', planExit: true } as never)
    sm.choosePlanExit('s_plan', 'plan-1', 'implement', { feedback: '', comments: [{ quote: 'Step  2:\n add   tests', comment: 'Use bun test' }] })
    expect(managed.modeSlug).toBe('code')
    expect(managed.permissionMode).toBe('guarded')
    const plan = managed.messages.find(m => m.id === 'plan-1')
    expect(plan?.planDecision).toBe('implement')
    expect(plan?.planReview).toEqual({ feedback: '', comments: [{ quote: 'Step 2: add tests', comment: 'Use bun test' }] })
    expect(events.some(e => (e as { type: string }).type === 'plan_submitted')).toBe(true)
    await flush()
    expect(sent).toEqual([{
      text: 'Plan saved at /p/plan.md. You are now in Code mode. Implement the plan in that file.\n\n<plan_comments>\n1. On "Step 2: add tests":\n<user_message>\nUse bun test\n</user_message>\n</plan_comments>',
      options: { hidden: true, intent: 'action' },
    }])
    expect(() => sm.choosePlanExit('s_plan', 'plan-1', 'refine')).toThrow('already has an answer')
  })

  it('Review keeps Plan, sends the feedback and comments, and marks the plan file as kept', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'plan-review-'))
    const planPath = join(dir, 'plan.md')
    writeFileSync(planPath, '# Plan v1')
    const { sm, managed } = managerWith({ id: 's_plan2', modeSlug: 'plan' })
    const sent = stubSendMessage(sm)
    managed.messages.push({ id: 'plan-2', role: 'plan', content: '# Plan', timestamp: 1, planPath, planExit: true } as never)
    managed.messages.push({ id: 'plan-3', role: 'plan', content: '# Plan', timestamp: 2 } as never)
    sm.choosePlanExit('s_plan2', 'plan-2', 'refine', { feedback: '  Smaller steps  ', comments: [] })
    expect(managed.modeSlug).toBe('plan')
    expect(managed.messages.find(m => m.id === 'plan-2')?.planReview).toEqual({ feedback: 'Smaller steps', comments: [] })
    await flush()
    expect(sent[0]!.text).toBe(`Plan saved at ${planPath}. Revise that file as the user asks below. Do not implement yet. When the revised plan is saved, call plan_exit again.\n\n<user_message>\nSmaller steps\n</user_message>`)
    // plan_exit refuses the same file until it changes
    expect(isPlanUnchangedSinceKept(managed, planPath)).toBe(true)
    writeFileSync(planPath, '# Plan v2')
    expect(isPlanUnchangedSinceKept(managed, planPath)).toBe(false)
    expect(isPlanUnchangedSinceKept(managed, join(dir, 'other.md'))).toBe(false)
    expect(() => sm.choosePlanExit('s_plan2', 'plan-3', 'implement')).toThrow('not a plan waiting for a choice')
  })

  it('a bare keep planning asks the agent to ask what to change', async () => {
    const { sm, managed } = managerWith({ id: 's_plan4', modeSlug: 'plan' })
    const sent = stubSendMessage(sm)
    managed.messages.push({ id: 'plan-4', role: 'plan', content: '# Plan', timestamp: 1, planPath: '/p/plan.md', planExit: true } as never)
    sm.choosePlanExit('s_plan4', 'plan-4', 'refine')
    expect(managed.messages.find(m => m.id === 'plan-4')?.planReview).toBeUndefined()
    await flush()
    expect(sent[0]!.text).toContain('did not say what to change. Ask them what to change with ask_followup_question')
  })

  it('Start a new session records the answer and sends nothing here', async () => {
    const { sm, managed } = managerWith({ id: 's_plan5', modeSlug: 'plan' })
    const sent = stubSendMessage(sm)
    managed.messages.push({ id: 'plan-5', role: 'plan', content: '# Plan', timestamp: 1, planPath: '/p/plan.md', planExit: true } as never)
    sm.choosePlanExit('s_plan5', 'plan-5', 'fresh')
    expect(managed.messages.find(m => m.id === 'plan-5')?.planDecision).toBe('fresh')
    expect(managed.modeSlug).toBe('plan')
    await flush()
    expect(sent).toEqual([])
  })

  it('a reply typed while the plan waits keeps planning, with the agent told how to read it', () => {
    const { sm, managed, events } = managerWith({ id: 's_plan6', modeSlug: 'plan' })
    managed.messages.push({ id: 'plan-6', role: 'plan', content: '# Plan', timestamp: 1, planPath: '/p/plan.md', planExit: true } as never)
    // Hidden and app messages do not answer it
    expect(answerPlanWithReply.call(sm, managed, { hidden: true })).toBeNull()
    expect(managed.messages[0]!.planDecision).toBeUndefined()
    const context = answerPlanWithReply.call(sm, managed, undefined)
    expect(context).toBe('<system-reminder>Plan saved at /p/plan.md. The user answered in their own words instead of choosing an option. Act on what they said: if they asked for changes, make them in the plan file, then call plan_exit again; if they want to review the plan themselves or to stop for now, end with attempt_completion, name the plan file, and do not call plan_exit again; if they want it implemented now, use switch_mode to switch to Code.</system-reminder>')
    expect(managed.messages[0]!.planDecision).toBe('refine')
    expect(events.some(e => (e as { type: string }).type === 'plan_submitted')).toBe(true)
    // Answered: the next message is an ordinary one
    expect(answerPlanWithReply.call(sm, managed, undefined)).toBeNull()
  })
})

describe("a project's thread keeps its mode (modeLocked)", () => {
  it('keeps the lock when the session is opened again', () => {
    expect(createManagedSession({ id: 's_keep', modeSlug: 'chat', modeLocked: true }, workspace as never).modeLocked).toBe(true)
  })

  it('refuses the picker and command files, but not the same mode or the app’s own steps', () => {
    const { sm, managed } = managerWith({ id: 's_lock', modeSlug: 'chat', modeLocked: true })
    managed.agent = { setModeSlug: () => {} } as never
    expect(() => sm.setSessionMode('s_lock', 'code')).toThrow("This is a project's thread")
    expect(managed.modeSlug).toBe('chat')
    // Same mode: nothing to refuse
    expect(() => sm.setSessionMode('s_lock', 'chat')).not.toThrow()
    // A Plan thread's approved plan moves it to Code
    sm.setSessionMode('s_lock', 'code', { allowLocked: true })
    expect(managed.modeSlug).toBe('code')
  })

  it('refuses switch_mode with what to do instead', () => {
    const { sm, managed } = managerWith({ id: 's_lock2', modeSlug: 'chat', modeLocked: true, sdkSessionId: 'sdk-1' })
    const result = sm.switchSessionModeFromAgent('s_lock2', 'code')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error).toContain('report_to_project')
    expect(managed.modeSlug).toBe('chat')
  })

  it('lockSessionMode stores the lock once and tells the windows', () => {
    const { sm, managed, events, persisted } = managerWith({ id: 's_lock3', modeSlug: 'plan' })
    sm.lockSessionMode('s_lock3')
    sm.lockSessionMode('s_lock3')
    expect(managed.modeLocked).toBe(true)
    expect(persisted).toEqual(['s_lock3'])
    expect(events).toEqual([{ type: 'session_metadata_changed', sessionId: 's_lock3', changes: { modeLocked: true } }])
    expect(() => sm.setSessionMode('s_lock3', 'code')).toThrow("This is a project's thread")
  })

  it('a locked session cannot continue in a new session (Coding mode switch)', async () => {
    const { sm } = managerWith({ id: 's_lock4', modeLocked: true })
    await expect(sm.continueSessionInNewSession('s_lock4', true)).rejects.toThrow('cannot continue in another session')
  })
})
