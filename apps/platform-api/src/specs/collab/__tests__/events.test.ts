/**
 * The names of the project's event stream. A page follows changes by an event's `type` or `objectType`; both are made
 * from the stored object type of the activity row (`spec_term` is `term` in the stream), so a page that listens for the
 * stored name, or for a name nobody sends, never hears anything, and no type check notices it.
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SpecsProjectEvent } from '@nexgile/platform-client'
import { ownAccessEvent, ReadRows, streamObjectType, ToldLately, toProjectEvent } from '../events.ts'
import { Turns } from '../../../http/turns.ts'
import { parseMembershipChange } from '../../../modules/orgs/store.ts'

const ROOT = join(import.meta.dir, '../../../../../..')

/** The text of the TypeScript sources below `dir`, without the tests. */
function sources(dir: string): Array<{ file: string; text: string }> {
  return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/__tests__/.test(entry.parentPath))
    .map((entry) => ({ file: join(entry.parentPath, entry.name).slice(ROOT.length + 1), text: readFileSync(join(entry.parentPath, entry.name), 'utf8') }))
}

const found = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[1]!)

describe('names of the project event stream', () => {
  it('gives a term the name pages listen for, not the stored one', () => {
    const row = { id: '7', verb: 'specs.term.updated', objectType: 'spec_term', objectId: 'a', documentId: null, eventType: null, at: new Date(0) }
    expect(toProjectEvent(row)).toMatchObject({ type: 'term.changed', objectType: 'term' })
  })

  it('sends every name a page of the web app listens for', () => {
    const api = sources('apps/platform-api/src')
    const objects = new Set(api.flatMap(({ text }) => found(text, /objectType: '([a-z_]+)'/g)).map(streamObjectType))
    const types = new Set([...objects].map((name) => `${name}.changed`))
    // An event type given by hand, in place of the one made from the object type.
    for (const { text } of api) for (const type of found(text, /'([a-z_]+\.changed)'/g)) types.add(type)
    expect(types.size).toBeGreaterThan(30)

    const unheard = sources('apps/web/src/specs').flatMap(({ file, text }) => [
      ...found(text, /'([a-z_]+\.changed)'/g).filter((type) => !types.has(type)),
      ...found(text, /event\.objectType === '([a-z_]+)'/g).filter((name) => !objects.has(name)),
    ].map((name) => `${file}: ${name}`))
    expect(unheard).toEqual([])
  })
})

describe('what a person may do in the project', () => {
  const me = '018f0000-0000-7000-8000-000000000001'

  it('is told as an event about that person, also in a project where nothing has happened yet', () => {
    for (const [last, id] of [[0n, '1'], [41n, '41']] as const) {
      const event = ownAccessEvent(me, last, 'specs.member.access_changed', new Date(0))
      expect(SpecsProjectEvent.parse(event)).toMatchObject({ id, type: 'member.changed', objectType: 'member', objectId: me })
    }
  })

  it('may change with a membership: of one person, or of everybody in the organisation', () => {
    expect(parseMembershipChange(JSON.stringify({ org_id: 'o1', user_id: 'u1' }))).toEqual({ orgId: 'o1', userId: 'u1' })
    expect(parseMembershipChange(JSON.stringify({ org_id: 'o1', user_id: null, reason: 'org_suspended' }))).toEqual({ orgId: 'o1', userId: null })
    for (const other of ['', 'null', '{}', '[1]', '{"org_id":7}', 'o1:u1']) expect(parseMembershipChange(other)).toBeNull()
  })
})

describe('what was told lately and has no row', () => {
  it('is known by its project, its kind and its person, for as long as it is asked for', () => {
    let now = 1_000
    const lately = new ToldLately(60_000, () => now)
    lately.note('p1', 'knowledge')
    lately.note('p1', 'agents_at_work', 'ana')
    now = 3_000
    expect([lately.within(2_000, 'p1', 'knowledge'), lately.within(1_999, 'p1', 'knowledge')]).toEqual([true, false])
    expect([lately.within(2_000, 'p1', 'agents_at_work', 'ana'), lately.within(2_000, 'p1', 'agents_at_work'), lately.within(2_000, 'p1', 'agents_at_work', 'ben')]).toEqual([true, false, false])
    expect([lately.within(60_000, 'p2', 'knowledge'), lately.within(60_000, 'p1', 'feedback')]).toEqual([false, false])
    // it came again
    lately.note('p1', 'knowledge')
    expect(lately.within(0, 'p1', 'knowledge')).toBe(true)
  })

  it('keeps nothing longer than a minute, and one entry for the same news again and again', () => {
    let now = 0
    const lately = new ToldLately(60_000, () => now)
    for (let i = 0; i < 500; i++) lately.note(`p${i}`, 'agents_at_work')
    for (now = 0; now <= 60_000; now += 1_000) lately.note('p7', 'knowledge')
    expect(lately.size).toBe(501)
    now = 60_001
    lately.note('p7', 'knowledge')
    // p0 to p499 are a minute old; what came again since is not
    expect(lately.size).toBe(1)
  })
})

describe('the rows a stream has read', () => {
  it('waits a minute for a row below one it read, then takes the lower ids as complete', () => {
    let now = 0
    const rows = new ReadRows(10n, [12n], 60_000, 2_000, () => now)
    rows.add([14n])
    expect([10n, 11n, 12n, 13n, 14n, 15n].map((id) => rows.has(id))).toEqual([true, false, true, false, true, false])
    expect([rows.floor, rows.above]).toEqual([10n, '{12,14}'])
    now = 59_999
    rows.add([13n])
    expect([rows.floor, rows.above]).toEqual([10n, '{12,14,13}'])
    now = 60_000
    rows.add([20n])
    // 13 was read a moment ago, 14 a minute ago: nothing below 14 is waited for any more
    expect([rows.floor, rows.above]).toEqual([14n, '{20}'])
    expect(rows.has(11n)).toBe(true)
  })

  it('remembers a limited number of rows and gives up the lowest ones first', () => {
    const rows = new ReadRows(0n, [5n, 1n, 9n, 100n], 60_000, 2)
    expect([rows.floor, rows.above]).toEqual([5n, '{9,100}'])
  })
})

describe('turns', () => {
  const gate = () => {
    let open = () => {}
    const passed = new Promise<void>((resolve) => (open = resolve))
    return { passed, open: () => open() }
  }

  it('lets so many work at once, and the others in the order in which they came', async () => {
    const turns = new Turns(2)
    const gates = Array.from({ length: 4 }, gate)
    const began: number[] = []
    const all = gates.map((one, n) => turns.run(async () => {
      began.push(n)
      await one.passed
      return n
    }))
    await Bun.sleep(0)
    expect(began).toEqual([0, 1])
    gates[1]!.open()
    await all[1]
    await Bun.sleep(0)
    expect(began).toEqual([0, 1, 2])
    for (const one of gates) one.open()
    expect(await Promise.all(all)).toEqual([0, 1, 2, 3])
  })

  it('goes on after one that failed, and forgets nobody', async () => {
    const turns = new Turns(1)
    const failed = turns.run(() => Promise.reject(new Error('the database is away')))
    const next = turns.run(async () => 'read')
    await expect(failed).rejects.toThrow('the database is away')
    expect(await next).toBe('read')
    expect(await turns.run(async () => 'again')).toBe('again')
  })
})
