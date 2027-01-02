/** MCH-2: what a thread takes along to a machine of its own, and what stays in the workspace. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import type { CredentialId, StoredCredential } from '@nexgile/shared/credentials'
import { createProject, loadProject, type LoadedProject } from '@nexgile/shared/projects'
import { appendProjectChatEntry, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { filesIn } from './files'
import { packKit, placeKit, signInsFor, takeSignIns, withoutRenewal } from './kit'
import type { KitHead } from './protocol'

let dir: string
let data: string
let root: string
let project: LoadedProject
const put = (file: string, text = 'x') => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const record = (id: string, more: Partial<ThreadRecord> = {}): ThreadRecord => ({ id, title: id, task: 'Do it', createdAt: '2026-12-31T00:00:00.000Z', waitsFor: [], doneWhen: [], labels: [], isolation: 'worktree', folder: join(data, 'workspace/shop'), ...more }) as ThreadRecord

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'far-kit-'))
  data = join(dir, 'data')
  root = join(data, 'config/workspaces/cloud')
  mkdirSync(root, { recursive: true })
  createProject(root, { name: 'Shop', workingDirectory: join(data, 'workspace/shop') })
  project = loadProject(root, 'shop')!
  updateThreads(root, 'shop', (threads) => { threads.push(record('thr_1', { fromEntryId: 'msg_1' }), record('thr_2', { pendingNotes: ['not for it'] })) })
  for (const [id, threadId] of [['msg_1', undefined], ['msg_2', 'thr_1'], ['msg_3', 'thr_2']] as const) appendProjectChatEntry(root, 'shop', { id, at: '2026-12-31T00:00:00.000Z', kind: 'event', event: 'resumed', ...(threadId ? { threadId } : {}) } as Parameters<typeof appendProjectChatEntry>[2])
  put(join(data, 'config/config.json'), JSON.stringify({ workspaces: [{ id: 'ws', rootPath: root }] }))
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const source = (more: Partial<Parameters<typeof packKit>[0]> = {}) => ({
  workspaceRoot: root, project: loadProject(root, 'shop')!, thread: readThreadsIndex(root, 'shop').threads[0]!, configDir: join(data, 'config'), home: join(data, 'home'),
  file: join(dir, 'kit.pack'), withThread: true, done: 0, workspaceId: 'ws', dataFolder: data, chats: [], ...more,
})
/** On another machine, whose data are in another folder. */
const place = async (kit: KitHead) => {
  const there = join(dir, 'there')
  const at = await placeKit(join(dir, 'kit.pack'), kit, { configDir: join(there, 'config'), home: join(there, 'home'), dataFolder: there })
  return { there, at }
}

describe('what a thread takes along', () => {
  it('settings, its workstream and itself, but no other chat, no sign-in, no log and nothing that is made again', async () => {
    const config = join(data, 'config')
    for (const file of ['credentials.enc', 'cloud-runner/state.json', 'logs/a.log', 'engine-lock']) put(join(config, file))
    for (const file of ['skills/ours/SKILL.md', 'skills/ours/node_modules/x/index.js', 'agents/a.md', 'permissions/default.json']) put(join(config, file))
    for (const file of ['sessions/other-chat/session.jsonl', 'tasks/t.json', 'automations.json', 'sources/jira/config.json', 'sources/jira/.credential-cache.json']) put(join(root, file))
    for (const file of ['MEMORY.md', 'INSTRUCTIONS.md', 'threads/hidden.json', 'usage.jsonl', 'assets/plan.md']) put(join(root, 'projects/shop', file))
    put(join(root, 'projects/other/MEMORY.md'))
    put(join(root, 'sessions/its-chat/session.jsonl'), `{"at":"${data}/workspace"}`)
    put(join(data, 'home/.agents/skills/mine/SKILL.md'))
    put(join(data, 'home/.ssh/id'))
    const kit = (await packKit(source({ chats: ['its-chat'] })))!
    const { there, at } = await place(kit)
    expect(at).toBe(join(there, 'config/workspaces/cloud'))
    const came = filesIn(there).map(path => path.replace('config/workspaces/cloud/', '@/')).sort()
    expect(came).toEqual([
      '@/projects/shop/INSTRUCTIONS.md', '@/projects/shop/MEMORY.md', '@/projects/shop/assets/plan.md', '@/projects/shop/config.json', '@/projects/shop/threads/chat.jsonl', '@/projects/shop/threads/threads.json',
      '@/sessions/its-chat/session.jsonl', '@/sources/jira/config.json', 'config/agents/a.md', 'config/answer-key.json', 'config/config.json', 'config/permissions/default.json', 'config/skills/ours/SKILL.md', 'home/.agents/skills/mine/SKILL.md',
    ])
    // It is about this machine now
    expect(loadProject(at, 'shop')!.config.workingDirectory).toBe(join(there, 'workspace/shop'))
    expect(readFileSync(join(at, 'sessions/its-chat/session.jsonl'), 'utf-8')).toBe(`{"at":"${there}/workspace"}`)
    const threads = readThreadsIndex(at, 'shop').threads
    expect(threads.map(th => [th.id, !!th.machine, th.pendingNotes])).toEqual([['thr_1', false, undefined], ['thr_2', true, undefined]])
    expect(readProjectChat(at, 'shop').map(entry => entry.id)).toEqual(['msg_1', 'msg_2'])
  })

  it('the settings come again when they changed, and nothing comes when they did not', async () => {
    const first = (await packKit(source()))!
    expect(await packKit(source({ withThread: false, has: first.id }))).toBeNull()
    const file = join(root, 'projects/shop/MEMORY.md')
    put(file, 'Ports start at 3000.')
    utimesSync(file, new Date(), new Date(Date.now() + 5_000))
    const second = (await packKit(source({ withThread: false, has: first.id })))!
    expect(second.id).not.toBe(first.id)
    const { at } = await place(second)
    expect(readFileSync(join(at, 'projects/shop/MEMORY.md'), 'utf-8')).toBe('Ports start at 3000.')
    // The thread is there already: its record is not overwritten
    expect(existsSync(join(at, 'projects/shop/threads'))).toBe(false)
  })

  it('a thread whose machine is gone gets its work back from what it handed over', async () => {
    updateThreads(root, 'shop', (threads) => { Object.assign(threads[0]!, { worktree: join(data, 'config/worktrees/x'), branch: 'b', machine: { at: '2026-12-31T00:00:00.000Z', handedOver: { at: '2026-12-31T00:00:00.000Z', commit: 'c1', changes: 'c2' } } }) })
    const { at } = await place((await packKit(source()))!)
    const [thread] = readThreadsIndex(at, 'shop').threads
    expect(thread).toMatchObject({ branch: 'b', snapshotRef: expect.stringContaining('refs/nexgile/far/') })
    expect(thread!.worktreeRemovedAt).toBeDefined()
    expect([thread!.machine, thread!.worksOn]).toEqual([undefined, undefined])
  })

  it('what somebody sent along with it that was not pushed comes with it, and that of another thread does not (CLI-2)', async () => {
    const pasted = join(root, 'projects/shop/threads/pasted')
    put(join(pasted, 'aa11-changes.patch'), 'diff --git a/x b/x')
    put(join(pasted, 'bb22-changes.patch'), 'diff --git a/y b/y')
    const outside = { id: '019b7000-0000-7000-8000-000000000001', door: 'cli' as const, person: { id: 'p1', name: 'Olivia' }, text: 'Do it', changes: { base: 'a'.repeat(40), file: join(pasted, 'aa11-changes.patch') } }
    updateThreads(root, 'shop', (threads) => { Object.assign(threads[0]!, { outside }) })
    const { there, at } = await place((await packKit(source()))!)
    const file = readThreadsIndex(at, 'shop').threads[0]!.outside!.changes!.file
    expect(file.startsWith(there)).toBe(true)
    expect(readFileSync(file, 'utf-8')).toBe('diff --git a/x b/x')
    expect(filesIn(join(at, 'projects/shop/threads/pasted'))).toEqual(['aa11-changes.patch'])
  })

  it('what does not belong to the workspace that it names is refused', async () => {
    const kit = (await packKit(source()))!
    await expect(place({ ...kit, thread: { ...kit.thread, workspaceId: 'another' } })).rejects.toThrow('not in the settings')
  })
})

describe('the sign-ins of a thread elsewhere', () => {
  class Store {
    readonly all = new Map<string, { id: CredentialId; credential: StoredCredential }>()
    constructor(given: Array<[CredentialId, StoredCredential]> = []) { for (const [id, credential] of given) this.all.set(JSON.stringify(id), { id, credential }) }
    list = async () => [...this.all.values()].map(({ id }) => id)
    get = async (id: CredentialId) => this.all.get(JSON.stringify(id))?.credential ?? null
    set = async (id: CredentialId, credential: StoredCredential) => { this.all.set(JSON.stringify(id), { id, credential }) }
    delete = async (id: CredentialId) => this.all.delete(JSON.stringify(id))
  }

  it('are those of the workspace without what renews them, and never the account of the app or of another workstream', async () => {
    const home = new Store([
      [{ type: 'llm_api_key', connectionSlug: 'a' }, { value: 'key' }],
      [{ type: 'source_oauth', workspaceId: 'ws', sourceId: 'jira' }, { value: 'token', refreshToken: 'renews', clientSecret: 'secret', expiresAt: 5 } as StoredCredential],
      [{ type: 'project_secrets', name: 'p1' } as CredentialId, { value: 'mine' }], [{ type: 'project_secrets', name: 'p2' } as CredentialId, { value: 'not mine' }],
      [{ type: 'nexgile_account' } as CredentialId, { value: 'account' }], [{ type: 'page_publish_token' } as CredentialId, { value: 'pages' }],
    ])
    const given = await signInsFor(home, 'p1', 1_000)
    expect(given.map(({ credential }) => credential)).toEqual([{ value: 'key' }, { value: 'token', expiresAt: 5 }, { value: 'mine' }])
    expect(JSON.stringify(given)).not.toMatch(/renews|"secret"|account|pages|not mine/)
    const there = new Store([[{ type: 'llm_api_key', connectionSlug: 'old' }, { value: 'gone at home' }], [{ type: 'llm_api_key', connectionSlug: 'a' }, { value: 'older key' }]])
    await takeSignIns(there, given)
    expect((await there.list()).length).toBe(3)
    expect(await there.get({ type: 'llm_api_key', connectionSlug: 'a' })).toEqual({ value: 'key' })
  })

  it('one whose end is not known is asked for again after a while, and one that never ends is not', () => {
    expect(withoutRenewal({ value: 'x', refreshToken: 'r' }, 1_000)).toEqual({ value: 'x', expiresAt: 1_000 + 30 * 60_000 })
    expect(withoutRenewal({ value: 'x' }, 1_000)).toEqual({ value: 'x' })
  })
})
