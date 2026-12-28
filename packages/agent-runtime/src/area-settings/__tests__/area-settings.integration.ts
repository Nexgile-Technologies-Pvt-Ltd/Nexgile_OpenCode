/** Settings that administrators change, read by every copy of the program (BAS-2, #1981). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import type { Json } from '../../contracts/index.ts'
import { addSetting, getNewestSetting, holdSettings, listAreaEvents, listSettingChanges, putPerson } from '../../store/index.ts'
import { addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { sealSetting, type SettingAnswer, settingDigest } from '../index.ts'
import { type Files, keysOf, programOn } from './rig.ts'

let t: TestStore
let sql: SQL
beforeAll(async () => {
  t = await createTestStore({ connections: 12 })
  sql = new SQL(t.ownerUrl, { max: 1 })
  await t.store.asAdministrator(async (tx) => {
    for (const id of ['ada', 'bo', 'cy']) await putPerson(tx, { id, issuer: 'https://id.example.com', subject: id, email: null, name: id, at: new Date() })
  })
})
beforeEach(async () => {
  await sql`truncate area_setting_proposals, area_settings`
  await sql`update areas set settings_number = 0`
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})

const start = async (files: Record<string, Files> = {}, more: Parameters<typeof programOn>[2] = {}) => {
  const program = programOn(t.store, files, more)
  await program.live.look()
  return program
}
type Program = Awaited<ReturnType<typeof start>>
const change = (program: Program, name: string, value: Json, replaces: number | null = null, by = 'ada') => program.desk.change('finance', { name, value, replaces, by, reason: 'why not' })
/** Past the desk, as another version of the program with the same key could do it. */
const write = ({ keys }: Program, name: string, value: Json, replaces: number | null = null) =>
  t.store.inArea('finance', async (tx) => {
    const row = { number: (await holdSettings(tx))!.next, name, value, replaces, backTo: null, by: 'ada', approvedBy: null, at: new Date(), reason: 'another version' }
    await addSetting(tx, { ...row, ...sealSetting(keys, 'finance', row) })
  })
const codeOf = (answer: SettingAnswer): string => (answer.kind === 'refused' ? answer.code : answer.kind)
const newest = (name: string) => t.store.inArea('finance', (tx) => getNewestSetting(tx, name))
const events = async () => (await t.store.inArea('finance', (tx) => listAreaEvents(tx, { limit: 200 }))).map(({ type, details, actor }) => ({ type, details, actor }))

describe('what holds', () => {
  test('the file, then the newest change on top of it, and the file again after the way back', async () => {
    const program = await start({ finance: { rule: 8, colours: { wall: 'red', door: 'blue' } } })
    expect(program.live.of('finance', 'colours')).toEqual({ wall: 'red', door: 'blue' })
    expect(await change(program, 'colours.wall', 'green')).toEqual({ kind: 'changed', number: 1 })
    expect(await change(program, 'colours.floor', 'grey')).toEqual({ kind: 'changed', number: 2 })
    expect(program.live.of('finance', 'colours')).toEqual({ wall: 'green', door: 'blue', floor: 'grey' })
    expect(program.live.of('sales', 'colours')).toEqual({})
    expect(await program.desk.goBack('finance', { name: 'colours.wall', to: 0, replaces: 1, by: 'bo', reason: 'the file was right' })).toEqual({ kind: 'changed', number: 3 })
    expect(await program.desk.goBack('finance', { name: 'colours.floor', to: 0, replaces: 2, by: 'bo', reason: 'no floor' })).toEqual({ kind: 'changed', number: 4 })
    expect(program.live.of('finance', 'colours')).toEqual({ wall: 'red', door: 'blue' })
    // back to an older one: a new number with the old value, and nothing is gone
    expect(await program.desk.goBack('finance', { name: 'colours.wall', to: 1, replaces: 3, by: 'ada', reason: 'green after all' })).toEqual({ kind: 'changed', number: 5 })
    expect(await newest('colours.wall')).toMatchObject({ number: 5, value: 'green', replaces: 3, backTo: 1, by: 'ada' })
    expect((await t.store.inArea('finance', (tx) => listSettingChanges(tx, {}))).map(({ number }) => number)).toEqual([5, 4, 3, 2, 1])
  })

  test('another copy of the program hears of it with its next look, and says which names', async () => {
    const [one, two] = [await start(), await start()]
    const heard: unknown[] = []
    const stop = two.live.onChange((what) => heard.push(what))
    await change(one, 'rule', 5)
    await change(one, 'colours.wall', 'red')
    expect(two.live.of('finance', 'rule')).toBe(10)
    await two.live.look()
    expect(two.live.of('finance', 'rule')).toBe(5)
    expect(heard).toEqual([{ areaId: 'finance', names: ['colours.wall', 'rule'] }])
    stop()
    await change(one, 'rule', 4, 1)
    await two.live.look()
    expect(heard).toHaveLength(1)
  })

  test('the file and the Console together: the stricter one of the two, whichever comes later', async () => {
    await change(await start({ finance: { most: 50 } }), 'most', 40)
    expect((await start({ finance: { most: 50 } })).live.of('finance', 'most')).toBe(40)
    expect((await start({ finance: { most: 30 } })).live.of('finance', 'most')).toBe(30)
    // the file says nothing any more, so nothing limits the value of the Console
    expect((await start()).live.of('finance', 'most')).toBe(40)
  })

  test('with the switch off, or locked in the file, only the file counts, and the change is still there', async () => {
    await change(await start(), 'rule', 5)
    const off = await start({ finance: { isOn: false } })
    expect(off.live.of('finance', 'rule')).toBe(10)
    expect(off.live.stored('finance').get('rule')).toMatchObject({ not: { why: 'off' }, row: { value: 5 } })
    const locked = await start({ finance: { locked: ['rule'], rule: 9 } })
    expect(locked.live.of('finance', 'rule')).toBe(9)
    expect(locked.live.stored('finance').get('rule')!.not).toEqual({ why: 'locked' })
    expect((await start()).live.of('finance', 'rule')).toBe(5)
  })

  test('a name that this version does not know, and a value that it cannot read: the file holds, the program works, and the log says it once', async () => {
    const program = await start({ finance: { colours: { wall: 'red' } } })
    await change(program, 'colours.wall', 'green')
    await write(program, 'weather', { sun: 1 })
    await write(program, 'colours.wall', 'gone', 1)
    for (let look = 0; look < 3; look++) await program.live.look()
    expect(program.live.of('finance', 'colours')).toEqual({ wall: 'red' })
    expect(program.live.stored('finance').get('weather')).toMatchObject({ kind: null, not: { why: 'not_usable' } })
    expect(program.lines.filter(({ event }) => event === 'setting_not_usable')).toEqual([
      expect.objectContaining({ area: 'finance', name: 'colours.wall', number: 3, why: 'shade is no colour' }), expect.objectContaining({ name: 'weather', why: 'this version of the Runtime knows no such setting' }),
    ])
  })

  test('a row that somebody wrote into the database holds nowhere, and the newest one of ours does', async () => {
    const program = await start()
    await change(program, 'rule', 5)
    await sql`insert into area_settings (area_id, number, name, value, replaces, by_id, at, reason, key_id, seal) values ('finance', 2, 'rule', '1'::jsonb, 1, 'ada', now(), 'x', 'test', ${new Uint8Array(32)})`
    await sql`update areas set settings_number = 2 where id = 'finance'`
    await program.live.look()
    await program.live.look()
    expect(program.live.of('finance', 'rule')).toBe(5)
    expect(program.lines.filter(({ event }) => event === 'setting_not_ours')).toEqual([expect.objectContaining({ area: 'finance', name: 'rule', number: 2 })])
    // a change of ours to one that was written so
    await sql`update area_settings set value = '2'::jsonb where number = 1`
    expect((await start()).live.of('finance', 'rule')).toBe(10)
    // nobody goes back to such a value
    expect(codeOf(await program.desk.goBack('finance', { name: 'rule', to: 2, replaces: 2, by: 'ada', reason: 'x' }))).toBe('not_usable')
  })

  test('a key that the settings do not have any more: the log says which', async () => {
    await change(await start(), 'rule', 5)
    const other = await start({}, { keys: keysOf('next') })
    expect(other.live.of('finance', 'rule')).toBe(10)
    expect(other.lines).toEqual([expect.objectContaining({ event: 'setting_not_ours', why: expect.stringContaining('"test"') })])
  })

  test('while the database is away the last values hold, and the log says how old they are', async () => {
    let isAway = false
    const store: Parameters<typeof programOn>[0] = {
      inArea: (...args: Parameters<TestStore['store']['inArea']>) => t.store.inArea(...args),
      asAdministrator: (...args: Parameters<TestStore['store']['asAdministrator']>) => (isAway ? Promise.reject(new Error('no answer')) : t.store.asAdministrator(...args)),
    } as Parameters<typeof programOn>[0]
    const program = programOn(store)
    await program.live.look()
    await change(program, 'rule', 5)
    isAway = true
    for (let second = 0; second < 90; second += 2) {
      await program.clock.advance(2_000)
      await expect(program.live.look()).rejects.toThrow('no answer')
    }
    expect(program.live.of('finance', 'rule')).toBe(5)
    // once at the beginning, and once more after a minute
    expect(program.lines.map(({ event, seconds_old }) => [event, seconds_old])).toEqual([['settings_not_looked_at', 2], ['settings_not_looked_at', 62]])
    isAway = false
    await program.live.look()
    expect(program.lines.at(-1)!.event).toBe('settings_looked_at_again')
  })

  test('a read costs less than a millisecond, also beside 1,000 names', async () => {
    const program = await start()
    await sql`insert into area_settings (area_id, number, name, value, by_id, at, reason, key_id, seal) select 'finance', n, 'unknown' || n, '1'::jsonb, 'ada', now(), 'x', 'test', '\\x00'::bytea from generate_series(1, 1000) n`
    await sql`update areas set settings_number = 1000 where id = 'finance'`
    await program.live.look()
    await change(program, 'colours.wall', 'red')
    const times = Array.from({ length: 10_000 }, () => {
      const begun = performance.now()
      program.live.of('finance', 'colours')
      return performance.now() - begun
    }).toSorted((a, b) => a - b)
    expect(times[Math.floor(times.length * 0.99)]!).toBeLessThan(1)
  })
})

describe('a run', () => {
  test('keeps what it began with where the setting says so, on every copy, and gets the rest at once', async () => {
    const [one, two] = [await start({ finance: { colours: { wall: 'red' } } }), await start({ finance: { colours: { wall: 'red' } } })]
    const first = await addTestRun(t.store, 'finance')
    await change(one, 'colours.wall', 'green')
    const second = await addTestRun(t.store, 'finance')
    await change(one, 'colours.wall', 'blue', 1)
    await change(one, 'rule', 4)
    const third = await addTestRun(t.store, 'finance')
    for (const program of [one, two]) {
      await program.live.look()
      const seen = await Promise.all([first, second, third, undefined].map(async (run) => (await program.live.ofRun('finance', run, 'colours')).wall))
      expect(seen).toEqual(['red', 'green', 'blue', 'blue'])
      expect(await program.live.ofRun('finance', first, 'rule')).toBe(4)
    }
  })

  test('that another copy began with a newer change: this copy looks before it answers', async () => {
    const [one, two] = [await start(), await start()]
    await change(one, 'colours.wall', 'green')
    const run = await addTestRun(t.store, 'finance')
    expect(two.live.of('finance', 'colours')).toEqual({})
    expect(await two.live.ofRun('finance', run, 'colours')).toEqual({ wall: 'green' })
  })
})

describe('the desk', () => {
  test('refuses what cannot be, with the field and without the value', async () => {
    const program = await start({ finance: { most: 50, locked: ['colours.roof'], colours: { door: 'blue' } } })
    expect(codeOf(await change(program, 'roles', {}))).toBe('only_in_file')
    expect(codeOf(await change(program, 'weather', 1))).toBe('unknown')
    expect(codeOf(await change(program, 'colours', 'red'))).toBe('unknown')
    expect(codeOf(await change(program, 'rule.x', 1))).toBe('unknown')
    expect(codeOf(await change(program, 'constructor', 1))).toBe('unknown')
    expect(codeOf(await change(program, 'colours.Wall', 'red'))).toBe('unknown')
    expect(codeOf(await change(program, 'colours.roof', 'red'))).toBe('locked')
    expect(await change(program, 'most', 51)).toMatchObject({ code: 'looser', problems: [{ path: [], message: 'is more than 50' }] })
    expect(await change(program, 'rule', 11)).toMatchObject({ code: 'looser' })
    expect(await change(program, 'rule', 'eleven')).toMatchObject({ code: 'not_usable', problems: [{ path: [], message: 'has to be a number' }] })
    expect(await change(program, 'colours.wall', 'blue')).toMatchObject({ code: 'not_usable', problems: [{ path: [], message: 'wall makes the wall and the door the same' }] })
    expect(codeOf(await change(program, 'owners', ['x'.repeat(100_001)]))).toBe('too_large')
    expect(codeOf(await program.desk.goBack('finance', { name: 'rule', to: 7, replaces: null, by: 'ada', reason: 'x' }))).toBe('not_there')
    expect(codeOf(await program.desk.goBack('finance', { name: 'rule', to: 0, replaces: null, by: 'ada', reason: 'x' }))).toBe('unchanged')
    expect(await t.store.inArea('finance', (tx) => listSettingChanges(tx, {}))).toEqual([])
    expect(codeOf(await program.desk.change('nowhere', { name: 'rule', value: 5, replaces: null, by: 'ada', reason: 'x' }))).toBe('unknown')
  })

  test('takes no key: not in a text, not under a name that says so, and nothing of it stays', async () => {
    const program = await start()
    const key = ['sk', 'ant', 'api03', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0'].join('-')
    const answer = await change(program, 'owners', ['a', `with ${key}`])
    expect(answer).toMatchObject({ code: 'not_usable', problems: [{ path: [1], message: 'looks like a key or a password' }] })
    expect(JSON.stringify(answer)).not.toContain(key)
    expect(JSON.stringify(await sql`select * from area_setting_proposals`)).not.toContain(key)
  })

  test('a value of ten thousand levels is refused, before anything goes through it', async () => {
    const program = await start({ finance: { colours: {} } })
    const deep = JSON.parse(`${'['.repeat(10_000)}${']'.repeat(10_000)}`) as Json
    expect(await program.desk.change('finance', { name: 'colours.wall', value: deep, replaces: null, reason: 'x', by: 'ada' })).toMatchObject({ kind: 'refused', code: 'not_usable', problems: [{ path: [], message: 'has more than 20 levels' }] })
  })

  test('the value of the largest size goes through', async () => {
    const program = await start()
    const value = 'é'.repeat(49_999)
    expect(codeOf(await change(program, 'colours.wall', value))).toBe('changed')
    expect((await start()).live.of('finance', 'colours').wall).toBe(value)
  })

  test('two people at the same moment: one change, and the other one is told which holds now', async () => {
    const [one, two] = [await start(), await start()]
    const answers = await Promise.all([change(one, 'rule', 5, null, 'ada'), change(two, 'rule', 6, null, 'bo')])
    expect(answers.map(codeOf).toSorted()).toEqual(['behind', 'changed'])
    expect(answers.find(({ kind }) => kind === 'refused')).toMatchObject({ now: 1 })
    expect(await t.store.inArea('finance', (tx) => listSettingChanges(tx, {}))).toHaveLength(1)
  })

  test('the same request ten times at the same moment is one change with one line in the record', async () => {
    const program = await start()
    const before = (await events()).length
    const answers = await Promise.all(Array.from({ length: 10 }, () => change(program, 'rule', 5)))
    expect(answers).toEqual(Array.from({ length: 10 }, () => ({ kind: 'changed', number: 1 })))
    expect((await events()).length).toBe(before + 1)
    expect(await change(program, 'rule', 5)).toEqual({ kind: 'changed', number: 1 })
    expect(codeOf(await change(program, 'rule', 5, 1))).toBe('unchanged')
  })

  test('what somebody needs elsewhere is not taken away', async () => {
    const program = await start()
    await change(program, 'colours.wall', 'red')
    await change(program, 'rule', 2)
    expect(await program.desk.goBack('finance', { name: 'colours.wall', to: 0, replaces: 1, by: 'ada', reason: 'x' })).toMatchObject({ code: 'not_usable', problems: [{ message: 'a strict rule needs a wall' }] })
  })
})

describe('a second administrator', () => {
  const waiting = async (program: Program, name: string, value: Json, replaces: number | null = null, by = 'ada') => {
    const answer = await change(program, name, value, replaces, by)
    if (answer.kind !== 'waits') throw new Error(JSON.stringify(answer))
    return answer.proposal
  }

  test('agrees to what always needs two, and then it holds', async () => {
    const program = await start()
    const id = await waiting(program, 'owners', ['finance-lead'])
    expect(program.live.of('finance', 'owners')).toEqual([])
    expect(await program.desk.agree('finance', id, 'ada', settingDigest(['finance-lead']))).toMatchObject({ code: 'own' })
    expect(await program.desk.agree('finance', id, 'bo', settingDigest(['somebody']))).toMatchObject({ code: 'other_value' })
    expect(await program.desk.agree('sales', id, 'bo', settingDigest(['finance-lead']))).toMatchObject({ code: 'not_there' })
    expect(await program.desk.agree('finance', id, 'bo', settingDigest(['finance-lead']))).toEqual({ kind: 'changed', number: 1 })
    expect(program.live.of('finance', 'owners')).toEqual(['finance-lead'])
    expect(await newest('owners')).toMatchObject({ by: 'ada', approvedBy: 'bo' })
    // pressed twice, and somebody who comes too late
    expect(await program.desk.agree('finance', id, 'bo', settingDigest(['finance-lead']))).toEqual({ kind: 'changed', number: 1 })
    expect(codeOf(await program.desk.agree('finance', id, 'cy', settingDigest(['finance-lead'])))).toBe('not_there')
    expect((await events()).slice(0, 2).map(({ type }) => type).toSorted()).toEqual(['setting.changed', 'setting.proposed'])
  })

  test('is needed for what allows more than now, also on the way back, and not for what allows less', async () => {
    const program = await start({ finance: { most: 50 } })
    expect(codeOf(await change(program, 'most', 20))).toBe('changed')
    expect(codeOf(await change(program, 'most', 30, 1))).toBe('waits')
    await program.desk.refuse('finance', (await sql`select id from area_setting_proposals where state = 'waits'`)[0].id, 'bo', 'no')
    expect(codeOf(await change(program, 'most', 10, 1))).toBe('changed')
    expect(codeOf(await program.desk.goBack('finance', { name: 'most', to: 1, replaces: 2, by: 'ada', reason: 'more' }))).toBe('waits')
  })

  test('is needed where the file asks for one', async () => {
    const program = await start({ finance: { twoPeople: ['rule', 'colours.wall'] } })
    expect((await Promise.all([change(program, 'rule', 1), change(program, 'colours.wall', 'red')])).map(codeOf)).toEqual(['waits', 'waits'])
    expect(codeOf(await change(program, 'colours.door', 'red'))).toBe('changed')
  })

  test('nobody loosens a rule alone behind a row that is not ours', async () => {
    const program = await start({ finance: { most: 50 } })
    await change(program, 'most', 10)
    await sql`insert into area_settings (area_id, number, name, value, replaces, by_id, at, reason, key_id, seal) values ('finance', 2, 'most', '50'::jsonb, 1, 'ada', now(), 'x', 'test', ${new Uint8Array(32)})`
    await sql`update areas set settings_number = 2 where id = 'finance'`
    expect(codeOf(await change(program, 'most', 40, 2))).toBe('waits')
  })

  test('one proposal for a name: the same again is the same, another one has to wait, and whoever made it takes it back', async () => {
    const program = await start()
    const id = await waiting(program, 'owners', ['a'])
    expect(await waiting(program, 'owners', ['a'])).toBe(id)
    expect(codeOf(await change(program, 'owners', ['b'], null, 'bo'))).toBe('waits_already')
    expect(await program.desk.refuse('finance', id, 'ada', 'a mistake')).toEqual({ kind: 'ended', state: 'withdrawn' })
    expect(await program.desk.refuse('finance', id, 'ada', 'a mistake')).toEqual({ kind: 'ended', state: 'withdrawn' })
    expect(codeOf(await program.desk.agree('finance', id, 'bo', settingDigest(['a'])))).toBe('not_there')
    const next = await waiting(program, 'owners', ['b'], null, 'bo')
    expect(await program.desk.refuse('finance', next, 'ada', 'no')).toEqual({ kind: 'ended', state: 'refused' })
    expect(await newest('owners')).toBeNull()
  })

  test('a proposal over which something else came is over, and says so', async () => {
    const program = await start({ finance: { twoPeople: ['rule'] } })
    const id = await waiting(program, 'rule', 5)
    // no desk lets one through while the proposal waits
    expect(codeOf(await change(await start(), 'rule', 7))).toBe('waits_already')
    await write(program, 'rule', 7)
    expect(await program.desk.agree('finance', id, 'bo', settingDigest(5))).toMatchObject({ code: 'behind', now: 1 })
    expect((await sql`select state from area_setting_proposals where id = ${id}`)[0].state).toBe('outdated')
  })

  test('agreeing and refusing at the same moment: one of the two', async () => {
    const program = await start()
    for (let round = 0; round < 10; round++) {
      const now = (await newest('owners'))?.number ?? null
      const id = await waiting(program, 'owners', [`r${round}`], now)
      const [agreed, refused] = await Promise.all([program.desk.agree('finance', id, 'bo', settingDigest([`r${round}`])), program.desk.refuse('finance', id, 'cy', 'no')])
      expect([agreed.kind === 'changed', refused.kind === 'ended'].filter(Boolean)).toHaveLength(1)
      expect(((await newest('owners'))?.value ?? null) as unknown).toEqual(agreed.kind === 'changed' ? [`r${round}`] : now === null ? null : expect.anything())
    }
  })
})
