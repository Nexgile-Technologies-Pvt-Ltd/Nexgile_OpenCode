/** CTL-13 (#2393): a message is under the organisation's rules before the chat keeps it, titles itself by it, tells anybody of it or gives it to a model. */
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StoredAttachment } from '@nexgile/core/types'
import { setCloudDenyList } from '@nexgile/shared/agent/cloud-path-guard'
import { setMessageRules } from '@nexgile/shared/message-rules'
import { getSessionPath } from '@nexgile/shared/sessions'
import * as backendFactory from '../../../shared/src/agent/backend/factory.ts'
import { madeUpRules } from '../message-rules/made-up-rules.test-support'
import { badgesIn } from './session-manager/message-rules'
import { createManagedSession, SessionManager } from './SessionManager'

let root: string
let given: ReturnType<typeof madeUpRules>['given']
let through: ReturnType<typeof madeUpRules>['through']
let sm: SessionManager
let events: { type: string; [key: string]: unknown }[]

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'message-rules-messages-'))
  const made = madeUpRules()
  given = made.given; through = made.through; events = []
  setMessageRules((chat) => (chat === 'free' ? null : made.rules))
  sm = new SessionManager()
  sm.setEventSink((_channel, _target, event) => events.push(event as never))
  Object.assign(sm, { decisionFeatureActive: () => false, startPreTurnDecisions: async () => ({ thinkingOverride: null, suggestionHint: null }), generateTitleUnlessSmallTalk: async (_: unknown, message: string) => { events.push({ type: 'ai title', message }) } })
  spyOn(backendFactory, 'resolveSessionConnection').mockReturnValue({ providerType: 'anthropic', midStreamBehavior: 'steer' } as never)
})
afterEach(() => {
  mock.restore()
  setMessageRules(null)
  rmSync(root, { recursive: true, force: true })
})

function chat(id = 'chat', more: object = {}) {
  const managed = createManagedSession({ id, ...more }, { id: 'ws', name: 'T', rootPath: root, createdAt: Date.now() } as never, { messagesLoaded: true })
  sm.sessions.set(id, managed)
  const turns: { message: string; attachments: unknown; context: string; end: () => void }[] = []
  const steered: string[] = []
  const agent = {
    getModel: () => 'm', setAllSources: () => {}, getSessionId: () => 'sdk', isProcessing: () => turns.length > 0, isStreaming: () => true,
    forceAbort: () => {}, redirect: (message: string) => { steered.push(message); return true },
    async *chat(message: string, attachments: unknown, options?: { turnContext?: string }) {
      const { promise, resolve } = Promise.withResolvers<void>()
      turns.push({ message, attachments, context: options?.turnContext ?? '', end: resolve })
      await promise
      yield { type: 'complete' }
    },
  }
  Object.assign(sm, { getOrCreateAgent: async () => (managed.agent = agent as never) })
  return { managed, turns, steered }
}
async function until(what: () => unknown): Promise<void> {
  for (let i = 0; i < 4_000; i++) {
    if (what()) return
    await Bun.sleep(5)
  }
  throw new Error(`never: ${what}`)
}
const card = () => events.findLast(({ type }) => type === 'permission_request')?.request as { requestId: string; type: string; description: string; messageRules: unknown } | undefined
const answer = (isYes: boolean) => sm.respondToPermission('chat', card()!.requestId, isYes, false)
/** Everything that was kept or told, wherever. */
async function kept(id = 'chat'): Promise<string> {
  await sm.flushSession(id)
  const folder = getSessionPath(root, id)
  const files = existsSync(folder) ? (readdirSync(folder, { recursive: true }) as string[]).map((name) => join(folder, name)).filter((path) => statSync(path).isFile()) : []
  return JSON.stringify([events, sm.sessions.get(id)!.messages, sm.sessions.get(id)!.name, files.map((path) => readFileSync(path, 'utf8'))])
}
function file(name: string, text: string, id = 'chat'): StoredAttachment {
  const folder = join(getSessionPath(root, id), 'attachments')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, name), text)
  return { id: name, type: 'text', name, mimeType: 'text/plain', size: text.length, storedPath: join(folder, name) }
}

describe('a message', () => {
  it('goes on with signs, everywhere: the chat, its file, its title, its events and the model', async () => {
    const { managed, turns } = chat()
    await sm.admitMessage('chat', 'a BIRD for you', undefined, undefined, { badges: [{ type: 'file', label: 'you', rawText: 'you', start: 11, end: 14 }], optimisticMessageId: 'o' })
    await until(() => turns.length)
    expect(turns[0]!.message).toBe('a [bird 1] for you')
    // the agent hears what a sign is
    expect(turns[0]!.context).toContain('keeps some values from models')
    expect(managed.messages[0]).toMatchObject({ content: 'a [bird 1] for you', underRules: { did: 'hid', rules: ['Birds'], contact: 'Kim' }, badges: [{ start: 15, end: 18 }] })
    expect(managed.name).toContain('[bird 1]')
    expect(events.find(({ type }) => type === 'ai title')).toMatchObject({ message: 'a [bird 1] for you' })
    expect(await kept()).not.toContain('BIRD')
    expect(given[0]).toMatchObject({ place: 'message', isGiven: true })
    turns[0]!.end()
  })

  it('without rules, or without a find, is as it was', async () => {
    for (const id of ['free', 'chat']) {
      const { managed, turns } = chat(id)
      await sm.admitMessage(id, id === 'free' ? 'a BIRD' : 'a cat')
      await until(() => turns.length)
      expect(managed.messages[0]!.content).toBe(id === 'free' ? 'a BIRD' : 'a cat')
      expect(managed.messages[0]!.underRules).toBeUndefined()
      expect(turns[0]!.context.includes('keeps some values')).toBe(id === 'chat')
      turns[0]!.end()
    }
  })

  it('that is refused reaches no model, no title and no label: the chat says which rule, and whom to ask', async () => {
    for (const [message, rule, says] of [['a BIRD and a STONE', ['Stones'], 'The rule “Stones” of this organisation does not let this go to a model, so nothing was sent. Whom to ask: Kim.'], ['it is DOWN', [], 'Nobody could look.'], ['a SILENT one', ['Our desk'], 'The rule “Our desk” of this organisation could not be checked, because whoever decides gave no answer. Nothing was sent. Try again in a minute. Whom to ask: Kim.']] as const) {
      events = []
      const { managed, turns } = chat()
      const ended: unknown[] = []
      const stop = sm.onSessionComplete((event) => { ended.push(event) })
      expect((await sm.admitMessage('chat', message)).outcome).toBe('started')
      await until(() => events.some(({ type }) => type === 'complete'))
      expect(managed.messages).toMatchObject([{ role: 'user', underRules: { did: 'refused', rules: rule } }, { role: 'error', content: says, errorCode: 'message_rules' }])
      expect(events.find(({ type }) => type === 'error'), 'the page that is open calls it what it is called after a reload').toMatchObject({ error: says, title: managed.messages[1]!.errorTitle! })
      expect(managed.isProcessing).toBe(false)
      expect(ended).toMatchObject([{ reason: 'error', refused: true, finalText: says }])
      expect(events.some(({ type }) => type === 'ai title')).toBe(false)
      expect(managed.titleDeferred).toBe(true)
      expect(await kept()).not.toMatch(/BIRD|STONE|DOWN|SILENT/)
      // the next one goes
      await sm.admitMessage('chat', 'a cat')
      await until(() => turns.length)
      expect(turns[0]!.message).not.toMatch(/bird|stone/)
      turns[0]!.end()
      await until(() => !managed.isProcessing)
      stop()
    }
  })

  it('of the app or of another agent is no text that a person gave', async () => {
    const { turns } = chat()
    const all = [{ hidden: true }, { sender: 'thread' }, { hidden: true, shownAs: 'a BIRD' }, { sender: 'app', outside: { from: 'mail' } }] as const
    for (const options of all) {
      await sm.admitMessage('chat', 'news of a BIRD', undefined, undefined, { ...options, turnNote: 'note on a BIRD' } as never)
      await until(() => turns.length)
      turns.pop()!.end()
      await until(() => !sm.sessions.get('chat')!.isProcessing)
    }
    expect(given.map(({ isGiven }) => isGiven)).toEqual([false, false, true, true])
    expect(await kept()).not.toContain('BIRD')
  })

  it('while the agent works: hidden words are steered in, a refused one goes nowhere', async () => {
    const { managed, turns, steered } = chat('chat', { name: 'n' })
    await sm.admitMessage('chat', 'start')
    await until(() => turns.length)
    expect((await sm.admitMessage('chat', 'also a BIRD')).outcome).toBe('steered')
    expect(steered).toEqual(['also a [bird 1]'])
    await sm.admitMessage('chat', 'and a STONE')
    expect(steered).toHaveLength(1)
    expect(managed.messageQueue).toHaveLength(0)
    expect(managed.messages.slice(-2)).toMatchObject([{ role: 'user', underRules: { did: 'refused' } }, { role: 'info', infoLevel: 'warning' }])
    expect(managed.isProcessing).toBe(true)
    turns[0]!.end()
    await until(() => !managed.isProcessing)
    expect(await kept()).not.toMatch(/BIRD|STONE/)
  })
})

describe('a rule that asks', () => {
  it('yes: the words go on as they were given, but for what another rule hides; the chat says the same', async () => {
    const { managed, turns } = chat()
    await sm.admitMessage('chat', 'a FISH and a BIRD', undefined, undefined, { turnNote: 'on a FISH' })
    await until(card)
    expect(turns).toHaveLength(0)
    expect(managed.messages[0]).toMatchObject({ content: 'a [fish 1] and a [bird 1]', underRules: { did: 'asks' } })
    expect(card()).toMatchObject({ type: 'message_rule', messageRules: { names: ['Fish'], place: 'message' } })
    // whoever opens the chat now sees the card
    expect(sm.pendingPermissionAsks('chat')).toMatchObject([{ type: 'message_rule', description: 'The rule “Fish” of this organisation asks before this goes to a model' }])
    expect(await kept()).not.toMatch(/FISH|BIRD/)
    expect(answer(true)).toBe(true)
    await until(() => turns.length)
    expect(turns[0]!.message).toBe('a FISH and a [bird 1]')
    expect(managed.messages[0]).toMatchObject({ content: 'a FISH and a [bird 1]', underRules: { did: 'let_through' } })
    expect(events.findLast(({ type }) => type === 'user_message')).toMatchObject({ status: 'processing', message: { content: 'a FISH and a [bird 1]' } })
    expect(sm.pendingPermissionAsks('chat')).toEqual([])
    expect(managed.lastSentMessage).toBe('a FISH and a [bird 1]')
    turns[0]!.end()
  })

  it('yes: what the chat shows in the place of the words, and what they answer, are as they were given too', async () => {
    for (const [options, asked, after] of [
      [{ replyTo: { messageId: 'before', role: 'assistant', text: 'a FISH and a BIRD?' } }, { replyTo: { text: 'a [fish 1] and a [bird 1]?' } }, { replyTo: { messageId: 'before', text: 'a FISH and a [bird 1]?' } }],
      [{ hidden: true, shownAs: 'yes, a FISH' }, { shownAs: 'yes, a [fish 1]' }, { shownAs: 'yes, a FISH' }],
    ] as const) {
      const { managed, turns } = chat()
      through.clear()
      managed.messages.push({ id: 'before', role: 'assistant', content: 'which one?', timestamp: 1 })
      const last = card()?.requestId
      await sm.admitMessage('chat', 'yes', undefined, undefined, options)
      await until(() => card() && card()!.requestId !== last)
      expect(managed.messages[1]).toMatchObject(asked)
      answer(true)
      await until(() => turns.length)
      expect(managed.messages[1]).toMatchObject(after)
      turns[0]!.end()
      await until(() => !managed.isProcessing)
    }
  })

  it('nobody is asked for work that was stopped, and the answer to another kind of card is none to this one', async () => {
    const { managed } = chat()
    expect(await sm.askAboutText('chat', { rules: ['Fish'], place: 'message' }, AbortSignal.abort())).toBe(false)
    expect(card()).toBeUndefined()
    expect(sm.respondToPermission('chat', 'perm-1', true, false)).toBe(false)
    expect(managed.messages).toEqual([])
  })

  it('no, and a Stop: it stays hidden, and after a Stop nothing is sent', async () => {
    const { managed, turns } = chat()
    await sm.admitMessage('chat', 'a FISH')
    await until(card)
    answer(false)
    await until(() => turns.length)
    expect(turns[0]!.message).toBe('a [fish 1]')
    expect(managed.messages[0]!.underRules!.did).toBe('hid')
    turns[0]!.end()
    await until(() => !managed.isProcessing)
    const before = card()!.requestId
    await sm.admitMessage('chat', 'one more FISH')
    await until(() => card()!.requestId !== before)
    await sm.cancelProcessing('chat')
    await until(() => !managed.isProcessing)
    expect(turns).toHaveLength(1)
    expect(sm.pendingPermissionAsks('chat')).toEqual([])
    expect(managed.heldMessages!.size).toBe(0)
    expect(await kept()).not.toContain('FISH')
    // an answer that comes too late changes nothing
    expect(answer(true)).toBe(true)
    expect(through.size).toBe(0)
  })

  it('while the agent works it waits for its own turn, and there one card asks for all that go with it', async () => {
    const { managed, turns, steered } = chat('chat', { name: 'n' })
    await sm.admitMessage('chat', 'start')
    await until(() => turns.length)
    for (const text of ['first FISH', 'then a BIRD', 'last FISH']) await sm.admitMessage('chat', text)
    expect(steered).toEqual(['then a [bird 1]'])
    expect(managed.messageQueue.map(({ message }) => message)).toEqual(['first [fish 1]', 'last [fish 1]'])
    expect(card()).toBeUndefined()
    managed.messageQueue[1]!.mergeWith = managed.messageQueue[0]
    turns[0]!.end()
    await until(card)
    answer(true)
    await until(() => turns.length > 1)
    expect(turns[1]!.message).toBe('first FISH\n\nlast FISH')
    expect(events.filter(({ type }) => type === 'permission_request')).toHaveLength(1)
    expect(managed.messages.filter(({ role }) => role === 'user').map(({ content }) => content)).toEqual(['start', 'first FISH', 'then a [bird 1]', 'last FISH'])
    turns[1]!.end()
  })

  it('where nobody is there to answer, it stays hidden at once', async () => {
    const { turns } = chat('chat', { triggeredBy: { automationName: 'a', timestamp: 1 } })
    await sm.admitMessage('chat', 'a FISH')
    await until(() => turns.length)
    expect(turns[0]!.message).toBe('a [fish 1]')
    expect(card()).toBeUndefined()
    turns[0]!.end()
  })
})

describe('what a message brings along', () => {
  it('a file by its name: refused, left out, asked about', async () => {
    const { managed, turns } = chat('chat', { name: 'n' })
    await sm.admitMessage('chat', 'read it', undefined, [file('a.pem', 'secret stuff')])
    await until(() => events.some(({ type }) => type === 'complete'))
    expect(managed.messages[1]).toMatchObject({ role: 'error', content: 'The rule “No keys” of this organisation does not let this go to a model, so nothing was sent. Whom to ask: Kim.' })
    expect(await kept()).not.toContain('secret stuff')

    await sm.admitMessage('chat', 'read them', undefined, [file('b.vault', 'secret stuff'), file('c.txt', 'open text')])
    await until(() => turns.length)
    const files = managed.messages.at(-1)!.attachments!
    expect(files.map(({ name }) => name)).toEqual(['b.vault', 'c.txt'])
    expect(readFileSync(files[0]!.storedPath, 'utf8')).toBe('[left out: the rule “No vaults” of this organisation does not let this file go to a model. Whom to ask: Kim.]')
    expect(readFileSync(files[1]!.storedPath, 'utf8')).toBe('open text')
    expect(await kept()).not.toContain('secret stuff')
    turns.pop()!.end()
    await until(() => !managed.isProcessing)

    for (const isYes of [false, true]) {
      const before = card()?.requestId
      await sm.admitMessage('chat', 'and this', undefined, [file('d.plan', 'secret stuff')])
      await until(() => card() && card()!.requestId !== before)
      expect(managed.messages.at(-1)!.attachments![0]!.storedPath).toEndWith('.looked-at.txt')
      answer(isYes)
      await until(() => turns.length)
      expect(readFileSync(managed.messages.at(-1)!.attachments![0]!.storedPath, 'utf8')).toBe(isYes ? 'secret stuff' : '[left out: the rule “Plans” of this organisation does not let this file go to a model. Whom to ask: Kim.]')
      turns.pop()!.end()
      await until(() => !managed.isProcessing)
    }
  })

  it('a text whose subject is held back is kept as what stands for it; a name has its sign', async () => {
    const { managed, turns } = chat('chat', { name: 'n' })
    await sm.admitMessage('chat', 'read it', undefined, [file('BIRD.txt', 'on the PLANET'), file('e.txt', 'on a BIRD')])
    await until(() => turns.length)
    const [whole, part] = managed.messages.at(-1)!.attachments!
    expect(whole).toMatchObject({ name: '[bird 1].txt', size: 9 })
    expect(readFileSync(whole!.storedPath, 'utf8')).toBe('[subject]')
    // a value in a file stays in the file: the agent gets it with a sign when it reads it
    expect(readFileSync(part!.storedPath, 'utf8')).toBe('on a BIRD')
    expect(await kept()).not.toContain('PLANET')
    turns[0]!.end()
  })

  it('with a file that is left out goes all that was made of it: the file as it was given, and its pages', async () => {
    const { managed, turns } = chat('chat', { name: 'n' })
    const fax = { ...file('fax.vault', 'secret stuff'), type: 'image' as const, mimeType: 'image/png', originalPath: file('original_fax.vault', 'secret stuff').storedPath, inside: [file('fax-page-2.png', 'secret stuff').storedPath] }
    await sm.admitMessage('chat', 'read it', undefined, [fax])
    await until(() => turns.length)
    expect(await kept()).not.toContain('secret stuff')
    const [shown] = managed.messages.at(-1)!.attachments!
    expect([shown!.originalPath, shown!.inside]).toEqual([undefined, undefined])
    expect(JSON.stringify(turns[0]!.attachments)).not.toContain('page-2')
    expect([fax.storedPath, fax.originalPath, ...fax.inside].filter((path) => existsSync(path))).toEqual([])
    turns[0]!.end()
  })

  it('a text is looked at whole, and in the letters in which it was saved', async () => {
    const { managed, turns } = chat('chat', { name: 'n' })
    const [wide, old, long] = [file('wide.csv', ''), file('old.txt', ''), file('long.log', '')]
    writeFileSync(wide.storedPath, Buffer.from('\ufeffon the PLANET', 'utf16le'))
    writeFileSync(old.storedPath, Buffer.from('\xfcber dem PLANET', 'latin1'))
    writeFileSync(long.storedPath, `${'nothing in this line\n'.repeat(120_000)}on the PLANET`)
    await sm.admitMessage('chat', 'read them', undefined, [wide, old, long])
    await until(() => turns.length)
    expect(managed.messages.at(-1)!.attachments!.map(({ storedPath }) => readFileSync(storedPath, 'utf8'))).toEqual(['[subject]', '[subject]', '[subject]'])
    turns[0]!.end()
  })

  it('a place that the runner keeps to itself is not read for a message that names it', async () => {
    const { managed, turns } = chat('chat', { name: 'n' })
    const saved = process.env.NEXGILE_SANDBOX_REQUIRED
    const closed = join(root, 'of-the-runner')
    mkdirSync(closed)
    const theirs = join(closed, 'known.txt')
    writeFileSync(theirs, 'on the PLANET')
    setCloudDenyList([{ path: closed, pathClass: 'run', kind: 'tree' }])
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    try {
      await sm.admitMessage('chat', 'read it', undefined, [{ ...file('x.txt', ''), name: 'known.txt', storedPath: theirs }, file('mine.txt', 'on the PLANET')])
      await until(() => turns.length)
      const [known, mine] = managed.messages.at(-1)!.attachments!
      // Nothing of it was looked at, so nothing of it was written anywhere
      expect(known!.storedPath).toBe(theirs)
      expect(readFileSync(mine!.storedPath, 'utf8')).toBe('[subject]')
    } finally {
      setCloudDenyList(null)
      if (saved === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = saved
    }
    turns[0]!.end()
  })

  it('a file of somebody, elsewhere, is never removed', async () => {
    const { managed, turns } = chat('chat', { name: 'n' })
    const own = join(root, 'own.vault')
    writeFileSync(own, 'mine')
    await sm.admitMessage('chat', 'read it', undefined, [{ ...file('x.txt', ''), name: 'own.vault', storedPath: own }])
    await until(() => turns.length)
    expect(readFileSync(own, 'utf8')).toBe('mine')
    expect(managed.messages.at(-1)!.attachments![0]!.storedPath).toStartWith(getSessionPath(root, 'chat'))
    turns[0]!.end()
  })
})

it('badges stand where their words stand now, and go with words that are hidden', () => {
  const badge = (start: number, end: number) => ({ type: 'file' as const, label: '', rawText: '', start, end })
  expect(badgesIn([badge(7, 9), badge(0, 1), badge(2, 6)], 'a BIRD ab a', 'a [bird 1] ab a').map(({ start, end }) => [start, end])).toEqual([[0, 1], [11, 13]])
})
