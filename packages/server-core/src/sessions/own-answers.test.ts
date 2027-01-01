/** USE-1, O3 of docs/security/company-map.md: a card that an agent wrote into the folder of its chat is not taken for one of the app. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createHmac } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfigDir } from '@nexgile/shared/config/paths'
import { type AgentAcrossAnswer, type AnswerCard, cardOf } from '@nexgile/shared/databases'
import { setDatabasesHost } from '@nexgile/shared/databases/offered'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { registerFilesHandlers } from '../handlers/rpc/files'
import type { HandlerDeps } from '../handlers/handler-deps'
import type { RpcServer } from '../transport'
import { chatOfCard, KEY_FILE } from './own-answers'
import { createManagedSession } from './SessionManager.ts'
import { answerDatabases, type DatabasesHost } from './session-manager/databases'
import type { ManagedSession } from './session-manager/managed-session'

const ACROSS: AgentAcrossAnswer = {
  id: '01890000-0000-7000-8000-00000000acac', state: 'ok', reason: null, message: null, ms: 12, at: '2027-01-01T08:00:00.000Z', parts: [], plan: ['erp gives invoice.'],
  uses: [{ kind: 'number', id: 'turnover', title: 'Turnover', approvedAt: '2026-12-30T08:00:00.000Z' }], mapAt: '2026-12-31T08:00:00.000Z',
  rows: { columns: [{ name: 'turnover', kind: 'decimal', unit: 'EUR', number: 'turnover' }], rows: [['1180.5']], isCut: false, facts: [], notes: [] },
}

describe('who wrote a card', () => {
  let root: string
  let createdAt: number | undefined
  const host = { look: async () => undefined, see: async () => 'off', propose: async () => 'off', words: async () => ({ several: [], kept: false }), map: async () => 'off', ask: async () => { throw new Error('not asked') }, askAcross: async () => ({ answer: ACROSS }) } as unknown as DatabasesHost
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
  registerFilesHandlers({ handle: (channel: string, handler: never) => handlers.set(channel, handler) } as unknown as RpcServer, { sessionManager: { getSessions: () => [{ id: 'chat', createdAt }] }, platform: { logger: { error: () => undefined, debug: () => undefined } } } as unknown as HandlerDeps)
  const shown = async (path: string): Promise<AnswerCard | null> => cardOf(JSON.parse((await handlers.get(RPC_CHANNELS.file.READ)!({}, path)) as string))
  const folder = () => join(root, 'sessions', 'chat', 'data')
  const chat = (): ManagedSession => Object.assign(createManagedSession({ id: 'chat', name: 'Numbers', createdAt: createdAt! }, { id: 'ws', name: 'WS', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true }), { turnPersons: new Set(['ana']) })
  const made = async () => {
    await answerDatabases(host, chat(), 'data_ask', { title: 'Turnover of December', query: 'select turnover from invoice' })
    return answerDatabases(host, chat(), 'database_answer', { question: 'Turnover of December', asked: '00000000acac', because: 'It is the approved number.' })
  }
  const write = (name: string, what: object) => { mkdirSync(folder(), { recursive: true }); writeFileSync(join(folder(), name), JSON.stringify(what)); return join(folder(), name) }
  beforeEach(async () => { root = mkdtempSync(join(tmpdir(), 'own-answers-')); createdAt = Date.now(); setDatabasesHost(() => true, () => true) })
  afterEach(() => { rmSync(root, { recursive: true, force: true }); setDatabasesHost(null) })

  it('one of the app says what counted, and that the number is an approved one', async () => {
    const src = /"src":"([^"]+)"/.exec(await made())![1]!
    expect(await shown(src)).toMatchObject({ value: '1180.5', checkedNumber: 'turnover', across: { id: ACROSS.id }, counted: [{ kind: 'number', id: 'turnover' }] })
    expect((await shown(src))!.notOurs).toBeUndefined()
  })

  it('signs from the start of the app on, so that the first chat after it is none of before', () => {
    const { since } = JSON.parse(readFileSync(join(resolveConfigDir(), KEY_FILE), 'utf8')) as { since: number }
    expect(since).toBeLessThanOrEqual(createdAt!)
  })

  it('one that an agent changed, wrote itself or signed with the signature of another says so, and says nothing of the map', async () => {
    const src = /"src":"([^"]+)"/.exec(await made())![1]!
    const real = JSON.parse(readFileSync(src, 'utf8')) as AnswerCard & { signature: string }
    const { signature, ...unsigned } = real
    const asked = JSON.parse(readFileSync(join(folder(), 'asked-00000000acac.json'), 'utf8')) as { signature: string }
    const lies: object[] = [{ ...real, value: '9999999' }, unsigned, { ...real, question: 'Turnover of November' }, { ...unsigned, signature: asked.signature }, { ...real, signature: '' }, { ...real, signature: 7 }, { ...real, signature: `${signature}x` }, { ...real, more: 1 }]
    for (const [at, lie] of lies.entries()) {
      const card = await shown(write(`answer-00000000000${at}.json`, lie))
      expect([at, card?.notOurs, card?.checkedNumber, card?.counted, card?.across, card?.mapAt]).toEqual([at, true, undefined, undefined, undefined, undefined])
    }
    // the same bytes in another place are still what the app wrote
    copyFileSync(src, join(folder(), 'answer-0000000000ff.json'))
    expect((await shown(join(folder(), 'answer-0000000000ff.json')))!.checkedNumber).toBe('turnover')
  })

  it('a card of a chat from before the app signed is shown as it was, without what the map says', async () => {
    const { signature: _, ...unsigned } = JSON.parse(readFileSync(/"src":"([^"]+)"/.exec(await made())![1]!, 'utf8')) as AnswerCard & { signature: string }
    createdAt = 1
    const card = await shown(write('answer-00000000000a.json', unsigned))
    expect([card?.value, card?.across?.id, card?.notOurs, card?.checkedNumber, card?.counted]).toEqual(['1180.5', ACROSS.id, undefined, undefined, undefined])
  })

  it('makes no card out of an answer that no database gave', async () => {
    const wrote = await made()
    expect(wrote).toContain('The card is ready')
    const asked = JSON.parse(readFileSync(join(folder(), 'asked-00000000acac.json'), 'utf8')) as { rows: { rows: string[][] } }
    write('asked-00000000acac.json', { ...asked, rows: { ...asked.rows, rows: [['9999999']] } })
    write('asked-00000000beef.json', { ...asked, signature: undefined })
    for (const id of ['00000000acac', '00000000beef']) expect(await answerDatabases(host, chat(), 'database_answer', { question: 'Turnover of December', asked: id, because: 'x' })).toContain(`There is no answer to a question ${id} in this chat`)
  })

  it('the key is for the app alone, and the same after a restart', async () => {
    const src = /"src":"([^"]+)"/.exec(await made())![1]!
    const file = join(resolveConfigDir(), KEY_FILE)
    expect(existsSync(file)).toBe(true)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    const { secret } = JSON.parse(readFileSync(file, 'utf8')) as { secret: string }
    const { signature, ...card } = JSON.parse(readFileSync(src, 'utf8')) as { signature: string }
    expect(createHmac('sha256', secret).update(`card\n${JSON.stringify(card)}`).digest('base64url')).toBe(signature)
    expect(readFileSync(src, 'utf8')).not.toContain(secret)
  })

  it('another file is no card, and a card that is broken is read as it is', async () => {
    expect([join(root, 'answer-0000000000a1.json'), join(folder(), 'answer-x.json'), join(folder(), 'answer-0000000000a1.json.part')].map(chatOfCard)).toEqual([null, null, null])
    expect(chatOfCard(join(folder(), 'answer-0000000000a1.json'))).toBe('chat')
    mkdirSync(folder(), { recursive: true })
    for (const text of ['{', '[1]', 'null', '7']) {
      writeFileSync(join(folder(), 'answer-0000000000a1.json'), text)
      expect(await handlers.get(RPC_CHANNELS.file.READ)!({}, join(folder(), 'answer-0000000000a1.json'))).toBe(text)
    }
  })
})
