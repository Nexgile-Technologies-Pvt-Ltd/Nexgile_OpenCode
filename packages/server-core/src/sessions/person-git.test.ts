/** PRQ-6 in a chat: whose name counts is asked before each turn, and what waits for an account shows a card and goes on by itself. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AccountAsk, ActingAt, PersonGitHost, PersonGitSession } from '@nexgile/shared/git/person-git'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import type { ManagedSession } from './session-manager/managed-session'
import { agentGitEnv, beginTurnGit, turnGitNote } from './session-manager/person-git'
import { noteTurnPersons } from './session-manager/turn-persons'

const AT = { provider: 'github', host: 'github.com' } as const
const OLIVIA: ActingAt = { ...AT, as: 'person', login: 'olivia-dev', name: 'Olivia' }
const ask: AccountAsk = { sessionId: 'chat', personId: 'olivia', provider: 'github', host: 'github.com', needs: 'not_linked', page: 'https://app.nexgile.test/account/git-accounts' }

describe('commits in the name of the person who works', () => {
  let root: string
  let sm: SessionManager
  let managed: ManagedSession
  let events: Array<{ type: string; message?: { gitAccount?: { status: string } } }>
  let said: string[]
  let at: ActingAt[]
  let env: Record<string, string>
  let sessions: PersonGitSession[]
  let calls: string[]
  let tell: Parameters<PersonGitHost['onAsk']>[0]

  const host: PersonGitHost = {
    turnBegins: async session => { sessions.push(session); return at },
    turnChanged: id => { calls.push(`changed ${id}`) },
    turnEnded: id => { calls.push(`ended ${id}`) },
    forget: id => { calls.push(`forget ${id}`) },
    commandEnv: () => env,
    handsOf: async () => ({}),
    ownEnv: async () => ({}),
    openedAs: () => null,
    onAsk: listener => { tell = listener; return () => { calls.push('stopped') } },
  }
  const cards = () => managed.messages.filter(message => message.gitAccount)

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'person-git-'))
    sm = new SessionManager()
    events = []
    said = []
    calls = []
    sessions = []
    at = []
    env = {}
    sm.setEventSink(((_channel: string, _to: unknown, event: never) => { events.push(event) }) as never)
    sm.sendMessage = (async (_id: string, text: string, _a: unknown, _s: unknown, options: { hidden?: boolean }) => { said.push(`${options.hidden ? 'hidden: ' : ''}${text}`) }) as never
    sm.setPersonGitHost(host)
    managed = createManagedSession({ id: 'chat', name: 'Checkout' }, { id: 'ws', name: 'WS', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    managed.messages.push({ id: 'm1', role: 'user', content: 'Fix it', timestamp: 1, author: { id: 'olivia', name: 'Olivia Owner' } })
    managed.turnPersons = new Set(['olivia'])
    sm.sessions.set('chat', managed)
  })
  afterEach(() => {
    sm.setPersonGitHost(null)
    sm.cleanup()
    rmSync(root, { recursive: true, force: true })
  })

  it('without a host (the desktop) nothing changes', async () => {
    sm.setPersonGitHost(null)
    expect(calls).toEqual(['stopped'])
    await beginTurnGit.call(sm, managed)
    expect(agentGitEnv.call(sm, managed, { A: '1' })).toEqual({})
    expect([managed.turnGit, turnGitNote(managed), sessions]).toEqual([undefined, null, []])
  })

  it('says for whom the turn works, also when somebody else writes into it', async () => {
    await beginTurnGit.call(sm, managed)
    expect(sessions).toMatchObject([{ id: 'chat', hasHooks: false }])
    expect(sessions[0]!.person()).toEqual({ kind: 'person', id: 'olivia' })
    managed.turnPersons!.add('eddie')
    expect(sessions[0]!.person()).toEqual({ kind: 'several' })
  })

  it('says where it works and in which chat: of a helper, the one that it helps, and no name of a hidden one', async () => {
    managed.workingDirectory = '/work/shop'
    managed.additionalDirectories = ['/work/api']
    await beginTurnGit.call(sm, managed)
    expect(sessions[0]!.place()).toEqual({ folders: ['/work/shop', '/work/api'], chat: { id: 'chat', title: 'Checkout' } })
    const helper = createManagedSession({ id: 'helper', name: 'Look for it' }, { id: 'ws', name: 'WS', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    Object.assign(helper, { parentSessionId: 'chat', workingDirectory: '/work/shop' })
    sm.sessions.set('helper', helper)
    await beginTurnGit.call(sm, helper)
    expect(sessions[1]!.place()).toEqual({ folders: ['/work/shop'], chat: { id: 'chat', title: 'Checkout' } })
    managed.hidden = true
    expect(sessions[1]!.place().chat).toEqual({ id: 'chat' })
  })

  it('the agent hears only what is refused', async () => {
    at = [OLIVIA, { provider: 'gitlab', host: 'gitlab.com', as: 'bot', why: 'no_sign_in' }]
    await beginTurnGit.call(sm, managed)
    expect(turnGitNote(managed)).toBeNull()
    at = [{ ...AT, as: 'nobody', why: 'ended' }]
    await beginTurnGit.call(sm, managed)
    expect(turnGitNote(managed)).toContain('has to link their account again at GitHub')
  })

  it('an agent that runs is made again when its way to the Git servers changes, and only then', async () => {
    const reasons: string[] = []
    sm.disposeManagedAgentRuntime = async (_managed, reason) => { reasons.push(reason); managed.agent = null }
    agentGitEnv.call(sm, managed, {})
    managed.agent = {} as never
    await beginTurnGit.call(sm, managed)
    expect(reasons).toEqual([])
    env = { NEXGILE_GIT_CREDENTIAL_SOCKET: '/run/nexgile/git/a/credentials.sock' }
    await beginTurnGit.call(sm, managed)
    expect(reasons).toHaveLength(1)
    expect(agentGitEnv.call(sm, managed, {})).toEqual(env)
    managed.agent = {} as never
    await beginTurnGit.call(sm, managed)
    expect(reasons).toHaveLength(1)
    managed.agent = null
  })

  it('shows one card for what waits, and goes on once the account is there', () => {
    tell(ask, 'needed')
    tell(ask, 'needed')
    expect(cards().map(message => message.gitAccount)).toEqual([{ provider: 'github', server: 'github.com', needs: 'not_linked', person: { id: 'olivia', name: 'Olivia Owner' }, url: ask.page, status: 'waiting' }])
    tell({ ...ask, needs: 'ended' }, 'needed')
    expect(cards().map(message => message.gitAccount!.needs)).toEqual(['ended'])
    tell(ask, 'there')
    expect(cards().map(message => message.gitAccount!.status)).toEqual(['linked'])
    expect(said).toHaveLength(1)
    expect(said[0]).toStartWith('hidden: ')
    expect(said[0]).toContain('The person linked their GitHub account')
    expect(events.filter(event => event.type === 'git_account').map(event => event.message!.gitAccount!.status)).toEqual(['waiting', 'waiting', 'linked'])
  })

  it('an account that comes while the turn runs: it goes on after it, unless the person wrote something else or stopped it', async () => {
    for (const [prepare, expected] of [[() => {}, 1], [() => { managed.messageQueue.push({ message: 'No' }) }, 0], [() => { managed.stopRequested = true }, 0]] as const) {
      said = []
      sm.setProcessing(managed, true)
      tell(ask, 'needed')
      tell(ask, 'there')
      expect(said).toEqual([])
      prepare()
      sm.setProcessing(managed, false)
      await Bun.sleep(5)
      expect(said).toHaveLength(expected)
      managed.messageQueue = []
      managed.stopRequested = false
    }
    expect(calls.filter(call => call === 'ended chat')).toHaveLength(3)
  })

  it('a card from before a restart is settled by the next turn of somebody whose account is there', async () => {
    tell(ask, 'needed')
    at = [OLIVIA]
    await beginTurnGit.call(sm, managed)
    expect(cards().map(message => message.gitAccount!.status)).toEqual(['linked'])
    expect(said).toEqual([])
  })

  it('a push of our bot that waits for an account has a card of its own, settled by the account and by nothing else (CTL-5)', async () => {
    const BOT: ActingAt = { ...AT, as: 'bot', why: null }
    tell({ ...ask, isBots: true }, 'needed')
    expect(cards().map(message => message.gitAccount)).toMatchObject([{ needs: 'not_linked', isBots: true, status: 'waiting' }])
    at = [BOT]
    await beginTurnGit.call(sm, managed)
    expect([cards()[0]!.gitAccount!.status, turnGitNote(managed)]).toEqual(['waiting', null])
    tell({ ...ask, isBots: true }, 'there')
    expect(cards()[0]!.gitAccount!.status).toBe('linked')
    expect(said).toEqual([expect.stringContaining('Pushes work again where they may push themselves')])
    // from before a restart of the runner
    tell({ ...ask, isBots: true }, 'needed')
    at = [{ ...BOT, hasAccount: true }]
    await beginTurnGit.call(sm, managed)
    expect(cards().map(message => message.gitAccount!.status)).toEqual(['linked', 'linked'])
    // what waits for a name is not settled by a bot's turn
    tell(ask, 'needed')
    await beginTurnGit.call(sm, managed)
    expect(cards().at(-1)!.gitAccount!.status).toBe('waiting')
  })

  it('the turn that goes on by itself works for the same person', () => {
    noteTurnPersons(managed, [])
    expect([...managed.turnPersons!]).toEqual(['olivia'])
  })
})
