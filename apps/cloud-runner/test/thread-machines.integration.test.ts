/**
 * MCH-2: threads on machines of their own, with the real runner for the workspace and one for each machine. Every story that a person goes
 * through runs for both kinds of place, so nothing works for a thread in the workspace that does not work for one elsewhere. What is only
 * there with own machines (a machine that sleeps, stops or cannot be reached) is in `thread-machines-trouble.integration.test.ts`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ThreadRecord } from '@nexgile/shared/threads'
import { storySteps } from '../src/__tests__/helpers/story.ts'
import { doesWhatIsWritten } from '../src/__tests__/helpers/does-what-is-written.ts'
import { OLIVIA, REPO, ThreadMachinesWorld, threadMachinesSkip } from '../src/__tests__/helpers/thread-machines-world.ts'

if (threadMachinesSkip) console.log(`thread-machines.integration.test: skipped, ${threadMachinesSkip}`)

const reported = (summary: string) => (thread: ThreadRecord) => thread.lastReport?.report.summary === summary && !thread.running
type Event = { type: string; sessionId?: string; requestId?: string; request?: { requestId: string; question?: string } }

/** How often the normal way asked the model, for each kind of place. */
const calls = new Map<boolean, number>()

for (const own of [true, false]) {
  describe.skipIf(!!threadMachinesSkip)(own ? 'a thread on a machine of its own' : 'a thread on the machine of its workspace', () => {
    let world: ThreadMachinesWorld
    let one: ThreadRecord
    const storyIt = storySteps()
    const call = <T>(channel: string, ...args: unknown[]): Promise<T> => world.olivia.invoke<T>(channel, world.workspace, world.project.id, ...args)
    const eventsOf = (type: string) => world.olivia.events.filter(e => e.channel === 'session:event').map(e => e.args?.[0] as Event).filter(e => e.type === type && e.sessionId === one.sessionId)

    beforeAll(async () => {
      world = await ThreadMachinesWorld.start({ respond: doesWhatIsWritten })
      await world.settings({ worksOn: { own, size: 'medium' } })
    }, 120_000)
    afterAll(async () => { await world?.stop() })

    storyIt('works, opens its pull request and reports, and the workspace shows all of it', async () => {
      await world.say('Please.\nSTART One :: PROPOSE one // REPORT One is there.')
      one = await world.until('One', reported('One is there.'), 'the report')
      expect(world.gh.state.pullsOf(REPO).map(p => p.title)).toEqual(['Add one'])
      expect(world.atGitHub('show', `${one.branch}:one.txt`)).toBe('one')
      if (own) expect(one.machine).toMatchObject({ size: 'medium', id: world.machines.get(one.id)!.id })
      else expect([one.machine, world.machines.size]).toEqual([undefined, 0])
      // Where it worked: its checkout is on its machine alone
      expect(existsSync(one.worktree!)).toBe(!own)
      const messages = await world.messages(one.sessionId!)
      expect(messages.filter(m => m.toolName?.toLowerCase() === 'bash').map(m => m.toolResult?.trim()).at(-1)).toEndWith('/pull/1')
      expect(eventsOf('complete').length).toBeGreaterThan(0)
      // The coordinator and the workstream know of it
      const state = await world.state()
      expect(state.chat.filter(entry => entry.kind === 'thread_report').length).toBe(1)
      const pr = await world.until('One', th => !!th.pr, 'the pull request on its card')
      expect(pr.pr).toMatchObject({ number: world.gh.state.pullsOf(REPO)[0]!.number })
      // Until the coordinator has read the report: nobody asks for two seconds
      for (let asked = -1; asked !== world.llm.requests.length; await Bun.sleep(2_000)) asked = world.llm.requests.length
      calls.set(own, world.llm.requests.length)
    }, 60_000)

    storyIt('takes a message, by its card and by its chat', async () => {
      await world.tell(one.id, 'RUN cat one.txt\nREPORT I read it.')
      await world.until('One', reported('I read it.'), 'the second report')
      await world.olivia.invoke('sessions:sendMessage', one.sessionId, 'SAY Hello from the chat.')
      await world.until('One', () => eventsOf('complete').length > 2, 'the third answer')
      const messages = await world.messages(one.sessionId!)
      const mine = messages.filter(m => m.role === 'user' && m.author)
      expect(mine.map(m => m.author!.id)).toEqual([OLIVIA, OLIVIA, OLIVIA])
      expect(messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Hello from the chat.' })
      expect(messages.filter(m => m.isQueued)).toEqual([])
    }, 40_000)

    storyIt('a file that a person sends with a message is where the thread works', async () => {
      // Larger than one part of what a machine fetches
      const text = `${'a line of the file\n'.repeat(200_000)}and its end`
      const file = { type: 'text', path: 'a file.txt', name: 'a file.txt', mimeType: 'text/plain', text, size: text.length }
      const stored = await world.olivia.invoke<{ storedPath: string }>('file:storeAttachment', one.sessionId, file)
      const { text: _, ...named } = file
      await world.olivia.invoke('sessions:sendMessage', one.sessionId, `RUN wc -c < '${stored.storedPath}'; tail -c 7 '${stored.storedPath}'\nREPORT I read the file.`, [{ ...named, storedPath: stored.storedPath }], [stored])
      await world.until('One', reported('I read the file.'), 'the report')
      const messages = await world.messages(one.sessionId!)
      expect(messages.filter(m => m.toolName?.toLowerCase() === 'bash').at(-1)!.toolResult).toContain(`${text.length}\nits end`)
      expect(messages.findLast(m => m.role === 'user')).toMatchObject({ attachments: [{ name: 'a file.txt' }], author: { id: OLIVIA } })
    }, 40_000)

    storyIt('asks a question and waits for a yes, and the page answers both', async () => {
      await world.tell(one.id, 'ASK Which colour? :: Red | Blue')
      const asked = await world.until('One', th => th.lastReport?.report.outcome === 'blocked' && !th.running, 'the question')
      expect(asked.lastReport?.report.question).toEqual({ text: 'Which colour?', suggestions: ['Red', 'Blue'] })
      // Not its own branch: only a person can say yes to that
      await world.tell(one.id, 'RUN git push origin HEAD:refs/heads/somewhere-else')
      await world.until('One', () => eventsOf('permission_request').length > 0, 'the ask on the page')
      expect(world.atGitHub('branch', '--list', 'somewhere-else')).toBe('')
      await world.until('One', th => !!th.needsYou, 'the ask on its card')
      await world.olivia.invoke('sessions:respondToPermission', one.sessionId, eventsOf('permission_request')[0]!.request!.requestId, true, false)
      await world.until('One', th => !th.running && !th.needsYou, 'the end of the turn')
      expect(world.atGitHub('branch', '--list', 'somewhere-else')).toContain('somewhere-else')
    }, 40_000)

    storyIt('shows what it changed, also what is not committed, and takes it into the folder', async () => {
      await world.tell(one.id, 'RUN echo two > two.txt && echo more >> README.md\nDELIVER two.txt\nREPORT Two is there.')
      await world.until('One', reported('Two is there.'), 'the report')
      const changes = await call<{ files: Array<{ path: string }>; kind: string }>('threads:getThreadChanges', one.id)
      expect([changes.kind, changes.files.map(f => f.path).sort()]).toEqual(['worktree', ['README.md', 'one.txt', 'two.txt']])
      const last = await call<{ files: Array<{ path: string }> }>('threads:getThreadChanges', one.id, { show: 'last_turn' })
      expect(last.files.map(f => f.path).sort()).toEqual(['README.md', 'two.txt'])
      expect(await call<unknown>('threads:applyToFolder', one.id)).toMatchObject({ outcome: 'applied' })
      const folder = join(world.home.dirs.workspace, REPO)
      expect([readFileSync(join(folder, 'one.txt'), 'utf8'), readFileSync(join(folder, 'two.txt'), 'utf8')]).toEqual(['one\n', 'two\n'])
      world.inWorkspace('checkout', '--', '.')
      world.inWorkspace('clean', '-fdq')
    }, 40_000)

    storyIt('its files, its terminal and its app work from the page', async () => {
      const file = join(one.worktree!, 'two.txt')
      expect(await world.olivia.invoke<string>('file:read', file)).toBe('two\n')
      expect((await world.olivia.invoke<{ entries: Array<{ name: string }> }>('workbench:readDirectory', one.worktree)).entries.map(entry => entry.name)).toContain('two.txt')
      await world.olivia.invoke('workbench:writeTextFile', file, 'two, by hand\n', {})
      expect(await world.olivia.invoke<{ content: string }>('workbench:readTextFile', file)).toMatchObject({ content: 'two, by hand\n' })

      const terminal = await world.olivia.invoke<{ terminalId: string; running: boolean }>('terminal:open', one.sessionId, { cwd: one.worktree, cols: 80, rows: 24 })
      expect(terminal.running).toBe(true)
      await world.olivia.invoke('terminal:write', one.sessionId, 'echo "$((40 + 2)) $(cat two.txt)"\r')
      const typed = () => world.olivia.events.filter(e => e.channel === 'terminal:data' && e.args?.[0] === one.sessionId).map(e => String(e.args?.[1])).join('')
      await world.until('One', () => typed().includes('42 two, by hand'), 'the answer of its terminal')
      // What one message cannot carry is said so, and the page fetches it in another way (`file:exportTransfer`)
      if (own) {
        await world.olivia.invoke('terminal:write', one.sessionId, 'head -c 9000000 /dev/zero > big && echo "$((40 + 3)) big"\r')
        await world.until('One', () => typed().includes('43 big'), 'the large file')
        expect((await world.olivia.request('file:readBinary', join(one.worktree!, 'big'))).error?.code).toBe('TRANSFER_TOO_LARGE')
        await world.olivia.invoke('terminal:write', one.sessionId, 'rm big && echo "$((40 + 4)) gone"\r')
        await world.until('One', () => typed().includes('44 gone'), 'its end')
      }
      await world.olivia.invoke('terminal:close', one.sessionId)

      await world.olivia.invoke('projects:saveEnvironment', world.workspace, world.project.slug, { variables: [{ name: 'WORDS', value: 'from the thread' }], runCommand: `exec bun -e 'console.log("It listens."); Bun.serve({ port: Number(process.env.PORT), fetch: () => new Response(process.env.WORDS) })'` })
      const app = await call<{ port: number; running: boolean }>('threads:runApp', one.id)
      expect(app.running).toBe(true)
      expect(await (await fetch(`http://127.0.0.1:${app.port}`).catch(() => Bun.sleep(1_000).then(() => fetch(`http://127.0.0.1:${app.port}`)))).text()).toBe('from the thread')
      const apps = async () => (await call<Array<{ threadId: string; running: boolean; output: string }>>('threads:getApps')).filter(a => a.threadId === one.id)
      let seen = await apps()
      for (const end = Date.now() + 15_000; !seen[0]?.output.includes('It listens.') && Date.now() < end; seen = await apps()) await Bun.sleep(100)
      expect(seen).toMatchObject([{ running: true, output: expect.stringContaining('It listens.') }])
      expect(await call<boolean>('threads:stopApp', one.id)).toBe(true)
      expect(await fetch(`http://127.0.0.1:${app.port}`).then(() => 'still there', () => 'gone')).toBe('gone')
    }, 60_000)

    storyIt('goes back to an earlier point, and forward again', async () => {
      const { rewind } = await call<{ rewind?: Record<string, string[]> }>('threads:getThreadSteps', one.id)
      const point = Object.entries(rewind ?? {}).filter(([, modes]) => modes.includes('files')).at(-1)
      expect(point).toBeDefined()
      await call('threads:rewindThread', one.id, point![0], 'files')
      const back = await call<{ files: Array<{ path: string }> }>('threads:getThreadChanges', one.id)
      expect(back.files.map(f => f.path)).toEqual(['one.txt'])
      await call('threads:undoRewind', one.id)
      const forward = await call<{ files: Array<{ path: string }> }>('threads:getThreadChanges', one.id)
      expect(forward.files.map(f => f.path).sort()).toEqual(['README.md', 'one.txt', 'two.txt'])
    }, 40_000)

    storyIt('stops, is resolved, is read again and goes on when somebody writes to it', async () => {
      await world.tell(one.id, 'RUN sleep 60')
      await world.until('One', th => !!th.running, 'the start of the turn')
      await call('threads:stopThread', one.id)
      await world.until('One', th => !th.running && th.stopped?.reason === 'person', 'the stop')
      await call('threads:resolveThread', one.id)
      await world.until('One', th => !!th.resolvedAt, 'the end')
      if (own) {
        await world.until('One', th => !!th.machine?.asleep, 'the machine to go')
        expect(world.machines.get(one.id)!.state).toBe('stopped')
      }
      const before = await world.messages(one.sessionId!)
      expect(before.length).toBeGreaterThan(8)
      // Two is in what it had not committed: it is there again when the thread is
      await world.tell(one.id, 'RUN cat one.txt two.txt\nREPORT I am back.')
      const back = await world.until('One', reported('I am back.'), 'the report after its return', 60_000)
      expect(back.resolvedAt).toBeUndefined()
      // what it reports may be here a moment before the last lines of its conversation, and those of the stopped turn came late too
      const printed = () => after.findLast(m => m.toolName?.toLowerCase() === 'bash' && JSON.stringify(m.toolInput ?? '').includes('cat one.txt two.txt'))?.toolResult
      let after = await world.messages(one.sessionId!)
      for (let i = 0; i < 100 && !printed(); i++) {
        await Bun.sleep(100)
        after = await world.messages(one.sessionId!)
      }
      expect(after.slice(0, before.length).map(m => m.id)).toEqual(before.map(m => m.id))
      expect(printed()).toContain('one\ntwo')
    }, 90_000)

    storyIt('mends the checks of its pull request when a person says so', async () => {
      const [pull] = world.gh.state.pullsOf(REPO)
      world.gh.state.createCheckRun(REPO, { name: 'ci', head_sha: world.gh.state.headSha(pull!)!, conclusion: 'failure' })
      await call('threads:openProject')
      await world.until('One', th => th.pr?.checks === 'failing', 'the failing check on its card')
      const before = (await world.messages(one.sessionId!)).length
      // The model does what it was told last
      expect(await call<unknown>('threads:prAction', one.id, 'fix_ci')).toEqual({ asked: true })
      await world.until('One', async () => (await world.messages(one.sessionId!)).length > before + 1, 'its answer')
      expect((await world.messages(one.sessionId!)).slice(before).find(m => m.role === 'user')!.content).toStartWith('Fix the failing checks on pull request #1')
      await world.until('One', th => !th.running, 'the end of the turn')
      // A button that its card does not have
      await expect(call('threads:prAction', one.id, 'resolve_conflicts')).rejects.toThrow('no longer on the thread')
    }, 60_000)

    storyIt('takes the changes of others into its branch, and is told of a conflict', async () => {
      expect(await call<unknown>('threads:updateFromBase', one.id)).toEqual({ outcome: 'refused', detail: 'dirty' })
      await world.tell(one.id, 'RUN git add -A && git commit -qm rest\nREPORT Committed.')
      await world.until('One', reported('Committed.'), 'the report')
      world.commitAtGitHub('theirs.txt', 'theirs\n')
      expect(await call<unknown>('threads:updateFromBase', one.id)).toMatchObject({ outcome: 'merged' })
      expect(await world.olivia.invoke<string>('file:read', join(one.worktree!, 'theirs.txt'))).toBe('theirs\n')
      const chat = async () => (await world.state()).chat.filter(entry => entry.kind === 'event' && entry.event === 'update_from_base').map(entry => (entry as { outcome?: string }).outcome)
      await world.until('One', async () => (await chat()).join() === 'refused,merged', 'the word in the chat of the workstream')
      expect(await call<unknown>('threads:updateFromBase', one.id)).toMatchObject({ outcome: 'up_to_date' })

      world.commitAtGitHub('one.txt', 'not one\n')
      const before = (await world.messages(one.sessionId!)).length
      expect(await call<unknown>('threads:updateFromBase', one.id)).toMatchObject({ outcome: 'conflict', detail: expect.stringContaining('one.txt') })
      await world.until('One', async () => (await world.messages(one.sessionId!)).length > before + 1, 'the thread to work on it')
      await world.until('One', async th => !th.running && (await chat()).join() === 'refused,merged,up_to_date,conflict', 'all three words')
    }, 60_000)

    if (own) {
      storyIt('what it wants to remember is a proposal in the workspace', async () => {
        await world.tell(one.id, 'REMEMBER The tests need port 3000.\nREPORT Remembered.')
        const thread = await world.until('One', th => !!th.wantsToRemember?.length, 'the proposal')
        expect(thread.wantsToRemember).toEqual([expect.objectContaining({ text: expect.stringContaining('The tests need port 3000.') })])
      }, 40_000)
    }
  })
}

it.skipIf(!!threadMachinesSkip)('the normal way asks the model as often on a machine of its own as on the machine of the workspace', () => {
  console.log(`[thread-machines] calls of the normal way: ${calls.get(true)} on a machine of its own, ${calls.get(false)} on the machine of the workspace`)
  expect(calls.get(true)).toBe(calls.get(false)!)
})
