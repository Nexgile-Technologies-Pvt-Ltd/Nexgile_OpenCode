/**
 * DOR-3 (#2308) on PostgreSQL: another AI tool starts a thread of Cowork through `/mcp`, follows it, answers it, stops it and sees what it
 * changed, with the rights of its person and no more. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { COWORK_MCP_LIMITS } from '@nexgile/platform-client/cowork-mcp-tools'
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember } from '../../../../test/helpers/two-orgs.ts'
import { WORK_JOB } from '../../../cowork/threads/service.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { CLIENT_NAME, mcpWorld, type McpWorld, type SignIn } from './world.ts'

setDefaultTimeout(60_000)
const MINUTE = 60_000

let T: McpWorld
let dana: SignIn
beforeAll(async () => {
  T = await mcpWorld('dor3')
  dana = await T.signIn(T.P.dana)
}, 120_000)
afterAll(async () => {
  await T?.close()
})
afterEach(() => {
  Object.assign(T.instead, { start: null, send: null, read: null, inside: null })
})

const TASK = 'Fix the red test in cart.test.ts.'
/** Somebody of the organisation with nothing yet. */
async function newcomer(name: string, role: 'editor' | 'viewer' = 'editor') {
  const person = await T.w.signIn(`dor3-${name}-${Date.now().toString(36)}@a.test`)
  await addMember(T.w, T.A, person, role)
  return { person, tool: await T.signIn(person) }
}
/** Starts one with a title and has it working. */
async function working(who: SignIn, args: Record<string, unknown> = {}): Promise<string> {
  const { answer } = await T.use(who, 'start_code_thread', { task: TASK, repository: T.repos.app.name, ...args })
  const failed = (await T.jobs(WORK_JOB, answer.thread.id)).find(Boolean)
  if (failed) throw failed
  return answer.thread.id
}
/** The part of a repository's name after its owner. */
const short = (fullName: string) => fullName.split('/').pop()!

describe('the normal way', () => {
  test('starts a thread, reads its question, sends the answer, and reads the report', async () => {
    const { answer: started, text } = await T.use(dana, 'start_code_thread', { task: TASK, repository: short(T.repos.app.name), title: 'Cart test' })
    expect(started).toMatchObject({ created: true, thread: { state: 'queued', said: { title: 'Cart test' }, organisation: T.c.orgA.slug, repository: T.repos.app.name, workedSeconds: 0, costUsd: 0, budgetUsd: 5, pullRequest: null } })
    expect(text).toStartWith(`Started. Thread ${started.thread.id} (queued). `)
    const id = started.thread.id
    // seen in Cowork at once, with where it came from
    expect(await T.get('threads.read', T.P.dana, { threadId: id })).toMatchObject({ door: 'mcp', from: CLIENT_NAME, person: { userId: T.P.dana.userId }, service: false })

    expect(await T.jobs(WORK_JOB, id)).toEqual([null])
    expect(T.starts.at(-1)).toMatchObject({ id, task: TASK })
    T.w.clock.now += 2 * MINUTE
    await T.say(id, { ...T.report('blocked', 'One question.', { text: 'Keep the old rounding?', suggestions: ['Yes', 'No'] }), budget: { usd: 5, base: 5, spentUsd: 0.62 } as never })
    const { answer: asks, text: said } = await T.use(dana, 'get_code_thread', { thread: 'cart test' })
    expect(asks).toMatchObject({ thread: { id, state: 'needs_you', needs: 'question', answerHere: true, said: { question: 'Keep the old rounding?', choices: ['Yes', 'No'] }, costUsd: 0.62, workedSeconds: 120 }, threads: [], more: false })
    expect(said).toContain('It waits for you: it has a question. It has worked 2 minutes and cost 0.62 US dollars of at most 5.00 US dollars.')
    // the same while its model has no price; it hears again of a cost once there is one, without a new version
    const { version } = asks.thread!
    await T.say(id, { ...T.report('blocked', 'One question.', { text: 'Keep the old rounding?', suggestions: ['Yes', 'No'] }), budget: { usd: 5, base: 5, spentUsd: 0, withoutPrice: true } as never })
    const free = await T.use(dana, 'get_code_thread', { thread: id })
    expect(free.answer.thread).toMatchObject({ costUsd: null, version })
    expect(free.text).toContain('What it cost is not known: its AI model has no price, so its budget of 5.00 US dollars does not stop it.')
    expect(await T.get('threads.read', T.P.dana, { threadId: id })).toMatchObject({ costUsd: 0, costKnown: false })
    await T.say(id, { ...T.report('blocked', 'One question.', { text: 'Keep the old rounding?', suggestions: ['Yes', 'No'] }), budget: { usd: 5, base: 5, spentUsd: 0.62 } as never })
    expect(await T.get('threads.read', T.P.dana, { threadId: id })).toMatchObject({ costUsd: 0.62, costKnown: true, version })
    expect(said).toContain('Question: Keep the old rounding?\nSuggested answers: "Yes", "No"')

    const { answer: sent } = await T.use(dana, 'send_to_code_thread', { thread: id, text: 'Yes, keep it.', isAnswer: true })
    expect(sent.sent).toBe(true)
    await T.jobs(WORK_JOB, id)
    expect(T.at.get(id)!.told.at(-1)).toBe('Yes, keep it.')

    const pr = { url: `https://github.com/${T.repos.app.name}/pull/9`, number: 9, title: 'Cart test', state: 'open', checks: 'passing', at: new Date(T.w.clock.now).toISOString() }
    await T.say(id, { ...T.report('finished', 'The rounding stays, and the test is green.'), pr: pr as never })
    const { answer: done, text: words } = await T.use(dana, 'get_code_thread', { thread: id })
    expect(done.thread).toMatchObject({ state: 'finished', said: { report: 'The rounding stays, and the test is green.' }, pullRequest: { url: pr.url, state: 'open', checks: 'passing' } })
    expect(words).toContain(`Pull request: ${pr.url} (open, checks: passing)`)
    expect(words).toContain('Next: A person reviews and merges its pull request.')

    T.at.get(id)!.inside = { changes: { ok: true, what: 'changes', files: [{ path: 'src/cart.ts', status: 'modified', added: 3, removed: 1 }, { path: 'logo.png', status: 'added', added: null, removed: null, binary: true }] as never, more: false, base: 'main' } }
    const { answer: changed, text: files } = await T.use(dana, 'read_code_thread_changes', { thread: id })
    expect(changed).toMatchObject({ files: [{ path: 'src/cart.ts', status: 'modified', added: 3, removed: 1 }, { path: 'logo.png', status: 'added', added: null, removed: null }], more: false })
    expect(files).toContain('- src/cart.ts (modified) +3 -1\n- logo.png (added)\n')
  })
})


describe('which thread is meant', () => {
  test('by its id, its link, words of its title in any order and case; the person\'s own ones come first', async () => {
    const kim = await newcomer('kim')
    const ws = await T.workspace(kim.person, [T.repos.app.id], { editors: [T.P.ravi] })
    const id = await working(kim.tool, { workspace: ws, title: 'Fix the Cart test' })
    const found = async (thread: string) => (await T.use(kim.tool, 'get_code_thread', { thread })).answer.thread?.id ?? null
    for (const thread of [id, id.toUpperCase(), 'fix the cart test', 'TEST cart', `  ${id}  `]) expect([thread, await found(thread)]).toEqual([thread, id])
    const link = (await T.use(kim.tool, 'get_code_thread', { thread: id })).answer.thread!.link!
    expect(link).toContain('thread=')
    expect(await found(link)).toBe(id)
    // one of somebody else in the same workspace, with the same words: hers is meant
    const ravi = await T.signIn(T.P.ravi)
    const his = await working(ravi, { workspace: ws, title: 'The cart test, by Ravi' })
    expect(await found('cart test')).toBe(id)
    // words that only his has find his
    const seen = await T.use(kim.tool, 'get_code_thread', { thread: 'by ravi' })
    expect(seen.answer.thread).toMatchObject({ id: his, person: expect.any(String) })
  })

  test('six similar titles: get shows them to choose from, a write is refused with their ids, one exact title is that one', async () => {
    const lee = await newcomer('lee')
    const ws = await T.workspace(lee.person, [T.repos.app.id])
    const ids: string[] = []
    for (const title of ['Invoice export', 'Invoice export 2', 'Invoice export again', 'Second invoice export', 'Invoice export "fast"', 'Export of the invoice, invoice export']) {
      ids.push((await T.use(lee.tool, 'start_code_thread', { task: TASK, workspace: ws, title })).answer.thread.id)
      T.w.clock.now += 1000
    }
    const all = await T.use(lee.tool, 'get_code_thread', { thread: 'export invoice' })
    expect(all.answer).toMatchObject({ thread: null, more: false, next: expect.stringContaining('Ask the person which one') })
    expect(all.answer.threads.map((t) => t.id)).toEqual([...ids].reverse())
    for (const id of ids) expect(all.text).toContain(`- ${id}: "`)
    expect((await T.use(lee.tool, 'get_code_thread', { thread: 'Invoice Export' })).answer.thread!.id).toBe(ids[0]!)
    const asked = { sends: T.sends.length }
    for (const [name, more] of [['send_to_code_thread', { text: 'Go on' }], ['stop_code_thread', {}], ['read_code_thread_changes', {}]] as const) {
      const refusal = await T.refused(lee.tool, name, { thread: 'export', ...more })
      expect(refusal.code).toBe('ambiguous_item')
      expect(refusal.details.threads.map((t: { id: string }) => t.id)).toEqual([...ids].reverse())
      expect(refusal.message.length).toBeLessThan(3_000)
    }
    expect(T.sends.length).toBe(asked.sends)
    for (const id of ids) expect((await T.row(id)).state).toBe('queued')
  })

  test('one that ended a month ago is still found by its words, read and followed by another message', async () => {
    const uma = await newcomer('uma')
    const ws = await T.workspace(uma.person, [T.repos.app.id])
    const id = await working(uma.tool, { workspace: ws, title: 'Old invoice layout' })
    await T.say(id, T.report('finished', 'The layout is new.'))
    await T.w.t.admin`update cowork_threads set created_at = created_at - interval '40 days', started_at = started_at - interval '40 days', state_at = state_at - interval '32 days', ended_at = ended_at - interval '32 days' where id = ${id}`
    const { answer, text } = await T.use(uma.tool, 'get_code_thread', { thread: 'invoice layout' })
    expect(answer.thread).toMatchObject({ id, state: 'finished', said: { report: 'The layout is new.' } })
    expect(text).toContain('It is done.')
    expect((await T.use(uma.tool, 'get_code_thread')).answer.threads.map((t) => t.id)).toEqual([id])
    expect((await T.use(uma.tool, 'send_to_code_thread', { thread: id, text: 'Now the footer.' })).answer.sent).toBe(true)
  })

  test('without a thread: the newest ten of the person, and whether there are more; none yet is said in words', async () => {
    const mo = await newcomer('mo')
    const none = await T.use(mo.tool, 'get_code_thread')
    expect(none.answer).toEqual({ thread: null, threads: [], more: false, next: expect.stringContaining('start_code_thread') })
    const ws = await T.workspace(mo.person, [T.repos.app.id])
    const ids: string[] = []
    for (let i = 0; i < COWORK_MCP_LIMITS.threads + 1; i += 1) {
      ids.push((await T.use(mo.tool, 'start_code_thread', { task: TASK, workspace: ws, title: `Number ${i}` })).answer.thread.id)
      T.w.clock.now += 1000
      if (i === COWORK_MCP_LIMITS.threads - 1) expect((await T.use(mo.tool, 'get_code_thread')).answer.more).toBe(false)
    }
    const { answer } = await T.use(mo.tool, 'get_code_thread')
    expect([answer.more, answer.threads.map((t) => t.id)]).toEqual([true, ids.reverse().slice(0, COWORK_MCP_LIMITS.threads)])
  })

  test('what is nobody\'s, somebody else\'s, deleted or no thread at all is refused with the same words', async () => {
    const hidden = await working(await T.signIn(T.P.ravi), { workspace: T.WS.ravi, title: 'Quarterly secret' })
    const link = (await T.use(await T.signIn(T.P.ravi), 'get_code_thread', { thread: hidden })).answer.thread!.link!
    const words = new Set<string>()
    for (const thread of [hidden, link, 'quarterly secret', '00000000-0000-0000-0000-000000000000', 'nothing like this', 'https://example.com/x', `https://example.com/o/a/agents/w/${T.WS.ravi}?thread=x`, "' or 1=1 --", '%', '{"a"}', '\\']) {
      for (const [name, more] of [['get_code_thread', {}], ['send_to_code_thread', { text: 'x' }], ['stop_code_thread', {}], ['read_code_thread_changes', {}]] as const) {
        const { code, message } = await T.refused(dana, name, { thread, ...more })
        expect([thread, name, code]).toEqual([thread, name, 'not_found'])
        words.add(message)
      }
    }
    expect([...words]).toHaveLength(1)
    expect([...words][0]).not.toContain('secret')
  })
})

describe('where it begins', () => {
  test('a repository by its name or in full, in any case; a workspace by its name, part of it or its id', async () => {
    const start = async (args: Record<string, unknown>) => (await T.use(dana, 'start_code_thread', { task: TASK, ...args })).answer.thread
    for (const repository of [T.repos.app.name, T.repos.app.name.toUpperCase(), 'APP']) expect((await start({ repository })).repository).toBe(T.repos.app.name)
    const name = `Desk ${Date.now().toString(36)}`
    const ws = await T.workspace(T.P.dana, [T.repos.app.id, T.repos.api.id], { name })
    for (const workspace of [ws, name, name.toLowerCase(), name.slice(3)]) expect((await start({ workspace, repository: 'api' })).workspace).toBe(name)
    expect((await start({ workspace: name, repository: 'api' })).repository).toBe(T.repos.api.name)
  })

  test('no workspace: one is made for a repository of the organisation; what is not there or not theirs says the same', async () => {
    const kai = await newcomer('kai')
    const empty = await T.use(kai.tool, 'list_code_workspaces')
    expect(empty.answer).toEqual({ workspaces: [], more: false, next: expect.stringContaining('no workspace yet') })
    const made = await T.use(kai.tool, 'start_code_thread', { task: TASK, repository: 'api' })
    expect(made.answer.thread).toMatchObject({ repository: T.repos.api.name, state: 'queued' })
    expect((await T.use(kai.tool, 'list_code_workspaces')).answer.workspaces).toMatchObject([{ name: made.answer.thread.workspace, repositories: [T.repos.api.name], canStart: true, openThreads: 1 }])

    const theirs = await T.repository('theirs', { org: T.c.orgB.id })
    for (const repository of ['nothing', 'nobody/nothing', theirs.name, short(theirs.name)]) expect(await T.refused(kai.tool, 'start_code_thread', { task: TASK, repository })).toMatchObject({ code: 'not_found', message: expect.stringContaining('This repository was not found') })
    const names = (await T.w.t.admin`select name from workspaces where id = ${T.WS.ravi}`) as Array<{ name: string }>
    const other = [await T.refused(kai.tool, 'start_code_thread', { task: TASK, workspace: 'nothing' }), await T.refused(kai.tool, 'start_code_thread', { task: TASK, workspace: T.WS.ravi }), await T.refused(kai.tool, 'start_code_thread', { task: TASK, workspace: names[0]!.name })]
    expect(new Set(other.map(({ code, message }) => `${code} ${message}`)).size).toBe(1)
    expect(await T.refused(kai.tool, 'start_code_thread', { task: TASK })).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('Name the repository') })
  })

  test('two repositories of one name, or two workspaces, are asked back; an archived one starts nothing', async () => {
    const uma = await newcomer('uma')
    const [a, b] = [await T.repository('twin'), await T.repository('twin', { provider: 'gitlab' })]
    await T.w.t.admin`update repositories set full_name = ${'other/twin'} where id = ${b.id}`
    const ws = await T.workspace(uma.person, [a.id, b.id], { name: 'Uma one' })
    await T.workspace(uma.person, [a.id], { name: 'Uma two' })
    const which = await T.refused(uma.tool, 'start_code_thread', { task: TASK, repository: 'twin' })
    expect(which).toMatchObject({ code: 'ambiguous_item', details: { choices: expect.arrayContaining([{ name: a.name, organisation: T.c.orgA.slug }, { name: 'other/twin', organisation: T.c.orgA.slug }]) } })
    expect((await T.use(uma.tool, 'start_code_thread', { task: TASK, repository: 'other/twin' })).answer.thread.workspace).toBe('Uma one')
    expect((await T.refused(uma.tool, 'start_code_thread', { task: TASK, workspace: 'uma' })).code).toBe('ambiguous_item')
    // in a workspace with several repositories the platform asks which one
    expect((await T.refused(uma.tool, 'start_code_thread', { task: TASK, workspace: ws })).code).toBeOneOf(['conflict', 'invalid_input'])
    const old = await T.repository('old', { archived: true })
    await T.workspace(uma.person, [old.id], { name: 'Old things' })
    expect(await T.refused(uma.tool, 'start_code_thread', { task: TASK, repository: 'old' })).toMatchObject({ code: 'conflict', details: { reason: 'repository_archived' } })
  })

  test('the list of workspaces: where they are, what sleeps, where the person only reads, and 30 of more', async () => {
    const zoe = await newcomer('zoe')
    const at = (i: number) => new Date(T.w.clock.now - i * MINUTE)
    await T.workspace(zoe.person, [T.repos.app.id, T.repos.api.id], { name: 'Awake', lastActiveAt: at(1) })
    await T.workspace(zoe.person, [T.repos.app.id], { name: 'Sleeps', state: 'stopped', lastActiveAt: at(2) })
    await T.workspace(T.P.dana, [T.repos.api.id], { name: 'Danas', viewers: [zoe.person], lastActiveAt: at(3) })
    const { answer, text } = await T.use(zoe.tool, 'list_code_workspaces')
    expect(answer.workspaces.map(({ id: _, ...w }) => w)).toEqual([
      { name: 'Awake', organisation: T.c.orgA.slug, state: 'ready', repositories: [T.repos.app.name, T.repos.api.name], canStart: true, openThreads: 0 },
      { name: 'Sleeps', organisation: T.c.orgA.slug, state: 'asleep', repositories: [T.repos.app.name], canStart: true, openThreads: 0 },
      { name: 'Danas', organisation: T.c.orgA.slug, state: 'ready', repositories: [T.repos.api.name], canStart: false, openThreads: 0 },
    ])
    expect(text).toContain('asleep, a thread wakes it')
    expect(text).toContain('; the person only reads there')
    // an asleep one takes a thread; one in which she reads does not
    expect((await T.use(zoe.tool, 'start_code_thread', { task: TASK, workspace: 'Sleeps' })).answer.thread.workspace).toBe('Sleeps')
    expect(await T.refused(zoe.tool, 'start_code_thread', { task: TASK, workspace: 'Danas' })).toMatchObject({ code: 'forbidden' })
    for (let i = 0; i < 30; i += 1) await T.workspace(zoe.person, [], { name: `W${i}` })
    const many = (await T.use(zoe.tool, 'list_code_workspaces')).answer
    expect([many.more, many.workspaces.length, many.workspaces[0]!.name]).toEqual([true, COWORK_MCP_LIMITS.workspaces, 'Awake'])
  })
})

describe('the same request again', () => {
  test('one after the other and at the same moment is one thread, and hears how it stands now', async () => {
    const args = { task: TASK, workspace: T.WS.dana, requestId: 'request-0001' }
    const both = await Promise.all([1, 2, 3].map(() => T.use(dana, 'start_code_thread', args)))
    expect(new Set(both.map(({ answer }) => answer.thread.id)).size).toBe(1)
    const id = both[0]!.answer.thread.id
    await T.jobs(WORK_JOB, id)
    const later = await T.use(dana, 'start_code_thread', args)
    expect(later.answer.thread).toMatchObject({ id, state: 'working' })
    expect([both.filter(({ answer }) => answer.created).length, later.answer.created, later.text.startsWith('This was started before.')]).toEqual([1, false, true])
    expect(((await T.w.t.admin`select count(*)::int as n from cowork_threads where id = ${id} or door_key = ${`mcp:${dana.key}:request-0001`}`) as Array<{ n: number }>)[0]!.n).toBe(1)
    // the answer that is kept for a day has none of the words
    const kept = (await T.w.t.admin`select route_id as route, body_text as body from idempotency_keys where principal_key = ${dana.key} and key = 'request-0001'`.catch(() => null)) as Array<{ body: string }> | null
    if (kept) for (const { body } of kept) expect(body).not.toContain(TASK)
    expect(await T.refused(dana, 'start_code_thread', { ...args, task: 'Something else' })).toMatchObject({ code: 'request_id_reused' })
    // the same id of another sign-in is another request
    const ravi = await T.signIn(T.P.ravi)
    expect((await T.use(ravi, 'start_code_thread', { ...args, workspace: T.WS.ravi })).answer.thread.id).not.toBe(id)

    const send = { thread: id, text: 'Look at the price too.', requestId: 'request-0002' }
    const sent = await Promise.all([1, 2].map(() => T.use(dana, 'send_to_code_thread', send)))
    await T.jobs(WORK_JOB, id)
    const again = await T.use(dana, 'send_to_code_thread', send)
    expect([sent.filter(({ answer }) => answer.sent).length, again.answer.sent, again.text.startsWith('This was sent before.')]).toEqual([1, false, true])
    await T.jobs(WORK_JOB, id)
    expect(sent.every(({ answer }) => answer.thread.id === id)).toBe(true)
    expect(T.at.get(id)!.told.filter((text) => text === 'Look at the price too.')).toHaveLength(1)
  })

  test('at the same moment at two copies of platform-api: one thread, and one message', async () => {
    const [here, there] = [T.app, T.w.app()]
    await there.deps.flags.reread()
    const atBoth = <N extends 'start_code_thread' | 'send_to_code_thread'>(name: N, args: Record<string, unknown>) =>
      Promise.all([here, there, here, there].map((app) => {
        T.app = app
        return T.use(dana, name, args)
      })).finally(() => { T.app = here })
    const started = await atBoth('start_code_thread', { task: TASK, workspace: T.WS.dana, requestId: 'request-both' })
    expect([new Set(started.map(({ answer }) => answer.thread.id)).size, started.filter(({ answer }) => answer.created).length]).toEqual([1, 1])
    const id = started[0]!.answer.thread.id
    await T.jobs(WORK_JOB, id)
    const sent = await atBoth('send_to_code_thread', { thread: id, text: 'And the invoice.', requestId: 'request-both-2' })
    expect(sent.filter(({ answer }) => answer.sent)).toHaveLength(1)
    await T.jobs(WORK_JOB, id)
    expect(T.at.get(id)!.told.filter((text) => text === 'And the invoice.')).toHaveLength(1)
  })

  test('without a request id each call is a new thread', async () => {
    const [a, b] = [await T.use(dana, 'start_code_thread', { task: TASK, workspace: T.WS.dana }), await T.use(dana, 'start_code_thread', { task: TASK, workspace: T.WS.dana })]
    expect(a.answer.thread.id).not.toBe(b.answer.thread.id)
  })
})

describe('what a tool refuses', () => {
  // a call that is refused counts among the changes of an hour as well, so these have a sign-in of their own
  let pat: SignIn
  let desk: string
  beforeAll(async () => {
    const { person, tool } = await newcomer('pat')
    desk = await T.workspace(person, [T.repos.app.id])
    pat = tool
  })

  test('wrong arguments, each by its name, and nothing is started', async () => {
    const count = async () => ((await T.w.t.admin`select count(*)::int as n from cowork_threads where org_id = ${T.A}`) as Array<{ n: number }>)[0]!.n
    const before = await count()
    const base = { task: TASK, repository: 'app' }
    for (const [args, name] of [
      [{ repository: 'app' }, 'task'],
      [{ ...base, task: ' \n ' }, 'task'],
      [{ ...base, task: 7 }, 'task'],
      [{ ...base, task: 'x'.repeat(50_001) }, 'task'],
      [{ ...base, title: 'a\u202Eb' }, 'title'],
      [{ ...base, title: 'two\nlines' }, 'title'],
      [{ ...base, permissionMode: 'everything' }, 'permissionMode'],
      [{ ...base, budgetUsd: 0 }, 'budgetUsd'],
      [{ ...base, requestId: 'x' }, 'requestId'],
      [{ ...base, approve: true }, 'approve'],
      [{ ...base, organisation: 'Not A Slug' }, 'organisation'],
    ] as const) {
      const refusal = await T.refused(pat, 'start_code_thread', args as Record<string, unknown>)
      expect([name, refusal.code, refusal.message.includes(name)]).toEqual([name, 'invalid_input', true])
    }
    expect(await T.refused(pat, 'start_code_thread', { ...base, organisation: 'nobodys-place' })).toMatchObject({ code: 'not_found', message: expect.stringContaining(T.c.orgA.slug) })
    expect(await T.refused(pat, 'start_code_thread', { ...base, budgetUsd: 51 })).toMatchObject({ code: 'conflict', message: expect.stringContaining('50') })
    expect((await T.refused(pat, 'start_code_thread', { ...base, baseBranch: 'a..b' })).code).toBeOneOf(['invalid_input', 'conflict'])
    expect(await count()).toBe(before)
    const id = await working(pat, { workspace: desk })
    for (const args of [{ thread: id }, { thread: id, text: '' }, { text: 'x' }, { thread: id, text: 'x'.repeat(100_001) }, { thread: 'x'.repeat(501), text: 'x' }, { thread: id, text: 'x', approve: 'yes' }]) expect((await T.refused(pat, 'send_to_code_thread', args)).code).toBe('invalid_input')
    for (const args of [{ waitSeconds: 51 }, { waitSeconds: -1 }, { version: 0 }, { waitSeconds: 1.5 }]) expect((await T.refused(pat, 'get_code_thread', { thread: id, ...args })).code).toBe('invalid_input')
  })

  test('an answer while nothing is asked, and an answer to what a person decides in Cowork', async () => {
    const id = await working(pat, { workspace: desk })
    expect(await T.refused(pat, 'send_to_code_thread', { thread: id, text: 'Yes', isAnswer: true })).toMatchObject({ code: 'conflict', details: { reason: 'no_question' } })
    await T.say(id, { needsYou: { reason: 'approval', since: new Date(T.w.clock.now).toISOString() } as never, asks: { text: 'Run `npm publish`?' } as never })
    const { answer, text } = await T.use(pat, 'get_code_thread', { thread: id })
    expect(answer.thread).toMatchObject({ state: 'needs_you', needs: 'approval', answerHere: false })
    expect(text).toContain('A person decides this in Cowork, not you: give them the link.')
    const asked = T.sends.length
    expect(await T.refused(pat, 'send_to_code_thread', { thread: id, text: 'Yes, allow it', isAnswer: true })).toMatchObject({ code: 'needs_person' })
    await T.jobs(WORK_JOB, id)
    expect(T.sends.length).toBe(asked)
  })

  test('a workspace that does not answer: what is known of the thread is still told', async () => {
    const id = await working(pat, { workspace: desk })
    for (const err of [new RunnerCallError('timeout', 'x'), new RunnerCallError('disconnected', 'x')]) {
      T.instead.inside = () => {
        throw err
      }
      const { answer, text } = await T.use(pat, 'read_code_thread_changes', { thread: id })
      expect(answer).toMatchObject({ files: null, more: false, thread: { id, state: 'working' } })
      expect(answer.next.length).toBeGreaterThan(20)
      expect(text).toContain(`Next: ${answer.next}`)
    }
    T.instead.inside = null
    expect((await T.use(pat, 'read_code_thread_changes', { thread: id })).answer).toMatchObject({ files: [], next: expect.stringContaining('no file yet') })
    // one that has not begun
    const { answer: queued } = await T.use(pat, 'start_code_thread', { task: TASK, workspace: desk })
    expect((await T.use(pat, 'read_code_thread_changes', { thread: queued.thread.id })).answer.files).toBeNull()
  })
})

test('stop ends it once, and what comes after says how to go on', async () => {
  const { person, tool: pat } = await newcomer('pia')
  const id = await working(pat, { workspace: await T.workspace(person, [T.repos.app.id]) })
  const { answer, text } = await T.use(pat, 'stop_code_thread', { thread: id })
  expect(answer).toMatchObject({ stopped: true, thread: { state: 'stopped' }, next: expect.stringContaining('send_to_code_thread') })
  expect(text).toStartWith('Stopped. ')
  expect((await T.use(pat, 'stop_code_thread', { thread: id })).answer).toMatchObject({ stopped: false, thread: { state: 'stopped' } })
  const { answer: again } = await T.use(pat, 'send_to_code_thread', { thread: id, text: 'Go on, please.' })
  expect(again.sent).toBe(true)
  await T.jobs(WORK_JOB, id)
  expect((await T.use(pat, 'get_code_thread', { thread: id })).answer.thread!.state).toBe('working')
})
