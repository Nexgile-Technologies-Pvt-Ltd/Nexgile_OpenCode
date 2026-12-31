/** The seven calls with tools that do strange things (REM-2). What a usual server does, and the trial before it is joined: `tools.test.ts`. */
import { describe, expect, test } from 'bun:test'
import type { MemoryRequest } from '@nexgile/agent-spec/memory-service'
import type { JsonObject } from '../../../../contracts/index.ts'
import { fastClock } from '../../__tests__/world.ts'
import { NoRoomThere, ServiceProblem } from '../../service.ts'
import { doorOf, doorWithKeys, lineOf, type WholeJoin } from '../door.ts'
import { OtherTool, ToolError } from '../server.ts'
import { Scripted, tool, type Tools } from './scripted.ts'

const AREA = 'nexgile-0199aaaa-bbbb-7ccc-8ddd-eeeeffff0001'
const [OWNER, OTHER] = ['a'.repeat(40), 'b'.repeat(40)]
const MEMORY = 'memory-0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000'
const clock = { now: () => new Date('2027-03-01T10:00:00Z') }
const signal = new AbortController().signal

type Kept = { id: unknown; text: unknown }
const entry = (number: number, { owner = OWNER, stamp = 1, text = `Text ${number}.`, id = `t-${number}` as unknown, behind = '' } = {}): Kept => ({ id, text: `${text}\n${lineOf(AREA, `${MEMORY}/${number}`, owner, stamp)}${behind}` })
const many = (count: number): Kept[] => Array.from({ length: count }, (_, number) => entry(number + 1))
const idOf = (number: number, owner = OWNER): string => `${owner}.${MEMORY}/${number}`
const JOIN: WholeJoin = {
  write: tool('add', { text: '{text}', user: '{owner}' }),
  list: { ...tool('list', { user: '{owner}', limit: '{most}' }), entries: 'items', id: 'id', text: 'text' },
  delete: tool('delete', { id: '{id}' }),
}
const listing = (give: JsonObject, more: Partial<WholeJoin['list']> = {}): WholeJoin => ({ ...JOIN, list: { ...JOIN.list, give: { user: '{owner}', limit: '{most}', ...give }, ...more } })
function doorWith(tools: Tools, join = JOIN) {
  const server = new Scripted(tools)
  const door = doorOf(server, join, clock)
  const ask = (call: MemoryRequest['call'], of: Partial<MemoryRequest['of']> = {}, body: JsonObject = {}) => door({ call, body, of: { area: AREA, ...of } } as MemoryRequest, signal)
  /** The whole list, page after page, as the Runtime reads it. */
  const all = async (): Promise<string[]> => {
    const texts: string[] = []
    for (let [after, more]: [string | null, boolean] = [null, true]; more; more = after !== null) {
      const { json } = await ask('list', { owner: OWNER, ...(after !== null && { after }) })
      const { entries, next } = json as { entries: Array<{ text: string }>; next: string | null }
      texts.push(...entries.map(({ text }) => text))
      after = next
    }
    return texts
  }
  const read = async (number: number): Promise<unknown> => { const { status, json } = await ask('read', { id: idOf(number) }); return status === 200 ? (json as { text: string }).text : status }
  return { server, ask, all, read }
}

describe('what stands there', () => {
  test('a text to which somebody has added something is another text, before the line of the Runtime and behind it', async () => {
    const door = doorWith({ list: () => ({ items: [entry(1), entry(2, { behind: ' And a cat.' }), entry(3, { text: 'Added. Text 3.' })] }) })
    expect(await door.all()).toEqual(['Text 1.', 'Text 2. And a cat.', 'Added. Text 3.'])
  })
  test('an id in another form than when the tools were joined is said, and no entry is taken for one without an id', async () => {
    const door = doorWith({ list: () => ({ items: [entry(1, { id: { is: 't-1' } })] }) })
    await expect(door.all()).rejects.toThrow('The id of an entry is not where it was when the tools were joined.')
  })
  test('an answer without the list is a server that has changed, and not an empty list', async () => {
    const door = doorWith({ list: () => ({ notes: [entry(1)] }) })
    await expect(door.all()).rejects.toThrow('The list of the entries is not where it was when the tools were joined.')
    await expect(door.read(1)).rejects.toThrow('The list of the entries is not where it was')
  })
  test('the same entry twice, because an answer was lost: it is one, and the later text holds', async () => {
    const door = doorWith({ list: () => ({ items: [entry(1, { text: 'Has a dog.' }), entry(1, { text: 'Has two dogs.', stamp: 5, id: 't-9' }), entry(2), entry(1, { text: 'Has no dog.', stamp: 3, id: 't-7' })] }) })
    expect([await door.all(), await door.read(1)]).toEqual([['Has two dogs.', 'Text 2.'], 'Has two dogs.'])
  })
})

describe('a list that has more than it shows', () => {
  test('as many as were asked for, and no way to the next ones: nobody takes it for the whole list', async () => {
    expect(await doorWith({ list: () => ({ items: many(99) }) }).all()).toHaveLength(99)
    await expect(doorWith({ list: () => ({ items: many(100) }) }).all()).rejects.toThrow('Its list ends after 100 entries, and nobody has joined how to come to the ones after them.')
  })
  test('a tool that does not know its field for the page gives the same page again: that is its end, and not more entries', async () => {
    const door = doorWith({ list: () => ({ items: many(3) }) }, listing({ page: '{page}' }))
    expect([await door.all(), door.server.turns.length]).toEqual([['Text 1.', 'Text 2.', 'Text 3.'], 2])
    const full = doorWith({ list: () => ({ items: many(100) }) }, listing({ page: '{page}' }))
    await expect(full.all()).rejects.toThrow('Its list ends after 100 entries')
  })
  test('what leads to the next page is found by its name when nobody has said where it stands, also when only a full page has it', async () => {
    const pages = (named: (next: string | null, now: string) => object) => doorWith({ list: ({ cursor = '1' }) => ({ items: [entry(Number(cursor), { text: 'Text {"next":"p-9"}' })], ...named(Number(cursor) < 3 ? String(Number(cursor) + 1) : null, String(cursor)) }) }, listing({ cursor: '{next}' }))
    const NAMES: Array<[what: string, named: (next: string | null, now: string) => object]> = [
      ['left out on the last page', (next) => (next === null ? {} : { nextCursor: next })],
      ['null on the last page', (next) => ({ next })],
      ['empty on the last page', (next) => ({ next_page_token: next ?? '' })],
      ['in a part of its own', (next) => ({ paging: { more: next !== null, after: 'x', next } })],
      ['called like the mark of this page', (next) => ({ cursor: next })],
      ['beside the mark of this page', (next, now) => ({ cursor: now, ...(next !== null && { nextCursor: next }) })],
    ]
    for (const [what, named] of NAMES) expect([what, (await pages(named).all()).length]).toEqual([what, 3])
    // an empty one is the end, and the mark of this page is not taken for it
    const marked = pages((next, now) => ({ cursor: now, nextCursor: next ?? '' }))
    expect([(await marked.all()).length, marked.server.turns.length]).toEqual([3, 3])
    // what an entry says about its own next one is not it
    const chained = doorWith({ list: ({ cursor }) => { if (cursor !== undefined) throw new ToolError('list', 'No such page.'); return { items: [{ ...entry(1), next: 't-2' }, { ...entry(2), next: 't-3' }] } } }, listing({ cursor: '{next}' }))
    expect(await chained.all()).toHaveLength(2)
    // under a name that nobody knows it is not found
    expect(await pages((next) => ({ bookmark: next })).all()).toHaveLength(1)
  })
  test('a list that names two pages in turn again and again ends with a word about it', async () => {
    const door = doorWith({ list: ({ cursor }) => (cursor === 'p-2' ? { items: [entry(2)], more: 'p-1' } : { items: [entry(1)], more: 'p-2' }) }, listing({ cursor: '{next}' }, { next: 'more' }))
    const said = await door.read(3).catch((error: unknown) => (error as Error).message)
    expect([said, door.server.turns.length < 10]).toEqual(['Its list has no end: it names a page that was there before.', true])
  })
})

describe('the same list for two who ask at once', () => {
  test('when it did not come for the one who began, the other asks anew', async () => {
    const door = doorWith({ list: (_, turn) => { if (turn === 1) throw new ServiceProblem('away', 'It did not answer in time.'); return { items: [entry(1), entry(2)] } } })
    expect(await Promise.all([door.read(1), door.read(2)])).toEqual(['Text 1.', 'Text 2.'])
  })
  test('a key that is refused is refused for both, and nobody asks again', async () => {
    const door = doorWith({ list: () => { throw new ServiceProblem('key', 'It does not take the key (401).') } })
    expect((await Promise.allSettled([door.read(1), door.read(2)])).map(({ status }) => status)).toEqual(['rejected', 'rejected'])
    expect(door.server.turns).toEqual(['list'])
  })
})

describe('a tool that says no to a deletion', () => {
  const refuses = (what: (kept: Kept[], id: unknown) => void, begin = [entry(1), entry(2)]) => {
    const kept = begin
    return { kept, ...doorWith({ list: () => ({ items: kept }), delete: ({ id }) => { what(kept, id); throw new ToolError('delete', 'No.') } }) }
  }
  const remove = (kept: Kept[], id: unknown): void => void kept.splice(kept.findIndex((one) => one.id === id), 1)

  test('and the entry still stands there: it is not called deleted', async () => {
    await expect(refuses(() => {}).ask('delete', { id: idOf(1) })).rejects.toThrow('It answers an error to "delete".')
  })
  test('and it is gone all the same: that is what was wanted', async () => {
    const door = refuses(remove)
    expect([(await door.ask('delete', { id: idOf(1) })).status, door.kept.map(({ id }) => id)]).toEqual([200, ['t-2']])
  })
  test('because somebody has put another one of the same name in its place: that one goes too', async () => {
    let turn = 0
    const kept = [entry(1)]
    const door = doorWith({
      list: () => ({ items: kept }),
      delete: ({ id }) => {
        if (++turn > 1) return { items: kept.splice(kept.findIndex((one) => one.id === id), 1) }
        kept[0] = entry(1, { id: 't-9', stamp: 2 })
        throw new ToolError('delete', 'There is no t-1.')
      },
    })
    expect([(await door.ask('delete', { id: idOf(1) })).status, kept, door.server.turns.filter((one) => one === 'delete').length]).toEqual([200, [], 2])
  })
  test('nothing of another person is looked at for it', async () => {
    const door = refuses(remove, [entry(1), entry(1, { owner: OTHER, id: 't-7' })])
    expect([(await door.ask('delete', { id: idOf(1) })).status, door.kept.map(({ id }) => id)]).toEqual([200, ['t-7']])
  })
})

describe('an entry that somebody deletes there while it is changed here', () => {
  const CHANGE: WholeJoin = { ...JOIN, change: tool('update', { id: '{id}', text: '{text}' }) }
  const NEW = { text: 'Another text.', until: '2027-04-01T00:00:00.000Z' }
  test('before the tool is asked: the list of a moment ago is not believed', async () => {
    const kept = [entry(1)]
    const door = doorWith({ list: () => ({ items: kept }), update: () => ({}) }, CHANGE)
    expect(await door.read(1)).toBe('Text 1.')
    kept.pop()
    expect([(await door.ask('change', { id: idOf(1) }, NEW)).status, door.server.turns]).toEqual([404, ['list', 'list']])
  })
  test('in the moment in which it is asked: it is gone, and nothing is written there to find out why the tool says no', async () => {
    const door = doorWith({ list: (_, turn) => ({ items: turn === 1 ? [entry(1)] : [] }), update: () => { throw new ToolError('update', 'There is no t-1.') } }, CHANGE)
    expect([(await door.ask('change', { id: idOf(1) }, NEW)).status, door.server.turns]).toEqual([404, ['list', 'update', 'list']])
  })
  test('without a tool that changes: the new text stands there, and is not taken for the one of somebody else', async () => {
    const kept: Kept[] = [entry(1)]
    const door = doorWith({
      list: () => ({ items: kept }),
      add: ({ text }) => void kept.splice(0, 1, { id: 't-5', text }),
      delete: ({ id }) => { if (id === 't-1') throw new ToolError('delete', 'There is no t-1.'); kept.pop() },
    })
    expect([(await door.ask('change', { id: idOf(1) }, NEW)).status, kept.map(({ id }) => id)]).toEqual([200, ['t-5']])
  })
})

describe('a tool that says no when a person is to be forgotten', () => {
  const forgets = (kept: Kept[]) => doorWith({ list: () => ({ items: kept }), forget: () => { throw new ToolError('forget', 'There is nothing.') } }, { ...JOIN, forget: tool('forget', { user: '{owner}' }) }).ask('forget', { owner: OWNER })
  test('because nothing is there: that is what was wanted, whatever others have there', async () => {
    expect((await forgets([entry(1, { owner: OTHER })])).status).toBe(200)
  })
  test('and something of the person is still there: it is not called forgotten', async () => {
    await expect(forgets([entry(1, { owner: OTHER }), entry(2)])).rejects.toThrow('It answers an error to "forget".')
  })
})

describe('an id that no entry has', () => {
  test('asks the server all the same, so that a wrong key is found', async () => {
    const [right, wrong] = [doorWith({ list: () => ({ items: many(2) }) }), doorWith({ list: () => { throw new ServiceProblem('key', 'It does not take the key (401).') } })]
    expect([(await right.ask('read', { id: 'nobody' })).status, right.server.turns]).toEqual([404, ['list']])
    for (const call of ['read', 'delete'] as const) await expect(wrong.ask(call, { id: 'nobody' })).rejects.toThrow('It does not take the key (401).')
  })
})

describe('the trial, with the key, with a wrong one and with none', () => {
  const fast = fastClock({ from: Date.now(), times: 50 })
  /** `list`: what the tool does when it is asked for the so-manieth time, with each of the three keys. */
  function trial(does: Partial<Record<'right' | 'wrong' | 'none', (turn: number) => unknown>>) {
    const of = (as: 'right' | 'wrong' | 'none') => new Scripted({ list: (_, turn) => (does[as] ?? (() => ({ items: many(1) })))(turn) })
    const servers = { right: of('right'), wrong: of('wrong'), none: of('none') }
    const door = doorWithKeys(servers, JOIN, fast)
    return { servers, read: (as?: 'wrong' | 'none') => door({ call: 'read', of: { area: AREA, id: idOf(1) } } as MemoryRequest, signal, as && { as }) }
  }
  const throwing = (error: Error) => () => { throw error }

  test('a refusal has many forms: 401, a tool that says no, or tools that nobody else sees', async () => {
    const [byTool, hidden] = [trial({ wrong: throwing(new ToolError('list', 'Who are you?')), none: throwing(new OtherTool('away', 'It has no tool "list" any more.')) }), trial({ wrong: throwing(new ServiceProblem('key', 'It does not take the key (401).')) })]
    expect([(await byTool.read()).status, (await byTool.read('wrong')).status, (await byTool.read('none')).status, (await hidden.read('wrong')).status, (await hidden.read('none')).status]).toEqual([200, 401, 401, 401, 200])
  })
  test('with the right key the same is a mistake of the server, with its words', async () => {
    await expect(trial({ right: throwing(new ToolError('list', 'The plan is over.')) }).read()).rejects.toThrow('It answers an error to "list": "The plan is over."')
    await expect(trial({ right: throwing(new OtherTool('away', 'It has no tool "list" any more.')) }).read()).rejects.toThrow('It has no tool "list" any more.')
    await expect(trial({ wrong: throwing(new ServiceProblem('away', 'It did not answer in time.')) }).read('wrong')).rejects.toThrow('It did not answer in time.')
  })
  test('a server that asks for patience gets it, eight times at most, and one without room does not', async () => {
    const busy = (waits: number) => (turn: number) => { if (turn <= waits) throw new ServiceProblem('busy', 'It asks for patience.', 100); return { items: many(1) } }
    const [soon, never, full] = [trial({ right: busy(3) }), trial({ right: busy(99) }), trial({ right: throwing(new NoRoomThere('busy', 'It takes no new entries.', 100)) })]
    expect([(await soon.read()).status, soon.servers.right.turns.length]).toEqual([200, 4])
    await expect(never.read()).rejects.toThrow('It asks for patience.')
    await expect(full.read()).rejects.toThrow('It takes no new entries.')
    expect([never.servers.right.turns.length, full.servers.right.turns.length]).toEqual([9, 1])
  })
})

describe('a tool that does not take a text', () => {
  const until = '2027-04-01T10:00:00.000Z'
  const body = (number: number, text: string): JsonObject => ({ key: `${MEMORY}/${number}`, owner: OWNER, memory: MEMORY, text, at: '2027-03-01T10:00:00.000Z', until })
  /** A server that keeps what it is given, unless `refuses` says no to the text. */
  function keeping(refuses: (text: string) => string | null, join = JOIN, begin: Kept[] = []) {
    const kept = [...begin]
    let last = 100
    const take = (text: unknown): string => { const no = refuses(text as string); if (no !== null) throw new ToolError('add', no); return text as string }
    return {
      kept,
      texts: () => kept.map(({ text }) => (text as string).split('\n')[0]),
      ...doorWith({
        add: ({ text }) => { kept.push({ id: `t-${++last}`, text: take(text) }); return { ok: true } },
        edit: ({ id, text }) => { kept.find((one) => one.id === id)!.text = take(text); return { ok: true } },
        list: () => ({ items: kept }),
        delete: ({ id }) => { kept.splice(kept.findIndex((one) => one.id === id), 1); return { ok: true } },
      }, join),
    }
  }
  const caught = async (work: Promise<unknown>) => (await work.catch((error: unknown) => error)) as ServiceProblem & { said?: string }

  test('and takes another one: this entry alone stays with the Runtime, and nothing of the trial is left there', async () => {
    const door = keeping((text) => (text.startsWith('Secret') ? 'Not this one.' : null))
    const error = await caught(door.ask('write', {}, body(1, 'Secret.')))
    expect([error.code, error.message, error.said, door.kept]).toEqual(['refused', 'It answers an error to "add".', 'Not this one.', []])
    // a made-up text was given and taken away again
    expect(door.server.turns).toEqual(['add', 'add', 'list', 'delete'])
    expect((await door.ask('write', {}, body(2, 'Has a dog.'))).status).toBe(200)
    expect(door.texts()).toEqual(['Has a dog.'])
  })
  test('and none at all: it has no room, and nobody takes that for a mistake of one entry', async () => {
    const error = await caught(keeping(() => 'The plan is over.').ask('write', {}, body(1, 'Has a dog.')))
    expect(error).toBeInstanceOf(NoRoomThere)
    expect([error.code, error.message, error.waitMs]).toEqual(['busy', 'Its tool "add" answers an error to every text, so it takes no new entries.', 600_000])
  })
  test('the same when an entry gets another text: the one before stays there until then', async () => {
    const join: WholeJoin = { ...JOIN, change: tool('edit', { id: '{id}', text: '{text}' }) }
    const door = keeping((text) => (text.startsWith('Secret') ? 'Not this one.' : null), join, [entry(1)])
    const error = await caught(door.ask('change', { id: idOf(1) }, { text: 'Secret.', until }))
    expect([error.code, door.texts()]).toEqual(['refused', ['Text 1.']])
  })
  test('an entry that stands there twice is one after it was changed, with a tool that changes and without one', async () => {
    const twice = [entry(1, { text: 'Has a dog.' }), entry(1, { text: 'Has a cat.', stamp: 5, id: 't-9' }), entry(2)]
    for (const join of [JOIN, { ...JOIN, change: tool('edit', { id: '{id}', text: '{text}' }) }]) {
      const door = keeping(() => null, join, twice.map((one) => ({ ...one })))
      expect((await door.ask('change', { id: idOf(1) }, { text: 'Has two cats.', until })).status).toBe(200)
      expect(door.texts().toSorted()).toEqual(['Has two cats.', 'Text 2.'])
    }
  })
})
