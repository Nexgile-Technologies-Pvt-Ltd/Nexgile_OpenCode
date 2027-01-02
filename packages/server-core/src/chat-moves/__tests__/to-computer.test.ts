/**
 * CLI-6: the desktop app's engine that brings a chat from the cloud, against a made-up Nexgile Cloud that packs real chats of real
 * repositories. The chats of the computer are in memory here; that a chat is joined with everything or not at all is in `joining.test.ts`,
 * with the real SessionManager.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatMoveMark, StoredMessage } from '@nexgile/core/types'
import type { BringRequest, CloudChat, ComingChat, ComingStep, PlaceHere, ToComputerLook, ToComputerOverview } from '@nexgile/shared/chat-moves/to-computer'
import type { ChatToMove } from '../send'
import { CannotJoinError, type NewChat, type Partner } from '../take'
import { MoveOffer } from '../offer'
import { ChatsToComputer, type ToComputerOptions } from '../to-computer'
import { FakeChatsCloud } from './fake-chats-cloud'
import { commit, files, git, patient, put, says, setUp, shown, tearDown, top, world, type World } from './move-lib'

setDefaultTimeout(patient(60_000))
beforeAll(setUp)
afterAll(tearDown)

const ADDRESS = 'https://cloud.example.test'
const ORG = '01a2273d-97a2-7000-9e62-918f72541c90'
const HOST = 'https://git.example.test/acme/origin.git'

const open: ChatsToComputer[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map(engine => engine.close()))
})

interface Here { id: string; name: string; folder: string | null; messages: StoredMessage[]; moves: ChatMoveMark[] }

/** The chats of the computer, as the session manager keeps them. */
class ChatsHere {
  readonly chats = new Map<string, Here>()
  spaces = [{ id: 'ws', name: 'My workspace' }]
  folders: string[] = []
  wentOn = false
  goesOnMeanwhile = false
  private n = 0

  constructor(private readonly root: string) {}

  readonly host: ToComputerOptions['chats'] = {
    waitForInit: async () => {},
    spaces: () => this.spaces.map(space => ({ ...space, folder: join(this.root, 'app', space.id) })),
    foldersOfChats: () => [...this.folders, ...[...this.chats.values()].flatMap(chat => chat.folder ?? [])],
    foldersOfChat: id => (this.chats.get(id)?.folder ? [this.chats.get(id)!.folder!] : []),
    nameOf: id => this.chats.get(id)?.name ?? '',
    newId: () => `here-${++this.n}`,
    sources: () => ['tickets'],
    hasMovedChat: (id, moveId) => this.chats.get(id)?.moves.some(move => move.id === moveId) ?? false,
    makeMovedChat: async (_space, chat) => {
      const folder = join(this.root, 'chats', chat.id)
      mkdirSync(folder, { recursive: true })
      this.chats.set(chat.id, { id: chat.id, name: chat.name, folder: chat.folder, messages: (await chat.fill(folder)).messages, moves: [chat.mark] })
    },
    deleteSession: async id => { this.chats.delete(id) },
    partnerOfMoves: async (_space, moves): Promise<Partner | null> => {
      for (const move of moves.toReversed()) {
        for (const chat of this.chats.values()) {
          const mark = chat.moves.find(one => one.id === move.id)
          if (mark) return { chatId: chat.id, after: mark.lastMessageId, wentOn: this.wentOn }
        }
      }
      return null
    },
    joinMovedChat: async (_space, more: NewChat & { after: string }) => {
      if (this.goesOnMeanwhile) {
        this.wentOn = true
        throw new CannotJoinError()
      }
      const chat = this.chats.get(more.id)!
      const { messages } = await more.fill(join(this.root, 'chats', chat.id))
      chat.messages.push(...messages.slice(messages.findIndex(message => message.id === more.after) + 1))
      chat.moves.push(more.mark)
      chat.folder = more.folder
    },
    forgetMove: async () => {},
    tellBeside: async (id, mark) => { this.chats.get(id)!.moves.push(mark) },
  }
}

const say = (words: string): StoredMessage[] => [
  { id: `${words}-1`, type: 'user', content: `${words}?`, timestamp: 1 }, { id: `${words}-2`, type: 'assistant', content: `${words}.`, timestamp: 2 },
] as StoredMessage[]

interface Desk {
  w: World; cloud: FakeChatsCloud; chats: ChatsHere; said: ToComputerOverview[]; lines: string[]; folder: string; home: string; chat: CloudChat
  account: { address: string | null; token: () => Promise<string> }
  start(more?: Partial<ToComputerOptions>): ChatsToComputer
}

/** A workspace in which a chat made two commits and left something open, and a computer with the same repository. */
function desk({ hasRepository = true } = {}): Desk {
  const w = world()
  for (const folder of [w.computer, w.cloud]) git(folder, 'remote', 'set-url', 'origin', HOST)
  git(w.cloud, 'switch', '-qc', 'fix/voucher')
  put(w.cloud, 'src/voucher.ts', 'export const voucher = 1\n')
  commit(w.cloud, 'voucher')
  put(w.cloud, 'src/rounding.ts', 'export const cents = 5\n')
  commit(w.cloud, 'rounding')
  appendFileSync(join(w.cloud, 'README.md'), 'more\n')
  if (!hasRepository) rmSync(w.computer, { recursive: true })
  const home = join(w.dir, 'computer')
  mkdirSync(home, { recursive: true })
  const chatFolder = join(w.dir, 'chat')
  mkdirSync(join(chatFolder, 'data'), { recursive: true })
  const cloud = new FakeChatsCloud(ORG, join(w.dir, 'stored'))
  cloud.chat = {
    id: 'there-1', name: 'Voucher', folder: chatFolder, settings: { sources: [{ slug: 'tickets', name: 'Tickets' }, { slug: 'wiki', name: 'Wiki' }] }, workingDirectory: w.cloud, additionalDirectories: [], moves: [],
    lacks: { sources: [], browser: false, computer: false }, messages: say('Build the voucher'), isWorking: false,
  } as unknown as ChatToMove
  const chats = new ChatsHere(w.dir)
  if (hasRepository) chats.folders = [w.computer]
  const d: Desk = {
    w, cloud, chats, said: [], lines: [], folder: join(w.dir, 'moves'), home, account: { address: ADDRESS, token: async () => 'good' },
    chat: { address: ADDRESS, organisation: 'acme-dev', workspaceId: cloud.workspaces[0]!.id, chatId: 'there-1' },
    start: more => {
      const account = { address: () => d.account.address, token: () => d.account.token(), organisations: async () => [{ id: ORG, slug: 'acme-dev', name: 'Acme Dev' }] }
      const engine = new ChatsToComputer({
        folder: d.folder, home, fetch: cloud.fetch, timeScale: 0.002, account, chats: chats.host, offer: new MoveOffer({ account, clientName: 'desktop-chat-moves', now: Date.now, fetch: cloud.fetch }),
        changed: overview => { d.said.push(structuredClone(overview)) },
        log: { info: line => { d.lines.push(line) }, warn: line => { d.lines.push(line) } },
        ...more,
      })
      open.push(engine)
      return engine
    },
  }
  return d
}

const lookOf = async (engine: ChatsToComputer, d: Desk): Promise<ToComputerLook> => {
  const answer = await engine.look(d.chat)
  if (answer.state !== 'ready') throw new Error(JSON.stringify(answer))
  return answer.look
}
const request = (d: Desk, place: Pick<PlaceHere, 'kind' | 'at'> | null): BringRequest => ({ chat: d.chat, spaceId: 'ws', place: place && { kind: place.kind, at: place.at } })

async function until(engine: ChatsToComputer, is: (chat: ComingChat | undefined) => boolean, what: string): Promise<ComingChat> {
  for (let i = 0; i < 8_000; i++) {
    const { coming } = await engine.overview()
    if (is(coming.at(-1))) return coming.at(-1)!
    await Bun.sleep(5)
  }
  throw new Error(`${what} did not come: ${JSON.stringify((await engine.overview()).coming)}`)
}
const step = (engine: ChatsToComputer, name: ComingStep) => until(engine, chat => chat?.step === name, name)
const steps = (d: Desk) => d.said.flatMap(({ coming }) => coming.map(chat => chat.step)).filter((name, i, all) => name !== all[i - 1])
const rest = (d: Desk) => (existsSync(d.folder) ? readdirSync(d.folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name) : [])
async function untilTold(d: Desk): Promise<void> {
  for (let i = 0; i < 2_000 && (d.cloud.arrived.length === 0 || rest(d).length > 0); i++) await Bun.sleep(5)
}
/** Brings the chat to the place that is recommended, or to another one. */
async function bring(d: Desk, engine: ChatsToComputer, choose: (places: PlaceHere[]) => PlaceHere | undefined = places => places[0]): Promise<ComingChat> {
  const look = await lookOf(engine, d)
  await engine.bring(request(d, choose(look.places) ?? null))
  return step(engine, 'done')
}
const heavy = (d: Desk, megabytes: number) => put(d.w.cloud, 'film.bin', randomBytes(megabytes * 1024 * 1024))
/** Every file, commit and open change of a folder, to see that nothing of it was touched. */
const stateOf = (folder: string) => ({ files: files(folder), ...says(folder), branch: git(folder, 'branch', '--show-current').trim() })

describe('the way of a chat to the computer', () => {
  it('shows what comes and where it can go on, without changing anything', async () => {
    const d = desk()
    put(d.w.computer, 'draft.txt', 'open work\n')
    const before = stateOf(d.w.computer)
    const engine = d.start()
    d.cloud.starting = 1
    expect(await engine.look(d.chat)).toEqual({ state: 'starting' })
    const look = await lookOf(engine, d)
    expect(look).toMatchObject({
      chat: { name: 'Voucher', pictures: 0 }, workspace: 'shop-demo', organisation: 'Acme Dev', comesAs: { kind: 'new' }, spaces: [{ id: 'ws', name: 'My workspace' }], isWorking: false,
      folders: [{ name: 'shop-demo', branch: 'fix/voucher', commits: 2, commitTitles: ['rounding', 'voucher'], fileCount: 1 }],
    })
    expect(look.places).toEqual([
      { kind: 'beside', at: d.w.computer, folder: `${d.w.computer}-voucher`, shown: shown('~/shop-demo-voucher'), beside: shown('~/shop-demo'), branch: 'fix/voucher' },
      { kind: 'in', at: d.w.computer, folder: d.w.computer, shown: shown('~/shop-demo'), beside: shown('~/shop-demo'), branch: 'fix/voucher', branchNow: 'voucher', blocked: 'open_changes' },
    ])
    expect(stateOf(d.w.computer)).toEqual(before)
    expect(rest(d)).toEqual([])
    expect(d.chats.chats.size).toBe(0)
  })

  it('brings it into a folder of its own beside the open work, whole, and tells the workspace', async () => {
    const d = desk()
    put(d.w.computer, 'draft.txt', 'open work\n')
    appendFileSync(join(d.w.computer, 'README.md'), 'mine\n')
    const before = stateOf(d.w.computer)
    heavy(d, 12)
    d.cloud.doing = ['starting', 'packing']
    const engine = d.start()
    const done = await bring(d, engine)

    // A step is written down before it is told, so the overview knows it a moment earlier
    for (let i = 0; i < 2_000 && steps(d).at(-1) !== 'done'; i++) await Bun.sleep(5)
    expect(steps(d)).toEqual(['waking', 'packing', 'loading', 'placing', 'done'])
    const folder = `${d.w.computer}-voucher`
    expect(done).toMatchObject({ name: 'Voucher', workspace: 'shop-demo', organisation: 'Acme Dev', here: { spaceId: 'ws', sessionId: 'here-1', folder, branch: 'fix/voucher', comesAs: 'new', differs: 0 } })
    expect(done.loadedBytes).toBe(done.bytes)
    expect(files(folder)).toEqual(files(d.w.cloud))
    expect(says(folder).log).toBe(says(d.w.cloud).log)
    expect(says(folder).status).toBe(says(d.w.cloud).status)
    // The person's own folder is as it was
    expect(stateOf(d.w.computer)).toEqual(before)
    const chat = d.chats.chats.get('here-1')!
    expect(chat.messages.map(message => message.id)).toEqual(['Build the voucher-1', 'Build the voucher-2'])
    expect(chat.moves).toMatchObject([{ way: 'in', folder, branch: 'fix/voucher', other: { side: 'cloud', name: 'shop-demo', organization: 'Acme Dev', chatId: 'there-1', orgSlug: 'acme-dev' } }])
    expect(chat.moves[0]!.other.address).toBe(`${ADDRESS}/o/acme-dev/agents/w/${d.chat.workspaceId}?route=allSessions%2Fsession%2Fthere-1`)
    expect(chat.moves[0]!.note).toContain('the person\'s own computer')
    await untilTold(d)
    expect(d.cloud.arrived).toEqual(['here-1'])
    expect(rest(d)).toEqual([])
    // Only what is missing here came along: the two commits, not those of before
    expect(d.cloud.requests[0]!.has[0]!.length).toBeGreaterThan(0)
    expect(d.cloud.mostOpen).toBeLessThanOrEqual(4)
  })

  it('goes on in the folder that is here, when nothing is open in it', async () => {
    const d = desk()
    git(d.w.computer, 'switch', '-q', 'main')
    const engine = d.start()
    const { places } = await lookOf(engine, d)
    expect(places.map(({ kind, blocked, branchNow }) => [kind, blocked, branchNow])).toEqual([['beside', undefined, undefined], ['in', undefined, 'main']])
    const done = await bring(d, engine, all => all.find(place => place.kind === 'in'))
    expect(done.here).toMatchObject({ folder: d.w.computer, branch: 'fix/voucher' })
    expect(files(d.w.computer)).toEqual(files(d.w.cloud))
    expect(git(d.w.computer, 'worktree', 'list').trim().split('\n')).toHaveLength(1)
    // Its own files that Git ignores stay
    expect(readFileSync(join(d.w.computer, '.env'), 'utf8')).toBe('KEY=1\n')
  })

  it('does not touch a folder in which something was opened after the look, and goes on when it is closed again', async () => {
    const d = desk()
    const engine = d.start()
    await lookOf(engine, d)
    d.cloud.doing = ['starting', 'starting']
    put(d.w.computer, 'draft.txt', 'open work\n')
    const before = stateOf(d.w.computer)
    const { id } = await engine.bring(request(d, { kind: 'in', at: d.w.computer }))
    expect(await step(engine, 'failed')).toMatchObject({ problem: 'folder_changed', canGoOn: true })
    expect(stateOf(d.w.computer)).toEqual(before)
    expect(d.chats.chats.size).toBe(0)
    rmSync(join(d.w.computer, 'draft.txt'))
    const asked = d.cloud.count(/content/)
    await engine.goOn(id)
    await step(engine, 'done')
    // The file was here already
    expect(d.cloud.count(/content/)).toBe(asked)
    expect(files(d.w.computer)).toEqual(files(d.w.cloud))
  })

  it('finds the repository in two folders, and one of another name beside them', async () => {
    const d = desk()
    const second = join(d.home, 'work', 'shop')
    git(d.home, 'clone', '-q', join(d.w.dir, 'origin.git'), second)
    git(second, 'remote', 'set-url', 'origin', 'git@git.example.test:acme/origin.git')
    const other = join(d.home, 'other')
    git(d.home, 'clone', '-q', join(d.w.dir, 'origin.git'), other)
    git(other, 'remote', 'set-url', 'origin', 'https://git.example.test/acme/another.git')
    d.chats.folders = [second, d.w.computer]
    const engine = d.start()
    const { places } = await lookOf(engine, d)
    expect(places.map(({ kind, shown, beside }) => [kind, shown, beside])).toEqual([
      ['beside', shown('~/work/shop-voucher'), shown('~/work/shop')], ['beside', shown('~/shop-demo-voucher'), shown('~/shop-demo')], ['in', shown('~/work/shop'), shown('~/work/shop')], ['in', shown('~/shop-demo'), shown('~/shop-demo')],
    ])
    const done = await bring(d, engine, all => all[1])
    expect(done.here!.folder).toBe(`${d.w.computer}-voucher`)
    expect(existsSync(`${second}-voucher`)).toBe(false)
  })

  it('makes a new folder with the whole repository on a computer that does not have it', async () => {
    const d = desk({ hasRepository: false })
    const engine = d.start()
    const { places } = await lookOf(engine, d)
    expect(places).toEqual([{ kind: 'new', at: d.home, folder: join(d.home, 'shop-demo'), shown: shown('~/shop-demo'), branch: 'fix/voucher' }])
    const done = await bring(d, engine)
    expect(done.here!.folder).toBe(join(d.home, 'shop-demo'))
    expect(files(done.here!.folder!)).toEqual(files(d.w.cloud))
    expect(says(done.here!.folder!).log).toBe(says(d.w.cloud).log)
    expect(git(done.here!.folder!, 'remote', 'get-url', 'origin').trim()).toBe(HOST)
  })

  it('says what a folder is that the person chose', async () => {
    const d = desk()
    const engine = d.start()
    const empty = join(d.home, 'elsewhere')
    mkdirSync(empty)
    expect(await engine.folder(d.chat, empty)).toMatchObject({ places: [{ kind: 'new', at: empty, shown: shown('~/elsewhere/shop-demo') }] })
    // A folder inside of the repository means the repository
    expect(await engine.folder(d.chat, join(d.w.computer, 'src'))).toMatchObject({ places: [{ kind: 'beside', at: d.w.computer }, { kind: 'in', at: d.w.computer }] })
    expect(await engine.folder(d.chat, join(d.home, 'nowhere'))).toEqual({ problem: 'no_folder' })
    git(d.home, 'clone', '-q', join(d.w.dir, 'origin.git'), join(d.home, 'other'))
    git(join(d.home, 'other'), 'remote', 'set-url', 'origin', 'https://git.example.test/acme/another.git')
    expect(await engine.folder(d.chat, join(d.home, 'other'))).toEqual({ problem: 'other_repository' })
    if (process.getuid?.() !== 0) {
      chmodSync(empty, 0o500)
      expect(await engine.folder(d.chat, empty)).toEqual({ problem: 'no_access' })
      chmodSync(empty, 0o700)
    }
  })

  it('brings a chat without a folder, and one whose folder has no Git', async () => {
    const d = desk()
    d.cloud.chat = { ...d.cloud.chat!, workingDirectory: undefined }
    const engine = d.start()
    expect((await lookOf(engine, d)).places).toEqual([])
    expect((await bring(d, engine)).here).toMatchObject({ folder: null, branch: null })
    const plain = join(d.w.dir, 'notes')
    mkdirSync(plain)
    writeFileSync(join(plain, 'a.md'), 'a\n')
    d.cloud.chat = { ...d.cloud.chat!, workingDirectory: plain }
    const { places } = await lookOf(engine, d)
    expect(places).toMatchObject([{ kind: 'new', at: d.home, shown: shown('~/notes'), branch: null }])
    expect((await bring(d, engine)).here!.folder).toBe(join(d.home, 'notes'))
    expect(readFileSync(join(d.home, 'notes', 'a.md'), 'utf8')).toBe('a\n')
  })
})

describe('a chat that went out from here', () => {
  /** The chat of this computer that is in the cloud now, as it was when it went. */
  const wentOut = (d: Desk, folder: string) => {
    d.chats.chats.set('first', { id: 'first', name: 'Voucher at home', folder, messages: say('Begin'), moves: [{ id: 'out-1', way: 'out', at: 1, lastMessageId: 'Begin-2', other: { side: 'cloud' } }] })
    d.cloud.chat = { ...d.cloud.chat!, messages: [...say('Begin'), ...say('Build the voucher')], moves: [{ id: 'out-1', way: 'in', at: 1, lastMessageId: 'Begin-2', other: { side: 'computer' } }] }
  }

  it('goes on in the first chat', async () => {
    const d = desk()
    wentOut(d, d.w.computer)
    const engine = d.start()
    const look = await lookOf(engine, d)
    expect(look.comesAs).toEqual({ kind: 'first', name: 'Voucher at home' })
    expect(look.places.map(({ kind, isOfFirstChat }) => [kind, isOfFirstChat])).toEqual([['beside', undefined], ['in', true]])
    const done = await bring(d, engine)
    expect(done.here).toMatchObject({ sessionId: 'first', comesAs: 'first' })
    expect(d.chats.chats.size).toBe(1)
    expect(d.chats.chats.get('first')!.messages.map(message => message.id)).toEqual(['Begin-1', 'Begin-2', 'Build the voucher-1', 'Build the voucher-2'])
  })

  it('goes on in the folder that was made for it the last time', async () => {
    const d = desk()
    const own = join(d.home, 'shop-demo-voucher')
    git(d.w.computer, 'worktree', 'add', '-q', '-b', 'fix/voucher', own, 'main')
    wentOut(d, own)
    const engine = d.start()
    const { places } = await lookOf(engine, d)
    expect(places[0]).toMatchObject({ kind: 'in', at: own, isOfFirstChat: true, branch: 'fix/voucher' })
    const done = await bring(d, engine)
    expect(done.here!.folder).toBe(own)
    expect(git(d.w.computer, 'worktree', 'list').trim().split('\n')).toHaveLength(2)
    expect(files(own)).toEqual(files(d.w.cloud))
  })

  it('stays beside the first one when both went on, and both say it', async () => {
    const d = desk()
    wentOut(d, d.w.computer)
    d.chats.wentOn = true
    const engine = d.start()
    expect((await lookOf(engine, d)).comesAs).toEqual({ kind: 'beside', name: 'Voucher at home' })
    const done = await bring(d, engine)
    expect(done.here).toMatchObject({ sessionId: 'here-1', comesAs: 'beside' })
    expect(d.chats.chats.get('first')!.messages).toHaveLength(2)
    expect(d.chats.chats.get('first')!.moves.at(-1)).toMatchObject({ way: 'in', cameAs: 'here-1' })
    expect(d.chats.chats.get('here-1')!.moves[0]).toMatchObject({ beside: 'first' })
  })

  it('also when somebody wrote in the first one in the last moment', async () => {
    const d = desk()
    wentOut(d, d.w.computer)
    d.chats.goesOnMeanwhile = true
    const done = await bring(d, d.start())
    expect(done.here).toMatchObject({ sessionId: 'here-1', comesAs: 'beside' })
    expect(d.chats.chats.get('first')!.messages).toHaveLength(2)
  })
})

describe('while the agent works', () => {
  it('it ends its step first, or stops at once when the person says so', async () => {
    const d = desk()
    d.cloud.isStuck = true
    d.cloud.isWorking = true
    const engine = d.start()
    expect((await lookOf(engine, d)).isWorking).toBe(true)
    const { id } = await engine.bring(request(d, { kind: 'beside', at: d.w.computer }))
    await step(engine, 'ending_step')
    expect(d.cloud.requests.every(({ stop }) => stop === 'after_step')).toBe(true)
    await engine.stopStep(id)
    await step(engine, 'done')
    expect(d.cloud.requests.at(-1)!.stop).toBe('now')
  })
})

describe('when something fails', () => {
  it('goes on after the line was gone, with only the parts that are missing', async () => {
    const d = desk()
    heavy(d, 27)
    const engine = d.start()
    d.cloud.takesMs = 20
    await engine.bring(request(d, { kind: 'beside', at: d.w.computer }))
    await until(engine, chat => chat?.step === 'loading' && chat.loadedBytes > 0, 'a first part')
    d.cloud.isOffline = true
    await until(engine, chat => chat?.isCutOff === true, 'the word that nobody answers')
    d.cloud.isOffline = false
    const done = await step(engine, 'done')
    expect(done.isCutOff).toBe(false)
    // Six parts, each one answered once
    expect(d.cloud.count(/content 200/)).toBe(6)
    expect(files(done.here!.folder!)).toEqual(files(d.w.cloud))
  })

  it('goes on after the app was closed in the middle, at every step', async () => {
    const d = desk()
    heavy(d, 27)
    d.cloud.takesMs = 20
    d.cloud.doing = ['starting', 'packing', 'packing', 'packing']
    for (const name of ['packing', 'loading'] as const) {
      const engine = d.start()
      if (name === 'packing') await engine.bring(request(d, { kind: 'beside', at: d.w.computer }))
      await until(engine, chat => chat?.step === name && (name === 'packing' || chat.loadedBytes > 0), name)
      await engine.close()
    }
    d.cloud.deaf = 2
    const engine = d.start()
    const done = await step(engine, 'done')
    expect(files(done.here!.folder!)).toEqual(files(d.w.cloud))
    expect(d.cloud.outs.size).toBe(1)
    expect(d.chats.chats.size).toBe(1)
    // Parts that came in the moment in which it was closed are asked for once more, and no others
    expect(d.cloud.count(/content 200/)).toBeLessThanOrEqual(6 + 3)
    await engine.close()
    // The workspace did not hear of it yet: it is told by the next start, and nothing is made twice
    const last = d.start()
    await last.overview()
    await untilTold(d)
    expect(d.cloud.arrived).toEqual(['here-1'])
    expect(d.chats.chats.size).toBe(1)
    expect(rest(d)).toEqual([])
  })

  it('reads a damaged file once more, and stops when it is damaged again', async () => {
    const d = desk()
    d.cloud.isDamaged = 1
    const engine = d.start()
    await bring(d, engine)
    await untilTold(d)
    expect(d.cloud.outs.size).toBe(2)
    expect([...d.cloud.outs.values()].map(({ move }) => move.state)).toEqual(['dropped', 'taken'])

    const e = desk()
    e.cloud.isDamaged = 2
    const other = e.start()
    await other.bring(request(e, { kind: 'beside', at: e.w.computer }))
    expect(await step(other, 'failed')).toMatchObject({ problem: 'failed', canGoOn: true })
    expect(e.chats.chats.size).toBe(0)
    expect(existsSync(`${e.w.computer}-voucher`)).toBe(false)
  })

  it('begins again when the file is not there any more', async () => {
    const d = desk()
    heavy(d, 27)
    d.cloud.takesMs = 20
    const engine = d.start()
    await engine.bring(request(d, { kind: 'beside', at: d.w.computer }))
    await until(engine, chat => chat?.step === 'loading' && chat.loadedBytes > 0, 'a first part')
    d.cloud.isExpired = true
    await until(engine, chat => chat?.step !== 'loading', 'another step')
    d.cloud.isExpired = false
    const done = await step(engine, 'done')
    expect(files(done.here!.folder!)).toEqual(files(d.w.cloud))
    expect(d.cloud.outs.size).toBe(2)
  })

  it.each([['no_room', 'no_room'], ['outdated', 'workspace_outdated'], ['workspace', 'workspace_failed'], ['too_large', 'too_large'], ['folder', 'folder'], ['no_chat', 'no_chat']] as const)('says why the workspace could not: %s', async (failure, problem) => {
    const d = desk()
    d.cloud.failure = failure
    const engine = d.start()
    const { id } = await engine.bring(request(d, { kind: 'beside', at: d.w.computer }))
    expect(await step(engine, 'failed')).toMatchObject({ problem, canGoOn: true, here: null })
    // The same number: what the workspace knows of it is not lost
    await engine.goOn(id)
    await step(engine, 'done')
    expect(d.cloud.outs.size).toBe(1)
  })

  it('leaves nothing half when it can not write here, and the cloud still has all of it', async () => {
    const d = desk()
    const engine = d.start()
    // The place of the new folder is taken by a file in the moment before
    const parent = join(d.home, 'elsewhere')
    mkdirSync(parent)
    const { id } = await engine.bring(request(d, { kind: 'new', at: join(parent, 'gone') }))
    rmSync(parent, { recursive: true })
    writeFileSync(parent, 'a file')
    const failed = await step(engine, 'failed')
    expect(failed.here).toBeNull()
    expect(d.chats.chats.size).toBe(0)
    expect([...d.cloud.outs.values()][0]!.move.state).toBe('ready')
    rmSync(parent)
    await engine.goOn(id)
    expect((await step(engine, 'done')).here!.folder).toBe(join(parent, 'gone', 'shop-demo'))
  })
})

describe('who may, and what a link can do', () => {
  it('says that it is signed in at another address, and asks nothing there', async () => {
    const d = desk()
    d.account.address = 'https://other.example.test'
    expect(await d.start().look(d.chat)).toEqual({ state: 'other_address', here: 'https://other.example.test' })
    expect(d.cloud.asked).toEqual([])
    await expect(d.start().bring(request(d, null))).rejects.toThrow()
  })

  it('needs a sign-in, a workspace in which the person may work, a chat that is there, and the switch', async () => {
    const d = desk()
    const engine = d.start()
    d.account.address = null
    expect(await engine.look(d.chat)).toEqual({ state: 'problem', problem: 'needs_sign_in' })
    d.account.address = ADDRESS
    expect(await engine.look({ ...d.chat, organisation: 'globex-dev' })).toEqual({ state: 'problem', problem: 'no_workspace' })
    expect(await engine.look({ ...d.chat, workspaceId: ORG })).toEqual({ state: 'problem', problem: 'no_workspace' })
    expect(await engine.look({ ...d.chat, chatId: 'there-2' })).toEqual({ state: 'problem', problem: 'no_chat' })
    d.cloud.problems = [{ on: /targets/, problem: { status: 403, code: 'feature_disabled' }, times: 1 }]
    expect(await engine.look(d.chat)).toEqual({ state: 'problem', problem: 'off' })
    d.cloud.isOffline = true
    expect(await engine.look(d.chat)).toEqual({ state: 'problem', problem: 'unreachable' })
    expect(rest(d)).toEqual([])
  })

  it('goes on after the person signed in again', async () => {
    const d = desk()
    d.cloud.doing = ['packing', 'packing', 'packing', 'packing', 'packing', 'packing']
    const engine = d.start()
    const { id } = await engine.bring(request(d, { kind: 'beside', at: d.w.computer }))
    await step(engine, 'packing')
    d.account.token = async () => 'old'
    expect(await step(engine, 'failed')).toMatchObject({ problem: 'needs_sign_in', canGoOn: true })
    d.account.token = async () => 'good'
    await engine.goOn(id)
    await step(engine, 'done')
    expect(d.cloud.outs.size).toBe(1)
  })

  it('brings a chat once, however often it is asked', async () => {
    const d = desk()
    const engine = d.start()
    const asked = await Promise.all([1, 2, 3].map(() => engine.bring(request(d, { kind: 'beside', at: d.w.computer }))))
    expect(new Set(asked.map(({ id }) => id)).size).toBe(1)
    await step(engine, 'done')
    expect(d.cloud.outs.size).toBe(1)
    expect(d.chats.chats.size).toBe(1)
  })
})

describe('stopping', () => {
  it('leaves nothing, here and there', async () => {
    const d = desk()
    heavy(d, 27)
    d.cloud.takesMs = 20
    const engine = d.start()
    const { id } = await engine.bring(request(d, { kind: 'beside', at: d.w.computer }))
    await until(engine, chat => chat?.step === 'loading' && chat.loadedBytes > 0, 'a first part')
    expect(await engine.stop(id)).toBeNull()
    expect((await engine.overview()).coming).toEqual([])
    expect([...d.cloud.outs.values()].map(({ move }) => move.state)).toEqual(['dropped'])
    expect(rest(d)).toEqual([])
    expect(d.chats.chats.size).toBe(0)
    expect(readdirSync(d.home)).toEqual(['shop-demo'])
  })

  it('tells the cloud later when there is no line', async () => {
    const d = desk()
    d.cloud.doing = Array.from({ length: 500 }, () => 'packing' as const)
    const engine = d.start()
    const { id } = await engine.bring(request(d, { kind: 'beside', at: d.w.computer }))
    await step(engine, 'packing')
    d.cloud.isOffline = true
    expect(await engine.stop(id)).toBeNull()
    expect((await engine.overview()).coming).toEqual([])
    d.cloud.isOffline = false
    for (let i = 0; i < 1_000 && rest(d).length; i++) await Bun.sleep(5)
    expect([...d.cloud.outs.values()].map(({ move }) => move.state)).toEqual(['dropped'])
    expect(rest(d)).toEqual([])
  })

  it('is too late once the chat is here', async () => {
    const d = desk()
    const engine = d.start()
    const done = await bring(d, engine)
    expect(await engine.stop(done.id)).toMatchObject({ step: 'done' })
    expect(d.chats.chats.size).toBe(1)
  })
})

it('writes no name, no path and no word of a chat into the log, and what it keeps is only for its owner', async () => {
  const d = desk()
  d.cloud.doing = Array.from({ length: 30 }, () => 'packing' as const)
  const engine = d.start()
  await engine.bring(request(d, { kind: 'beside', at: d.w.computer }))
  await step(engine, 'packing')
  if (process.platform !== 'win32') for (const name of rest(d)) expect(statSync(join(d.folder, name)).mode & 0o077).toBe(0)
  await step(engine, 'done')
  expect(d.lines.join('\n')).not.toMatch(new RegExp(`Voucher|shop-demo|${top.replaceAll('/', '\\/')}`, 'i'))
  expect(d.lines.length).toBeGreaterThan(0)
})
