/** The chat line by line: everything once, in words, with answers as numbers. */
import { describe, expect, it } from 'bun:test'
import type { Turn } from '@nexgile/ui/chat/turn-utils'
import { Reading } from '../src/plain/plain'
import { answer, dialogText } from '../src/talk/written'
import type { Dialog } from '../src/talk/dialog'
import type { Talk } from '../src/talk/talk'

const user = (id: string, content: string, sentAs?: string): Turn => ({ type: 'user', message: { id, role: 'user', content, timestamp: 1, ...(sentAs ? { sentAs } : {}) }, timestamp: 1 }) as unknown as Turn
const tool = (id: string, toolName: string, toolInput: unknown, status: string, content = '') => ({ id, type: 'tool', toolName, toolInput, status, content, timestamp: 2 })
const agent = (id: string, activities: unknown[], text?: string, isStreaming = false): Turn => ({ type: 'assistant', turnId: id, activities, ...(text ? { response: { text, isStreaming, messageId: `${id}-answer` } } : {}), isStreaming, isComplete: !isStreaming, timestamp: 2 }) as unknown as Turn
const own = (id: string) => id.startsWith('terminal-')

describe('reading a chat', () => {
  it('says each step once when it begins, once more when it failed, and the answer when it is whole', () => {
    const reading = new Reading(() => '/work/shop')
    const test = (status: string, content = '') => tool('t1', 'Bash', { command: 'npm test' }, status, content)
    expect(reading.next('c', [user('m', 'Repair it', 'terminal-1')], own)).toEqual([])
    expect(reading.next('c', [user('m', 'Repair it', 'terminal-1'), agent('a', [test('running')])], own)).toEqual(['Step: Running npm test'])
    expect(reading.next('c', [agent('a', [test('running')], 'The ba', true)], own)).toEqual([])
    expect(reading.next('c', [agent('a', [test('error', '1 failed')], 'The basket', true)], own)).toEqual(['Failed: Ran npm test', '1 failed'])
    expect(reading.next('c', [agent('a', [test('error', '1 failed')], 'The basket **works**.')], own)).toEqual(['The basket works.'])
    expect(reading.next('c', [agent('a', [test('error', '1 failed')], 'The basket **works**.')], own)).toEqual([])
  })

  it('reads a change with its lines', () => {
    const reading = new Reading(() => '/work/shop')
    const lines = reading.next('c', [agent('a', [tool('t', 'Edit', { file_path: '/work/shop/a.ts', old_string: 'one', new_string: 'two' }, 'completed')])], own)
    expect(lines[0]).toBe('Changed:')
    expect(lines.join('\n')).toContain('a.ts')
    expect(lines.join('\n')).toMatch(/- one\n.*\+ two/)
  })

  it('reads only the end of an older chat, and says how much is left out', () => {
    const turns = Array.from({ length: 9 }, (_, i) => user(`m${i}`, `Message ${i}`))
    const lines = new Reading(() => '/').next('c', turns, own)
    expect(lines[0]).toBe('5 earlier parts of this chat are not read out.')
    expect(lines.join('\n')).toContain('Message 5')
    expect(lines.join('\n')).not.toContain('Message 4')
  })
})

describe('a question in lines', () => {
  const talk = { run: async (work: () => unknown) => { await work() } } as unknown as Talk
  const ran: string[] = []
  const option = (label: string, more = {}) => ({ label, run: () => { ran.push(label) }, ...more })
  const dialog: Dialog = { id: 'd', body: () => [[{ text: 'Which model?' }]], options: [option('Pro', { isCurrent: true }), option('Flash', { detail: 'faster' })], cancel: () => { ran.push('cancel') } }

  it('has numbers, and takes nothing but a number or cancel', async () => {
    expect(dialogText(dialog)).toEqual(['Which model?', '  1. Pro (in use)', '  2. Flash: faster', 'Write a number, or cancel.'])
    for (const text of ['', '3', '0', '-1', 'yes', '1.5', '2 please']) expect(await answer(dialog, text, talk)).toBe(false)
    expect(ran).toEqual([])
    expect(await answer(dialog, ' 2 ', talk)).toBe(true)
    expect(await answer(dialog, 'Cancel', talk)).toBe(true)
    expect(ran).toEqual(['Flash', 'cancel'])
  })

  it('takes several numbers where several can be chosen', async () => {
    const taken: number[][] = []
    const several: Dialog = { ...dialog, several: { ticked: [1], done: (ticked) => { taken.push(ticked) } } }
    expect(dialogText(several).at(-2)).toBe('  2. Flash: faster (chosen now)')
    expect(await answer(several, '2, 1', talk)).toBe(true)
    expect(await answer(several, '0', talk)).toBe(true)
    expect(await answer(several, '1, 7', talk)).toBe(false)
    expect(taken).toEqual([[0, 1], []])
  })
})
