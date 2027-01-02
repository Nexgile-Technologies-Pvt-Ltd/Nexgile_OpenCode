/**
 * What a person, the coordinator or another thread does while a thread's place is being made. In a large repository its worktree takes the
 * better part of a minute, and until then the thread reads as Queued: Stop, Pause, words and messages all find it there.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetThreadSessions } from '@nexgile/shared/agent'
import { createProject, deleteProject, loadProject, loadProjectById, updateProject, type ProjectConfig } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, projectThreadsPaths, readProjectChat, readThreadsIndex, threadState, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { ThreadRunner } from './runner'
import { Chats } from './threads.test-support'
import { ThreadWorktrees } from './worktrees'

setDefaultTimeout(60_000)

/** Each worktree is made when the test lets it. */
class SlowWorktrees extends ThreadWorktrees {
  meanwhile: (() => void | Promise<void>) | undefined
  override async prepare(...input: Parameters<ThreadWorktrees['prepare']>) {
    const made = await super.prepare(...input)
    const then = this.meanwhile
    this.meanwhile = undefined
    await then?.()
    return made
  }
}

let dir: string
let root: string
let repo: string
let chats: Chats
let deleted: string[]
let worktrees: SlowWorktrees
let runner: ThreadRunner
let project: ProjectConfig

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'starting-'))
  root = join(dir, 'workspace')
  repo = join(dir, 'shop')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Ann', '-c', 'user.email=ann@example.com', ...args], { cwd: repo })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  git('add', '.')
  git('commit', '-q', '-m', 'first')
  chats = new Chats()
  deleted = []
  worktrees = new SlowWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') })
  // As the session manager's: with no turn there is nothing to end
  const turns = new Set<string>()
  const sendMessage: typeof chats.api.sendMessage = async (sessionId, ...rest) => {
    turns.add(sessionId)
    await chats.api.sendMessage(sessionId, ...rest).finally(() => turns.delete(sessionId))
  }
  const cancelProcessing = async (sessionId: string) => { if (turns.has(sessionId)) chats.end(sessionId, 'interrupted') }
  runner = new ThreadRunner(
    {
      sessions: { ...chats.api, sendMessage, cancelProcessing, deleteSession: async (id: string) => { deleted.push(id) } } as never,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 2 }), changed: () => {}, isFolderTrusted: () => true, retries: false, worktrees,
    },
    (_ws, idOrSlug) => {
      const found = loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)
      if (!found) throw new Error(`Project not found: ${idOrSlug}`)
      return found
    },
  )
  project = createProject(root, { name: 'Shop', workingDirectory: repo })
})

afterEach(() => {
  forgetThreadSessions()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
})

let clock = 0
function add(title: string): ThreadRecord {
  const th: ThreadRecord = {
    id: newThreadsId('thr'), title, task: `Do ${title}`, createdAt: new Date(Date.UTC(2026, 10, 10, 0, 0, clock++)).toISOString(), folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [],
  }
  updateThreads(root, project.slug, threads => { threads.push(th) })
  appendProjectChatEntry(root, project.slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title })
  return th
}
const now = (id: string) => readThreadsIndex(root, project.slug).threads.find(th => th.id === id)!
const worktreesNow = () => execFileSync('git', ['worktree', 'list'], { cwd: repo, encoding: 'utf8' }).trim().split('\n').length
const settled = () => new Promise(resolve => setTimeout(resolve, 20))
const reports = (id: string) => readProjectChat(root, project.slug).filter(entry => entry.kind === 'thread_report' && entry.threadId === id)
/** The same while its worktree is made, and while its chat is. */
const moments: Array<[string, (act: () => void | Promise<void>) => void]> = [
  ['its worktree', act => { worktrees.meanwhile = act }],
  ['its chat', act => {
    const begin = runner['host'].sessions.createSession
    runner['host'].sessions.createSession = async (...input) => {
      runner['host'].sessions.createSession = begin
      const made = await begin(...input)
      await act()
      return made
    }
  }],
]

describe('while the place of a thread is made', () => {
  for (const [what, during] of moments) {
    it(`Stop holds, while ${what} is made: it never begins, and the next one does`, async () => {
      const [one, two] = [add('One'), add('Two')]
      during(() => runner.stop('ws', project.id, one.id))
      await runner.schedule('ws', project.id)
      await settled()
      expect(threadState(now(one.id))).toBe('stopped')
      expect(now(one.id).sessionId).toBeUndefined()
      expect(reports(one.id)).toHaveLength(1)
      expect(threadState(now(two.id))).toBe('working')
      expect(chats.sent.map(({ text }) => text.includes('Do Two'))).toEqual([true])
      expect(deleted).toEqual(what === 'its chat' ? ['s1'] : [])
      // Words put it back in the queue, and it begins with them
      expect(await runner.sendFromPerson('ws', project.id, one.id, 'With a list.')).toBe('added')
      await runner.schedule('ws', project.id)
      await settled()
      expect(threadState(now(one.id))).toBe('working')
      expect(chats.sent.at(-1)!.text).toContain('With a list.')
    })

    it(`so does the coordinator's stop, while ${what} is made`, async () => {
      const one = add('One')
      during(() => runner.stopForCoordinator('ws', project.id, one.id, 'The other one does it.'))
      await runner.schedule('ws', project.id)
      await settled()
      expect(now(one.id).stopped).toMatchObject({ reason: 'coordinator', why: 'The other one does it.' })
      expect(chats.sent).toEqual([])
    })

    it(`Pause holds, while ${what} is made: it waits, and begins after Resume`, async () => {
      const one = add('One')
      during(() => runner.pause('ws', project.id))
      await runner.schedule('ws', project.id)
      await settled()
      expect(threadState(now(one.id))).toBe('queued')
      expect(chats.sent).toEqual([])
      await runner.resume('ws', project.id)
      await settled()
      expect(threadState(now(one.id))).toBe('working')
      expect(chats.sent).toHaveLength(1)
    })

    it(`so does Archive, while ${what} is made`, async () => {
      const one = add('One')
      during(() => {
        updateProject(root, project.slug, { archivedAt: Date.now() } as never)
        return runner.archive('ws', project.id)
      })
      await runner.schedule('ws', project.id)
      await settled()
      expect(threadState(now(one.id))).toBe('queued')
      expect(chats.sent).toEqual([])
      updateProject(root, project.slug, { archivedAt: null } as never)
      await runner.schedule('ws', project.id)
      await settled()
      expect(threadState(now(one.id))).toBe('working')
      expect(existsSync(now(one.id).worktree!)).toBe(true)
    })

    it(`who resolves it, or deletes the project, while ${what} is made has no agent that works on`, async () => {
      const one = add('One')
      during(async () => { await runner.resolveThread('ws', project.id, one.id) })
      await runner.schedule('ws', project.id)
      await settled()
      expect(threadState(now(one.id))).toBe('resolved')
      expect(chats.sent).toEqual([])
      // One that nobody would ever take away is not left behind
      expect(worktreesNow()).toBe(1)
      add('Two')
      during(() => { deleteProject(root, project.slug) })
      await runner.schedule('ws', project.id)
      await settled()
      expect(chats.sent).toEqual([])
      // nor does its folder come back with a list of threads in it
      expect(loadProject(root, project.slug)).toBeNull()
      expect(existsSync(projectThreadsPaths(root, project.slug).threads)).toBe(false)
    })

    it(`what is written to it while ${what} is made is in its first message`, async () => {
      const [one, two] = [add('One'), add('Two')]
      during(async () => {
        expect(await runner.sendFromPerson('ws', project.id, one.id, 'The prices stay as they are.')).toBe('added')
        expect(runner.messageThread('ws', project.id, one.id, 'Yes, in euros.')).toBe('added')
        updateThreads(root, project.slug, threads => { threads.find(th => th.id === one.id)!.inbox = [{ from: two.id, text: 'The list is in a.txt.', at: new Date().toISOString() }] })
      })
      await runner.schedule('ws', project.id)
      await settled()
      const { text } = chats.sent[0]!
      for (const words of ['Do One', 'The prices stay as they are.', 'Yes, in euros.', 'The list is in a.txt.']) expect(text).toContain(words)
      expect(now(one.id).inbox).toBeUndefined()
    })
  }
})

describe('while the first message of a thread is made ready', () => {
  it('what a person, the coordinator and another thread write goes after it, in their order', async () => {
    const [one, two] = [add('One'), add('Two')]
    let agentIsThere = () => {}
    ;(runner['host'].sessions as { warmAgent?: (sessionId: string) => Promise<void> }).warmAgent = sessionId => sessionId === 's1' ? new Promise(resolve => { agentIsThere = resolve }) : Promise.resolve()
    const starts = runner.schedule('ws', project.id)
    while (threadState(now(one.id)) !== 'working') await settled()
    const person = runner.sendFromPerson('ws', project.id, one.id, 'The prices stay as they are.')
    await settled()
    expect(runner.messageThread('ws', project.id, one.id, 'Yes, in euros.')).toBe('steered')
    await settled()
    expect(chats.sent).toEqual([])
    agentIsThere()
    expect(await person).toBe('steered')
    await starts
    await settled()
    const toOne = chats.sent.filter(({ sessionId }) => sessionId === 's1').map(({ text }) => text)
    expect(toOne).toHaveLength(3)
    expect(toOne[0]).toContain('Do One')
    expect(toOne.slice(1).map(text => ['The prices stay as they are.', 'Yes, in euros.'].find(words => text.includes(words)))).toEqual(['The prices stay as they are.', 'Yes, in euros.'])
    expect(threadState(now(two.id))).toBe('working')
  })
})

describe('while the setup command of a thread runs', () => {
  /** Says that it began, and ends when it may: with what the file says. */
  const SLOW = `const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const place = process.cwd()
writeFileSync(process.argv[2] + '/began-' + process.pid, '')
setInterval(() => { if (existsSync(process.argv[2] + '/go')) process.exit(Number(readFileSync(process.argv[2] + '/go', 'utf8'))); mkdirSync(place, { recursive: true }); writeFileSync(place + '/beat', String(Date.now())) }, 20)`
  const begun = () => readdirSync(dir).flatMap(name => name.startsWith('began-') ? [Number(name.slice(6))] : [])
  /** Whether it still writes into the worktree. (A process that ended can be listed for a while.) */
  const writes = async (place: string) => {
    const beat = () => existsSync(join(place, 'beat')) ? readFileSync(join(place, 'beat'), 'utf8') : ''
    const before = beat()
    await new Promise(resolve => setTimeout(resolve, 200))
    return beat() !== before
  }
  const until = async (what: () => boolean) => { for (let i = 0; i < 1_000 && !what(); i++) await settled(); expect(what()).toBe(true) }
  let config: ProjectConfig
  beforeEach(() => {
    writeFileSync(join(dir, 'slow.cjs'), SLOW)
    config = updateProject(root, project.slug, { environment: { setupCommand: `"${process.execPath}" "${join(dir, 'slow.cjs')}" "${dir}"` }, threadSettings: { threadsAtOnce: 1 } } as never)!
  })
  afterEach(() => { writeFileSync(join(dir, 'go'), '0') })

  it('Stop ends it at once, and the next thread gets its place; words bring it back, and it runs again', async () => {
    const [one, two] = [add('One'), add('Two')]
    await runner.schedule('ws', config.id)
    await until(() => begun().length === 1)
    await runner.stop('ws', config.id, one.id)
    expect(threadState(now(one.id))).toBe('stopped')
    await until(() => begun().length === 2)
    expect(await writes(now(one.id).worktree!)).toBe(false)
    expect(await writes(now(two.id).worktree!)).toBe(true)
    writeFileSync(join(dir, 'go'), '0')
    await until(() => threadState(now(two.id)) === 'working')
    expect(threadState(now(one.id))).toBe('stopped')
    expect(now(one.id).setup).toBeUndefined()
    await runner.sendFromPerson('ws', config.id, one.id, 'After all.')
    chats.end('s1')
    await until(() => threadState(now(one.id)) === 'working')
    expect(now(one.id).setup?.state).toBe('done')
    expect(begun()).toHaveLength(3)
  })

  it('Stop holds for one whose setup command failed: it reads Stopped, and no longer asks for anything', async () => {
    writeFileSync(join(dir, 'go'), '1')
    const one = add('One')
    await runner.schedule('ws', config.id)
    await until(() => threadState(now(one.id)) === 'needs_you')
    await runner.stop('ws', config.id, one.id)
    expect(threadState(now(one.id))).toBe('stopped')
  })

  it('who resolves the thread ends it too, and nothing of its worktree comes back', async () => {
    const one = add('One')
    await runner.schedule('ws', config.id)
    await until(() => begun().length === 1)
    const place = now(one.id).worktree!
    await runner.resolveThread('ws', config.id, one.id)
    expect(threadState(now(one.id))).toBe('resolved')
    expect(await writes(place)).toBe(false)
    expect(existsSync(place)).toBe(false)
  })

  it('Stop holds at once for one that comes back: its words wait, and the command goes on for the next time', async () => {
    writeFileSync(join(dir, 'go'), '0')
    const one = add('One')
    await runner.schedule('ws', config.id)
    await until(() => chats.sent.length === 1)
    chats.end('s1')
    await runner.resolveThread('ws', config.id, one.id)
    rmSync(join(dir, 'go'))
    const before = begun().length
    expect(await runner.sendFromPerson('ws', config.id, one.id, 'The prices too.')).toBe('resumed')
    await until(() => begun().length > before)
    expect(threadState(now(one.id))).toBe('working')
    await runner.stop('ws', config.id, one.id)
    await until(() => threadState(now(one.id)) === 'stopped')
    expect(now(one.id).stopped?.reason).toBe('person')
    writeFileSync(join(dir, 'go'), '0')
    await until(() => now(one.id).setup?.state === 'done')
    await settled()
    expect(chats.sent).toHaveLength(1)
    await runner.sendFromPerson('ws', config.id, one.id, 'Go on.')
    await until(() => chats.sent.length === 2)
    expect(chats.sent[1]!.text).toBe('Go on.')
    expect(chats.sent[1]!.note).toContain('The prices too.')
    expect(begun()).toHaveLength(before + 1)
  })

  it('who deletes the workstream ends it too', async () => {
    const one = add('One')
    await runner.schedule('ws', config.id)
    await until(() => begun().length === 1)
    const place = now(one.id).worktree!
    await runner.removeForDelete('ws', config.id, { unpushed: true })
    expect(await writes(place)).toBe(false)
    expect(existsSync(place)).toBe(false)
  })
})
