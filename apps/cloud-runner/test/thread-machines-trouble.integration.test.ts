/**
 * MCH-2: what goes wrong between a workspace and the machines of its threads, with the real runner on both sides: one of them stops or is
 * killed, the line between them is cut or loses what was said, there is no place, or none for this person. Nothing is lost, and nothing
 * is there or happens twice.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { THREAD_PERSON_SAID_KEPT, type ThreadRecord } from '@nexgile/shared/threads'
import { doesWhatIsWritten } from '../src/__tests__/helpers/does-what-is-written.ts'
import { REPO, ThreadMachinesWorld, threadMachinesSkip, VICTOR, EDDIE } from '../src/__tests__/helpers/thread-machines-world.ts'

if (threadMachinesSkip) console.log(`thread-machines-trouble.integration.test: skipped, ${threadMachinesSkip}`)

/** Thirty for the numbers of the task's report, some for every other run. */
const KILLS = Number(process.env.NEXGILE_TEST_KILLS ?? 4)
/** Of each of five threads; 400 for the numbers of the task's report. */
const STEPS = Number(process.env.NEXGILE_TEST_STEPS ?? 15)

function randomFrom(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Asks until there is an answer. */
async function until<T>(ask: () => T | Promise<T>, ms = 15_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; ; await Bun.sleep(200)) {
    const answer = await ask()
    if (answer) return answer
    if (Date.now() > end) throw new Error(`It did not happen in ${ms} ms: ${ask}`)
  }
}

const reported = (summary: string) => (thread: ThreadRecord) => thread.lastReport?.report.summary === summary && !thread.running

describe.skipIf(!!threadMachinesSkip)('trouble between a workspace and the machines of its threads', () => {
  let world: ThreadMachinesWorld
  const call = <T>(channel: string, ...args: unknown[]): Promise<T> => world.olivia.invoke<T>(channel, world.workspace, world.project.id, ...args)
  /** What happened once in the chat of the workstream. */
  const reportsOf = async (thread: ThreadRecord) => (await world.state()).chat.flatMap(entry => (entry.kind === 'thread_report' && entry.threadId === thread.id && entry.report.outcome === 'finished' ? [entry.report.summary] : []))
  const onlyOnce = async (thread: ThreadRecord) => {
    const messages = await world.messages(thread.sessionId!)
    expect(new Set(messages.map(m => m.id)).size).toBe(messages.length)
    const said = messages.filter(m => m.role === 'user')
    if (new Set(said.map(m => m.content)).size !== said.length) throw new Error(`a message is there twice: ${JSON.stringify(said, null, 1)}\n${world.howItIs(thread)}`)
    return messages
  }

  /** Also the one that was killed last, and still starts again: it would take a place. */
  const allSleep = async () => { for (const [id, { state }] of world.machines) if (state === 'running' || state === 'starting') await world.sleep(id) }

  beforeAll(async () => {
    world = await ThreadMachinesWorld.start({ respond: doesWhatIsWritten })
    await world.settings({ worksOn: { own: true } })
  }, 120_000)
  afterAll(async () => { await world?.stop() }, 60_000)

  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    it(`the thread goes on while its workspace is ${signal === 'SIGTERM' ? 'asleep' : 'dead'}, and the workspace shows all of it when it is back`, async () => {
      const title = `Goes on after ${signal}`
      await world.say(`Please.\nSTART ${title} :: PROPOSE ${signal} // REPORT Done without you.`)
      await world.until(title, th => !!th.running && !!th.machine?.since, 'its start')
      await world.stopHome(signal)
      await Bun.sleep(1_500)
      await world.openHome()
      const thread = await world.until(title, reported('Done without you.'), 'the report', 60_000)
      expect(world.gh.state.pullsOf(REPO).filter(p => p.title === `Add ${signal}`).length).toBe(1)
      await onlyOnce(thread)
      expect(await reportsOf(thread)).toEqual(['Done without you.'])
    }, 120_000)
  }

  it('messages that were sent while the line was cut arrive once, in their order', async () => {
    await world.say('Please.\nSTART Cut off :: RUN echo first // REPORT First.')
    const thread = await world.until('Cut off', reported('First.'), 'its first report')
    world.offline(thread.id, true)
    await world.tell(thread.id, 'RUN echo second\nREPORT Second.')
    await world.tell(thread.id, 'RUN echo third\nREPORT Third.')
    const waiting = await world.messages(thread.sessionId!)
    expect(waiting.filter(m => m.isQueued).map(m => m.content.split('\n')[0])).toEqual(['RUN echo second', 'RUN echo third'])
    await Bun.sleep(1_500)
    world.offline(thread.id, false)
    const after = await world.until('Cut off', reported('Third.'), 'the last report', 60_000)
    const messages = await onlyOnce(after)
    expect(messages.filter(m => m.role === 'user').slice(1).map(m => m.content.split('\n')[0])).toEqual(['RUN echo second', 'RUN echo third'])
    expect(messages.filter(m => m.isQueued)).toEqual([])
    expect(messages.filter(m => m.toolName?.toLowerCase() === 'bash').map(m => m.toolResult?.trim())).toEqual(['first', 'second', 'third'])
  }, 90_000)

  it('a line that loses messages, or their answers, loses nothing of the thread and does nothing twice', async () => {
    let n = 0
    // Every third one, one way and the other in turn
    world.loses = () => (++n % 3 ? undefined : n % 2 ? 'after' : 'before')
    try {
      await world.say('Please.\nSTART Bad line :: PROPOSE bad-line // REPORT It is there.')
      const thread = await world.until('Bad line', reported('It is there.'), 'the report', 90_000)
      await world.tell(thread.id, 'RUN echo again\nREPORT And again.')
      const after = await world.until('Bad line', reported('And again.'), 'the second report', 90_000)
      const messages = await onlyOnce(after)
      expect(messages.filter(m => m.toolName?.toLowerCase() === 'bash').length).toBe(4)
      expect(world.gh.state.pullsOf(REPO).filter(p => p.title === 'Add bad-line').length).toBe(1)
    } finally {
      world.loses = null
    }
    const thread = (await world.thread('Bad line'))!
    expect(await reportsOf(thread)).toEqual(['It is there.', 'And again.'])
  }, 200_000)

  it('a machine that dies in the middle of a step starts again, and the thread goes on', async () => {
    await world.say('Please.\nSTART Dies :: RUN echo before; sleep 3 // REPORT It lives.')
    const thread = await world.until('Dies', th => !!th.running && !!th.machine?.since, 'its start')
    await Bun.sleep(1_000)
    await world.kill(thread.id)
    await world.until('Dies', th => !th.running || reported('It lives.')(th), 'that its turn ended', 60_000)
    await world.tell(thread.id, 'RUN echo after\nREPORT It lives again.')
    const after = await world.until('Dies', reported('It lives again.'), 'the report', 60_000)
    const messages = await onlyOnce(after)
    expect(messages.filter(m => m.toolName?.toLowerCase() === 'bash').map(m => m.toolResult?.trim()).at(-1)).toBe('after')
  }, 120_000)

  it('a machine that sleeps wakes for a message and for an app, not for who only looks', async () => {
    await world.say('Please.\nSTART Sleeps :: RUN echo hello > hello.txt // REPORT Said hello.')
    const thread = await world.until('Sleeps', reported('Said hello.'), 'the report')
    await call('threads:getThreadChanges', thread.id)
    await world.sleep(thread.id)
    const machine = world.machines.get(thread.id)!
    // Who looks sees what the workspace has
    const changes = await call<{ files: Array<{ path: string }> }>('threads:getThreadChanges', thread.id)
    expect(changes.files.map(f => f.path)).toEqual(['hello.txt'])
    expect((await world.messages(thread.sessionId!)).length).toBeGreaterThan(2)
    await call('threads:getThreadSteps', thread.id)
    expect(machine.state).toBe('stopped')
    // A viewer reads too, writes nothing and wakes nothing
    const victor = await world.connect(VICTOR)
    try {
      expect((await world.messages(thread.sessionId!, victor)).length).toBeGreaterThan(2)
      expect((await victor.request('threads:sendToThread', world.workspace, world.project.id, thread.id, 'RUN echo no')).error?.code).toBe('FORBIDDEN_ROLE')
      expect((await victor.request('sessions:sendMessage', thread.sessionId, 'RUN echo no')).error?.code).toBe('FORBIDDEN_ROLE')
      expect((await victor.request('terminal:open', thread.sessionId, { cols: 80, rows: 24 })).error).toBeTruthy()
      expect(machine.state).toBe('stopped')
    } finally {
      await victor.close()
    }
    await world.tell(thread.id, 'RUN cat hello.txt\nREPORT Awake.')
    const awake = await world.until('Sleeps', reported('Awake.'), 'the report', 60_000)
    expect((await onlyOnce(awake)).some(m => m.toolResult === 'hello\n')).toBe(true)
    // What somebody's own roles allow is read at each call, also when their page is older than the change
    const eddie = await world.connect(EDDIE)
    try {
      world.rights.set(EDDIE, ['cowork.threads.start'])
      expect((await eddie.request('terminal:open', thread.sessionId, { cols: 80, rows: 24 })).error).toMatchObject({ code: 'FORBIDDEN_ROLE', message: expect.stringContaining('cowork.terminal') })
      world.rights.set(EDDIE, ['cowork.threads.start', 'cowork.terminal'])
      expect((await eddie.request('terminal:open', thread.sessionId, { cols: 80, rows: 24 })).error).toBeUndefined()
      await eddie.invoke('terminal:close', thread.sessionId)
    } finally {
      await eddie.close()
    }
  }, 120_000)

  it('the app that others may open is found on its machine, which only sleeps while they may, and never runs in the workspace', async () => {
    await world.olivia.invoke('projects:saveEnvironment', world.workspace, world.project.slug, { variables: [], runCommand: `exec bun -e 'Bun.serve({ port: Number(process.env.PORT), fetch: () => new Response("an app") })'` })
    await world.say('Please.\nSTART Shares :: RUN echo from the thread > page.txt // REPORT It runs.')
    const thread = await world.until('Shares', reported('It runs.'), 'the report')
    const chat = thread.sessionId!
    const { port } = await call<{ port: number }>('threads:runApp', thread.id)
    // The workspace knows it by the word of the machine
    const running = await until(async () => (await world.askPreviews<{ apps: Array<{ port: number; owner: string; chat: string | null }> }>('home', 'previews:apps', {})).apps.find(app => app.port === port))
    expect(running).toMatchObject({ owner: `thread-app-${thread.id}`, chat })
    // It is asked, which knows the apps in its sandboxes: this test has none, so nothing answers there (`thread-machines.e2e.ts` has them)
    const asked = () => world.lineCalls.filter(({ to, kind }) => to === 'machine' && kind === 'app').length
    expect(await world.askPreviews<unknown>('home', 'previews:describe', { port, sessionId: chat })).toEqual({ state: 'no_listener' })
    expect(asked()).toBe(1)

    const day = Date.now() + 86_400_000
    const app = { port, owner: `thread-app-${thread.id}`, chat }
    expect(await world.askPreviews<unknown>('home', 'previews:link', { ...app, url: 'https://quiet-otter-12.previews.example.test/', until: day, sharedUntil: day })).toEqual({ state: 'kept' })
    expect((await world.thread('Shares'))!.preview).toMatchObject({ url: 'https://quiet-otter-12.previews.example.test/' })
    // Nobody uses it any more: it sleeps, and is not over
    await call('threads:stopApp', thread.id)
    await until(() => world.rests.find(rest => rest.threadId === thread.id), 60_000)
    expect(world.rests.filter(rest => rest.threadId === thread.id)).toEqual([{ threadId: thread.id, how: 'stop' }])
    await world.until('Shares', th => !!th.machine?.asleep, 'its sleep')
    expect(await world.askPreviews<unknown>('home', 'previews:describe', { port, sessionId: chat })).toEqual({ state: 'no_listener' })
    expect(asked()).toBe(1)
    expect(await world.askPreviews<unknown>('home', 'previews:start', app)).toMatchObject({ state: 'unknown' })

    // A visitor came: the platform wakes that machine and asks it for the app
    await world.wakeMachine(thread.id)
    expect(await world.askPreviews<unknown>({ threadId: thread.id }, 'previews:start', app)).toMatchObject({ state: 'starting' })
    expect(await until(() => fetch(`http://127.0.0.1:${port}`).then(answer => answer.text(), () => undefined))).toBe('an app')
    expect((await world.thread('Shares'))!.preview?.url).toBe('https://quiet-otter-12.previews.example.test/')
    // Nobody may open it any more: now the machine is over
    await call('threads:stopApp', thread.id)
    await world.askPreviews('home', 'previews:link', { ...app, url: null, until: null, sharedUntil: null })
    await until(() => world.rests.find(rest => rest.threadId === thread.id && rest.how === 'over'), 60_000)
    expect((await world.thread('Shares'))!.preview?.url).toBeUndefined()
  }, 180_000)

  it('without a machine for it a thread works in the workspace, and nobody needs to do anything', async () => {
    world.refuses = { status: 403, reason: 'feature_disabled' }
    try {
      await world.say('Please.\nSTART At home :: PROPOSE home // REPORT Done at home.')
      const thread = await world.until('At home', reported('Done at home.'), 'the report')
      expect(thread.machine).toBeUndefined()
      expect(world.gh.state.pullsOf(REPO).map(p => p.title)).toContain('Add home')
    } finally {
      world.refuses = null
    }
  }, 60_000)

  it(`${KILLS} times one of the two is killed at a random moment: nothing is lost, nothing is done twice`, async () => {
    const seed = Number(process.env.NEXGILE_TEST_SEED ?? Date.now() % 100_000)
    const random = randomFrom(seed)
    const said: string[] = []
    // Whoever goes on after a stop looks first at what is done
    const order = (n: number) => `RUN grep -qx ${n} log.txt || echo ${n} >> log.txt; git add -A; git diff --cached --quiet || git commit -q -m ${n}\nREPORT ${n}`
    await world.say(`Please.\nSTART Killed :: ${order(0).replace('\n', ' // ')}`)
    const first = await world.until('Killed', reported('0'), 'its first report')
    const worktree = () => first.worktree!.replace(world.home.dirs.root, world.machines.get(first.id)!.dirs.root)
    for (let n = 1; n <= KILLS; n++) {
      const who = random() < 0.5 ? 'workspace' : 'machine'
      const after = Math.round(random() * 1_200)
      const where = `seed ${seed}, number ${n}: the ${who} after ${after} ms`
      await world.tell(first.id, order(n))
      said.push(String(n))
      await Bun.sleep(after)
      if (who === 'machine') await world.kill(first.id)
      else {
        await world.stopHome('SIGKILL')
        await world.openHome()
      }
      // A turn that the kill cut off is there to be gone on with: a person says so
      const end = Date.now() + 60_000
      for (;;) {
        const thread = await world.thread('Killed')
        // Its words are here before its work, which follows at once
        if (thread && reported(String(n))(thread) && world.inWorkspace('show', `${first.branch}:log.txt`).endsWith(String(n))) break
        if (thread && !thread.running && thread.stopped?.reason === 'app_closed' && !thread.machine?.asleep) {
          await call('threads:resumeThreads', [first.id])
          await world.until('Killed', th => !!th.running || !th.stopped, `that it goes on (${where})`)
        }
        if (Date.now() > end) throw new Error(`${where}: no report\n${world.howItIs(thread)}`)
        await Bun.sleep(100)
      }
      // What was reported is in the workspace, whatever becomes of the machine
      expect([where, world.inWorkspace('show', `${first.branch}:log.txt`).split('\n')]).toEqual([where, ['0', ...said]])
      expect(readFileSync(join(worktree(), 'log.txt'), 'utf8').trim().split('\n')).toEqual(['0', ...said])
    }
    const thread = (await world.thread('Killed'))!
    const messages = (await onlyOnce(thread)).filter(m => m.role === 'user').map(m => /^RUN grep -qx (\d+)/.exec(m.content)?.[1]).filter(Boolean)
    expect(messages).toEqual(said)
    expect([seed, await reportsOf(thread)]).toEqual([seed, ['0', ...said]])
    expect(thread.personSaid?.map(words => /\d+/.exec(words.text)?.[0])).toEqual(said.slice(-THREAD_PERSON_SAID_KEPT))
  }, 60_000 + KILLS * 60_000)

  it('five threads with three places: all five open their pull request, two after they waited', async () => {
    // The machines of the threads before are over or asleep
    await allSleep()
    world.max = 3
    const names = ['alpha', 'beta', 'gamma', 'delta', 'epsilon']
    await world.settings({ threadsAtOnce: 5 })
    world.holdsBack = true
    await world.say(`Please.\n${names.map(name => `START ${name} :: PROPOSE ${name} // REPORT ${name} is there.`).join('\n')}`)
    for (const name of names) await world.until(name, th => !!th.machine?.id, 'that it asked for a machine')
    world.holdsBack = false
    world.letGo()
    const asked = (await world.state()).threads.filter(th => names.includes(th.title))
    expect(asked.map(th => world.machines.get(th.id)!.state).sort()).toEqual(['copying', 'copying', 'copying', 'waiting', 'waiting'])
    for (const name of names) {
      const thread = await world.until(name, reported(`${name} is there.`), 'its report', 120_000)
      await onlyOnce(thread)
      await call('threads:resolveThread', thread.id)
    }
    expect(world.gh.state.pullsOf(REPO).map(p => p.title).filter(title => names.some(name => title === `Add ${name}`)).sort()).toEqual(names.map(name => `Add ${name}`).sort())
    // Each on a branch of its own
    expect(new Set(world.gh.state.pullsOf(REPO).map(p => p.head)).size).toBe(world.gh.state.pullsOf(REPO).length)
  }, 240_000)
  it(`five threads work at the same time with ${STEPS} steps each, and the page has each step once and within two seconds`, async () => {
    await allSleep()
    world.max = 8
    const names = ['one', 'two', 'three', 'four', 'five'].map(name => `Steps ${name}`)
    await world.say(`Please.\n${names.map(name => `START ${name} :: STEPS ${STEPS} by 3 // REPORT ${name} is done.`).join('\n')}`)
    const late: number[] = []
    for (const name of names) {
      const thread = await world.until(name, reported(`${name} is done.`), 'its report', 60_000 + STEPS * 2_000)
      const seen = world.olivia.events.filter(e => e.channel === 'session:event').flatMap(({ args, receivedAt }) => {
        const event = args?.[0] as { type?: string; sessionId?: string; result?: unknown } | undefined
        const said = event?.type === 'tool_result' && event.sessionId === thread.sessionId ? /step (\d+) at (\d+)/.exec(String(event.result)) : null
        return said ? [{ step: Number(said[1]), late: receivedAt! - Number(said[2]) }] : []
      })
      expect(seen.map(({ step }) => step).sort((a, b) => a - b)).toEqual(Array.from({ length: STEPS }, (_, i) => i))
      late.push(...seen.map(one => one.late))
    }
    late.sort((a, b) => a - b)
    const at = (share: number) => late[Math.min(late.length - 1, Math.floor(late.length * share))]
    const slow = late.filter(ms => ms > 2_000).length
    console.log(`[thread-machines] ${late.length} steps of five threads: p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, p99 ${at(0.99)} ms, most ${late.at(-1)} ms, later than 2 s: ${slow}`)
    expect(slow / late.length).toBeLessThan(0.01)
  }, 120_000 + STEPS * 10_000)
})
