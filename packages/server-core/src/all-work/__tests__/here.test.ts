/** The chats and threads of a workspace, read from its folder as it lies on the disk, and a person's answer to one of them (CLI-8). */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createProject } from '@nexgile/shared/projects'
import { getSessionFilePath } from '@nexgile/shared/sessions'
import { updateThreadsIndex } from '@nexgile/shared/threads'
import { threadRecordSchema, type ThreadRecord } from '@nexgile/shared/threads/types'
import type { ChatNow } from '../../sessions/session-manager/all-work'
import { WORK_LIMITS } from '@nexgile/shared/all-work/types'
import { shortFolder, WorkHere, type WorkHereDeps } from '../here'
import { FoldersInGit, repositoryName } from '../repository'

const base = realpathSync(mkdtempSync(join(tmpdir(), 'all-work-')))
afterAll(() => rmSync(base, { recursive: true, force: true }))

let n = 0
let now = 0
let root = ''
let home = ''
let chats: ChatNow[] = []
let calls: unknown[][] = []
let say: { allow: boolean; allowThread: boolean; answer: boolean; tell: () => Promise<unknown> }

beforeEach(() => {
  now = Date.parse('2026-12-30T12:00:00.000Z')
  home = join(base, `home-${++n}`)
  root = join(home, 'workspace')
  mkdirSync(root, { recursive: true })
  chats = []
  calls = []
  say = { allow: true, allowThread: true, answer: true, tell: async () => {} }
})

const chat = (id: string, more: Partial<ChatNow> = {}): ChatNow => ({
  id, title: id, isHidden: false, parentId: null, isArchived: false, hasMoved: false, isEmpty: false, isProcessing: false, asks: {}, endedWith: null, doing: null,
  last: { id: `m-${id}`, text: null }, folder: null, projectId: null, costUsd: 0, pullRequest: null, startedAt: now - 3_600_000, changedAt: now - 60_000, ...more,
})
const asking = (id: string, requestId = `r-${id}`): Partial<ChatNow> => ({ isProcessing: true, asks: { pendingPermissions: [{ requestId, sessionId: id, type: 'bash', toolName: 'Bash', command: 'bun test', description: '' }] } as ChatNow['asks'] })
const question = (id: string, more: Record<string, unknown> = {}): Partial<ChatNow> => ({
  isProcessing: true, asks: { pendingUserQuestions: [{ requestId: `q-${id}`, sessionId: id, kind: 'questions', questions: [{ id: 'one', question: 'CSV or JSON?', options: [{ label: 'CSV' }, { label: 'JSON' }] }], ...more }] } as unknown as ChatNow['asks'],
})
const thread = (id: string, more: Record<string, unknown> = {}): ThreadRecord => threadRecordSchema.parse({ id, title: id, task: 'Do it', createdAt: '2026-12-30T09:00:00.000Z', folder: '/w', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], ...more })
const blocked = { lastReport: { at: '2026-12-30T11:00:00.000Z', report: { outcome: 'blocked', asked: 'x', did: 'x', summary: 'x', assumed: [], couldNotReach: [], doneWhen: [], question: { text: 'CSV or JSON?', suggestions: ['CSV', 'JSON'] } } } }

function work(more: Partial<WorkHereDeps> = {}): WorkHere {
  return new WorkHere({
    home, now: () => now, chats: () => chats,
    allow: (...args) => (calls.push(['allow', ...args]), say.allow),
    answer: (...args) => (calls.push(['answer', ...args]), say.answer),
    allowThread: (...args) => (calls.push(['allowThread', ...args]), say.allowThread),
    tellThread: (...args) => (calls.push(['tellThread', ...args]), say.tell()),
    hasMessage: async (...args) => (calls.push(['hasMessage', ...args]), false),
    say: async (...args) => { calls.push(['say', ...args]); await say.tell() },
    ...more,
  })
}
const at = () => ({ id: 'ws', name: 'My Workspace', root })
function project(name: string, threads: ThreadRecord[], coordinatorSessionId?: string) {
  const config = createProject(root, { name })
  updateThreadsIndex(root, config.slug, index => ({ ...index, threads, ...(coordinatorSessionId ? { coordinatorSessionId } : {}) }))
  return config
}
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@test.test', ...args], { cwd, stdio: 'pipe' })

describe('what is in the list', () => {
  test('chats and threads, each once: not the chat of a thread or of a coordinator, a hidden one, one without a word, or a part of another one', async () => {
    const shop = project('Shop', [thread('t1', { sessionId: 's1' }), thread('t2')], 'coordinator')
    chats = [
      chat('plain'), chat('of-shop', { projectId: shop.id }), chat('s1', { costUsd: 2 }), chat('coordinator'), chat('hidden', { isHidden: true }), chat('empty', { isEmpty: true }),
      chat('part', { parentId: 'plain' }), chat('part-that-asks', { parentId: 'plain', ...asking('part-that-asks') }), chat('orphan', { parentId: 'gone' }),
    ]
    const entries = await work().entries(at())
    expect(entries.map(({ kind, id }) => `${kind}/${id}`).sort()).toEqual(['chat/of-shop', 'chat/orphan', 'chat/part-that-asks', 'chat/plain', 'thread/t1', 'thread/t2'])
    expect(entries.find(({ id }) => id === 'of-shop')!.project).toEqual({ id: shop.id, name: 'Shop' })
    expect(entries.find(({ id }) => id === 't1')!.costUsd).toBe(2)
  })

  test('an empty workspace, one without a folder, and threads of a newer version break nothing', async () => {
    expect(await work().entries(at())).toEqual([])
    expect(await work().entries({ ...at(), root: join(base, 'never') })).toEqual([])
    const shop = project('Shop', [thread('t1')])
    const here = work()
    expect((await here.entries(at())).length).toBe(1)
    updateThreadsIndex(root, shop.slug, index => ({ ...index, threads: [thread('t1'), thread('t2')] }))
    expect((await here.entries(at())).length).toBe(2)
    const file = execFileSync('find', [root, '-name', 'threads.json'], { encoding: 'utf8' }).trim().split('\n')[0]!
    writeFileSync(file, '{"version": 99}')
    const warned: string[] = []
    const other = work({ log: { warn: message => warned.push(message) } })
    expect(await other.entries(at())).toEqual([])
    expect(warned.length).toBe(1)
    // whoever read it before has what it read
    expect((await here.entries(at())).length).toBe(2)
  })

  test('no more than the platform takes, and what waits and works is never left out', async () => {
    chats = Array.from({ length: 2_100 }, (_, i) => chat(`c${i}`, { last: { id: 'm', text: 'x' }, changedAt: now - i * 1_000 }))
    chats[2_050] = chat('waits', { ...asking('waits'), last: { id: 'm', text: 'x' } })
    chats[2_051] = chat('works', { isProcessing: true, last: { id: 'm', text: 'x' }, changedAt: now - 9e9 })
    const entries = await work().entries(at())
    expect([entries.length, entries[0]!.id, entries[1]!.id, entries.at(-1)!.id]).toEqual([2_000, 'waits', 'works', 'c1997'])
  })

  test('its last words from the end of its file, once, and again after its next message', async () => {
    const say = (id: string, text: string, type = 'assistant') => `${JSON.stringify({ id, type, content: text })}\n`
    const file = getSessionFilePath(root, 'c1')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `{"id":"c1"}\n${say('m0', 'y'.repeat(200_000))}${say('m1', 'Wrote the export')}${say('t', 'a tool', 'tool')}`)
    chats = [chat('c1', { last: { id: 'm1', text: null } }), chat('no-file')]
    const here = work()
    const results = async () => Object.fromEntries((await here.entries(at())).map(({ id, result }) => [id, result]))
    expect(await results()).toEqual({ c1: 'Wrote the export', 'no-file': null })
    writeFileSync(file, say('m1', 'Another one'))
    expect((await results()).c1).toBe('Wrote the export')
    chats[0] = chat('c1', { last: { id: 'm2', text: 'From memory' } })
    expect((await results()).c1).toBe('From memory')
    // unloaded again: known still
    chats[0] = chat('c1', { last: { id: 'm2', text: null } })
    expect((await results()).c1).toBe('From memory')
    writeFileSync(file, say('m3', 'It broke', 'error'))
    chats[0] = chat('c1', { last: { id: 'm2', text: null }, endedWith: 'error' })
    expect((await results()).c1).toBe('It broke')
  })

  test('since when it asks: since the question came, for as long as it is the same one', async () => {
    const here = work()
    const since = async () => (await here.entries(at()))[0]!.changedAt
    chats = [chat('c1', { isProcessing: true, changedAt: now - 600_000 })]
    expect(await since()).toBe('2026-12-30T11:50:00.000Z')
    chats = [chat('c1', { ...asking('c1'), changedAt: now - 600_000 })]
    expect(await since()).toBe('2026-12-30T12:00:00.000Z')
    now += 60_000
    expect(await since()).toBe('2026-12-30T12:00:00.000Z')
    chats = [chat('c1', { ...asking('c1', 'the next one'), changedAt: now - 660_000 })]
    expect(await since()).toBe('2026-12-30T12:01:00.000Z')
  })
})

describe('where it works', () => {
  test('the repository, the branch and the folder as a person knows them; of a worktree those of its checkout', async () => {
    const [repo, tree, plain] = [join(home, 'billing'), join(base, `tree-${n}`), join(base, `plain-${n}`)]
    mkdirSync(join(repo, 'src'), { recursive: true })
    mkdirSync(plain)
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'one')
    git(repo, 'remote', 'add', 'other', 'https://example.test/x/y.git')
    git(repo, 'remote', 'add', 'origin', 'git@github.com:Acme/Shop-Demo.git')
    git(repo, 'worktree', 'add', '-q', '-b', 'fix/export', tree)
    project('Shop', [thread('t1', { folder: repo, worktree: tree }), thread('t2', { folder: repo, worktree: join(base, 'gone') })])
    chats = [chat('in', { folder: join(repo, 'src') }), chat('out', { folder: plain }), chat('home', { folder: home }), chat('none'), chat('beside', { folder: `${home}-other` })]
    const entries = await work().entries(at())
    const of = (id: string) => (({ repository, folder, branch }) => ({ repository, folder, branch }))(entries.find(one => one.id === id)!)
    expect(of('in')).toEqual({ repository: 'Acme/Shop-Demo', folder: join('~', 'billing', 'src'), branch: 'main' })
    expect(of('t1')).toEqual({ repository: 'Acme/Shop-Demo', folder: join('~', 'billing'), branch: 'fix/export' })
    expect(of('t2')).toEqual({ repository: 'Acme/Shop-Demo', folder: join('~', 'billing'), branch: null })
    expect(of('out')).toEqual({ repository: null, folder: plain, branch: null })
    expect(of('home')).toMatchObject({ folder: '~' })
    expect(of('none')).toEqual({ repository: null, folder: null, branch: null })
    expect(of('beside')).toMatchObject({ folder: `${home}-other` })
    // In the cloud a folder is not told
    expect((await work({ home: null }).entries(at())).map(({ folder }) => folder)).toEqual([null, null, null, null, null, null, null])
  })

  test('folders of Windows, macOS and Linux', () => {
    const mia = 'C:\\Users\\Mia Müller'
    const windows = [`${mia}\\billing`, 'c:/users/mia müller/billing', mia, `${mia}er\\x`, '\\\\server\\share\\shop', 'D:\\work']
    expect(windows.map(folder => shortFolder(folder, mia, true))).toEqual(['~\\billing', '~/billing', '~', `${mia}er\\x`, '\\\\server\\share\\shop', 'D:\\work'])
    expect(shortFolder('C:\\work', 'C:\\', true)).toBe('~\\work')
    const mac = ['/Users/mia/Größe & mehr', '/Users/mia/', '/users/mia/x', '/Volumes/team/shop', '/Users/mia\\x']
    expect(mac.map(folder => shortFolder(folder, '/Users/mia', false))).toEqual(['~/Größe & mehr', '~/', '/users/mia/x', '/Volumes/team/shop', '/Users/mia\\x'])
    // As root, whose home may be the top of the disk
    expect(shortFolder('/srv', '/', false)).toBe('~/srv')
    const long = shortFolder(`/home/mia/${'deep/'.repeat(200)}end`, '/home/mia', false)
    expect(long).toHaveLength(WORK_LIMITS.place)
    expect(long.startsWith('…') && long.endsWith('deep/end')).toBe(true)
  })

  test('addresses of a repository in every way that Git writes them', () => {
    expect(['https://github.com/Acme/Shop.git', 'git@github.com:Acme/Shop.git', 'ssh://git@github.com/Acme/Shop', 'https://user@gitlab.test/group/sub/Shop.git'].map(repositoryName)).toEqual(['Acme/Shop', 'Acme/Shop', 'Acme/Shop', 'group/sub/Shop'])
    expect(['/srv/git/shop.git', 'C:\\repos\\shop', ''].map(repositoryName)).toEqual([null, null, null])
  })

  test('a detached head has no branch, and a branch that changed is seen after a while', () => {
    const repo = join(base, `switch-${n}`)
    mkdirSync(repo)
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'one')
    const folders = new FoldersInGit(() => now)
    expect(folders.of(repo)).toMatchObject({ repository: null, branch: 'main' })
    git(repo, 'checkout', '-q', '--detach')
    expect(folders.of(repo).branch).toBe('main')
    now += 15_000
    expect(folders.of(repo).branch).toBeNull()
  })
})

describe('an answer', () => {
  const yes = { isAllowed: true }

  test('goes to the one that asks: a chat, a question, a thread, a thread that is blocked', async () => {
    const shop = project('Shop', [thread('t1', { running: true, needsYou: true, sessionId: 's1', asks: [{ id: 'a1', at: '2026-12-30T11:45:00.000Z', kind: 'bash', tool: 'Bash', command: 'git push' }] }), thread('t2', { sessionId: 's2', ...blocked }), thread('t3', { sessionId: 's3', running: true, needsYou: true })])
    chats = [chat('c1', asking('c1')), chat('c2', question('c2')), chat('c3', question('c3')), chat('s1', { isProcessing: true }), chat('s2'), chat('s3', question('s3'))]
    const here = work()
    const words = (await here.entries(at())).find(({ id }) => id === 't2')!.ask!.id
    expect(await here.answer(at(), 'chat', 'c1', 'r-c1', { isAllowed: false })).toBe('taken')
    expect(await here.answer(at(), 'chat', 'c2', 'q-c2', { text: ' JSON ' })).toBe('taken')
    expect(await here.answer(at(), 'chat', 'c3', 'q-c3', { text: 'XML, please' })).toBe('taken')
    expect(await here.answer(at(), 'thread', 't1', 'a1', yes)).toBe('taken')
    expect(await here.answer(at(), 'thread', 't2', words, { text: 'CSV' }, { id: 'u1', name: 'Eddie' })).toBe('taken')
    expect(await here.answer(at(), 'thread', 't3', 'q-s3', { text: 'CSV' })).toBe('taken')
    expect(calls).toEqual([
      ['allow', 'c1', 'r-c1', false], ['answer', 'c2', 'q-c2', { action: 'answer', answers: [['JSON']] }], ['answer', 'c3', 'q-c3', { action: 'answer', text: 'XML, please' }],
      ['allowThread', 'ws', shop.id, 't1', 'a1', true], ['tellThread', 'ws', shop.id, 't2', 'CSV', { id: 'u1', name: 'Eddie' }], ['answer', 's3', 'q-s3', { action: 'answer', answers: [['CSV']] }],
    ])
  })

  test('counts once, also when two press at the same moment and when it still looks the same a moment later', async () => {
    chats = [chat('c1', asking('c1'))]
    const here = work()
    const both = await Promise.all([here.answer(at(), 'chat', 'c1', 'r-c1', yes), here.answer(at(), 'chat', 'c1', 'r-c1', { isAllowed: false })])
    expect(both.sort()).toEqual(['over', 'taken'])
    expect(await here.answer(at(), 'chat', 'c1', 'r-c1', yes)).toBe('over')
    expect(calls.length).toBe(1)
  })

  test('is over: another question by now, nothing asked, no such chat, the wrong kind of answer, what is answered in the chat only', async () => {
    chats = [chat('c1', asking('c1')), chat('c2', question('c2')), chat('done'), chat('edit', { isProcessing: true, asks: { pendingPermissions: [{ requestId: 'r-edit', sessionId: 'edit', type: 'file_write', toolName: 'Write', command: '/w/a', description: '' }] } as ChatNow['asks'] })]
    const here = work()
    const late = [
      ['c1', 'another', yes], ['done', 'r-c1', yes], ['nobody', 'r-c1', yes], ['c1', 'r-c1', { text: 'yes' }], ['c2', 'q-c2', yes], ['edit', 'r-edit', yes],
    ] as const
    for (const [id, askId, answer] of late) expect([id, await here.answer(at(), 'chat', id, askId, answer)]).toEqual([id, 'over'])
    expect(await here.answer(at(), 'thread', 'c1', 'r-c1', yes)).toBe('over')
    expect(calls).toEqual([])
    say.allow = false
    expect(await here.answer(at(), 'chat', 'c1', 'r-c1', yes)).toBe('over')
  })

  test('to a question that was asked before the workspace stopped is the next message of that chat; what was to be approved is asked anew there (#2305)', async () => {
    const waitedFor = (id: string, kind: 'question' | 'approval') => ({ id: `q-${id}`, kind, text: kind === 'question' ? 'CSV or JSON?' : 'git push' })
    const stopped = { stopped: { reason: 'app_closed', at: '2026-12-30T11:00:00.000Z', waited: true } }
    // The last one: its process is about to end, and the next one writes its stop
    const asks = [{ id: 'q-s3', at: '2026-12-30T11:00:00.000Z', kind: 'bash', tool: 'Bash', command: 'git push' }]
    project('Shop', [thread('t1', { sessionId: 's1', ...stopped }), thread('t2', { sessionId: 's2', ...stopped }), thread('t3', { sessionId: 's3', running: true, asks })])
    chats = [
      chat('s3', { waitedFor: waitedFor('s3', 'approval') }),
      chat('c1', { endedWith: 'stop', waitedFor: waitedFor('c1', 'question') }), chat('c2', { endedWith: 'stop', waitedFor: waitedFor('c2', 'approval') }),
      chat('old', { endedWith: 'stop', waitedFor: waitedFor('old', 'question'), changedAt: now - 8 * 86_400_000 }), chat('s1', { endedWith: 'stop', waitedFor: waitedFor('s1', 'question') }), chat('s2', { endedWith: 'stop' }),
    ]
    const here = work()
    const entries = new Map((await here.entries(at())).map(entry => [entry.id, [entry.state, entry.isWaiting, entry.ask && [entry.ask.kind, entry.ask.text]]]))
    expect(Object.fromEntries(entries)).toEqual({
      c1: ['waits', true, ['question', 'CSV or JSON?']], c2: ['waits', true, ['open', 'git push']], old: ['stopped', false, null], t1: ['waits', true, ['question', 'CSV or JSON?']], t2: ['waits', true, ['open', null]], t3: ['waits', true, ['open', 'git push']],
    })
    // Not in the middle of a turn, so they wait also while the workspace sleeps
    expect((await here.entries(at())).every(({ isInTurn }) => !isInTurn)).toBe(true)
    const author = { id: 'u1', name: 'Eddie' }
    expect(await here.answer(at(), 'chat', 'c1', 'q-c1', { text: ' CSV ' }, author)).toBe('taken')
    expect(await here.answer(at(), 'chat', 'c1', 'q-c1', { text: 'JSON' }, author)).toBe('over')
    expect(await here.answer(at(), 'chat', 'c2', 'q-c2', yes)).toBe('over')
    expect(await here.answer(at(), 'thread', 't1', 'q-s1', { text: 'JSON' })).toBe('taken')
    expect(calls).toEqual([['say', 'ws', 'c1', 'CSV', { author, sentAs: 'talk:q-c1' }], ['say', 'ws', 's1', 'JSON', { sentAs: 'talk:q-s1' }]])
  })

  test('one that could not be given can be given again', async () => {
    project('Shop', [thread('t2', { sessionId: 's2', ...blocked })])
    const here = work()
    const { id } = (await here.entries(at()))[0]!.ask!
    say.tell = async () => { throw new Error('The disk is full') }
    await expect(here.answer(at(), 'thread', 't2', id, { text: 'CSV' })).rejects.toThrow('The disk is full')
    say.tell = async () => {}
    expect(await here.answer(at(), 'thread', 't2', id, { text: 'CSV' })).toBe('taken')
  })
})

describe('a message to one of them (EVR-4)', () => {
  const KEY = '0b7f0d1e-6c4e-4c63-9d1a-2f5d1c8b9a10' // gitleaks:allow: a test value, not a secret (OPS-05)
  const author = { id: 'u1', name: 'Olivia Owner' }

  test('goes to the chat, or to the chat of the thread, under a name of its own and in the name of the person', async () => {
    project('Shop', [thread('t1', { sessionId: 's1' }), thread('t2')])
    chats = [chat('plain'), chat('s1')]
    const here = work()
    expect(await here.tell(at(), 'chat', 'plain', KEY, '  only new ones ', author)).toBe('taken')
    expect(await here.tell(at(), 'thread', 't1', KEY, 'only new ones')).toBe('taken')
    expect(calls.filter(([what]) => what === 'say')).toEqual([
      ['say', 'ws', 'plain', 'only new ones', { author, sentAs: `talk:${KEY}` }],
      ['say', 'ws', 's1', 'only new ones', { sentAs: `talk:${KEY}` }],
    ])
  })

  test('to nobody: a thread that has not begun says so, and what is not in the list is gone', async () => {
    project('Shop', [thread('t1', { sessionId: 's1' }), thread('t2'), thread('t3', { sessionId: 'unknown' })], 'coordinator')
    chats = [chat('plain'), chat('s1'), chat('coordinator'), chat('hidden', { isHidden: true })]
    const here = work()
    expect(await here.tell(at(), 'thread', 't2', KEY, 'x')).toBe('not_begun')
    for (const [kind, id] of [['chat', 'hidden'], ['chat', 'coordinator'], ['chat', 's1'], ['chat', 'nothing'], ['thread', 'plain'], ['thread', 't3']] as const) expect([id, await here.tell(at(), kind, id, KEY, 'x')]).toEqual([id, 'gone'])
    expect(await here.tell(at(), 'chat', 'plain', KEY, '  ')).toBe('gone')
    expect(calls.filter(([what]) => what === 'say')).toEqual([])
  })

  test('the same twice, at once and later, is one message; one that failed can be sent again', async () => {
    chats = [chat('plain')]
    const kept = new Set<string>()
    const here = work({ hasMessage: async (_chat, sentAs) => kept.has(sentAs), say: async (_workspace, _chat, text, { sentAs }) => { calls.push([text]); await Bun.sleep(5); await say.tell(); kept.add(sentAs) } })
    expect(await Promise.all([1, 2, 3].map(() => here.tell(at(), 'chat', 'plain', KEY, 'once')))).toEqual(['taken', 'taken', 'taken'])
    expect(await here.tell(at(), 'chat', 'plain', KEY, 'once')).toBe('taken')
    expect(calls).toEqual([['once']])
    say.tell = async () => { throw new Error('no room') }
    const other = KEY.replace('0b', '1b')
    await expect(here.tell(at(), 'chat', 'plain', other, 'again')).rejects.toThrow('no room')
    say.tell = async () => {}
    expect(await here.tell(at(), 'chat', 'plain', other, 'again')).toBe('taken')
    expect(calls).toEqual([['once'], ['again'], ['again']])
  })
})
