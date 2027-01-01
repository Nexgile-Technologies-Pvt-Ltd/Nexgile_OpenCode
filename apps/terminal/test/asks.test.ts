/** What the program asks a person, and what each answer does. The questions are the engine's; none may be answered by accident. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'
import type { PermissionRequest } from '@nexgile/core/types'
import type { Message } from '@nexgile/core/types'
import type { McpElicitationRequest, UserQuestionRequest } from '@nexgile/shared/protocol'
import type { Ask, Chat } from '../src/chat/chat'
import { plain } from '../src/screen/text'
import { dialogOf } from '../src/talk/asks'
import type { Dialog, Reply } from '../src/talk/dialog'

function place(permissionMode = 'ask', workingDirectory = '/work/shop') {
  const calls: Array<[string, ...unknown[]]> = []
  let reply: Reply | null = null
  const note = (name: string) => async (...args: unknown[]) => { calls.push([name, ...args]) }
  const chat = { session: { workingDirectory, permissionMode }, allow: note('allow'), answer: note('answer'), answerForm: note('answerForm'), answerSignIn: note('answerSignIn'), command: note('command'), send: note('send'), stop: note('stop'), leavePlan: note('leavePlan') } as unknown as Chat
  return {
    calls,
    get reply() { return reply },
    of: (ask: Ask) => dialogOf(ask, { chat, reply: (next) => { reply = next }, openPage: note('openPage'), problem: note('problem') as never, signIn: note('signIn') as never, signInCode: (async (...args: unknown[]) => { calls.push(['signInCode', ...args]); return true }) as never }),
  }
}

const permission = (request: Partial<PermissionRequest>): Ask => ({ kind: 'permission', id: 'p', request: { requestId: 'p', sessionId: 's', toolName: 'Bash', description: '', ...request } }) as unknown as Ask
const labels = (dialog: Dialog) => dialog.options.map((option) => option.label)
const words = (dialog: Dialog, cells = 80) => dialog.body(cells).map(plain).join('\n')
const run = (dialog: Dialog, label: string | RegExp) => dialog.options.find((option) => (typeof label === 'string' ? option.label === label : label.test(option.label)))!.run()

describe('an approval', () => {
  it('shows all of a command, however long it is, with the signs that nobody sees written out', () => {
    const command = `${'a'.repeat(300)}\u202e\u0007 && rm -rf /`
    const { of } = place()
    const text = words(of(permission({ command })), 40)
    expect(text.replace(/\n\s*/g, '')).toContain(`${'a'.repeat(300)}\\u{202e}\\u{7} && rm -rf /`)
  })

  it('offers "do not ask again" only where the engine would remember it', () => {
    const { of } = place()
    expect(labels(of(permission({ command: 'npm test' })))).toHaveLength(3)
    // The call of an API says which one it is
    const api = words(of(permission({ type: 'api_mutation', toolName: 'mcp__shop__api_shop', command: 'POST /refunds/7', description: 'API: shop POST /refunds/7' })), 60)
    expect(api).toContain('Allow api_shop (shop)?')
    expect(api.split('/refunds/7')).toHaveLength(2)
    expect(labels(of(permission({ command: 'npm test', canRemember: false })))).toEqual(['Yes', 'No, and say what to do instead'])
    expect(labels(of(permission({ command: 'npm test', alwaysAsk: 'rules' })))).toEqual(['Yes', 'No, and say what to do instead'])
    expect(labels(of(permission({ command: 'npm test', offerAcceptEdits: true, offerAutoMode: true })))).toHaveLength(5)
  })

  it('gives each answer to the engine, and stops the turn with Escape', async () => {
    const { of, calls } = place()
    const dialog = of(permission({ command: 'npm test' }))
    await run(dialog, 'Yes')
    await run(dialog, /do not ask|don't ask|again/i)
    await dialog.cancel()
    expect(calls).toEqual([['allow', 'p', true, false, undefined], ['allow', 'p', true, true, undefined], ['stop']])
  })

  it('shows a change as the lines that it changes, with the path inside the folder', () => {
    const { of } = place()
    const text = words(of(permission({ toolName: 'Edit', command: '/work/shop/src/tax.ts', change: { lines: [{ kind: 'same', text: 'const tax = (' }, { kind: 'removed', text: 'net * RATE' }, { kind: 'added', text: '(net - off) * RATE' }], added: 1, removed: 1 } })))
    expect(text).toContain(`Allow this change?  ${join('src', 'tax.ts')}`)
    expect(text).toContain('- net * RATE')
    expect(text).toContain('+ (net - off) * RATE')
  })

  it('shows whole lines with their numbers when the place in the file is sure, and only what the engine said when it is not', () => {
    const folder = mkdtempSync(join(tmpdir(), 'nexgile-asks-'))
    try {
      const file = join(folder, 'tax.ts')
      const lines = [{ kind: 'removed' as const, text: 'net * RATE' }, { kind: 'added' as const, text: '(net - off) * RATE' }]
      const say = () => words(place('ask', folder).of(permission({ toolName: 'Edit', command: file, change: { lines, added: 1, removed: 1 } })))
      writeFileSync(file, '// tax\nconst tax = net * RATE // rounded\n')
      expect(say()).toBe(['Allow this change?  tax.ts', '  2 - const tax = net * RATE // rounded', '  2 + const tax = (net - off) * RATE // rounded'].join('\n'))
      writeFileSync(file, 'a = net * RATE\nb = net * RATE\n')
      expect(say()).toBe(['Allow this change?  tax.ts', '  - net * RATE', '  + (net - off) * RATE'].join('\n'))
      rmSync(file)
      expect(say()).toContain('  - net * RATE')
    } finally {
      rmSync(folder, { recursive: true })
    }
  })

  it('is clear about a rule of the organisation and about a look at the files', async () => {
    const { of, calls } = place()
    const rule = of(permission({ type: 'message_rule', messageRules: { names: ['Card numbers'], place: 'command', about: 'cat cards.csv' } as never }))
    expect(words(rule)).toContain('Card numbers')
    expect(words(rule)).toContain('cat cards.csv')
    expect(rule.options).toHaveLength(2)
    const review = of(permission({ type: 'supervised_review', reviewFiles: ['src/a.ts', 'src/b.ts'] }))
    expect(words(review)).toContain('src/b.ts')
    await review.options[1]!.run()
    expect(calls).toEqual([['stop']])
  })
})

describe('a question', () => {
  const request = (more: Partial<UserQuestionRequest>): Ask => ({ kind: 'question', id: 'q', request: { requestId: 'q', sessionId: 's', questions: [], ...more } }) as unknown as Ask

  it('goes through a set one after the other, and gives all answers together', async () => {
    const { of, calls } = place()
    const ask = request({ requestId: 'set', questions: [
      { question: 'Which database?', header: 'Data', options: [{ label: 'SQLite' }, { label: 'PostgreSQL', description: 'runs apart' }] },
      { question: 'Which parts?', multiple: true, options: [{ label: 'Cart' }, { label: 'Tax' }, { label: 'Mail' }] },
    ] as never })
    const first = of(ask)
    expect(words(first)).toContain('Question 1 of 2')
    expect(labels(first)).toEqual(['SQLite', 'PostgreSQL', 'Something else'])
    await run(first, 'PostgreSQL')
    expect(calls).toEqual([])
    const second = of(ask)
    expect(second.id).not.toBe(first.id)
    await second.several!.done([0, 2])
    expect(calls).toEqual([['answer', 'set', { action: 'answer', answers: [['PostgreSQL'], ['Cart', 'Mail']] }]])
    // Asked again, it begins at the first
    expect(words(of(ask))).toContain('Question 1 of 2')
  })

  it('takes own words, and can be left out', async () => {
    const at = place()
    const dialog = at.of(request({ requestId: 'one', questions: [{ question: 'Name?', options: [{ label: 'basket' }] }] as never }))
    await run(dialog, 'Something else')
    await at.reply!.send('cart')
    await dialog.cancel()
    expect(at.calls).toEqual([['answer', 'one', { action: 'answer', answers: [['cart']] }], ['answer', 'one', { action: 'dismiss' }]])
  })
})

describe('a form of a source', () => {
  const request = (more: Partial<McpElicitationRequest>): Ask => ({ kind: 'form', id: 'f', request: { requestId: 'f', serverName: 'Calendar', message: 'Which day?', mode: 'form', ...more } }) as unknown as Ask

  it('asks field by field, checks numbers, shows all once more, and sends only then', async () => {
    const at = place()
    const ask = request({ requestId: 'form-1', requestedSchema: { type: 'object', required: ['days', 'kind'], properties: { days: { type: 'integer', title: 'Days' }, kind: { type: 'string', enum: ['a', 'b'], enumNames: ['Alpha', 'Beta'] }, loud: { type: 'boolean', title: 'Loud' } } } as never })
    const first = at.of(ask)
    expect(words(first)).toContain('Field 1 of 3 · Days')
    await run(first, 'Write it')
    expect(() => at.reply!.send('two')).toThrow('That is no whole number.')
    expect(() => at.reply!.send('2.5')).toThrow('That is no whole number.')
    at.reply!.send('2')
    await run(at.of(ask), 'Beta')
    await run(at.of(ask), 'Leave it out')
    expect(at.calls).toEqual([])
    const last = at.of(ask)
    expect(words(last)).toContain('Days: 2')
    await run(last, 'Send')
    expect(at.calls).toEqual([['answerForm', 'form-1', 'accept', { days: 2, kind: 'b' }]])
  })

  it('shows the whole address before a page is opened, and declines when asked to', async () => {
    const { of, calls } = place()
    const dialog = of(request({ requestId: 'form-2', mode: 'url', url: 'https://calendar.test/ok?x=1' }))
    expect(words(dialog)).toContain('https://calendar.test/ok?x=1')
    await run(dialog, 'Decline')
    await run(dialog, 'Open this page')
    expect(calls).toEqual([['answerForm', 'form-2', 'decline', undefined], ['openPage', 'https://calendar.test/ok?x=1'], ['answerForm', 'form-2', 'accept', undefined]])
  })
})

describe('a plan and a hook', () => {
  it('goes on with a plan in the mode that was chosen, or takes words back to it', async () => {
    const at = place('safe')
    const dialog = at.of({ kind: 'plan', id: 'plan', message: {} as Message, isPlanExit: false } as unknown as Ask)
    await run(dialog, /Auto/)
    expect(at.calls[0]).toEqual(['command', { type: 'setPermissionMode', mode: 'guarded' }])
    expect(at.calls[1]![0]).toBe('send')
    await run(dialog, /say what to change/)
    await at.reply!.send('Leave the tests alone')
    expect(at.calls.at(-1)).toEqual(['send', 'Leave the tests alone'])
    const exit = at.of({ kind: 'plan', id: 'plan', message: {} as Message, isPlanExit: true } as unknown as Ask)
    await run(exit, 'Yes, go on')
    expect(at.calls.at(-1)).toEqual(['command', { type: 'planExitChoice', messageId: 'plan', choice: 'implement' }])
  })

  it('gives the answer to a hook, and nothing when it is skipped', async () => {
    const { of, calls } = place()
    const dialog = of({ kind: 'hook', id: 'h', message: { hookConfirm: { hookName: 'guard', message: 'Push now?', options: [{ label: 'Push', value: 'yes' }] } } } as unknown as Ask)
    expect(words(dialog)).toContain('The hook guard asks: Push now?')
    await run(dialog, 'Push')
    await dialog.cancel()
    expect(calls).toEqual([['command', { type: 'respondHookConfirm', messageId: 'h', value: 'yes' }], ['command', { type: 'respondHookConfirm', messageId: 'h', value: null }]])
  })
})
