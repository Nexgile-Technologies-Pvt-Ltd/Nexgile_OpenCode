/**
 * CTL-13 (#2393): words that somebody writes in a workstream, for a thread that waits, or from outside the app are under the organisation's rules before any
 * record has them; the chat that gets them asks for itself.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetThreadSessions } from '@nexgile/shared/agent'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { setMessageRules, workstreamChat } from '@nexgile/shared/message-rules'
import { createProject } from '@nexgile/shared/projects'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { readProjectChat, readThreadsIndex } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { HandlerDeps } from '../handlers/handler-deps'
import { registerThreadsHandlers } from '../handlers/rpc/threads'
import { madeUpRules } from '../message-rules/made-up-rules.test-support'
import { takeGivenWords } from './given-words'
import { resetThreadsServiceForTests, ThreadsService } from './service'

const EDDIE = { id: 'user-eddie', name: 'Eddie Editor' }
let dir: string
let root: string
let folder: string
let made: ReturnType<typeof madeUpRules>
type Sent = { sessionId: string; text: string; shownAs?: string }[]
let sent: Sent
let complete: (evt: object) => void
let sessions: ReturnType<typeof chats>

/** The chats of one test: what a thread of the test before still sends does not come into this one. */
const chats = (sent: Sent, listeners: Set<(evt: object) => void>) => ({
  createSession: async () => ({ id: `s${sent.length + 1}` }),
  getSession: async (id: string) => ({ id, messages: [] }),
  sendMessage: (sessionId: string, text: string, _a?: unknown, _s?: unknown, options?: { shownAs?: string }) => {
    sent.push({ sessionId, text, ...(options?.shownAs && { shownAs: options.shownAs }) })
    return new Promise<void>(() => {})
  },
  onSessionComplete: (listener: (evt: object) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
  onSessionActivity: () => () => {},
  cancelProcessing: async () => {},
  isWaitingForPerson: () => false,
})

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'message-rules-threads-')))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  mkdirSync(root)
  addTrustedFolder(folder)
  sent = []
  const listeners = new Set<(evt: object) => void>()
  complete = (evt) => { for (const listener of [...listeners]) listener(evt) }
  sessions = chats(sent, listeners)
  made = madeUpRules()
  setMessageRules(() => made.rules)
})
afterEach(() => {
  setMessageRules(null)
  resetThreadsServiceForTests()
  forgetThreadSessions()
  removeTrustedFolder(folder)
  rmSync(dir, { recursive: true, force: true })
})

/** Everything that the workspace keeps. */
const kept = (): string => (readdirSync(root, { recursive: true }) as string[]).map((name) => join(root, name)).filter((path) => statSync(path).isFile()).map((path) => readFileSync(path, 'utf8')).join('\n')
async function until(what: () => unknown): Promise<void> {
  for (let i = 0; i < 4_000; i++) {
    if (what()) return
    await Bun.sleep(5)
  }
  throw new Error(`never: ${what}`)
}

describe('the chat of a workstream', () => {
  const configFile = join(CONFIG_DIR, 'config.json')
  let before: string | null
  let call: (channel: string, ...args: unknown[]) => Promise<unknown>
  let slug: string
  let id: string

  beforeEach(() => {
    before = existsSync(configFile) ? readFileSync(configFile, 'utf8') : null
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: 'ws', name: 'T', slug: 't', rootPath: root, createdAt: 1 }], activeWorkspaceId: 'ws' }))
    resetThreadsServiceForTests()
    const handlers = new Map<string, (ctx: unknown, ...args: unknown[]) => unknown>()
    const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
    registerThreadsHandlers({ handle: (channel: string, handler: never) => handlers.set(channel, handler), push: () => {} } as never, { sessionManager: sessions, platform: { logger } } as unknown as HandlerDeps)
    call = async (channel, ...args) => handlers.get(channel)!({ clientId: 'c1', workspaceId: 'ws', principal: null }, 'ws', slug, ...args)
    ;({ slug, id } = createProject(root, { name: 'Shop', workingDirectory: folder }))
  })
  afterEach(() => {
    if (before === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, before)
  })
  const say = (text: string, said?: object) => call(RPC_CHANNELS.threads.SEND_MESSAGE, text, [], undefined, said)
  const chat = () => readProjectChat(root, slug).filter((entry) => entry.kind === 'user_message')

  it('keeps and passes on a message with signs, and says which rule it was', async () => {
    await say('a BIRD for the shop')
    expect(chat()).toMatchObject([{ text: 'a [bird 1] for the shop', underRules: { did: 'hid', rules: ['Birds'], contact: 'Kim' } }])
    expect(made.given[0]).toMatchObject({ chat: workstreamChat(id), place: 'message', isGiven: true })
    await until(() => sent.length)
    expect(sent[0]!.text).toContain('a [bird 1] for the shop')
    expect(sent[0]!.text + kept()).not.toContain('BIRD')
    await say('plain words')
    expect(chat()[1]).not.toHaveProperty('underRules')
  })

  it('takes none that a rule refuses, and names the rule and whom to ask', async () => {
    await expect(say('a STONE')).rejects.toMatchObject({ code: 'MESSAGE_RULES', message: 'The rule “Stones” of this organisation does not let this go to a model, so nothing was sent. Whom to ask: Kim.' })
    await expect(say('DOWN')).rejects.toMatchObject({ code: 'MESSAGE_RULES', message: 'Nobody could look.' })
    expect([chat(), sent]).toEqual([[], []])
  })

  it('asks first: nothing is kept until somebody says how it goes on', async () => {
    const asked = await say('a FISH and a BIRD').then(() => null, (error: { code: string; data: { of: string; rules: string } }) => error)
    expect(asked).toMatchObject({ code: 'MESSAGE_RULE_ASKS', data: { rules: 'Fish' } })
    expect([chat(), sent, kept().includes('FISH')]).toEqual([[], [], false])
    // an answer that is none is a question once more
    await expect(say('a FISH', { of: 'x', goesOn: true })).rejects.toMatchObject({ code: 'MESSAGE_RULE_ASKS' })

    await say('a FISH and a BIRD', { of: asked!.data.of, goesOn: false })
    expect(chat()[0]).toMatchObject({ text: 'a [fish 1] and a [bird 1]', underRules: { did: 'hid', rules: ['Birds', 'Fish'] } })

    // yes: as it is, but for what another rule hides, and the chat of the coordinator does not stop at it again
    await say('a FISH and a BIRD', { of: asked!.data.of, goesOn: true })
    expect(chat()[1]).toMatchObject({ text: 'a FISH and a [bird 1]', underRules: { did: 'hid', rules: ['Birds'] }, letThrough: ['FISH'] })
    await until(() => sent.length)
    complete({ sessionId: sent[0]!.sessionId, workspaceId: 'ws', reason: 'complete', finalText: 'Good.' })
    await until(() => sent.length === 2)
    expect(sent[1]!.text).toContain('a FISH and a [bird 1]')
    expect(made.through.get(sent[1]!.sessionId)).toEqual(new Set(['FISH']))
    // somebody said yes in this workstream, and is not asked there again
    await say('one more FISH')
    expect(chat()[2]).toMatchObject({ text: 'one more FISH' })
  })

  it('an edit is like a new message: the old note goes, the new words are looked at', async () => {
    await say('a BIRD')
    const [first] = chat()
    const edit = (text: string, said?: object) => call(RPC_CHANNELS.threads.EDIT_MESSAGE, first!.id, text, undefined, said)
    await expect(edit('a STONE')).rejects.toMatchObject({ code: 'MESSAGE_RULES' })
    await expect(edit('a FISH')).rejects.toMatchObject({ code: 'MESSAGE_RULE_ASKS' })
    expect(chat()[0]).toEqual(first!)
    await edit('nothing of it')
    expect(chat()[0]).toMatchObject({ text: 'nothing of it' })
    expect(chat()[0]).not.toHaveProperty('underRules')
    await edit('a BIRD again')
    expect(chat()[0]).toMatchObject({ text: 'a [bird 1] again', underRules: { did: 'hid' } })
    await call(RPC_CHANNELS.threads.DELETE_MESSAGE, first!.id)
    expect(chat()[0]).not.toHaveProperty('underRules')
  })

  it('a goal starts its thread with signs, and a question beside the chat and what a thread is done when have them too', async () => {
    await say('/goal no BIRD in the shop')
    expect(readThreadsIndex(root, slug).threads[0]).toMatchObject({ title: expect.stringContaining('[bird 1]'), task: '/goal no [bird 1] in the shop' })
    const [thread] = readThreadsIndex(root, slug).threads
    await call(RPC_CHANNELS.threads.SET_DONE_WHEN, thread!.id, 'No BIRD\nno FISH')
    expect(readThreadsIndex(root, slug).threads[0]!.doneWhen).toEqual(['No [bird 1]', 'no [fish 1]'])
    await expect(call(RPC_CHANNELS.threads.SET_DONE_WHEN, thread!.id, 'a STONE')).rejects.toMatchObject({ code: 'MESSAGE_RULES' })
    const { question } = await call(RPC_CHANNELS.threads.ASK_SIDE_QUESTION, 'where is the BIRD?', 'q1') as { question: string }
    expect(question).toBe('where is the [bird 1]?')
    await expect(call(RPC_CHANNELS.threads.ASK_SIDE_QUESTION, 'a STONE', 'q2')).rejects.toMatchObject({ code: 'MESSAGE_RULES' })
    expect(kept()).not.toMatch(/BIRD|FISH|STONE/)
  })

  it('without rules it is as before', async () => {
    setMessageRules(null)
    await say('BIRD FISH STONE')
    expect(chat()).toMatchObject([{ text: 'BIRD FISH STONE' }])
    expect(chat()[0]).not.toHaveProperty('underRules')
  })
})

describe('a thread', () => {
  let service: ThreadsService
  let slug: string
  const settings = { ...DEFAULT_THREADS_SETTINGS, enabled: true, maxAtOnce: 1 }
  beforeEach(() => {
    service = new ThreadsService({
      resolveWorkspaceRoot: () => root, workspaceRoots: () => [root], sessions: sessions as never, settings: () => settings, onChanged: () => {}, idleSweepMs: 0, retries: false, outsideOff: () => false,
    } as never)
    ;({ slug } = createProject(root, { name: 'Shop', workingDirectory: folder }))
  })
  const start = (task: string, id = 'o1') => service.outside.start('ws', { id, door: 'slack', person: EDDIE, from: '#shop', title: '', task, folder, repository: 'acme/shop', budgetUsd: 5, permissionMode: 'safe' })
  const record = (id = 'o1') => readThreadsIndex(root, slug).threads.find((one) => one.outside?.id === id)!

  it('from outside has signs in its record, in what its chat shows and in its title; a refused one does not start, and whoever asked hears why', async () => {
    expect(await start('A BIRD in the shop')).toMatchObject({ ok: true })
    expect(record()).toMatchObject({ title: 'A [bird 1] in the shop', outside: { text: 'A [bird 1] in the shop' } })
    expect(made.given[0]).toMatchObject({ work: ['door:slack', 'person:user-eddie'] })
    expect(await start('A STONE', 'o2')).toEqual({ ok: false, code: 'message_rules', message: expect.stringContaining('The rule “Stones” of this organisation does not let this go to a model') })
    expect(record('o2')).toBeUndefined()
    await until(() => sent.length === 1)
    expect(kept()).not.toMatch(/BIRD|STONE/)
  })

  it('that waits has what a rule asks about in memory only: its chat gets it as it was given, and asks there', async () => {
    // the only place is taken
    await start('Something else', 'o0')
    await until(() => sent.length === 1)
    await start('A FISH and a BIRD')
    expect(await service.outside.send('ws', { id: 'o1', messageId: 'm1', door: 'slack', person: EDDIE, text: 'and a second FISH' })).toMatchObject({ ok: true, how: 'added' })
    expect(record().task).toContain('A [fish 1] and a [bird 1]')
    expect(record().task).toContain('and a second [fish 1]')
    expect(kept()).not.toMatch(/BIRD|FISH/)

    complete({ sessionId: sent[0]!.sessionId, workspaceId: 'ws', reason: 'complete', finalText: 'Done.' })
    const task = () => sent.find(({ shownAs }) => shownAs?.includes('BIRD'))
    await until(task)
    expect(task()!.shownAs).toBe('A FISH and a BIRD')
    expect(task()!.text).toContain('and a second FISH')
    expect(kept()).not.toMatch(/BIRD|FISH/)
  })

  it('that was changed meanwhile, or whose words are gone from memory, starts with the signs', () => {
    expect(takeGivenWords({ id: 'nobody', task: 'a [fish 1]', outside: undefined })).toEqual({ task: 'a [fish 1]', shown: undefined })
  })

  it('that works gets the words as they are, because its chat looks and asks; what the record keeps of them has signs', async () => {
    await start('Something')
    await until(() => sent.length === 1)
    const { id } = record()
    await service.sendToThread('ws', slug, id, 'a FISH and a BIRD', { author: EDDIE })
    await until(() => sent.length === 2)
    expect(sent[1]!.text).toContain('a FISH and a BIRD')
    // the look of the chat is the one for the record
    expect(made.given.at(-1)).toMatchObject({ chat: sent[0]!.sessionId, isNoted: false })
    expect(record().personSaid).toMatchObject([{ text: 'a [fish 1] and a [bird 1]' }])
    await expect(service.sendToThread('ws', slug, id, 'a STONE')).rejects.toMatchObject({ code: 'MESSAGE_RULES' })
    expect(made.given.at(-1)).not.toHaveProperty('isNoted')
    expect(await service.outside.send('ws', { id: 'o1', messageId: 'm2', door: 'slack', person: EDDIE, text: 'a STONE' })).toMatchObject({ ok: false, code: 'message_rules' })
    expect(sent).toHaveLength(2)
    expect(kept()).not.toMatch(/BIRD|FISH|STONE/)
  })
})
