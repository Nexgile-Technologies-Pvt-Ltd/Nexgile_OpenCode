/** `nexgile cloud …` with the real program: as a build server calls it, with a token, and as a person does, with the sign-in of this computer. */
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { MadeUpThreads, ACME, GLOBEX, SHOP } from '../support/cloud-threads'
import { startMadeUpCloud, USER_CODE, type MadeUpCloud } from '../support/cloud'
import { KEY } from '../support/terminal'
import { endWorlds, World } from './world'

setDefaultTimeout(120_000)
let cloud: MadeUpCloud | null = null
afterEach(async () => { await endWorlds(); await cloud?.close(); cloud = null })

const TOKEN = 'ngp_made-up-token'

/** A world whose folder is a clone of `acme/shop`, and the cloud that has it. */
async function shop(): Promise<{ world: World; at: MadeUpCloud; threads: MadeUpThreads; env: Record<string, string> }> {
  const at = cloud = startMadeUpCloud()
  const threads = at.threads = new MadeUpThreads()
  const world = await World.make({ hasModel: false, files: { 'src/export.ts': 'one\ntwo\nthree\n', 'README.md': 'Read me\n' } })
  world.shell('git init -q --bare ../host.git && git remote add origin "$(cd ../host.git && pwd)" && git push -q -u origin main && git -C ../host.git config uploadpack.allowAnySHA1InWant true')
  world.shell('git config url."$(cd ../host.git && pwd)".insteadOf https://git.test/acme/shop.git && git remote set-url origin https://git.test/acme/shop.git')
  return { world, at, threads, env: { NEXGILE_TOKEN: TOKEN, NEXGILE_API: `${at.url}/api/v1` } }
}

describe('with a token, as on a build server', () => {
  it('starts a thread from this folder with what is not pushed, waits for it, and ends with its number', async () => {
    const { world, threads, env } = await shop()
    world.shell('printf "one\\n2\\nthree\\n" > src/export.ts; echo new > new.ts')
    const open = await world.run(['cloud', 'run', 'Repair the export', '--here'], { env })
    expect([open.code, open.out, open.err]).toEqual([2, '', '2 changed files are not pushed. Say what becomes of them: --send-changes, or --without-changes.\n'])
    expect(threads.threads).toHaveLength(0)
    threads.onStart = ({ id }) => {
      threads.change(id, { state: 'working' })
      threads.say(id, 'step', 'npm test', { tool: 'bash', step: 'done' })
      setTimeout(() => threads.change(id, { state: 'finished', report: 'It is repaired.', pullRequest: { url: 'https://git.test/acme/shop/pull/7', number: 7, state: 'open', checks: 'pending' } }), 200)
    }
    const done = await world.run(['cloud', 'run', 'Repair the export', '--here', '--send-changes', '--watch', '--key', 'build-7', '--max-cost', '2,5', '--mode', 'auto', '--pull-request', '--title', 'Export'], { env })
    expect([done.code, done.out]).toEqual([0, 'It is repaired.\nhttps://git.test/acme/shop/pull/7\n'])
    expect(done.err).toContain('▸ bash: npm test')
    const [start] = threads.asks('threads.start')
    expect(start).toMatchObject({ key: 'build-7', authorization: `Bearer ${TOKEN}`, body: { task: 'Repair the export', title: 'Export', repository: SHOP.id, budgetUsd: 2.5, permissionMode: 'guarded', openPullRequest: true, baseBranch: 'main' } })
    const { changes } = start!.body as { changes: { baseCommit: string; patch: string } }
    expect(changes.baseCommit).toBe(world.git('rev-parse HEAD').trim())
    expect(changes.patch).toContain('+2\n')
    expect(changes.patch).toContain('b/new.ts')
    // The same key once more: the same thread
    const again = await world.run(['cloud', 'run', 'Repair the export', '--here', '--without-changes', '--key', 'build-7'], { env })
    expect(again.out).toContain('This key started it before')
    expect(threads.threads).toHaveLength(1)
    // No engine was started for that, and no token was written down
    expect(existsSync(join(world.configDir, '.nexgile-engine', 'here.json'))).toBe(false)
    expect(world.shell(`grep -rl "${TOKEN}" "${world.home}" || true`)).toBe('')
  })

  it('lists, answers, stops, and shows what was done; each also as JSON', async () => {
    const { world, threads, env } = await shop()
    const cloudOf = (...args: string[]) => world.run(['cloud', ...args], { env })
    expect((await cloudOf('list')).err).toContain('You have no thread there yet.')
    const now = new Date()
    const asks = threads.add({ title: 'Export in the time zone', state: 'needs_you', question: { needs: 'question', text: 'Again?', choices: [] }, updatedAt: new Date(now.getTime() - 3 * 60_000).toISOString() })
    const faster = threads.add({ title: 'Faster tests', costUsd: 2.1, updatedAt: new Date(now.getTime() - 21 * 60_000).toISOString() })
    const list = await cloudOf('list')
    expect(list.out.split('\n')).toEqual([' 0198a1b2-c311  Export in the time zone  waits for you   3 min  0.52', ' 0198a1b2-c312  Faster tests             finished       21 min  2.10', ''])
    expect(threads.asks('threads.list').at(-1)!.query).toEqual({ limit: '25', person: 'me' })
    const json = JSON.parse((await cloudOf('list', '--json', '--state', 'finished', '--everyone')).out) as unknown[]
    expect(json).toEqual([expect.objectContaining({ organisation: 'acme-dev', id: faster.id, cost_usd: 2.1, base_branch: 'main' })])
    expect(threads.asks('threads.list').at(-1)!.query).toEqual({ limit: '25', state: 'finished' })

    // It asks something, so this is the answer
    expect((await cloudOf('send', asks.id.slice(0, 13), 'no,', 'thank you')).out).toBe('✓ Answered: Export in the time zone\n')
    expect(threads.asks('threads.send').at(-1)!.body).toEqual({ answer: 'no, thank you' })
    const more = await world.run(['cloud', 'send', faster.id, '--json'], { env, input: 'And the slow one too\n' })
    expect(JSON.parse(more.out)).toMatchObject({ id: faster.id, message: { state: 'taken' } })
    expect(threads.asks('threads.send').at(-1)!.body).toEqual({ text: 'And the slow one too' })

    threads.say(faster.id, 'person', 'Make them faster', { name: 'Eddie Editor' })
    threads.say(faster.id, 'step', 'bun test', { tool: 'bash', step: 'failed' })
    threads.say(faster.id, 'agent', 'Two lines\nof text')
    expect((await cloudOf('logs', faster.id)).out).toBe('> Make them faster   Eddie Editor\n▸ bash: bun test   failed\nTwo lines\nof text\n')
    expect((await cloudOf('logs', faster.id, '--json', '--limit', '1')).out).toBe(`${JSON.stringify({ type: 'message', id: 'm3', from: 'agent', name: null, text: 'Two lines\nof text', cut: false, interim: false, at: '2026-12-31T12:00:00.000Z' })}\n`)
    expect((await cloudOf('open', faster.id)).out).toBe(`${faster.link}\n`)
    expect((await cloudOf('diff', faster.id, '--stat')).out).toBe('changed  src/export.ts  +3 -1\nnew      logo.png  no text\n')
    expect((await cloudOf('stop', asks.id)).out).toBe('✓ Stopped: Export in the time zone\n')
    expect(JSON.parse((await cloudOf('stop', asks.id, '--json')).out)).toMatchObject({ stopped: false, state: 'stopped' })
  })

  it('brings the change into the folder, and git apply takes what diff prints', async () => {
    const { world, threads, env } = await shop()
    world.shell('printf "one\\ntwo\\n3\\n" > src/export.ts && git diff --binary --full-index > ../patch && git checkout -q -- . && echo mine >> README.md')
    const thread = threads.add()
    threads.of(thread.id).patch = { baseCommit: world.git('rev-parse HEAD').trim(), patch: { encoding: 'utf-8', text: world.shell('cat ../patch') } }
    const diff = world.start(['cloud', 'diff', thread.id], { env })
    expect(await new Response(diff.stdout).text()).toBe(world.shell('cat ../patch'))
    expect((await world.run(['cloud', 'apply', thread.id.slice(0, 13), '--check'], { env })).err).toBe('1 file would change, without a conflict. Nothing was written.\n')
    expect(world.read('src/export.ts')).toBe('one\ntwo\nthree\n')
    const applied = await world.run(['cloud', 'apply', thread.id.slice(0, 13)], { env })
    expect([applied.code, applied.out, applied.err]).toEqual([0, '✓ 1 file changed in your folder, nothing overwritten\n', ''])
    expect([world.read('src/export.ts'), world.read('README.md')]).toEqual(['one\ntwo\n3\n', 'Read me\nmine\n'])
    expect((await world.run(['cloud', 'apply', thread.id], { env })).err).toBe('Your folder has everything of this thread already.\n')

    world.shell('printf "one\\ntwo\\nmine\\n" > src/export.ts')
    const conflict = await world.run(['cloud', 'apply', thread.id, '--json'], { env })
    expect([conflict.code, JSON.parse(conflict.out)]).toEqual([1, { thread: thread.id, checked_only: false, files: [{ path: 'src/export.ts', change: 'modified', result: 'conflict' }], conflicts: 1, kept: expect.stringMatching(/^[0-9a-f]{40}$/) }])
    expect(world.git('status --porcelain')).toContain('UU src/export.ts')
  })

  it('says what is wrong in one line, with the right number, and never the token', async () => {
    const { world, threads, env } = await shop()
    const thread = threads.add()
    const others = [threads.add({ id: '0198b0b0-c001-7e5f-8a6b-1c2d3e4f5a6b' }), threads.add({ id: '0198b0b0-c002-7e5f-8a6b-1c2d3e4f5a6b' })]
    const cases: Array<[string[], number, string | RegExp, Record<string, string>?]> = [
      [['run', 'x'], 2, 'Where? --here takes the repository of this folder'],
      [['run', '--here'], 2, 'What is the thread to do?'],
      [['run', 'x', '--repo', 'acme/unknown'], 1, 'The repository acme/unknown is not connected in Acme (acme-dev)'],
      [['run', 'x', '--here', '--mode', 'bypass'], 2, 'takes the modes plan, manual and auto'],
      [['wach', thread.id], 2, 'Did you mean nexgile cloud watch?'],
      [['list', '--brnch', 'x'], 2, 'nexgile cloud has no option --brnch. Did you mean --branch?'],
      [['list', '--branch', 'x'], 2, '--branch goes with nexgile cloud run.'],
      [['watch'], 2, 'Which thread?'],
      [['watch', '0198ffff'], 1, 'There is no thread 0198ffff that you may see.'],
      [['stop', '0198b0b0'], 2, /^Several threads begin with 0198b0b0:\n  0198b0b0-c001-.*\n  0198b0b0-c002-/],
      [['watch', '../x'], 2, 'is no id of a thread'],
      [['list', '--org', 'globex-dev'], 2, 'You do not belong to an organisation globex-dev. There are: acme-dev.'],
      [['list'], 2, 'NEXGILE_API is no address', { NEXGILE_API: 'http://cloud.example.com' }],
      [['list'], 2, 'not NEXGILE_API, the address of the app', { NEXGILE_API: '' }],
      [['list'], 2, 'such as a space or a line end', { NEXGILE_TOKEN: `${TOKEN}\n` }],
    ]
    const ran = await Promise.all(cases.map(async ([args, , , more]) => world.run(['cloud', ...args], { env: { ...env, ...more } })))
    ran.forEach(({ code, out, err }, i) => {
      const [args, number, words] = cases[i]!
      expect([args.join(' '), code, out]).toEqual([args.join(' '), number, ''])
      expect(err).toMatch(words)
      expect(err.trim().split('\n').length).toBeLessThan(4)
      expect(err).not.toContain('made-up-token')
    })
    expect([others.map((one) => threads.of(one.id).thread.state), threads.asks('threads.stop')]).toEqual([['finished', 'finished'], []])
    threads.refuse('threads.places', 401, 'unauthenticated', 'The token is not known')
    const unknown = await world.run(['cloud', 'list'], { env })
    expect([unknown.code, unknown.err]).toEqual([1, expect.stringContaining('does not know the token in NEXGILE_TOKEN')])
    threads.refuse('threads.places', 403, 'insufficient_scope', 'The token lacks the scope threads:read')
    expect((await world.run(['cloud', 'list'], { env })).err).toContain('The token lacks the scope threads:read. (req_made_up)')
  })

  it('two organisations: each thread says where it is, and a start that could be in both asks which', async () => {
    const { world, threads, env } = await shop()
    threads.places.push({ organisation: GLOBEX, refused: null, repository: { ...SHOP, id: ACME.id }, remotes: /acme\/shop/ })
    threads.add({ title: 'One' })
    threads.add({ title: 'Two' }, GLOBEX.id)
    const { out } = await world.run(['cloud', 'list'], { env })
    expect(out).toContain('acme-dev')
    expect(out).toContain('globex-dev')
    const open = await world.run(['cloud', 'run', 'x', '--repo', 'acme/shop'], { env })
    expect([open.code, open.err]).toEqual([2, 'acme/shop is connected in several of your organisations. Say in which organisation: --org acme-dev or --org globex-dev\n'])
    const named = await world.run(['cloud', 'run', 'x', '--repo', 'acme/shop', '--json'], { env: { ...env, NEXGILE_ORG: GLOBEX.id } })
    expect(JSON.parse(named.out)).toMatchObject({ organisation: 'globex-dev', created: true })
    // One where nobody may start anything does not stand in the way
    threads.places[1]!.refused = 'rights'
    expect((await world.run(['cloud', 'run', 'x', '--repo', 'acme/shop'], { env })).code).toBe(0)
    threads.places[0]!.refused = 'off'
    const none = await world.run(['cloud', 'run', 'x', '--repo', 'acme/shop'], { env })
    expect([none.code, none.err]).toEqual([1, 'No thread can be started or followed from here:\nAcme (acme-dev): threads from outside the app are not switched on there.\nGlobex (globex-dev): you may not start threads there, or no workspace was named for the token.\n'])
    // Somebody who may only look still sees what the platform lets them see, and hears its own words where it lets them see nothing
    const seen = await world.run(['cloud', 'list'], { env })
    expect([seen.code, seen.out]).toEqual([0, expect.stringContaining('Two')])
    threads.refuse('threads.list', 403, 'forbidden', 'The token has no workspace')
    expect(await world.run(['cloud', 'list'], { env })).toMatchObject({ code: 1, out: '', err: expect.stringContaining('The token has no workspace.') })
  })

  it('a way in that an administrator closed: nothing is started, each thread can still be read and stopped', async () => {
    const { world, threads, env } = await shop()
    const { id } = threads.add({ title: 'The one that works', state: 'working' })
    threads.places[0]!.refused = 'closed'
    const asked = threads.asked.length
    expect(await world.run(['cloud', 'run', 'x', '--repo', 'acme/shop'], { env })).toMatchObject({ code: 1, out: '', err: 'No thread can be started from here:\nAcme (acme-dev): an administrator has closed this way in. What is there can still be read and stopped.\n' })
    expect(threads.asked.slice(asked).map(({ route }) => route)).toEqual(['threads.places'])
    const seen = await world.run(['cloud', 'list'], { env })
    expect([seen.code, seen.out]).toEqual([0, expect.stringContaining('The one that works')])
    expect((await world.run(['cloud', 'stop', id.slice(0, 13)], { env })).code).toBe(0)
    // Closed between the look and the start: the words of the platform
    threads.places[0]!.refused = null
    threads.refuse('threads.start', 403, 'forbidden', 'An administrator of this organisation has closed this way in: threads are not started from the terminal program.')
    expect(await world.run(['cloud', 'run', 'x', '--repo', 'acme/shop'], { env })).toMatchObject({ code: 1, err: expect.stringContaining('An administrator of this organisation has closed this way in') })
  })
})

describe('with the sign-in of this computer', () => {
  it('a person starts one, answers, says yes, and brings the change home', async () => {
    const { world, at, threads } = await shop()
    const first = await world.run(['cloud', 'list'])
    expect([first.code, first.err]).toEqual([1, 'Nobody is signed in to Nexgile Cloud on this computer. nexgile login cloud <address> signs in.\n'])
    const login = world.terminal(['login', 'cloud', at.url])
    await login.see(USER_CODE, 60_000)
    expect(at.begun[0]!.scope).toContain('cowork:read cowork:write cowork:approve')
    at.answer = 'allowed'
    expect(await login.exited).toBe(0)

    world.shell('printf "one\\n2\\nthree\\n" > src/export.ts && git add -A && git commit -qm Mine && echo new > new.ts')
    const screen = world.terminal(['cloud', 'run', '--here', 'Export in the time zone of the shop', '--watch'])
    await screen.see('1 commit of main and 1 changed file are not pushed.')
    await screen.see('3. Start without it')
    screen.send('1', KEY.enter)
    await screen.see('✓ Thread started in shop-demo   0198a1b2-c311')
    const [{ thread }] = threads.threads as [(typeof threads.threads)[number]]
    expect(threads.asks('threads.start')[0]).toMatchObject({ authorization: 'Bearer ngat_made-up', body: { changes: { patch: expect.stringContaining('new.ts') } } })
    threads.change(thread.id, { state: 'working' })
    threads.change(thread.id, { state: 'needs_you', question: { needs: 'question', text: 'Should old exports be made again?', choices: ['Yes', 'No'] } })
    await screen.see(/made again\?\n\[y\/n\]/)
    threads.onAnswer = () => { threads.onAnswer = () => { threads.change(thread.id, { state: 'finished', question: null, report: 'Done.' }) }; threads.ask(thread.id, { what: 'npm publish' }) }
    screen.send('n', KEY.enter)
    await screen.see('It wants to run:\n  npm publish')
    screen.send('n', KEY.enter)
    await screen.see('✓ finished')
    expect(await screen.exited).toBe(0)
    expect(threads.asks('threads.answer').map((one) => one.body)).toEqual([{ answer: 'deny' }])

    const left = world.terminal(['cloud', 'watch', threads.add({ state: 'working' }).id], { columns: 60 })
    await Bun.sleep(1_500)
    left.send(KEY.ctrl('c'))
    await left.see('The thread goes on in the cloud.')
    expect(await left.exited).toBe(130)
  })
})
