/** SHW-4: from the entries of the copy to what the chat's own parts draw. */
import { describe, expect, test } from 'bun:test'
import type { SharedChatEntry } from '@nexgile/platform-client'
import { attachedTo, type Block, HIDDEN_WRITE, SharedChatView } from '../entries-view'

const entry = (id: string, type: SharedChatEntry['type'], more: Partial<SharedChatEntry> = {}): SharedChatEntry => ({ id, type, at: 100, content: id, ...more })
const step = (id: string, toolName: string, more: Partial<SharedChatEntry> = {}) => entry(id, 'tool', { toolName, toolUseId: id, toolStatus: 'completed', turnId: 't', content: '', toolResult: 'ok', ...more })
const view = () => new SharedChatView({ wrote: (files) => `Changed ${files.join(', ')}.` })
/** What stands where, short. */
const lines = (block: Block): string[] => block.parts.flatMap((part) => (part.kind === 'left_out' ? [`(${part.count} ${part.why})`] : part.turns.map((turn) => (turn.type === 'assistant'
  ? `answer ${turn.activities.map(({ toolName, displayName, content }) => toolName ?? displayName ?? content).join(' ')}${turn.response ? ` = ${turn.response.text}` : ''}`
  : `${turn.type} ${turn.message.content}`))))

describe('the blocks', () => {
  test('one for each message of a person, with all that came of it', () => {
    const blocks = view().of([
      entry('hello', 'assistant', { turnId: 's' }), entry('u1', 'user', { author: { id: 'v', name: 'Victor Viewer' } }), step('r', 'Read'), entry('done', 'assistant', { turnId: 't' }),
      entry('u2', 'user'), entry('u3', 'user'), entry('late', 'error', { content: 'No key' }),
    ], false)
    expect(blocks.map(lines)).toEqual([['answer  = hello'], ['user u1', 'answer Read = done'], ['user u2', 'user u3', 'system No key']])
    const [turn] = blocks[1]!.parts.flatMap((part) => (part.kind === 'turns' ? part.turns : []))
    expect(turn).toMatchObject({ type: 'user', message: { author: { id: 'v', name: 'Victor Viewer' } } })
  })

  test('only what changed is made anew', () => {
    const v = view()
    const entries = [entry('u1', 'user'), entry('a1', 'assistant'), entry('u2', 'user'), step('r', 'Bash', { toolStatus: 'executing' })]
    const before = v.of(entries, true)
    expect(v.of([...entries], true)).toBe(before)
    const after = v.of([...entries.slice(0, 3), step('r', 'Bash'), entry('a2', 'assistant')], true)
    expect([after[0] === before[0], after[1] === before[1]]).toEqual([true, false])
    // The end of the work changes the last one only
    const ended = v.of([...after.flatMap((block) => block.entries)], false)
    expect([ended[0] === after[0], ended[1] === after[1], ended[1]!.isLive]).toEqual([true, false, false])
    v.setWords({ wrote: () => 'x' })
    expect(v.of(entries, true)[0]).not.toBe(ended[0])
  })

  test('older ones in front leave the others as they are', () => {
    const v = view()
    const later = [entry('u2', 'user'), entry('a2', 'assistant')]
    const before = v.of(later, false)
    const after = v.of([entry('u1', 'user'), entry('a1', 'assistant'), ...later], false)
    expect([after.length, after[1] === before[0]]).toEqual([2, true])
  })

  test('what is left out is one line in its place, and the rest keeps its order', () => {
    const [block] = view().of([
      entry('u', 'user', { at: 500 }), step('a', 'Read', { at: 510 }), entry('x', 'left_out', { at: 0, why: 'author' }), entry('y', 'left_out', { at: 0, why: 'author' }), step('b', 'Bash', { at: 520 }),
      entry('z', 'left_out', { at: 0, why: 'personal_data' }), entry('w', 'left_out', { at: 0 }), entry('end', 'assistant', { at: 530 }),
    ], false)
    expect(lines(block!)).toEqual(['user u', 'answer Read', '(2 author)', 'answer Bash', '(2 both)', 'answer  = end'])
  })

  test('words between two steps stay what they are when the next step is left out; at the end they are the answer', () => {
    const words = entry('I look', 'assistant', { isIntermediate: true, turnId: 't' })
    const cut = view().of([entry('u', 'user'), words, step('a', 'Read'), entry('x', 'left_out', { why: 'author' }), step('b', 'Bash')], false)
    expect(lines(cut[0]!)).toEqual(['user u', 'answer I look Read', '(1 author)', 'answer Bash'])
    const stopped = view().of([entry('u', 'user'), words, step('a', 'Read')], false)
    expect(lines(stopped[0]!)).toEqual(['user u', 'answer I look Read = I look'])
  })

  test('a chat of nothing but what is left out', () => {
    const blocks = view().of([entry('x', 'left_out', { why: 'personal_data' }), entry('y', 'left_out', { why: 'personal_data' })], true)
    expect(blocks.map(lines)).toEqual([['(2 personal_data)']])
    expect(view().of([], false)).toEqual([])
  })

  test('the order is that of the chat, whatever its clock said', () => {
    const [first, second] = view().of([entry('u', 'user', { at: 900 }), step('a', 'Read', { at: 300 }), entry('one', 'assistant', { at: 200 }), entry('u2', 'user', { at: 0 }), entry('two', 'assistant', { at: 100 })], false)
    expect([...lines(first!), ...lines(second!)]).toEqual(['user u', 'answer Read = one', 'user u2', 'answer  = two'])
  })

  test('a step whose text was left out names its file and shows no change', () => {
    const [block] = view().of([entry('u', 'user'), step('e', 'Edit', { wrote: ['src/tax.ts'], isWroteHidden: true, toolInput: { file_path: 'src/tax.ts' }, toolDiffStats: { additions: 3, deletions: 1 } }), step('f', 'Edit', { wrote: ['src/net.ts'], toolInput: { file_path: 'src/net.ts', old_string: 'a', new_string: 'b' } })], false)
    const turn = block!.parts.flatMap((part) => (part.kind === 'turns' ? part.turns : [])).find(({ type }) => type === 'assistant')
    expect(turn).toMatchObject({ activities: [{ toolName: HIDDEN_WRITE, intent: 'Changed src/tax.ts.', toolInput: { file_path: 'src/tax.ts' } }, { toolName: 'Edit', toolInput: { new_string: 'b' } }] })
    expect(JSON.stringify((turn as { activities: unknown[] }).activities[0])).not.toContain('additions')
  })

  test('only the last block goes on while the chat works', () => {
    const blocks = view().of([entry('u1', 'user'), step('a', 'Bash', { toolStatus: 'executing' }), entry('u2', 'user'), step('b', 'Bash', { toolStatus: 'executing' })], true)
    const streams = blocks.map((block) => block.parts.flatMap((part) => (part.kind === 'turns' ? part.turns : [])).some((turn) => turn.type === 'assistant' && !turn.isComplete))
    expect(streams).toEqual([false, true])
  })
})

describe('files', () => {
  const file = (name: string, more: object = {}) => ({ key: 'a'.repeat(64), kind: 'picture' as const, name, type: 'image/png', size: 3, ...more })
  const creation = { id: 'c1', version: 1, action: 'create', type: 'html', name: 'Chart' }

  test('are found by the name that the text gives them; attached ones belong to the message', () => {
    const attached = file('scan.pdf', { kind: 'file' })
    const [block] = view().of([entry('u', 'user', { files: [attached, file('in.png', { path: '/w/in.png' })] }), entry('a', 'assistant', { files: [file('gone.png', { path: 'gone.png', key: null, why: 'gone' })] })], false)
    expect([...block!.named.keys()]).toEqual(['/w/in.png', 'gone.png'])
    expect(block!.missing.map(({ name }) => name)).toEqual(['gone.png'])
    expect(attachedTo(block!.entries[0]!)).toEqual([attached])
    expect(attachedTo(entry('a', 'assistant', { files: [attached] }))).toEqual([])
  })

  test('a creation is there once, as it was at the end', () => {
    const page = file('chart.html', { kind: 'creation', type: 'text/html' })
    const [block] = view().of([entry('u', 'user'), step('1', 'create_artifact', { creation, files: [{ ...page, key: null, why: 'coming' }] }), step('2', 'update_artifact', { creation: { ...creation, version: 2 }, files: [page] })], false)
    expect(block!.creations).toEqual([{ creation: { ...creation, version: 2 }, file: page }])
    expect(block!.missing).toEqual([])
  })
})
