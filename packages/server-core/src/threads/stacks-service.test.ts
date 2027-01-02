/**
 * PRQ-10 (#2324): the whole way of a stack through the service that runs a workstream: the coordinator's card, a person's Start, threads that stand on each other,
 * pull requests that merge from below on a real Git server, and a large branch that is taken apart.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ThreadsToolCallbacks } from '@nexgile/session-tools-core'
import { forgetThreadSessions, getThreadReportCallbacks, getThreadReviewRequest } from '@nexgile/shared/agent'
import { setPersonRights } from '@nexgile/shared/agent/person-rights'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { COORDINATOR_MODE_SLUG } from '@nexgile/shared/modes'
import { createProject, loadProject, updateProject, type ProjectConfig } from '@nexgile/shared/projects'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import { setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
import { COORDINATOR_NO_REPLY, projectThreadsPaths, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import type { PlanCard } from '@nexgile/shared/threads/cards'
import { DEFAULT_THREADS_SETTINGS, type ThreadsSettings } from '@nexgile/shared/threads/settings'
import { ONE_REPOSITORY } from '@nexgile/shared/threads/stacks'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import type { ThreadGitHost } from './git-host'
import { ThreadsService } from './service'
import { StackWorld } from './stacks.test-support'
import { ThreadWorktrees } from './worktrees'

setDefaultTimeout(60_000)

const REMOTE = 'https://github.com/acme/shop.git'
type Input = Parameters<NonNullable<ThreadsToolCallbacks['stackThreads']>>[0]

class FakeSessions {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly sent: Array<{ sessionId: string; text: string }> = []
  script: (tools: ThreadsToolCallbacks) => Promise<string> = async () => COORDINATOR_NO_REPLY
  service!: ThreadsService
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly turns = new Map<string, () => void>()

  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const id = `${options?.modeSlug === COORDINATOR_MODE_SLUG ? 'coord-' : 's'}${this.created.length + 1}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    getSession: async (id: string) => ({ id, isProcessing: false }) as never,
    sendMessage: async (sessionId: string, text: string) => {
      this.sent.push({ sessionId, text })
      if (!sessionId.startsWith('coord-')) return new Promise<void>(resolve => { this.turns.set(sessionId, resolve) })
      const [reason, finalText] = await this.script(this.service.coordinator.toolCallbacksFor(sessionId)!).then((said): [SessionCompletionEvent['reason'], string] => ['complete', said], (error): [SessionCompletionEvent['reason'], string] => ['error', String(error)])
      for (const listener of [...this.complete]) listener({ sessionId, workspaceId: 'ws', reason, finalText })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async (sessionId: string) => { this.end(sessionId, 'interrupted') },
    isWaitingForPerson: () => false,
    getSessionSnapshot: (sessionId: string) => ({ id: sessionId, tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 } }) as never,
    setSessionThinkingLevel: () => {},
  }

  end(sessionId: string, reason: SessionCompletionEvent['reason'] = 'complete') {
    for (const listener of [...this.complete]) listener({ sessionId, workspaceId: 'ws', reason, finalText: 'Reported.' })
    this.turns.get(sessionId)?.()
  }
}

/** The code host of `StackWorld` with all that the service asks of one. */
function codeHost(world: StackWorld): ThreadGitHost {
  const states = { open: 'OPEN', merged: 'MERGED', closed: 'CLOSED' } as const
  const request = (number: number) => world.requests.find(one => one.number === number)!
  return {
    ...world.github,
    prForBranch: async (_cwd: string, branch: string) => {
      const found = world.requests.findLast(one => one.head === branch)
      return found && { number: found.number, url: `https://github.com/acme/shop/pull/${found.number}`, repo: 'acme/shop', title: 'x', state: found.state, checks: 'passing', review: 'approved', mergeable: 'mergeable', into: found.into, at: new Date().toISOString() } satisfies ThreadPr
    },
    branchOnRemote: async (_cwd: string, branch: string) => !!world.onServer(branch),
    prView: async (_cwd: string, { number }: { number: number }) => {
      const one = request(number)
      return {
        number, title: 'x', url: `https://github.com/acme/shop/pull/${number}`, state: states[one.state], isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED',
        statusCheckRollup: !checked || checked.has(world.onServer(one.head)!) ? [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] : [], comments: [], reviews: [], headRefOid: world.onServer(one.head) ?? '0'.repeat(40), baseRefName: one.into,
      }
    },
    prInlineComments: async () => [],
    viewerLogin: async () => 'ann',
    mayWrite: async () => { if (mayNotWrite) throw new Error(mayNotWrite) },
    mergeMethod: async () => method,
    prMerge: async (_cwd: string, { number }: { number: number }, { head }: { head: string }) => {
      const one = request(number)
      if (one.state !== 'open' || world.onServer(one.head) !== head) throw new Error('Head branch was modified. Review and try the merge again.')
      world.calls.push(`merge ${number}`)
      world.merge(world.threads.find(th => th.branch === one.head)!.id, method)
    },
  } as unknown as ThreadGitHost
}

let world: StackWorld
let root: string
let sessions: FakeSessions
let settings: ThreadsSettings
let service: ThreadsService
let project: ProjectConfig
let isOn: boolean
/** Why a person may not write to the repository, as its host says it. */
let mayNotWrite: string | undefined
/** The commits whose checks ran; undefined: those of every commit did at once. */
let checked: Set<string> | undefined
/** How the repository merges. */
let method: 'merge' | 'squash' | 'rebase'

beforeEach(() => {
  world = new StackWorld()
  root = join(world.dir, 'workspace')
  world.sh(world.repo, 'config', `url.${world.origin}.insteadOf`, REMOTE)
  world.sh(world.repo, 'remote', 'set-url', 'origin', REMOTE)
  world.sh(world.repo, 'remote', 'set-head', 'origin', 'main')
  for (const [key, value] of [['commit.gpgsign', 'false'], ['core.autocrlf', 'false'], ['push.negotiate', 'false']]) world.sh(world.repo, 'config', key!, value!)
  sessions = new FakeSessions()
  settings = { ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 5 }
  isOn = true
  method = 'squash'
  checked = undefined
  service = new ThreadsService({
    resolveWorkspaceRoot: () => root,
    workspaceRoots: () => [root],
    sessions: sessions.api as never,
    settings: () => settings,
    onChanged: () => {},
    github: codeHost(world),
    worktrees: new ThreadWorktrees({ base: join(world.dir, 'worktrees'), hooksBase: join(world.dir, 'hooks') }),
    prWatchTimers: { setInterval: () => 1, clearInterval: () => {} } as never,
    idleSweepMs: 0,
    stacks: { isOn: () => isOn },
  })
  sessions.service = service
  addTrustedFolder(world.repo)
  project = newProject('start')
  // the world reads the threads from where the service keeps them
  Object.defineProperty(world, 'threads', { get: () => threads() })
})
afterEach(async () => {
  await service.runner.settled()
  mayNotWrite = undefined
  setRulesOfSessions(null)
  setPersonRights(null)
  forgetThreadSessions()
  removeTrustedFolder(world.repo)
  world.dispose()
})

function newProject(startPolicy: 'start' | 'propose', name = 'Shop') {
  const made = createProject(root, { name, workingDirectory: world.repo })
  // pushes of a thread ask nobody here, so the app may bring branches up to date by itself
  return updateProject(root, made.slug, { threadSettings: { startPolicy, autoResolve: false, approvals: { ...({} as object), pushOwnBranch: true } } as never })
}
const threads = (): ThreadRecord[] => (project ? readThreadsIndex(root, project.slug).threads : [])
const thread = (title: string): ThreadRecord => threads().find(th => th.title === title)!
const chat = () => readProjectChat(root, project.slug)
const cards = () => chat().filter((entry): entry is PlanCard => entry.kind === 'plan_card')
const news = () => chat().flatMap(entry => (entry.kind === 'event' && entry.event === 'stack' ? [entry.detail!] : []))
async function until(condition: () => boolean, what = 'it') {
  for (let i = 0; i < 1500; i++) {
    if (condition()) return
    await Bun.sleep(10)
  }
  throw new Error(`waited too long for ${what}`)
}

/** The coordinator calls `stack_threads` in its turn; the answer, or why it was refused. */
async function ask(...inputs: Input[]): Promise<string[]> {
  const said: string[] = []
  sessions.script = async tools => {
    for (const input of inputs) said.push(await tools.stackThreads!(input).then(answer => answer.message, (error: Error) => `REFUSED ${error.message}`))
    return COORDINATOR_NO_REPLY
  }
  service.coordinator.postMessage('ws', project.id, 'Please do this')
  await service.coordinator.idle('ws', project.id)
  sessions.script = async () => COORDINATOR_NO_REPLY
  return said
}
const start = (card: PlanCard, parts = card.threads) => service.coordinator.press('ws', project.id, card.id, { action: 'start_plan', threads: parts }, ['person:ann'])
const three = [
  { key: 'table', title: 'Table', task: 'Add the table.' },
  { key: 'route', title: 'Route', task: 'Add the route.', done_when: ['The route answers'] },
  { key: 'page', title: 'Page', task: 'Add the page.' },
]

/** The thread does its part: commits, pushes, opens its pull request into the branch below, and reports. */
async function works(title: string, files: Record<string, string>) {
  await until(() => !!thread(title)?.worktree && !!thread(title).sessionId && sessions.sent.some(one => one.sessionId === thread(title).sessionId), `${title} to start`)
  const th = thread(title)
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(th.worktree!, file)), { recursive: true })
    writeFileSync(join(th.worktree!, file), text)
  }
  world.sh(th.worktree!, 'add', '-A')
  if (Object.keys(files).length) world.sh(th.worktree!, '-c', 'user.name=Ann', '-c', 'user.email=ann@example.test', 'commit', '-qm', `${title}: work`)
  world.sh(th.worktree!, 'push', '-q', 'origin', `HEAD:refs/heads/${th.branch}`)
  if (!world.requests.some(one => one.head === th.branch)) {
    const below = threads().find(one => one.id === th.stack?.on)
    world.requests.push({ number: 220 + world.requests.length, head: th.branch!, into: below?.branch ?? 'main', state: 'open', body: `${title} does this.\n` })
  }
  await getThreadReportCallbacks(th.sessionId!)!.report({ outcome: 'finished', summary: 'Done.', did: `Did ${title}.`, pr_url: `https://github.com/acme/shop/pull/${world.requests.find(one => one.head === th.branch)!.number}` } as never)
  sessions.end(th.sessionId!)
  await until(() => !!thread(title).pr && !!thread(title).lastReport, `the pull request of ${title}`)
  await service.runner.settled()
}
/** The app reads every pull request, and does what follows. */
async function looks(times = 1) {
  for (let i = 0; i < times; i++) {
    for (const { id } of threads()) await service.prWatcher.poll('ws', project.id, id)
    await service.runner.settled()
  }
}

describe('PRQ-10: a stack from the card to the last merge', () => {
  it('each part stands on the one before; a change below goes up; one press merges from below', async () => {
    const [posted] = await ask({ operation: 'post', summary: 'Returns', parts: three })
    expect(posted).toContain('of a stack of 3 posted')
    const [card] = cards()
    expect(card).toMatchObject({ summary: 'Returns', stack: {}, threads: [{ key: 'table' }, { key: 'route', waitsFor: ['table'] }, { key: 'page', waitsFor: ['route'] }] })
    expect(threads()).toEqual([])

    expect((await start(card!)).map(one => one.title)).toEqual(['Table', 'Route', 'Page'])
    await expect(start(card!)).rejects.toThrow('started or dismissed already')
    await works('Table', { 'db/table.sql': 'create table returns;\n' })
    // the second part has the first one's work, and knows its place
    await works('Route', { 'api/route.ts': 'route\n' })
    const brief = sessions.sent.find(one => one.sessionId === thread('Route').sessionId)!.text
    expect(brief).toContain('part 2 of 3')
    expect(brief).toContain(thread('Table').branch!)
    expect(thread('Route')).toMatchObject({ stack: { on: thread('Table').id, holds: world.onServer(thread('Table').branch!) }, base: `origin/${thread('Table').branch}` })
    await works('Page', { 'web/page.tsx': 'page\n' })

    await looks()
    expect(world.of(thread('Route').id).body).toContain('Part 2 of 3: [#220](https://github.com/acme/shop/pull/220) → **#221** → [#222](https://github.com/acme/shop/pull/222)')
    expect(world.shows(thread('Page').id)).toBe('+++ b/web/page.tsx\n+page')

    // after a review: the lowest changes, and both above have it
    world.byHand(thread('Table').branch!, { 'db/table.sql': 'create table returns (id int);\n' })
    await looks()
    expect(world.file(thread('Page').branch!, 'db/table.sql')).toBe('create table returns (id int);')
    expect(news()).toEqual(['#220 changed, and #221, #222 were brought up to date with it.'])

    // nothing merges before what is below it, whoever asks
    await expect(service.runner.prAction('ws', project.id, thread('Page').id, 'merge_it')).rejects.toThrow('It stands on "Route", which is not merged yet')

    // pressed by three people at the same moment, and once more: the chat says it once
    await Promise.all(['ann', 'bob', 'cem'].map(who => service.stackAction('ws', project.id, thread('Page').id, 'merge', who)))
    await service.stackAction('ws', project.id, thread('Page').id, 'merge', 'bob')
    await looks(4)
    expect(world.calls.filter(call => call.startsWith('merge'))).toEqual(['merge 220', 'merge 221', 'merge 222'])
    expect(world.requests.map(one => one.into)).toEqual(['main', 'main', 'main'])
    expect(world.sh(world.origin, 'log', '--format=%s', 'main').split('\n').slice(0, 3).map(line => line.replace(/^Part \S+ /, ''))).toEqual(['(#222)', '(#221)', '(#220)'])
    expect([world.file('main', 'db/table.sql'), world.file('main', 'api/route.ts'), world.file('main', 'web/page.tsx')]).toEqual(['create table returns (id int);', 'route', 'page'])
    expect(news().slice(1)).toEqual([
      'A person asked for the stack to be merged from below: 3 pull requests, each when it is ready.',
      '#220 was merged with a squash. #221 was moved onto `main`. Its difference shows only its own change.',
      '#221 was merged with a squash. #222 was moved onto `main`. Its difference shows only its own change.',
    ])
  })

  // a merge commit leaves nothing of a part that is not read as merged yet: it is not one of which nothing is left, and the next one still waits for it
  for (const how of ['merge', 'rebase'] as const) {
    it(`merged from below with a ${how}: no part is merged into the branch of another`, async () => {
      method = how
      await ask({ operation: 'post', parts: three })
      await start(cards()[0]!)
      await works('Table', { 'db/table.sql': 'table\n' })
      await works('Route', { 'api/route.ts': 'route\n' })
      await works('Page', { 'web/page.tsx': 'page\n' })
      await looks()
      const into: string[] = []
      const merge = world.merge.bind(world)
      world.merge = (id, by, options) => {
        into.push(world.of(id).into)
        expect(world.shows(id).split('\n').filter(line => line.startsWith('+++'))).toHaveLength(1)
        merge(id, by, options)
      }
      await service.stackAction('ws', project.id, thread('Page').id, 'merge', 'ann')
      await until(() => world.requests.every(one => one.state === 'merged'), 'all three to be merged')
      await service.runner.settled()
      await looks(2)
      expect(into).toEqual(['main', 'main', 'main'])
      expect(news().filter(line => line.includes('Nothing is left'))).toEqual([])
      expect([world.file('main', 'db/table.sql'), world.file('main', 'api/route.ts'), world.file('main', 'web/page.tsx')]).toEqual(['table', 'route', 'page'])
    })
  }

  it('a commit that the app made is not merged before its checks have begun, also where those of the one before were not read', async () => {
    await ask({ operation: 'post', parts: three })
    await start(cards()[0]!)
    await works('Table', { 'db/table.sql': 'table\n' })
    await works('Route', { 'api/route.ts': 'route\n' })
    await works('Page', { 'web/page.tsx': 'page\n' })
    await looks()
    const ran = (title: string) => checked!.add(world.onServer(thread(title).branch!)!)
    const merged = () => world.calls.filter(call => call.startsWith('merge'))
    checked = new Set()
    for (const title of ['Table', 'Route', 'Page']) ran(title)
    world.byHand(thread('Table').branch!, { 'db/table.sql': 'table (id int)\n' })
    await looks(2)
    ran('Table')
    await service.stackAction('ws', project.id, thread('Page').id, 'merge', 'ann')
    await until(() => world.requests[1]!.into === 'main', 'the second to go into main')
    await looks(3)
    expect(merged()).toEqual(['merge 220'])
    expect(thread('Route').pr!.checks).toBe('none')
    ran('Route')
    await looks(2)
    expect(merged()).toEqual(['merge 220', 'merge 221'])
    // a repository whose checks leave this change out: after ten minutes there are none to wait for
    await until(() => world.requests[2]!.into === 'main', 'the third to go into main')
    updateThreads(root, project.slug, all => { all.find(th => th.title === 'Page')!.stack!.pushed!.at = new Date(Date.now() - 601_000).toISOString() })
    await looks(2)
    expect(merged()).toEqual(['merge 220', 'merge 221', 'merge 222'])
  })

  it('a person changes the card before it starts: another order, other words, one part less', async () => {
    await ask({ operation: 'post', summary: 'Returns', parts: three })
    const [card] = cards()
    const [table, route, page] = card!.threads as [typeof card.threads[0], typeof card.threads[0], typeof card.threads[0]]
    service.coordinator.cardAction('ws', project.id, card!.id, { action: 'edit_plan', threads: [{ ...page, title: 'The page first' }, { ...table, waitsFor: [] }] }, ['person:ann'])
    expect(() => service.coordinator.cardAction('ws', project.id, card!.id, { action: 'edit_plan', threads: [route] }, ['person:ann'])).toThrow('at least two parts')
    // the person says go in words
    const [said] = await (async () => {
      const go = service.coordinator.postMessage('ws', project.id, 'go')
      await service.coordinator.idle('ws', project.id)
      return ask({ operation: 'start', card_id: card!.id, message_id: go.id })
    })()
    expect(said).toContain('The stack started, from below: "The page first"')
    expect(threads().map(th => [th.title, th.stack, th.waitsFor.length])).toEqual([['The page first', {}, 0], ['Table', { on: thread('The page first').id }, 1]])
  })

  it('the lowest is closed without a merge: nothing above merges until a person says how it goes on', async () => {
    await ask({ operation: 'post', parts: three.slice(0, 2) })
    await start(cards()[0]!)
    await works('Table', { 'table.sql': 't\n' })
    await works('Route', { 'route.ts': 'r\n' })
    world.of(thread('Table').id).state = 'closed'
    await looks(2)
    expect(news()).toEqual(['#220 was closed without being merged, and #221 stands on it. A person decides: take its change along, or go on without it.'])
    await service.stackAction('ws', project.id, thread('Route').id, 'go_without', 'ann')
    await looks(2)
    expect(world.of(thread('Route').id).into).toBe('main')
    expect(world.shows(thread('Route').id)).toBe('+++ b/route.ts\n+r')
    // and what is left is merged from below, past the closed one
    await service.stackAction('ws', project.id, thread('Route').id, 'merge', 'ann')
    await looks(2)
    expect([world.of(thread('Table').id).state, world.of(thread('Route').id).state]).toEqual(['closed', 'merged'])
  })

  for (const [action, files] of [['take_along', '+++ b/route.ts\n+r\n+++ b/table.sql\n+t'], ['go_without', '+++ b/route.ts\n+r']] as const) {
    it(`a part that had not begun when the one below was closed waits for a person, and then begins: ${action}`, async () => {
      await ask({ operation: 'post', parts: three.slice(0, 2) })
      await start(cards()[0]!)
      // another thread works, so there is no place for the next one yet
      sessions.script = async tools => { await tools.startThread({ title: 'Other', task: 'Something long.' }); return COORDINATOR_NO_REPLY }
      service.coordinator.postMessage('ws', project.id, 'Something else')
      await service.coordinator.idle('ws', project.id)
      await until(() => !!thread('Other').sessionId && !!thread('Table').sessionId, 'both to start')
      settings = { ...settings, maxAtOnce: 1 }
      await works('Table', { 'table.sql': 't\n' })
      world.of(thread('Table').id).state = 'closed'
      await looks()
      settings = { ...settings, maxAtOnce: 5 }
      await service.runner.schedule('ws', project.id)
      await service.runner.settled()
      expect(thread('Route').worktree).toBeUndefined()
      await service.stackAction('ws', project.id, thread('Route').id, action, 'ann')
      await until(() => !!thread('Route').worktree, 'Route to start')
      await works('Route', { 'route.ts': 'r\n' })
      world.of(thread('Route').id).into = 'main'
      expect(world.shows(thread('Route').id)).toBe(files)
    })
  }

  it('a stack goes on from a thread that is there already, also where the person starts each thread', async () => {
    const ids: string[] = []
    sessions.script = async tools => { ids.push((await tools.startThread({ title: 'Table', task: 'Add it.' })).threadId); return COORDINATOR_NO_REPLY }
    service.coordinator.postMessage('ws', project.id, 'The table')
    await service.coordinator.idle('ws', project.id)
    await works('Table', { 'table.sql': 't\n' })
    const said = await ask(
      { operation: 'add', on: ids[0]!, title: 'Route', task: 'Add the route.' },
      { operation: 'add', on: 'thr_nobody', title: 'Route', task: 'Add the route.' },
      { operation: 'post', on: ids[0]!, parts: [three[2]!] },
    )
    expect(said[0]).toContain('It stands on "Table".')
    expect(said[1]).toContain('REFUSED Not a thread of this project')
    await start(cards()[0]!)
    // two stacks on the same thread
    await works('Route', { 'route.ts': 'r\n' })
    await works('Page', { 'page.tsx': 'p\n' })
    await looks()
    expect(world.of(thread('Table').id).body.match(/Part 1 of 2/g)).toHaveLength(2)
    expect([thread('Route'), thread('Page')].map(th => th.stack?.on)).toEqual([ids[0], ids[0]])
    // said at once, before there is a card that could not start
    const held = cards().length
    expect((await ask({ operation: 'post', on: ids[0]!, repositories: ['api', 'web'], parts: [three[2]!] }))[0]).toContain(ONE_REPOSITORY)
    expect(cards()).toHaveLength(held)
    updateProject(root, project.slug, { threadSettings: { startPolicy: 'propose' } as never })
    expect((await ask({ operation: 'add', on: ids[0]!, title: 'More', task: 'More.' }))[0]).toContain('post the part with stack_threads')
  })

  for (const [what, input, words] of [
    ['over two repositories', { operation: 'post', parts: three, repositories: ['api', 'web'] }, ONE_REPOSITORY],
    ['of one part', { operation: 'post', parts: three.slice(0, 1) }, 'at least two parts'],
    ['with files and no branch', { operation: 'post', parts: [{ ...three[0]!, files: ['a'] }, three[1]!] }, 'name that branch'],
    ['of a branch that is not there', { operation: 'look', branch: 'elsewhere' }, 'There is no branch `elsewhere` in this repository'],
    ['of something that is no branch', { operation: 'look', branch: '--upload-pack=x' }, 'is not the name of a branch'],
    ['of every branch at once', { operation: 'look', branch: '*' }, 'is not the name of a branch'],
    ['that nobody started', { operation: 'start', card_id: 'msg_none', message_id: 'x' }, 'There is no card'],
  ] as const) {
    it(`a stack ${what} is refused with a sentence`, async () => {
      expect((await ask(input as unknown as Input))[0]).toStartWith('REFUSED')
      expect((await ask(input as unknown as Input))[0]).toContain(words)
      expect(threads()).toEqual([])
      expect(cards()).toEqual([])
    })
  }

  it('the coordinator cannot start a card by itself: the go is a person’s own message after it', async () => {
    await ask({ operation: 'post', parts: three })
    const before = chat().find(entry => entry.kind === 'user_message')!.id
    expect((await ask({ operation: 'start', card_id: cards()[0]!.id, message_id: before }))[0]).toContain("REFUSED message_id must be the person's own message written after card")
    expect(threads()).toEqual([])
  })

  it('fewer places than parts today: nothing starts, and the card stays', async () => {
    await ask({ operation: 'post', parts: three })
    settings = { ...settings, dailyCap: 2 }
    await expect(start(cards()[0]!)).rejects.toThrow('The stack has 3 parts, and only 2 more can start today (daily cap 2). Nothing was started.')
    expect(threads()).toEqual([])
    settings = { ...settings, dailyCap: 50 }
    expect(await start(cards()[0]!)).toHaveLength(3)
  })

  it("auto mode's reviewer hears that a person started it: on the card, in words, and not when the yes came from outside the app", async () => {
    const heard = async () => {
      await until(() => !!thread('Table')?.sessionId && !!getThreadReviewRequest(thread('Table').sessionId!), 'Table to start')
      return getThreadReviewRequest(thread('Table').sessionId!)!.started
    }
    const next = (name: string) => { project = newProject('start', name) }
    await ask({ operation: 'post', parts: three.slice(0, 2) })
    await start(cards()[0]!)
    expect(await heard()).toBe(true)
    await service.runner.settled()

    next('By word')
    await ask({ operation: 'post', parts: three.slice(0, 2) })
    sessions.script = async tools => {
      await tools.stackThreads!({ operation: 'start', card_id: cards()[0]!.id, message_id: chat().findLast(entry => entry.kind === 'user_message')!.id })
      return COORDINATOR_NO_REPLY
    }
    service.coordinator.postMessage('ws', project.id, 'Yes, start it')
    await service.coordinator.idle('ws', project.id)
    expect(await heard()).toBe('Yes, start it')
    await service.runner.settled()

    next('From outside')
    await ask({ operation: 'post', parts: three.slice(0, 2) })
    await service.coordinator.press('ws', project.id, cards()[0]!.id, { action: 'start_plan' }, ['person:ann', 'door:chat'])
    expect(await heard()).toBeUndefined()
  })

  it('two people press Start at the same moment: it starts once', async () => {
    await ask({ operation: 'post', parts: three })
    const done = await Promise.allSettled([start(cards()[0]!), start(cards()[0]!)])
    expect(done.map(one => one.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(threads()).toHaveLength(3)
  })

  const held = (rules: Record<string, unknown>) => setRulesOfSessions(() => null, () => ({ rules, saidBy: {} }) as never)
  const ASKED = 'Bring your branch up to date'
  for (const [who, limit, said] of [
    ['a workstream that asks about pushes', () => { updateProject(root, project.slug, { threadSettings: { startPolicy: 'start', autoResolve: false, approvals: { autoMode: false, pushOwnBranch: false } } as never }) }, ASKED],
    ['a rule that asks about pushes', () => { held({ approvals: ['push'] }) }, ASKED],
    ['a person who may start no threads any more', () => { setPersonRights({ behind: () => [], refusal: (_people: unknown, act: string) => (act === 'threads' ? 'Ann may not start threads.' : undefined), known: () => true } as never) }, 'Ann may not start threads.'],
    ['a person who may not write to the repository', () => { mayNotWrite = 'Ann may not write to acme/shop.' }, 'Ann may not write to acme/shop.'],
  ] as const) {
    it(`the app pushes nothing past ${who}`, async () => {
      await ask({ operation: 'post', parts: three.slice(0, 2) })
      await start(cards()[0]!)
      await works('Table', { 'table.sql': 't\n' })
      await works('Route', { 'route.ts': 'r\n' })
      const before = world.onServer(thread('Route').branch!)
      limit()
      world.byHand(thread('Table').branch!, { 'table.sql': 'new\n' })
      await looks(2)
      expect(world.onServer(thread('Route').branch!)).toBe(before)
      const told = sessions.sent.filter(one => one.sessionId === thread('Route').sessionId).map(one => one.text).join('\n')
      if (said === ASKED) expect(told).toContain(said)
      else expect(thread('Route').stack!.problem).toBe(said)
    })
  }

  it('a rule that lets nothing merge by itself: the whole press is refused, and no part is left waiting for its merge', async () => {
    await ask({ operation: 'post', parts: three.slice(0, 2) })
    await start(cards()[0]!)
    await works('Table', { 'table.sql': 't\n' })
    await works('Route', { 'route.ts': 'r\n' })
    // only the upper part's work is held, so that the lower one could be switched on before the refusal
    setRulesOfSessions(() => null, from => (from.includes('task:held') ? { rules: { mergeWhenReady: false }, saidBy: {} } as never : null))
    updateThreads(root, project.slug, all => { all.find(one => one.title === 'Route')!.from = ['task:held'] })
    await expect(service.stackAction('ws', project.id, thread('Route').id, 'merge', 'ann')).rejects.toThrow('do not let this pull request merge by itself')
    await service.runner.settled()
    expect(threads().map(th => th.pr!.mergeWhenReady ?? false)).toEqual([false, false])
    expect(world.calls.filter(call => call.startsWith('merge'))).toEqual([])
  })

  it('switched off: no tool, no start of a card that is still there, and the parts that are there are ordinary threads that wait for the one below', async () => {
    await ask({ operation: 'post', parts: three.slice(0, 2) })
    await start(cards()[0]!)
    await works('Table', { 'table.sql': 't\n' })
    await works('Route', { 'route.ts': 'r\n' })
    await ask({ operation: 'post', parts: three })
    await service.runner.settled()
    world.calls.length = 0
    isOn = false
    expect((await ask({ operation: 'post', parts: three }))[0]).toContain('switched off')
    await expect(start(cards()[1]!)).rejects.toThrow('switched off')
    await expect(service.stackAction('ws', project.id, thread('Route').id, 'merge', 'ann')).rejects.toThrow('switched off')
    world.byHand(thread('Table').branch!, { 'table.sql': 'new\n' })
    await service.prWatcher.setMergeWhenReady('ws', project.id, thread('Route').id, true, 'ann')
    await looks(2)
    expect(world.calls).toEqual([])
    expect(world.file(thread('Route').branch!, 'table.sql')).toBe('t')
  })
})

describe('PRQ-10: a large branch is taken apart from the card', () => {
  const big = () => {
    world.byHand('main', Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`src/old${i}.ts`, Array.from({ length: 30 }, (_, n) => `line ${n + 1}`).join('\n') + '\n'])), 'old files')
    world.sh(world.person, 'switch', '-q', '-C', 'big', 'HEAD')
    const files: Record<string, string> = {}
    for (const [folder, count] of [['db', 9], ['api', 12], ['web', 11], ['docs', 4]] as const) for (let i = 0; i < count; i++) files[`${folder}/f${i}.ts`] = `${folder} ${i}\n`.repeat(i + 1)
    for (let i = 0; i < 4; i++) files[`src/old${i}.ts`] = Array.from({ length: 30 }, (_, n) => (n === 3 || n === 20 ? `new ${n + 1}` : `line ${n + 1}`)).join('\n') + '\n'
    const commit = world.commit(world.person, 'everything at once', files)
    world.sh(world.person, 'push', '-q', 'origin', 'HEAD:refs/heads/big')
    return commit
  }

  it('40 files into four: the sum is the branch, each pull request shows its own part, and the branch stays as it is', async () => {
    const tip = big()
    const [list, changes] = await ask({ operation: 'look', branch: 'big' }, { operation: 'look', branch: 'origin/big', files: ['src/old0.ts'] })
    expect(list).toContain('goes into `main`: 40 files')
    expect(list).toContain('src/old0.ts +2 −2 (2 changes)')
    expect(changes).toContain('change 2: @@ -21 +21 @@')
    const parts = [
      { key: 'db', title: 'Tables', task: 'The tables.', files: ['db/', 'src/old0.ts#1'] },
      { key: 'api', title: 'Routes', task: 'The routes.', files: ['api/', 'src/old0.ts#2', 'src/old1.ts'] },
      { key: 'web', title: 'Pages', task: 'The pages.', files: ['web/'] },
      { key: 'docs', title: 'Guide', task: 'The guide.' },
    ]
    const [refused, posted] = await ask({ operation: 'post', branch: 'big', parts: [{ ...parts[0]!, files: ['nowhere/'] }, ...parts.slice(1)] }, { operation: 'post', summary: 'Apart', branch: 'big', parts })
    expect(refused).toContain('REFUSED The branch changes nothing in `nowhere/`')
    expect(posted).toContain('Git says that the parts together are `big`')
    const [card] = cards()
    expect(card!.stack!.source).toMatchObject({ branch: 'big', base: 'main', commit: tip, files: 40 })
    expect(card!.threads.map(part => part.files!.length)).toEqual([10, 14, 11, 6])
    await start(card!)
    for (const title of ['Tables', 'Routes', 'Pages', 'Guide']) await works(title, {})
    await looks()
    expect(world.sh(world.origin, 'rev-parse', `${thread('Guide').branch}^{tree}`)).toBe(world.sh(world.origin, 'rev-parse', `${tip}^{tree}`))
    expect(world.onServer('big')).toBe(tip)
    expect(world.shows(thread('Tables').id).match(/^\+\+\+ b\/(\w+)/gm)!.every(line => /db|src/.test(line))).toBe(true)
    expect(world.shows(thread('Tables').id)).toContain('+++ b/src/old0.ts\n-line 4\n+new 4')
    expect(world.sh(world.origin, 'log', '-1', '--format=%an', thread('Routes').branch!)).toBe('Ann')
    const brief = sessions.sent.find(one => one.sessionId === thread('Routes').sessionId)!.text
    expect(brief).toContain('it was taken out of a large branch')
  })

  it('the branch got another commit after the card: it is not started, so that nothing is left out', async () => {
    big()
    await ask({ operation: 'post', branch: 'big', parts: [{ key: 'a', title: 'A', task: 'a', files: ['db/'] }, { key: 'b', title: 'B', task: 'b' }] })
    world.byHand('big', { 'late.ts': 'late\n' })
    await expect(start(cards()[0]!)).rejects.toThrow('has other commits than when this card was made')
    expect(threads()).toEqual([])
  })

  it('the branch was deleted after the card: its commits are still there, and the stack starts', async () => {
    const tip = big()
    await ask({ operation: 'post', branch: 'big', parts: [{ key: 'a', title: 'A', task: 'a', files: ['db/'] }, { key: 'b', title: 'B', task: 'b' }] })
    world.deleteBranch('big')
    await start(cards()[0]!)
    await works('A', {})
    await works('B', {})
    expect(world.sh(world.origin, 'rev-parse', `${thread('B').branch}^{tree}`)).toBe(world.sh(world.repo, 'rev-parse', `${tip}^{tree}`))
  })
})

it('a workstream with a thousand threads in stacks is gone through in a moment, and nothing is written when nothing changed', async () => {
  const at = new Date().toISOString()
  updateThreads(root, project.slug, () => Array.from({ length: 1_000 }, (_, n): ThreadRecord => ({
    id: `thr_${n}`, title: `Part ${n}`, task: 'x', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], createdAt: at, folder: '/gone', branch: `nexgile/part-${n}`, base: 'origin/main',
    stack: n % 4 ? { on: `thr_${n - 1}` } : {},
    pr: { number: n + 1, url: `https://github.com/acme/shop/pull/${n + 1}`, repo: 'acme/shop', title: 'x', state: n < 900 ? 'merged' : 'open', checks: 'passing', review: 'none', at },
  })))
  const file = projectThreadsPaths(root, project.slug).threads
  const before = statSync(file).ino
  const began = performance.now()
  await service.runner.keepStacks('ws', loadProject(root, project.slug)!)
  // each part read and checked the whole record three times, which took 17 seconds here and minutes in a small container
  expect(performance.now() - began).toBeLessThan(5_000)
  expect(statSync(file).ino).toBe(before)
})
