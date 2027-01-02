/**
 * CLI-6: a chat that went out and comes back joins the first one, on both sides, however often it goes. Each side is a
 * program with the real SessionManager and settings of its own; the folders are real repositories.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatMoveMark, StoredMessage } from '@nexgile/core/types'
import type { TakenChat } from '@nexgile/shared/chat-moves/types'
import { KEY_FILE, signed } from '../../sessions/own-answers'
import { commit, env, files, git, patient, put, says, setUp, tearDown, world, type World } from './move-lib'

setDefaultTimeout(patient(180_000))
beforeAll(setUp)
afterAll(tearDown)

const PROGRAM = join(import.meta.dir, 'move-program.ts')
type Side = 'computer' | 'cloud'
interface Shown { messages: Array<{ id: string; content: string }>; moves: ChatMoveMark[]; workingDirectory: string; folder: string; waits: string[]; record: string | null }
interface Taken extends Shown { taken: TakenChat; chats: string[]; before: boolean }

/** A chat that goes between a computer and a workspace. */
class Trips {
  readonly w: World = world()
  private n = 0
  chatId = ''

  private base(side: Side) { return join(this.w.dir, side === 'computer' ? 'desktop' : 'workspace') }
  settings(side: Side, more: Record<string, unknown> = {}) { return { base: this.base(side), side, checkout: side === 'computer' ? this.w.computer : this.w.cloud, ...more } }

  start(mode: string, settings: { base: string }) {
    return Bun.spawn(['bun', PROGRAM, mode, JSON.stringify(settings)], { env: { ...env, NEXGILE_CONFIG_DIR: join(settings.base, 'settings') }, stdout: 'pipe', stderr: 'pipe', detached: process.platform !== 'win32' })
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async run(mode: string, side: Side, more: Record<string, unknown> = {}): Promise<any> {
    const program = this.start(mode, this.settings(side, more))
    const [out, err, code] = await Promise.all([new Response(program.stdout).text(), new Response(program.stderr).text(), program.exited])
    if (code !== 0) throw new Error(`${mode} failed: ${err.slice(-2_000)}`)
    return JSON.parse(out.trimEnd().split('\n').at(-1)!)
  }

  async begin(): Promise<void> {
    ({ chatId: this.chatId } = await this.run('make', 'computer', { folder: this.w.computer, messages: said('home', 0) }))
  }
  async pack(from: Side, chatId: string): Promise<{ move: string; pack: string }> {
    const move = `move-${++this.n}`
    const pack = join(this.w.dir, `${move}.move`)
    // The commits that the other side has are asked there
    await this.run('pack', from, { chatId, pack, move, checkout: from === 'computer' ? this.w.cloud : this.w.computer, isGone: true })
    return { move, pack }
  }
  async go(from: Side, chatId: string, more: Record<string, unknown> = {}): Promise<Taken> {
    return this.run('take', from === 'computer' ? 'cloud' : 'computer', { ...await this.pack(from, chatId), ...more })
  }
  say(side: Side, chatId: string, words: string, n: number, more: Record<string, unknown> = {}) { return this.run('say', side, { chatId, messages: said(words, n), ...more }) }
  show(side: Side, chatId: string): Promise<Shown> { return this.run('show', side, { chatId }) }
}

/** A question, three steps and an answer. */
const said = (words: string, n: number): StoredMessage[] => [
  { id: `${words}-q`, type: 'user', content: `${words}: go on`, timestamp: n * 1_000 + 1 },
  ...[1, 2, 3].map(i => ({ id: `${words}-${i}`, type: 'tool', content: '', toolName: 'Read', toolUseId: `${words}-u${i}`, toolInput: { file_path: `file ${i}` }, toolResult: `line ${i}`, toolStatus: 'completed', timestamp: n * 1_000 + 1 + i })),
  { id: `${words}-a`, type: 'assistant', content: `${words}: done`, timestamp: n * 1_000 + 9 },
] as StoredMessage[]
const ids = (...words: string[]) => words.flatMap((word, n) => said(word, n).map(message => message.id))
const idsOf = (shown: Shown) => shown.messages.map(message => message.id)

describe('out and back', () => {
  it('three times: one chat on each side, every step once and in order, no change lost, and the folder of the person as it was', async () => {
    const t = new Trips()
    const { w } = t
    put(w.computer, 'src/voucher.ts', 'export const voucher = 1\n')
    commit(w.computer, 'voucher')
    appendFileSync(join(w.computer, 'README.md'), 'open work\n')
    const atFirst = { says: says(w.computer), files: files(w.computer) }
    await t.begin()
    let here = t.chatId
    let there = ''
    const words = ['home']
    let folder = w.computer
    for (let trip = 1; trip <= 3; trip++) {
      const out = await t.go('computer', here)
      if (there) expect(out.taken).toMatchObject({ chatId: there, isJoined: true })
      there = out.taken.chatId
      expect(idsOf(out)).toEqual(ids(...words))
      expect(says(out.taken.folder!)).toEqual(says(folder))
      expect(out.chats).toEqual([there])

      // It works there: one commit, one open change, and a file of the chat
      words.push(`cloud${trip}`)
      appendFileSync(join(out.taken.folder!, 'src/voucher.ts'), `// cloud ${trip}\n`)
      commit(out.taken.folder!, `cloud ${trip}`)
      put(out.taken.folder!, `notes/${trip}.md`, `${trip}\n`)
      await t.say('cloud', there, words.at(-1)!, words.length, { files: { [`data/cloud-${trip}.txt`]: `${trip}` } })

      const back = await t.go('cloud', there)
      expect(back.taken).toMatchObject({ chatId: here, isJoined: true, differs: [] })
      here = back.taken.chatId
      expect(idsOf(back)).toEqual(ids(...words))
      expect(says(back.taken.folder!)).toEqual(says(out.taken.folder!))
      expect(back.chats).toEqual([here])
      expect(back.workingDirectory).toBe(back.taken.folder!)
      expect(readFileSync(join(back.folder, `data/cloud-${trip}.txt`), 'utf8')).toBe(`${trip}`)
      expect(back.waits).toEqual([])
      // What the engine reads names every step once, and the folder of here
      for (const word of words) expect(back.record!.split(`${word}: done`)).toHaveLength(2)
      expect(JSON.parse(back.record!.split('\n')[0]!)).toMatchObject({ cwd: back.taken.folder })
      folder = back.taken.folder!

      words.push(`home${trip}`)
      appendFileSync(join(folder, 'src/total.ts'), `// home ${trip}\n`)
      await t.say('computer', here, words.at(-1)!, words.length)
    }
    const last = await t.show('computer', here)
    expect(idsOf(last)).toEqual(ids(...words))
    // A line at each move, each at the last message that both sides had then
    expect(last.moves.map(({ way, lastMessageId }) => `${way} ${lastMessageId}`)).toEqual(['out home-a', 'in cloud1-a', 'out home1-a', 'in cloud2-a', 'out home2-a', 'in cloud3-a'])
    expect({ says: says(w.computer), files: files(w.computer) }).toEqual(atFirst)
  })

  it('both sides went on: both chats stay whole, and each one says where the other half is', async () => {
    const t = new Trips()
    await t.begin()
    const out = await t.go('computer', t.chatId)
    await t.say('cloud', out.taken.chatId, 'cloud', 1)
    await t.say('computer', t.chatId, 'meanwhile', 1)
    const back = await t.go('cloud', out.taken.chatId)
    expect(back.taken.chatId).not.toBe(t.chatId)
    expect(back.taken).toMatchObject({ beside: t.chatId })
    expect(back.taken.isJoined).toBeUndefined()
    expect(idsOf(back)).toEqual(ids('home', 'cloud'))
    expect(back.moves.at(-1)).toMatchObject({ way: 'in', beside: t.chatId })
    const first = await t.show('computer', t.chatId)
    expect(idsOf(first)).toEqual(ids('home', 'meanwhile'))
    expect(first.moves.at(-1)).toMatchObject({ way: 'in', cameAs: back.taken.chatId, lastMessageId: 'meanwhile-a' })

    // From here each of them has its own way: the one that came back goes to the chat in the cloud, the first one does not
    const again = await t.go('computer', back.taken.chatId)
    expect(again.taken).toMatchObject({ chatId: out.taken.chatId, isJoined: true })
    const other = await t.go('computer', t.chatId)
    expect(other.taken).toMatchObject({ beside: out.taken.chatId })
    expect(idsOf(other)).toEqual(ids('home', 'meanwhile'))
  })

  it('taken back to an earlier message over there: it is another way, so both stay', async () => {
    const t = new Trips()
    await t.begin()
    const out = await t.go('computer', t.chatId)
    const file = join(out.folder, 'session.jsonl')
    const lines = readFileSync(file, 'utf8').trimEnd().split('\n')
    writeFileSync(file, `${lines.slice(0, -1).join('\n')}\n`)
    await t.say('cloud', out.taken.chatId, 'other way', 1)
    const back = await t.go('cloud', out.taken.chatId)
    expect(back.taken).toMatchObject({ beside: t.chatId })
    expect(idsOf(await t.show('computer', t.chatId))).toEqual(ids('home'))
  })

  it('on another computer, and a chat that began in the cloud: a chat of its own', async () => {
    const t = new Trips()
    const { chatId } = await t.run('make', 'cloud', { folder: t.w.cloud, messages: said('cloud', 0) })
    const back = await t.go('cloud', chatId)
    expect(back.taken.isJoined).toBeUndefined()
    expect(back.taken.beside).toBeUndefined()
    expect(idsOf(back)).toEqual(ids('cloud'))
    expect(back.moves[0]).toMatchObject({ way: 'in', other: { side: 'cloud' } })
    expect(back.moves[0]!.note).toContain('the person\'s own computer')
    // The checkout there stands on main, so the chat got a branch beside it
    expect(back.taken.branch).toBe('main-2')
    expect(says(t.w.computer).log).not.toBe('')
  })

  it('a file of the chat from which a key was taken out on the way keeps it here; one that changed there is the new one', async () => {
    const t = new Trips()
    await t.begin()
    const key = `ghp_${'a1B2c3D4'.repeat(4)}abcd`
    await t.say('computer', t.chatId, 'files', 1, { files: { 'data/with-key.txt': `token ${key}\n`, 'data/plain.txt': 'old\n', 'data/changed.txt': `token ${key}\n` } })
    const out = await t.go('computer', t.chatId)
    expect(readFileSync(join(out.folder, 'data/with-key.txt'), 'utf8')).not.toContain(key)
    await t.say('cloud', out.taken.chatId, 'cloud', 2, { files: { 'data/plain.txt': 'new\n', 'data/changed.txt': 'something else\n' } })
    const back = await t.go('cloud', out.taken.chatId)
    const read = (name: string) => readFileSync(join(back.folder, 'data', name), 'utf8')
    expect([read('with-key.txt'), read('plain.txt'), read('changed.txt')]).toEqual([`token ${key}\n`, 'new\n', 'something else\n'])
  })

  it('a card that the app wrote is one of its own on the other side too and when it comes back, and one that an agent wrote is none on either', async () => {
    const t = new Trips()
    await t.begin()
    const settings = (side: 'desktop' | 'workspace') => join(t.w.dir, side, 'settings')
    const [card, question] = [{ version: 1, kind: 'number', value: '12', checkedNumber: 'turnover' }, { database: 'ERP', rows: { columns: [], rows: [] } }]
    const [own, asked, forged] = ['data/answer-0123456789ab.json', 'data/asked-0123456789ab.json', 'data/answer-ba9876543210.json']
    const read = (folder: string, name: string) => JSON.parse(readFileSync(join(folder, name), 'utf8')) as unknown
    await t.say('computer', t.chatId, 'files', 1, { files: { [own]: JSON.stringify(signed('card', card, settings('desktop'))), [asked]: JSON.stringify(signed('asked', question, settings('desktop'))), [forged]: JSON.stringify({ ...card, value: '13', signature: 'a'.repeat(43) }) } })
    const out = await t.go('computer', t.chatId)
    expect(readFileSync(join(settings('workspace'), KEY_FILE), 'utf8')).not.toBe(readFileSync(join(settings('desktop'), KEY_FILE), 'utf8'))
    expect([read(out.folder, own), read(out.folder, asked)]).toEqual([signed('card', card, settings('workspace')), signed('asked', question, settings('workspace'))])
    expect(read(out.folder, forged)).toEqual({ ...card, value: '13', signature: 'a'.repeat(43) })
    await t.say('cloud', out.taken.chatId, 'cloud', 2, { files: { 'data/plain.txt': 'new\n' } })
    const back = await t.go('cloud', out.taken.chatId)
    expect(read(back.folder, own)).toEqual(signed('card', card, settings('desktop')))
    expect(read(back.folder, forged)).toEqual({ ...card, value: '13', signature: 'a'.repeat(43) })
  })
})

describe('into the folder that the person has', () => {
  /** The folder is clean, the chat is in the cloud and worked there: a commit, a staged file and a new one. */
  async function inTheCloud(t: Trips): Promise<Taken> {
    put(t.w.computer, 'src/voucher.ts', 'export const voucher = 1\n')
    commit(t.w.computer, 'voucher')
    await t.begin()
    const out = await t.go('computer', t.chatId)
    const at = out.taken.folder!
    appendFileSync(join(at, 'src/voucher.ts'), '// cloud\n')
    commit(at, 'cloud')
    put(at, 'staged.md', 'staged\n')
    git(at, 'add', 'staged.md')
    put(at, 'dist/new.md', 'new\n')
    await t.say('cloud', out.taken.chatId, 'cloud', 1)
    return out
  }

  it('the branch goes forward, the open changes are there, and ignored files stay', async () => {
    const t = new Trips()
    const out = await inTheCloud(t)
    const back = await t.go('cloud', out.taken.chatId, { goOnIn: t.w.computer })
    expect(back.taken).toMatchObject({ folder: t.w.computer, branch: 'voucher', inPlace: true, isJoined: true, isRenamed: false, differs: [] })
    expect(back.moves.at(-1)).toMatchObject({ inPlace: true, folder: t.w.computer })
    expect(says(t.w.computer)).toEqual(says(out.taken.folder!))
    expect(readFileSync(join(t.w.computer, '.env'), 'utf8')).toBe('KEY=1\n')
    expect(git(t.w.computer, 'worktree', 'list').trim().split('\n')).toHaveLength(1)
  })

  it('on another branch: the chat gets its branch there, and the one of before stays where it was', async () => {
    const t = new Trips()
    const out = await inTheCloud(t)
    git(t.w.computer, 'switch', '-q', 'main')
    const main = git(t.w.computer, 'rev-parse', 'main')
    const old = git(t.w.computer, 'rev-parse', 'voucher')
    const back = await t.go('cloud', out.taken.chatId, { goOnIn: t.w.computer })
    expect(back.taken).toMatchObject({ folder: t.w.computer, branch: 'voucher-2', inPlace: true, isRenamed: true })
    expect([git(t.w.computer, 'rev-parse', 'main'), git(t.w.computer, 'rev-parse', 'voucher')]).toEqual([main, old])
  })

  it('refused while something is open there, or when an ignored file is in the way: nothing is changed, and the chat is not there', async () => {
    const t = new Trips()
    const out = await inTheCloud(t)
    const { move, pack } = await t.pack('cloud', out.taken.chatId)
    const open = join(t.w.computer, 'open.txt')
    writeFileSync(open, 'mine\n')
    const before = says(t.w.computer)
    await expect(t.run('take', 'computer', { move, pack, goOnIn: t.w.computer })).rejects.toThrow(/open_changes/)
    expect(says(t.w.computer)).toEqual(before)
    git(t.w.computer, 'clean', '-fq')

    // An ignored file, and an ignored folder where a file comes
    for (const [ignored, content] of [['dist/new.md', 'mine\n'], ['staged.md/deep.txt', 'mine\n']] as const) {
      appendFileSync(join(t.w.computer, '.git/info/exclude'), `/${ignored.split('/')[0]}\n`)
      put(t.w.computer, ignored, content)
      const now = says(t.w.computer)
      await expect(t.run('take', 'computer', { move, pack, goOnIn: t.w.computer })).rejects.toThrow(/in the way/)
      expect(says(t.w.computer)).toEqual(now)
      expect(readFileSync(join(t.w.computer, ignored), 'utf8')).toBe(content)
      git(t.w.computer, 'clean', '-fdxq', '-e', '.env', '-e', 'node_modules')
    }
    expect(idsOf(await t.show('computer', t.chatId))).toEqual(ids('home'))
    // And then it goes
    expect((await t.run('take', 'computer', { move, pack, goOnIn: t.w.computer }) as Taken).taken).toMatchObject({ inPlace: true, isJoined: true })
  })
})

describe('in the last moment', () => {
  it('somebody went on in the chat: it comes as one of its own, without the half that was made', async () => {
    const t = new Trips()
    await t.begin()
    const out = await t.go('computer', t.chatId)
    await t.say('cloud', out.taken.chatId, 'cloud', 1)
    const back = await t.go('cloud', out.taken.chatId, { meanwhile: 'said' })
    expect(back.taken).toMatchObject({ beside: t.chatId, branch: 'voucher-2' })
    expect(idsOf(back)).toEqual(ids('home', 'cloud'))
    const first = await t.show('computer', t.chatId)
    expect(idsOf(first)).toEqual([...ids('home'), 'meanwhile'])
    expect(first.waits).toEqual([])
    expect(first.moves.at(-1)).toMatchObject({ cameAs: back.taken.chatId })
    expect(git(t.w.computer, 'branch', '--format=%(refname:short)').trim().split('\n').sort()).toEqual(['main', 'voucher', 'voucher-2'])
    expect(readdirSync(join(t.w.dir, 'computer')).sort()).toEqual(['shop-demo', 'shop-demo-voucher-2'])
  })

  it('a folder that nobody chose and in which something is open: the chat gets one of its own beside it', async () => {
    const t = new Trips()
    await t.begin()
    const out = await t.go('computer', t.chatId)
    put(t.w.computer, 'open.txt', 'mine\n')
    const before = says(t.w.computer)
    const back = await t.go('cloud', out.taken.chatId, { goOnIn: t.w.computer, orBeside: true })
    expect(back.taken).toMatchObject({ isJoined: true, folder: join(t.w.dir, 'computer/shop-demo-voucher-2') })
    expect(back.taken.inPlace).toBeUndefined()
    expect(says(t.w.computer)).toEqual(before)
  })

  it('the program ended with the person\'s folder half done, and the person wrote into it: that stays, and nothing is taken', async () => {
    const t = new Trips()
    await t.begin()
    const out = await t.go('computer', t.chatId)
    put(out.taken.folder!, 'cloud.txt', 'cloud\n')
    await t.say('cloud', out.taken.chatId, 'cloud', 1)
    const { move, pack } = await t.pack('cloud', out.taken.chatId)
    await expect(t.run('take', 'computer', { move, pack, goOnIn: t.w.computer, meanwhile: 'end' })).rejects.toThrow(/take failed/)
    expect(readFileSync(join(t.w.computer, 'cloud.txt'), 'utf8')).toBe('cloud\n')
    put(t.w.computer, 'cloud.txt', 'mine\n')
    await expect(t.run('take', 'computer', { move, pack, goOnIn: t.w.computer })).rejects.toThrow(/open_changes/)
    expect(readFileSync(join(t.w.computer, 'cloud.txt'), 'utf8')).toBe('mine\n')
    expect(idsOf(await t.show('computer', t.chatId))).toEqual(ids('home'))
    // Thrown away by the person, it can come
    git(t.w.computer, 'clean', '-fq')
    expect((await t.run('take', 'computer', { move, pack, goOnIn: t.w.computer }) as Taken).taken).toMatchObject({ inPlace: true, isJoined: true })
    expect(readFileSync(join(t.w.computer, 'cloud.txt'), 'utf8')).toBe('cloud\n')
  })
})

describe('killed', () => {
  it('30 times at a random place, into a folder of its own and into the person\'s: one chat, every step once, no rest', async () => {
    let kills = 0
    const lasted: number[] = []
    for (const goOnIn of [false, true]) {
      const t = new Trips()
      const { w } = t
      put(w.computer, 'src/voucher.ts', 'export const voucher = 1\n')
      commit(w.computer, 'voucher')
      await t.begin()
      const out = await t.go('computer', t.chatId)
      for (let i = 0; i < 150; i++) put(out.taken.folder!, `made/${i}.md`, `${i}\n`.repeat(200))
      commit(out.taken.folder!, 'cloud')
      for (let i = 0; i < 150; i++) put(out.taken.folder!, `open/${i}.md`, `${i}\n`.repeat(200))
      await t.say('cloud', out.taken.chatId, 'cloud', 1, { files: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`data/${i}.txt`, `${i}`])) })
      const { move, pack } = await t.pack('cloud', out.taken.chatId)
      const settings = t.settings('computer', { move, pack, ...(goOnIn ? { goOnIn: w.computer } : {}) })
      const before = says(w.computer)
      const target = says(out.taken.folder!)
      let isThere = false
      for (let i = 0; i < 40 && !isThere && kills < (goOnIn ? 30 : 15); i++) {
        const program = t.start('take', settings)
        const reader = program.stdout.getReader()
        await reader.read()
        const at = performance.now()
        // A computer takes 200 ms for it and another 900: later each time, so that on both many are killed, from the first step to the last
        const pause = Math.random() * 60 * 1.25 ** i
        await Promise.race([Bun.sleep(pause), program.exited])
        if (program.exitCode === null) kills++
        // Every second time its Git ends with it, as it does on Windows and when a whole computer goes off
        if (i % 2 === 0 || process.platform === 'win32') program.kill('SIGKILL')
        else try { process.kill(-program.pid, 'SIGKILL') } catch { /* it has ended by itself */ }
        await program.exited
        lasted.push(performance.now() - at)
        const now = await t.show('computer', t.chatId)
        isThere = now.moves.some(one => one.id === move)
        // All of it, or nothing of it
        expect(idsOf(now)).toEqual(isThere ? ids('home', 'cloud') : ids('home'))
        expect(now.waits.length === 0 || !isThere).toBe(true)
        if (isThere) for (let n = 0; n < 40; n++) expect(readFileSync(join(now.folder, `data/${n}.txt`), 'utf8')).toBe(`${n}`)
      }
      const end = await t.run('take', 'computer', goOnIn ? { move, pack, goOnIn: w.computer } : { move, pack }) as Taken
      expect(end.taken).toMatchObject({ chatId: t.chatId, isJoined: true })
      expect(idsOf(end)).toEqual(ids('home', 'cloud'))
      expect(end.moves.filter(one => one.id === move)).toHaveLength(1)
      expect(end.chats).toEqual([t.chatId])
      expect(end.waits).toEqual([])
      expect(says(end.taken.folder!)).toEqual(target)
      const folders = git(w.computer, 'worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree '))
      expect(folders).toHaveLength(goOnIn ? 1 : 2)
      if (!goOnIn) expect(says(w.computer)).toEqual(before)
      expect(git(w.computer, 'branch', '--format=%(refname:short)').trim().split('\n').sort()).toEqual(goOnIn ? ['main', 'voucher'] : ['main', 'voucher', 'voucher-2'])
      expect(readdirSync(join(w.dir, 'computer')).sort()).toEqual(goOnIn ? ['shop-demo'] : ['shop-demo', 'shop-demo-voucher-2'])
    }
    console.log(`killed ${kills} times, after ${Math.round(Math.min(...lasted))} to ${Math.round(Math.max(...lasted))} ms`)
    expect(kills).toBeGreaterThanOrEqual(10)
  }, patient(300_000))
})
