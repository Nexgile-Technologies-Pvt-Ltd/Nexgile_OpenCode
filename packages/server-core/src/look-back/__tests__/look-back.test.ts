import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chatLookPath, readWorkspaceLook, workspaceLookPath } from '@nexgile/shared/look-back/node'
import { updateProject } from '@nexgile/shared/projects'
import { DECIDED, OnlyThoughtError } from '../look-back'
import { Chat, EDDIE, MIA, OLIVIA, voucherChat, World } from './world'

let world: World
beforeEach(() => { world = new World() })
afterEach(() => { world.end() })

const inShop = () => ({ projectId: world.project.id })

describe('looking back at a chat', () => {
  it('shows the numbers at once, and the words when the model has said them', async () => {
    world.add('a', voucherChat(), inShop())
    world.merged.add('a')
    let say = (_: string) => {}
    const said = world.answer
    world.answer = question => new Promise(resolve => { say = () => resolve(said(question) as string) })
    const first = await world.look.make('ws', 'a', MIA, { language: 'en' })
    expect(first).toMatchObject({ words: { state: 'asking', good: '', detour: '' }, isMerged: true, cost: { total: 1.27, chat: 1.27, hasNoPrice: false }, numbers: { steps: 13, turns: 1 } })
    expect(first!.proposals.map(({ kind, target }) => [kind, target])).toEqual([['instructions', 'workstream'], ['environment', 'service']])
    say('')
    await world.look.idle()
    const view = await world.look.view('ws', 'a', EDDIE)
    expect(view).toMatchObject({ words: { state: 'made', good: 'Wrote the failing test first.', detour: 'Ran `npm test` four times before the database was there.' } })
    expect(view!.proposals.map(({ text }) => text)).toEqual(['Tests need the database: run `npm run db` first.', 'Start PostgreSQL with the workspace'])
    expect(world.asked).toHaveLength(1)
    expect(world.asked[0]).toMatchObject({ person: 'mia', maxTokens: 3_900 })
  })

  it('asks no model twice for the same, and again when another detour came', async () => {
    const chat = voucherChat()
    world.add('a', chat)
    await world.made('a')
    await world.made('a', EDDIE)
    expect(world.asked).toHaveLength(1)
    world.add('a', chat.says('Thanks!').answers('You are welcome'))
    expect((await world.look.view('ws', 'a', MIA))!.words.state).toBe('open')
    expect((await world.made('a')).words).toMatchObject({ state: 'made', good: 'Wrote the failing test first.' })
    expect(world.asked).toHaveLength(1)
    world.add('a', chat.says('No, you forgot the tax').answers('Done'))
    await world.made('a')
    expect(world.asked).toHaveLength(2)
  })

  it('asks nothing about a chat that went well, one of two messages, and one that works', async () => {
    world.add('well', new Chat().says('Rename it').tool('Read', { file_path: 'a.ts' }).tool('Edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' }).run('npm test', { result: 'Tests:       3 passed, 3 total' }).answers('Done'))
    expect(await world.made('well')).toMatchObject({ words: { state: 'plain' }, proposals: [], numbers: { good: [{ kind: 'tests_passed' }, { kind: 'small_change' }] } })
    world.add('two', new Chat().says('Hello').answers('Hello'))
    expect(await world.made('two')).toMatchObject({ words: { state: 'plain' }, proposals: [] })
    world.add('works', voucherChat(), { isWorking: true })
    expect(await world.made('works')).toMatchObject({ words: { state: 'open' }, isWorking: true })
    expect(existsSync(chatLookPath(world.chats.get('works')!.path))).toBe(false)
    expect(world.asked).toEqual([])
  })

  it('has its numbers and its own proposals without a model, and for a chat that cost too little', async () => {
    world.hasModel = false
    world.add('a')
    expect(await world.made('a')).toMatchObject({ words: { state: 'none' }, proposals: [{ by: 'record', line: { first: 'npm run db' } }, { service: 'postgres' }], numbers: { detours: [{ times: 4 }] } })
    world.hasModel = true
    world.add('b', voucherChat(), { usd: 0.01 })
    expect(await world.made('b')).toMatchObject({ words: { state: 'small' } })
    expect(world.asked).toEqual([])
  })

  it('says why a model gave no answer, counts what it cost, and tries again when somebody asks', async () => {
    world.add('a')
    const answers: [string, () => Promise<string>][] = [
      ['busy', () => Promise.reject(new Error('429 too many requests'))], ['slow', () => Promise.reject(new Error('Request timed out'))], ['away', () => Promise.reject(new Error('ECONNREFUSED'))],
      ['budget', () => Promise.reject(new Error('The budget for this month is used up'))], ['shape', async () => '{"good": "It was'], ['shape', async () => ''],
    ]
    for (const [trouble, answer] of answers) {
      world.answer = answer
      expect((await world.made('a', MIA, { isAgain: true })).words).toMatchObject({ state: 'failed', trouble })
      expect((await world.made('a')).words).toMatchObject({ state: 'failed', trouble })
    }
    expect(world.asked).toHaveLength(answers.length)
    // The numbers and the program's own proposals stand
    expect((await world.look.view('ws', 'a', MIA))!.proposals).toHaveLength(2)
    expect(JSON.parse(readFileSync(chatLookPath(world.chats.get('a')!.path), 'utf8')).usd).toBeCloseTo(0.008, 9)
  })

  it('counts what a model thought that never came to an answer', async () => {
    world.add('a')
    world.answer = () => Promise.reject(new OnlyThoughtError('thought until its limit'))
    expect((await world.made('a')).words).toMatchObject({ state: 'failed', trouble: 'thought' })
    const { maxTokens } = world.asked[0]!
    expect(maxTokens).toBeGreaterThan(900)
    expect(JSON.parse(readFileSync(chatLookPath(world.chats.get('a')!.path), 'utf8')).usd).toBeGreaterThan(maxTokens * 1.1 / 1e6)
  })

  it('all looks at one chat together stay below their share of what it cost', async () => {
    const chat = new Chat().says('Go')
    world.prices = { input: 3, output: 15 }
    let spent = 0
    // The dearest answer that the question allows
    world.cost = ({ system, prompt, maxTokens }) => {
      const usd = ((system.length + prompt.length) / 3 * 3 + maxTokens * 15) / 1e6
      spent += usd
      return usd
    }
    for (let turn = 0; turn < 12; turn++) {
      chat.run('make', { failed: true, result: 'cc: not found', usd: 0.05 }).run('make', { failed: true, result: 'cc: not found', usd: 0.05 }).answers('No').says('No, not so')
      world.add('a', chat)
      await world.made('a')
      expect(spent).toBeLessThanOrEqual(0.03 * chat.around.usd)
    }
    expect(world.asked.length).toBeGreaterThan(1)
  })

  it('a program that ended while it asked says so, and leaves a chat that was deleted deleted', async () => {
    world.add('a')
    world.answer = () => new Promise(() => {})
    await world.look.make('ws', 'a', MIA)
    world.start()
    expect((await world.look.view('ws', 'a', MIA))!.words).toMatchObject({ state: 'failed', trouble: 'ended' })
    world.answer = async () => { rmSync(world.chats.get('b')!.path, { recursive: true }); return '{"good":"","detour":"","proposals":[]}' }
    world.add('b')
    await world.look.make('ws', 'b', MIA)
    await world.look.idle()
    expect(existsSync(world.chats.get('b')!.path)).toBe(false)
  })

  it('knows no chat of another workspace', async () => {
    world.add('a')
    for (const [workspace, chat] of [['other', 'a'], ['ws', 'b']] as const) {
      expect(await world.look.view(workspace, chat, OLIVIA)).toBeNull()
      expect(await world.look.make(workspace, chat, OLIVIA)).toBeNull()
      expect(await world.look.answer(workspace, chat, 'x', { answer: 'take', target: 'ask' }, OLIVIA)).toBeNull()
    }
  })
})

describe('taking a proposal over', () => {
  const taken = async (kind: string, person = MIA, id = 'a') => {
    const view = (await world.look.view('ws', id, person))!
    const { id: proposal, target } = view.proposals.find(one => one.kind === kind)!
    return { view: await world.look.answer('ws', id, proposal, { answer: 'take', target }, person), proposal, target }
  }

  it('writes it once, says so once, and makes it in no other chat again', async () => {
    world.add('a', voucherChat(), inShop())
    await world.made('a')
    const { view, proposal, target } = await taken('instructions')
    expect(world.details()).toBe('- Tests need the database: run `npm run db` first.')
    expect(view!.proposals.map(({ kind }) => kind)).toEqual(['environment'])
    expect(view!.taken).toMatchObject([{ target: 'workstream', proposal: { kind: 'instructions' } }])
    expect(world.acts).toMatchObject([{ change: 'taken', target: 'workstream', sessionId: 'a', by: 'mia' }])
    // Pressed twice, and in another window
    await world.look.answer('ws', 'a', proposal, { answer: 'take', target }, MIA)
    await world.look.answer('ws', 'a', proposal, { answer: 'take', target }, EDDIE)
    expect(world.details()).toBe('- Tests need the database: run `npm run db` first.')
    expect(world.acts).toHaveLength(1)
    await expect(world.look.answer('ws', 'a', proposal, { answer: 'no', target }, EDDIE)).rejects.toThrow(DECIDED)
    // The next chat with the same detour, in the same workstream
    world.add('b', voucherChat(), inShop())
    expect((await world.made('b')).proposals.map(({ kind }) => kind)).toEqual(['environment'])
    expect(world.asked[1]!.prompt).toContain('- Tests need the database: run `npm run db` first.')
  })

  it('a no holds for the workstream, and says nothing about another folder', async () => {
    world.add('a', voucherChat(), inShop())
    const view = await world.made('a')
    const { id, target } = view.proposals[0]!
    expect((await world.look.answer('ws', 'a', id, { answer: 'no', target }, MIA))!.proposals.map(({ kind }) => kind)).toEqual(['environment'])
    expect(world.acts).toMatchObject([{ change: 'declined' }])
    expect(world.details()).toBe('')
    world.add('b', voucherChat(), inShop())
    expect((await world.made('b')).proposals.map(({ kind }) => kind)).toEqual(['environment'])
    world.add('c')
    expect((await world.made('c')).proposals.map(({ kind, target }) => [kind, target])).toEqual([['instructions', 'folder'], ['environment', 'service']])
  })

  it('takes the words that the person saw, on one line, and not too many', async () => {
    world.hasModel = false
    world.add('a', voucherChat(), inShop())
    const { id, target } = (await world.made('a')).proposals[0]!
    await expect(world.look.answer('ws', 'a', id, { answer: 'take', target, text: 'x'.repeat(401) }, MIA)).rejects.toThrow('at most 400')
    await world.look.answer('ws', 'a', id, { answer: 'take', target, text: 'Vor `npm test`\n zuerst `npm run db`.' }, MIA)
    expect(world.details()).toBe('- Vor `npm test` zuerst `npm run db`.')
    world.add('b', voucherChat(), inShop())
    expect((await world.made('b')).proposals.map(({ kind }) => kind)).toEqual(['environment'])
  })

  it('refuses a proposal that is not there, and one that goes somewhere else than the person saw', async () => {
    world.add('a', voucherChat(), inShop())
    const { id } = (await world.made('a')).proposals[0]!
    await expect(world.look.answer('ws', 'a', 'instructions-nothing', { answer: 'take', target: 'workstream' }, MIA)).rejects.toThrow('not there any more')
    await expect(world.look.answer('ws', 'a', id, { answer: 'take', target: 'ask' }, MIA)).rejects.toThrow('not there any more')
    expect(world.details()).toBe('')
    expect(readWorkspaceLook(world.root).decisions).toEqual([])
  })

  it('goes back for 30 days, once, and is not made again', async () => {
    world.add('a', voucherChat(), inShop())
    await world.made('a')
    const { view, target } = await taken('instructions')
    updateProject(world.root, world.project.slug, { details: `${world.details()}\n- Prices are in cents.` })
    const { id } = view!.taken[0]!
    expect(() => world.look.undo(world.workspace, id, 'ask', EDDIE)).toThrow()
    world.look.undo(world.workspace, id, target, EDDIE)
    world.look.undo(world.workspace, id, target, EDDIE)
    expect(world.details()).toBe('- Prices are in cents.')
    expect(world.acts.map(({ change, by }) => [change, by])).toEqual([['taken', 'mia'], ['undone', 'eddie']])
    expect(new Set(world.acts.map(({ key }) => key)).size).toBe(2)
    expect((await world.look.view('ws', 'a', MIA))).toMatchObject({ taken: [], proposals: [{ kind: 'environment' }] })
    const later = await taken('environment')
    expect(world.services.get('postgres')).toBe(true)
    world.now += 31 * 86_400_000
    expect((await world.look.view('ws', 'a', MIA))!.taken).toEqual([])
    expect(() => world.look.undo(world.workspace, later.view!.taken[0]!.id, 'service', MIA)).toThrow('no longer')
  })

  it('a better way to ask is a person\'s own', async () => {
    const chat = () => new Chat().says('Fix the total').tool('Grep', { pattern: 'total' }).answers('Which one?').says('It is 0.00 with a voucher, in `src/cart.ts`').answers('Done')
    world.add('a', chat())
    await world.made('a')
    await taken('ask')
    expect(world.look.state(world.workspace, MIA).asks).toMatchObject([{ part: 'place' }])
    expect(world.look.state(world.workspace, EDDIE).asks).toEqual([])
    expect((await world.look.view('ws', 'a', MIA))).toMatchObject({ proposals: [], taken: [{ target: 'ask' }] })
    expect((await world.look.view('ws', 'a', EDDIE))).toMatchObject({ proposals: [{ kind: 'ask' }], taken: [] })
    const { id } = (await world.look.view('ws', 'a', MIA))!.taken[0]!
    expect(() => world.look.undo(world.workspace, id, 'ask', EDDIE)).toThrow()
    world.look.undo(world.workspace, id, 'ask', MIA)
    expect(world.look.state(world.workspace, MIA).asks).toEqual([])
    // Beside the box it goes by its own id, also long after
    await taken('ask', EDDIE)
    world.now += 40 * 86_400_000
    world.look.setForAll(world.workspace, true, MIA)
    const [line] = world.look.state(world.workspace, EDDIE).asks
    expect(() => world.look.undo(world.workspace, line!.id, 'ask', MIA)).toThrow()
    world.look.undo(world.workspace, line!.id, 'ask', EDDIE)
    expect(world.look.state(world.workspace, EDDIE).asks).toEqual([])
    expect(world.acts.at(-1)).toMatchObject({ change: 'undone', target: 'ask', by: 'eddie' })
  })

  it('offers the account memory only to the owner of the workspace', async () => {
    world.answer = () => JSON.stringify({ good: '', detour: '', proposals: [{ kind: 'memory', text: 'The shop sells only in euro.', step: 3 }] })
    world.add('a')
    await world.made('a')
    expect((await world.look.view('ws', 'a', OLIVIA))!.proposals.map(({ kind }) => kind)).toContain('memory')
    expect((await world.look.view('ws', 'a', MIA))!.proposals.map(({ kind }) => kind)).not.toContain('memory')
  })

  it('what the instructions say already is not proposed', async () => {
    updateProject(world.root, world.project.slug, { details: 'Before the tests: `npm run db`, they need the database.' })
    world.add('a', voucherChat(), inShop())
    expect((await world.made('a')).proposals.map(({ kind }) => kind)).toEqual(['environment'])
  })
})

describe('several chats of a workstream', () => {
  it('joins what they propose, the most frequent first, without a person\'s name', async () => {
    world.add('a', voucherChat(), inShop())
    world.add('b', voucherChat(true), inShop())
    world.add('c', new Chat().says('Go').run('cat a.json | jq .x', { failed: true, result: 'bash: jq: command not found' }).run('cat a.json | jq .x', { failed: true, result: 'bash: jq: command not found' }).run('ls').answers('Hm'), inShop())
    world.add('other')
    for (const id of ['a', 'b', 'c', 'other']) await world.made(id)
    const together = await world.look.workstream(world.workspace, world.project, MIA)
    expect(together.chats).toBe(3)
    expect(together.proposals.map(({ kind, times, from }) => [kind, times, from.map(({ sessionId }) => sessionId).sort().join('')])).toEqual([['instructions', 2, 'ab'], ['environment', 2, 'ab'], ['environment', 1, 'c']])
    expect(together.proposals[0]!.names).toEqual({ a: 'Chat a', b: 'Chat b' })
    expect(JSON.stringify(together)).not.toMatch(/mia|eddie/i)
    const [first] = together.proposals
    await world.look.answer('ws', first!.from[0]!.sessionId, first!.from[0]!.proposalId, { answer: 'take', target: first!.target }, MIA)
    expect(await world.look.workstream(world.workspace, world.project, MIA)).toMatchObject({ proposals: [{ kind: 'environment' }, { kind: 'environment' }], taken: [{ target: 'workstream' }] })
  })

  it('is empty before the first look, and passes over a file that cannot be read', async () => {
    world.add('a', voucherChat(), inShop())
    expect(await world.look.workstream(world.workspace, world.project, MIA)).toMatchObject({ chats: 0, proposals: [], taken: [] })
    await world.made('a')
    world.add('b', voucherChat(), inShop())
    writeFileSync(chatLookPath(world.chats.get('b')!.path), '{"version":')
    expect(await world.look.workstream(world.workspace, world.project, MIA)).toMatchObject({ chats: 1 })
  })

  it('reads 1,000 chats in a moment', async () => {
    await (async () => { world.add('first', voucherChat(), inShop()); await world.made('first') })()
    const made = readFileSync(chatLookPath(world.chats.get('first')!.path), 'utf8')
    for (let index = 0; index < 1_000; index++) {
      const { path } = world.add(`c${index}`, voucherChat(), inShop())
      writeFileSync(chatLookPath(path), made.replaceAll('npm run db', `npm run db${index % 50}`).replaceAll('instructions-', `instructions-${index % 50}-`))
    }
    const begun = performance.now()
    const together = await world.look.workstream(world.workspace, world.project, MIA)
    expect(performance.now() - begun).toBeLessThan(1_500)
    expect(together).toMatchObject({ chats: 1_001 })
    expect(together.proposals).toHaveLength(50)
  })
})

describe('what is kept', () => {
  it('a file that cannot be read is said, and not written over', async () => {
    world.add('a', voucherChat(), inShop())
    writeFileSync(workspaceLookPath(world.root), '{"version":2}')
    await expect(world.look.view('ws', 'a', MIA)).rejects.toThrow('newer version')
    writeFileSync(workspaceLookPath(world.root), 'oh')
    expect(() => world.look.setForAll(world.workspace, true, MIA)).toThrow('cannot be read')
    expect(readFileSync(workspaceLookPath(world.root), 'utf8')).toBe('oh')
    // it is there and does not open
    rmSync(workspaceLookPath(world.root))
    mkdirSync(workspaceLookPath(world.root))
    expect(() => world.look.setForAll(world.workspace, true, MIA)).toThrow('cannot be read')
  })

  it('looks at every chat only where somebody turned it on, and says who did only to the audit log', () => {
    expect(world.look.state(world.workspace, MIA)).toEqual({ isForAll: false, asks: [] })
    expect(world.look.setForAll(world.workspace, true, MIA)).toEqual({ isForAll: true, asks: [] })
    world.look.setForAll(world.workspace, true, EDDIE)
    expect(world.look.forAll(world.workspace)).toEqual({ person: 'mia' })
    world.look.setForAll(world.workspace, false, EDDIE)
    expect(world.look.forAll(world.workspace)).toBeNull()
    expect(world.acts.map(({ change, by }) => [change, by])).toEqual([['on_for_all', 'mia'], ['off_for_all', 'eddie']])
  })
})
