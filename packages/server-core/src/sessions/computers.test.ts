/** Folders of the own computer in a chat (CLI-7): whose chat it is, what the agent hears, the copy of a file, which content a change goes on from, and a Stop. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ComputerDo, ComputerSaid } from '@nexgile/platform-client/computer-line'
import type { RunnerComputer } from '@nexgile/platform-client/internal'
import { COMPUTER_TOOLS } from '@nexgile/shared/computers'
import { areComputersOffered, offerComputers } from '@nexgile/shared/computers/offered'
import { createManagedSession } from './SessionManager.ts'
import { answerComputers, type ComputerAnswer, type ComputerAsk, computerOwnerOf, type ComputersHost, lookForComputers, stopComputerCalls } from './session-manager/computers'
import type { ManagedSession } from './session-manager/managed-session'
import { nobodySince, throughService } from './session-manager/turn-persons'

const LAPTOP: RunnerComputer = { id: '01890000-0000-7000-8000-0000000000c1', name: 'Laptop', system: 'macos', isThere: true, mayWrite: true, mayRun: true, until: '2099-01-02T08:00:00.000Z' }
const DESK: RunnerComputer = { ...LAPTOP, id: '01890000-0000-7000-8000-0000000000c2', name: 'Desk', system: 'windows' }
const FILE = '/Users/ana/Reports/budget.csv'
const V1 = '1'.repeat(64)
const V2 = '2'.repeat(64)
const read = (more: Partial<Extract<ComputerSaid, { did: 'read' }>> = {}): ComputerSaid => ({ did: 'read', path: FILE, bytes: 6, isText: true, changedAt: '2027-01-01T08:00:00.000Z', version: V1, ...more })
const wrote = (more: Partial<Extract<ComputerSaid, { did: 'write' }>> = {}): ComputerSaid => ({ did: 'write', path: FILE, bytes: 6, version: V2, isNew: false, ...more })

describe('the computers of a person in a chat', () => {
  let root: string
  let computers: readonly RunnerComputer[] | 'off' | 'unreachable'
  let looks: Array<{ person: string; isQuick: boolean }>
  let calls: ComputerAsk[]
  let answers: (what: ComputerDo, call: ComputerAsk, o: { signal: AbortSignal; waits(isAsked: boolean): void }) => ComputerAnswer | Promise<ComputerAnswer>
  let said: string[]
  /** How many calls had gone out when the chat was written. */
  let kept: number[]
  let chats: Map<string, ManagedSession>
  const host: ComputersHost = {
    see: async (person, { isQuick = false } = {}) => { looks.push({ person, isQuick }); return computers },
    ask: async (call, o) => { calls.push(call); return answers(call.what, call, o) },
  }
  const of = (id: string) => chats.get(id)
  const use = (managed: ManagedSession, tool: string, args: Record<string, unknown> = {}) => answerComputers(host, managed, tool, args, { of, say: (words, notice) => said.push(`${notice}: ${words}`), keep: async () => { kept.push(calls.length) } })

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'computers-')))
    computers = [LAPTOP]
    looks = []
    calls = []
    said = []
    kept = []
    chats = new Map()
    answers = () => ({ said: read(), content: Buffer.from('a;1200') })
  })
  afterEach(() => {
    for (const id of chats.keys()) offerComputers(id, false)
    rmSync(root, { recursive: true, force: true })
  })

  function chat({ id = 'chat', writes = ['ana'] as Array<string | null>, ...more }: Partial<ManagedSession> & { writes?: Array<string | null> } = {}): ManagedSession {
    const managed = createManagedSession({ id, name: 'Numbers for Monday' }, { id: 'ws', name: 'WS', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    Object.assign(managed, { startedBy: 'ana', turnPersons: new Set(writes), workingDirectory: join(root, 'repo'), ...more })
    mkdirSync(join(root, 'repo'), { recursive: true })
    chats.set(id, managed)
    return managed
  }

  describe('whose chat it is', () => {
    it('is only used for what the person who began the chat writes themselves', async () => {
      const others: Record<string, ManagedSession> = {
        'another member writes': chat({ writes: ['ben'] }),
        'two people write': chat({ writes: ['ana', 'ben'] }),
        'nobody known writes': chat({ writes: [null] }),
        'a schedule goes on with it': chat({ writes: [nobodySince('schedule')] }),
        'a token of the organisation writes for the person': chat({ writes: [throughService('ana')] }),
        'somebody else began it': chat({ startedBy: 'ben' }),
        'nobody known began it': chat({ startedBy: undefined }),
        'an automation began it': chat({ triggeredBy: { automationId: 'a1' } }),
        'an address from outside began it': chat({ work: { kind: 'chat', from: ['person:ana', 'door:address'] } }),
        'a task began it': chat({ work: { kind: 'chat', from: ['task:t1'] } }),
        'it is a thread of a project': chat({ work: { kind: 'thread' } }),
        'something is behind it that the platform knows': chat({ work: { kind: 'chat', askedBy: 'run:1' } }),
        'the chat above it is gone': chat({ parentSessionId: 'gone' }),
      }
      for (const [why, managed] of Object.entries(others)) {
        await lookForComputers(host, managed, of)
        for (const tool of COMPUTER_TOOLS) expect(await use(managed, tool, { path: FILE, words: 'x', command: 'ls', content: 'x' }), why).toContain('in a chat that they began')
      }
      expect([looks, calls]).toEqual([[], []])
    })
    it('is used in the own chat, and in one that it made for a part of the work', async () => {
      chat({ work: { kind: 'chat', from: ['person:ana'] } })
      const part = chat({ id: 'part', parentSessionId: 'chat', startedBy: undefined })
      expect(computerOwnerOf(part, of)).toBe('ana')
      expect(await use(part, 'computer_read', { path: FILE })).toContain('a;1200')
      expect(calls[0]).toMatchObject({ personId: 'ana', chatOwnerId: 'ana', computerId: LAPTOP.id, sessionId: 'part', chat: 'Numbers for Monday', what: { do: 'read', path: FILE } })
      chats.get('chat')!.triggeredBy = { automationId: 'a1' }
      expect(computerOwnerOf(part, of)).toBeNull()
    })
    it('tells another member whose computer it is, and nothing of its folders', async () => {
      const managed = chat()
      managed.messages.push({ id: 'm1', role: 'user', content: 'Hi', timestamp: 1, author: { id: 'ana', name: 'Ana \u202eMiller' } } as never)
      await lookForComputers(host, managed, of)
      expect(areComputersOffered('chat')).toBe(true)
      managed.turnPersons = new Set(['ben'])
      await lookForComputers(host, managed, of)
      // the tools stay, so that the agent can say whose they are
      expect(areComputersOffered('chat')).toBe(true)
      const words = await use(managed, 'computer_folders')
      expect(words).toContain("Ana Miller's")
      expect(words).not.toContain('Laptop')
      expect(calls).toEqual([])
    })
    it('the tools are there while a computer is, and go when it is stopped', async () => {
      const managed = chat()
      const offered = async (now: typeof computers) => { computers = now; await lookForComputers(host, managed, of); return areComputersOffered('chat') }
      expect([await offered([]), await offered([LAPTOP]), await offered('unreachable'), await offered([]), await offered([DESK]), await offered('off')]).toEqual([false, true, true, false, true, false])
      expect(looks.every(({ isQuick }) => isQuick)).toBe(true)
      expect(areComputersOffered(undefined)).toBe(false)
    })
  })

  describe('which computer', () => {
    it('needs no name with one, and one with two', async () => {
      computers = [LAPTOP, DESK]
      const managed = chat()
      expect(await use(managed, 'computer_list', { path: '/x' })).toContain('"Laptop", "Desk"')
      await use(managed, 'computer_read', { path: FILE, computer: ' desk ' })
      expect(calls.map(({ computerId }) => computerId)).toEqual([DESK.id])
      expect(await use(managed, 'computer_read', { path: FILE, computer: 'Tablet' })).toContain('Say which computer')
      // only one of them is there
      computers = [{ ...LAPTOP, isThere: false }, DESK]
      await use(managed, 'computer_read', { path: FILE })
      expect(calls.at(-1)!.computerId).toBe(DESK.id)
      answers = () => ({ notAsked: 'away' })
      expect(await use(managed, 'computer_read', { path: FILE, computer: 'Laptop' })).toContain('does not answer')
      expect(calls.at(-1)!.computerId).toBe(LAPTOP.id)
    })
    it('two of the same name get numbers', async () => {
      computers = [{ ...DESK, name: 'Laptop' }, LAPTOP]
      const managed = chat()
      expect(await use(managed, 'computer_read', { path: FILE })).toContain('"Laptop (2)", "Laptop"')
      await use(managed, 'computer_read', { path: FILE, computer: 'laptop (2)' })
      expect(calls[0]!.computerId).toBe(DESK.id)
    })
    it('the folders of all of them, with one that sleeps', async () => {
      computers = [LAPTOP, { ...DESK, isThere: false }]
      answers = () => ({ said: { did: 'folders', folders: [{ path: '/Users/ana/Reports', write: true }, { path: '/Users/ana/Notes', write: false }, { path: '/Volumes/Old', write: true, isGone: true }], mayRun: false, system: 'macos', until: LAPTOP.until }, content: null })
      const words = await use(chat(), 'computer_folders')
      expect(words).toContain('"Laptop" (macOS)')
      expect(words).toContain('- /Users/ana/Reports (read and write)\n- /Users/ana/Notes (read only)\n- /Volumes/Old (not there now: moved, or its drive is not connected)\nCommands: not allowed.')
      expect(words).toContain('"Desk" (Windows)')
      expect(words).toContain('does not answer')
      expect(calls).toHaveLength(1)
    })
  })

  describe('a file', () => {
    it('comes as text, and as a copy for the other tools', async () => {
      const words = await use(chat(), 'computer_read', { path: FILE })
      const [, copy] = /copy at (\S+):/.exec(words)!
      expect(copy).toStartWith(join(root, 'sessions', 'chat', 'data', 'computer'))
      expect(copy).toEndWith('/budget.csv')
      expect(readFileSync(copy!, 'utf8')).toBe('a;1200')
    })
    it('that is no text is only a copy; one with a very long name is kept too', async () => {
      answers = () => ({ said: read({ path: `C:\\Work\\${'🦊'.repeat(100)}.xlsx`, isText: false }), content: Buffer.from([0, 1, 2]) })
      const words = await use(chat(), 'computer_read', { path: 'C:\\Work\\x.xlsx' })
      expect(words).toContain('is no text')
      expect(readFileSync(/copy is at (\S+): open/.exec(words)![1]!)).toEqual(Buffer.from([0, 1, 2]))
      expect(words).toContain('.xlsx: open')
      for (const path of ['/a/..', '/a/x\u0000y', '/']) expect(await use(chat(), 'computer_read', { path })).toContain('copy is at')
    })
    it('comes without a copy when the disk of the workspace takes no more', async () => {
      mkdirSync(join(root, 'sessions', 'chat', 'data'), { recursive: true })
      // nothing can be written where a file stands in the way of the folder
      writeFileSync(join(root, 'sessions', 'chat', 'data', 'computer'), '')
      const words = await use(chat(), 'computer_read', { path: FILE })
      expect(words).toContain('a;1200')
      expect(words).not.toContain('copy')
      answers = () => ({ said: read({ isText: false }), content: Buffer.from([0, 1, 2]) })
      expect(await use(chat(), 'computer_read', { path: FILE })).toEndWith('the copy of it could not be kept in the workspace. Look whether its disk is full.')
    })
    it('some lines of it leave no copy, and say whether there are more', async () => {
      answers = () => ({ said: read({ version: null, lines: { from: 5, count: 2, isMore: true } }), content: Buffer.from('e\nf\n') })
      const words = await use(chat(), 'computer_read', { path: FILE, from_line: 5, lines: 2.7 })
      expect(calls[0]!.what).toEqual({ do: 'read', path: FILE, from: 5, lines: 2 })
      expect(words).toContain('lines 5 to 6, and there are more:\ne\nf')
      expect(existsSync(join(root, 'sessions', 'chat', 'data', 'computer'))).toBe(false)
    })
    it('a change goes on from the content that the chat knows', async () => {
      const managed = chat()
      answers = (what) => (what.do === 'write' ? { said: wrote(), content: null } : { said: read(), content: Buffer.from('a;1200') })
      const expects = async (args: object) => { await use(managed, 'computer_write', { path: FILE, ...args }); return (calls.at(-1)!.what as { expects: string | null }).expects }
      // never read: there must be none
      expect(await expects({ content: 'a;1300' })).toBeNull()
      // what it wrote itself it knows
      expect(await expects({ content: 'a;1400' })).toBe(V2)
      await use(managed, 'computer_read', { path: FILE })
      expect(await expects({ content: 'a;1500' })).toBe(V1)
      expect(calls.at(-1)!.content!.toString()).toBe('a;1500')
      // another chat did not read it, and the same path on another computer is another file
      computers = [DESK]
      expect(await expects({ content: '' })).toBeNull()
    })
    it('of the workspace goes there, and nothing from outside of the work', async () => {
      const managed = chat()
      answers = () => ({ said: wrote({ isNew: true }), content: null })
      writeFileSync(join(root, 'repo', 'summary.md'), '# Summary')
      writeFileSync(join(root, 'secret'), 'token')
      symlinkSync(join(root, 'secret'), join(root, 'repo', 'link'))
      linkSync(join(root, 'secret'), join(root, 'repo', 'second-name'))
      expect(await use(managed, 'computer_write', { path: FILE, from_file: 'summary.md' })).toContain('Made ')
      expect(calls[0]!.content!.toString()).toBe('# Summary')
      for (const from_file of ['../secret', join(root, 'secret'), 'link', 'second-name', '/etc/passwd', 'none.md', '.']) await use(managed, 'computer_write', { path: FILE, from_file })
      expect(calls).toHaveLength(1)
      expect(await use(managed, 'computer_write', { path: FILE, from_file: 'none.md' })).toBe('There is no file none.md in the workspace.')
    })
  })

  it('arguments that make no sense go nowhere', async () => {
    const managed = chat()
    const wrong: Array<[string, object]> = [
      ['computer_list', {}], ['computer_read', { path: ' ' }], ['computer_read', { path: 7 }], ['computer_read', { path: `/${'x'.repeat(5_000)}` }], ['computer_search', { words: '' }], ['computer_run', {}], ['computer_run', { command: 'x'.repeat(100_000) }],
      ['computer_write', { path: FILE }], ['computer_write', { path: FILE, content: 'a', from_file: 'b' }], ['computer_write', { content: 'a' }], ['computer_write', { path: FILE, content: 'x'.repeat(11 * 1024 * 1024) }], ['computer_fly', { path: FILE }],
    ]
    for (const [tool, args] of wrong) expect((await use(managed, tool, args as Record<string, unknown>)).length, tool).toBeGreaterThan(10)
    expect(calls).toEqual([])
  })

  it('a command that waits for the person says so in the chat, once', async () => {
    answers = (_what, _call, { waits }) => { waits(false); waits(true); waits(true); waits(false); waits(false); return { said: { did: 'run', exitCode: 1, output: '1 test failed\n', isCut: false, ms: 1_250, isSandboxed: true, isTimedOut: false }, content: null } }
    const words = await use(chat(), 'computer_run', { command: 'npm test', folder: '/Users/ana/Reports', seconds: 9_999 })
    // the chat is on the disk before the computer begins: a killed runner knows afterwards that it began
    expect(kept).toEqual([0])
    expect(calls[0]!.what).toEqual({ do: 'run', command: 'npm test', folder: '/Users/ana/Reports', seconds: 600 })
    expect(words).toBe('It ended with 1. (1.3 s, kept to the folders)\n1 test failed')
    expect(said).toEqual(['computer_waits: A command waits for a yes at the computer “Laptop”', 'computer_answered: Answered at the computer “Laptop”'])
  })

  it('every no is a sentence for the agent, and what the computer adds comes after it', async () => {
    const managed = chat()
    answers = () => ({ no: { why: 'rule', words: 'Never force-push.' } })
    expect(await use(managed, 'computer_run', { command: 'git push -f' })).toEndWith('Do not look for a way around it. Never force-push.')
    answers = () => ({ notAsked: 'away' })
    expect(await use(managed, 'computer_read', { path: FILE })).toContain('Nothing was done there. Go on with what does not need it')
    for (const now of ['off', 'unreachable', []] as const) {
      computers = now
      expect(await use(managed, 'computer_read', { path: FILE })).not.toContain('budget')
    }
    expect(calls).toHaveLength(2)
  })

  it('a Stop of the chat stops what it asks of a computer, and nothing of another chat', async () => {
    const [mine, other] = [chat(), chat({ id: 'other' })]
    const ended: string[] = []
    answers = (_what, { sessionId }, { signal }) => new Promise((done) => { signal.addEventListener('abort', () => { ended.push(sessionId); done({ notAsked: 'stopped' }) }) })
    const [a, b] = [use(mine, 'computer_read', { path: FILE }), use(other, 'computer_read', { path: FILE })]
    while (calls.length < 2) await Bun.sleep(1)
    stopComputerCalls('chat')
    expect(await a).toBe('It was stopped.')
    expect(ended).toEqual(['chat'])
    stopComputerCalls('other')
    await b
  })
})
