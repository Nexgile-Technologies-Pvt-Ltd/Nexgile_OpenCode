/** Settings that administrators change, read by every copy of the program (BAS-2, #1981). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import type { Json } from '../../contracts/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import { addSetting, type AreaTx, getNewestSetting, holdSettings, listAreaEvents, listSettingChanges, lockReleases, putPerson } from '../../store/index.ts'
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
const write = ({ keys }: Program, name: string, value: Json | null, replaces: number | null = null) =>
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

  test('what is done together with a change is done with it or not at all, once, and not for a proposal', async () => {
    const program = await start()
    const done: string[] = []
    const also = (what: string) => async (tx: AreaTx) => {
      done.push(what)
      await addAreaEvent(tx, program.clock, { type: 'connection.secret_stored', v: 1, actor: { kind: 'person', id: 'ada' }, details: { connection: what, version: 1 } })
      if (what === 'broken') throw new Error('not kept')
    }
    const input = { name: 'rule', value: 5, replaces: null, by: 'ada', reason: 'why not' }
    const before = (await events()).length
    await expect(program.desk.change('finance', input, also('broken'))).rejects.toThrow('not kept')
    expect([await newest('rule'), (await events()).length]).toEqual([null, before])
    expect(await program.desk.change('finance', input, also('kept'))).toEqual({ kind: 'changed', number: 1 })
    expect(await program.desk.change('finance', input, also('once more'))).toEqual({ kind: 'changed', number: 1 })
    expect(codeOf(await program.desk.change('finance', { ...input, name: 'owners', value: ['finance-lead'] }, also('waits')))).toBe('waits')
    expect(done).toEqual(['broken', 'kept'])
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

  test('that has waited for a repair goes on with what holds now, on every copy and after a restart, and the others keep what they began with', async () => {
    const [one, two] = [await start(), await start()]
    await change(one, 'colours.wall', 'green')
    const [repaired, other] = [await addTestRun(t.store, 'finance'), await addTestRun(t.store, 'finance')]
    await change(one, 'colours.wall', 'blue', 1)
    const wallOf = async (program: typeof one, run: string) => (await program.live.ofRun('finance', run, 'colours')).wall
    expect([await wallOf(one, repaired), await wallOf(one, other)]).toEqual(['green', 'green'])
    // twice at once, as after a program that was killed
    await Promise.all([one.live.renewRun('finance', repaired), one.live.renewRun('finance', repaired)])
    await two.live.look()
    for (const program of [one, two, await start()]) expect([await wallOf(program, repaired), await wallOf(program, other)]).toEqual(['blue', 'green'])
    // and from then on it keeps this one
    await change(one, 'colours.wall', 'white', 2)
    expect(await wallOf(one, repaired)).toBe('blue')
    // of another area, nothing is changed
    await one.live.renewRun('support', other)
    expect(await wallOf(await start(), other)).toBe('green')
  })

  test('that another copy began with a newer change: this copy looks before it answers', async () => {
    const [one, two] = [await start(), await start()]
    await change(one, 'colours.wall', 'green')
    const run = await addTestRun(t.store, 'finance')
    expect(two.live.of('finance', 'colours')).toEqual({})
    expect(await two.live.ofRun('finance', run, 'colours')).toEqual({ wall: 'green' })
  })
})

describe('a value that another one fills', () => {
  test('one of the file and one of a page, in both directions; what is written down stays as somebody wrote it', async () => {
    const files = { finance: { known: { wall: 'white' }, things: { wall: '', door: 'red' } } }
    const [one, two] = [await start(files), await start(files)]
    expect(one.live.of('finance', 'things')).toEqual({ wall: 'white', door: 'red' })
    // nobody makes the same value anew at each call
    expect(one.live.of('finance', 'things')).toBe(one.live.of('finance', 'things'))
    await change(one, 'known.door', 'blue')
    await change(one, 'known.roof', 'grey')
    await change(one, 'things.roof', '')
    await two.live.look()
    for (const { live, desk } of [one, two]) {
      expect(live.of('finance', 'things')).toEqual({ wall: 'white', door: 'red', roof: 'grey' })
      expect(live.ownOf('finance', 'things')).toEqual({ wall: '', door: 'red', roof: '' })
      expect(desk.one('finance', 'things.roof').value).toBe('')
    }
    // whoever saves it once more saves nothing of what another one knows
    await change(one, 'known.roof', 'black', 2)
    expect(one.live.of('finance', 'things').roof).toBe('black')
    expect(one.live.of('support', 'things')).toEqual({})
  })

  test('a run keeps both as they were when it began', async () => {
    const [one, two] = [await start({ finance: { things: { wall: '' } } }), await start({ finance: { things: { wall: '' } } })]
    await change(one, 'known.wall', 'white')
    const first = await addTestRun(t.store, 'finance')
    await change(one, 'known.wall', 'black', 1)
    const second = await addTestRun(t.store, 'finance')
    await change(one, 'things.wall', 'red')
    for (const program of [one, two]) {
      await program.live.look()
      const seen = await Promise.all([first, second, undefined].map(async (run) => (await program.live.ofRun('finance', run, 'things')).wall))
      expect(seen).toEqual(['white', 'black', 'red'])
    }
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
    const key = ['sk', 'ant', 'api03', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0'].join('-') // gitleaks:allow: a test value, not a secret (OPS-05)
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

  test('two changes at the same moment that are right alone and not together: one of them, on one copy of the program and on two', async () => {
    for (let round = 0; round < 5; round++) {
      await sql`truncate area_setting_proposals, area_settings`
      await sql`update areas set settings_number = 0`
      const program = await start({ finance: { doors: { side: 'garden' } } })
      const other = round % 2 === 0 ? program : await start({ finance: { doors: { side: 'garden' } } })
      // the wall and the door may not be the same
      const same = await Promise.all([change(program, 'colours.wall', 'red'), change(other, 'colours.door', 'red', null, 'bo')])
      expect(same.map(codeOf).toSorted()).toEqual(['changed', 'not_usable'])
      expect(same.find(({ kind }) => kind === 'refused')).toMatchObject({ problems: [{ message: expect.stringContaining('makes the wall and the door the same') }] })
      const [{ name }] = (await sql`select name from area_settings`) as [{ name: string }]
      // one takes away what the other begins to name, and what was asked for together is looked at together
      await write(program, 'doors.back', 'yard')
      await Promise.all([program.live.look(), other.live.look()])
      const gone = await Promise.all([
        program.desk.goBack('finance', { name: 'doors.back', to: 0, replaces: 2, by: 'ada', reason: 'no door' }),
        other.desk.changeTogether('finance', [{ name: 'colours.roof', value: 'blue', replaces: null }, { name: 'colours.window', value: 'as back', replaces: null }], { by: 'bo', reason: 'why not' }),
      ])
      await Promise.all([program.live.look(), other.live.look()])
      // whoever was first has it. A door that goes leaves what names it without a value, as always, and nobody names one that is gone already
      const isFirst = codeOf(gone[0]) === 'changed' && gone[1][0]!.answer.kind === 'refused'
      expect(gone[1].map(({ name: what, answer }) => [what, codeOf(answer)])).toEqual(isFirst ? [['colours.window', 'not_usable']] : [['colours.roof', 'changed'], ['colours.window', 'changed']])
      expect(Object.keys(other.live.of('finance', 'colours')).toSorted()).toEqual([name.split('.')[1]!, ...(isFirst ? [] : ['roof'])].toSorted())
    }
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

  test('a new one with the name of one that was taken away is one change too when it is asked for twice, and nobody else writes over it', async () => {
    const program = await start()
    const off = (replaces: number) => program.desk.goBack('finance', { name: 'colours.floor', to: 0, replaces, by: 'bo', reason: 'no floor' })
    await change(program, 'colours.floor', 'grey')
    await off(1)
    expect(await change(program, 'colours.floor', 'red', 2)).toEqual({ kind: 'changed', number: 3 })
    // a page that has seen none asks again, because the answer got lost
    expect(await change(program, 'colours.floor', 'red')).toEqual({ kind: 'changed', number: 3 })
    expect([codeOf(await change(program, 'colours.floor', 'blue')), codeOf(await change(program, 'colours.floor', 'red', null, 'bo'))]).toEqual(['behind', 'behind'])
    // on top of one that was there, it is another change
    expect(await change(program, 'colours.floor', 'blue', 3)).toEqual({ kind: 'changed', number: 4 })
    expect(codeOf(await change(program, 'colours.floor', 'blue'))).toBe('behind')
  })

  test('says beforehand what would come of a change, and writes nothing', async () => {
    const program = await start()
    const wouldBe = (name: string, value: Json, replaces: number | null = null) => program.desk.wouldBe('finance', { name, value, replaces, by: 'ada', reason: 'why not' })
    expect(await wouldBe('rule', 5)).toMatchObject({ kind: 'changed' })
    expect(await wouldBe('owners', ['finance-lead'])).toMatchObject({ kind: 'waits' })
    expect(codeOf(await wouldBe('rule', 'many'))).toBe('not_usable')
    expect(codeOf(await wouldBe('rule', 5, 7))).toBe('behind')
    expect(await newest('rule')).toBeNull()
    expect(await t.store.inArea('finance', (tx) => listSettingChanges(tx, {}))).toEqual([])
    // and it is no reason why the change itself would not go
    expect(await change(program, 'rule', 5)).toEqual({ kind: 'changed', number: 1 })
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

describe('names that a page adds beside those of the file', () => {
  const doorsOf = (program: Program) => program.doors.map(({ key, before, after, by }) => [key, before, after, by])
  const back = (program: Program, name: string, to: number, replaces: number, by = 'ada') => program.desk.goBack('finance', { name, to, replaces, by, reason: 'why not' })

  test('a name of the file stays with the file, and what it says there is not shown', async () => {
    const program = await start({ finance: { doors: { front: '/srv/secret-place' } } })
    expect(codeOf(await change(program, 'doors.front', 'garden'))).toBe('locked')
    expect(codeOf(await change(program, 'doors.side', 'garden'))).toBe('changed')
    expect(program.live.of('finance', 'doors')).toEqual({ front: '/srv/secret-place', side: 'garden' })
    expect(program.desk.list('finance').filter(({ name }) => name.startsWith('doors.'))).toMatchObject([{ name: 'doors.side', how: 'free', value: 'garden', file: null, isLocked: false }])
    expect(program.desk.one('finance', 'doors.front')).toMatchObject({ value: null, file: null, isLocked: true })
    expect(program.desk.holding('finance', 'doors.front', null)).toBeUndefined()
    expect(JSON.stringify(program.desk.list('finance'))).not.toContain('secret-place')

    // the file of a later start has the same name: it holds, and the change is still there
    const later = await start({ finance: { doors: { side: 'street' } } })
    expect(later.live.of('finance', 'doors')).toEqual({ side: 'street' })
    expect(later.live.stored('finance').get('doors.side')).toMatchObject({ not: { why: 'locked' }, row: { value: 'garden' } })
    expect(later.desk.list('finance').find(({ name }) => name === 'doors.side')).toMatchObject({ value: null, file: null, isLocked: true })
    expect((await start()).live.of('finance', 'doors')).toEqual({ side: 'garden' })
  })

  test('a page takes a name of the file over, brings along what the file has elsewhere, and can give it back', async () => {
    const files = { finance: { doors: { front: 'garden' } } }
    const program = await start(files)
    const other = await start(files)
    // nobody takes one over by the way
    expect(codeOf(await change(program, 'doors.front', 'garden'))).toBe('locked')
    expect(codeOf(await program.desk.wouldBe('finance', { name: 'doors.front', value: 'own:garden', replaces: null, by: 'ada', reason: 'why not' }))).toBe('changed')
    expect(program.around.brought).toEqual([])
    expect(codeOf(await change(program, 'doors.front', 'own:garden'))).toBe('changed')
    expect(program.around.brought).toEqual([{ door: 'front', value: 'garden', by: 'ada' }])
    expect(doorsOf(program)).toEqual([['front', 'garden', 'garden', 'ada']])
    for (const one of [program, other]) {
      await one.live.look()
      expect(one.live.of('finance', 'doors')).toEqual({ front: 'garden' })
      expect(one.live.stored('finance').get('doors.front')).toMatchObject({ not: null })
      // what the file says of it is still shown to nobody
      expect(one.desk.one('finance', 'doors.front')).toMatchObject({ value: 'garden', file: null, isLocked: false })
    }
    // another way needs a second person as everywhere, and nothing is brought a second time, from no copy
    expect(codeOf(await change(other, 'doors.front', 'own:street', 1))).toBe('waits')
    const [{ id }] = await sql`select id from area_setting_proposals`
    expect(codeOf(await other.desk.agree('finance', id, 'bo', settingDigest('own:street')))).toBe('changed')
    expect(other.around.brought).toEqual([])
    // whoever forgets the mark gives nothing back by mistake
    expect(codeOf(await change(program, 'doors.front', 'street', 2))).toBe('locked')
    expect(program.live.of('finance', 'doors')).toEqual({ front: 'street' })
    // the file has another one by now, and the one of the page holds
    const later = await start({ finance: { doors: { front: 'cellar' } } })
    expect(later.live.of('finance', 'doors')).toEqual({ front: 'street' })
    // a lock of the file ends it, and without the lock it is there again
    expect((await start({ finance: { doors: { front: 'cellar' }, locked: ['doors'] } })).live.of('finance', 'doors')).toEqual({ front: 'cellar' })
    expect(codeOf(await back(later, 'doors.front', 0, 2))).toBe('waits')
    await sql`truncate area_setting_proposals`
    expect(codeOf(await back(program, 'doors.front', 1, 2))).toBe('waits')
    await sql`truncate area_setting_proposals`
    const same = await start({ finance: { doors: { front: 'street' } } })
    expect(codeOf(await back(same, 'doors.front', 0, 2, 'cy'))).toBe('changed')
    expect(doorsOf(same)).toEqual([['front', 'street', 'street', 'cy']])
    expect(same.desk.one('finance', 'doors.front')).toMatchObject({ value: null, isLocked: true, change: { row: { number: 3, value: null } } })
    // the file holds now: taking it over again is no change of the way, whatever a page had before
    expect(codeOf(await change(later, 'doors.front', 'own:cellar', 3))).toBe('changed')
    expect(later.around.brought).toEqual([{ door: 'front', value: 'cellar', by: 'ada' }])
  })

  test('what cannot be brought along is said, and nothing changes. A copy that has not heard of it yet brings nothing over what is newer', async () => {
    const files = { finance: { doors: { front: 'stuck', side: 'garden' } } }
    const program = await start(files)
    expect(await change(program, 'doors.front', 'own:stuck')).toMatchObject({ kind: 'refused', code: 'not_usable', problems: [{ path: ['key'], message: 'cannot be found' }] })
    expect(await newest('doors.front')).toBeNull()
    const [one, two] = await Promise.all([start(files), start(files)])
    const answers = await Promise.all([change(one, 'doors.side', 'own:garden'), change(two, 'doors.side', 'own:garden', null, 'bo')])
    expect(answers.map(codeOf).toSorted()).toEqual(['behind', 'changed'])
    expect([...one.around.brought, ...two.around.brought]).toHaveLength(1)
    // the same request twice at the same moment is one change
    const twice = await Promise.all([change(one, 'doors.side', 'own:garden', null), change(one, 'doors.side', 'own:garden', null)])
    expect(new Set(twice.map(codeOf)).size).toBe(1)
  })

  test('what somebody works with is not taken away, not by the second person either', async () => {
    const program = await start({ finance: { twoPeople: [] } })
    await change(program, 'doors.front', 'garden')
    program.around.usedBy.front = 'The postman'
    expect(await back(program, 'doors.front', 0, 1)).toEqual({ kind: 'refused', code: 'in_use', message: 'The postman goes through it.' })
    expect(program.live.of('finance', 'doors')).toEqual({ front: 'garden' })
    const two = await start({ finance: { twoPeople: ['doors'] } })
    expect(codeOf(await back(two, 'doors.front', 0, 1))).toBe('waits')
    two.around.usedBy.front = 'The postman'
    const [{ id }] = await sql`select id from area_setting_proposals`
    expect(await two.desk.agree('finance', id, 'bo', settingDigest(null))).toMatchObject({ kind: 'refused', code: 'in_use' })
    // it waits on, and holds as soon as nobody needs the door
    delete two.around.usedBy.front
    expect(codeOf(await two.desk.agree('finance', id, 'bo', settingDigest(null)))).toBe('changed')
    expect(two.live.of('finance', 'doors')).toEqual({})
  })

  test('what names something beside it does not hold any more when that is gone, on every copy, and holds again with it', async () => {
    const files = { finance: { colours: { wall: 'red' } } }
    const program = await start(files)
    const other = await start(files)
    expect(await change(program, 'colours.wall', 'as side')).toMatchObject({ kind: 'refused', code: 'not_usable', problems: [{ path: ['shade'], message: 'is that of no door' }] })
    await change(program, 'doors.side', 'garden')
    expect(codeOf(await change(program, 'colours.wall', 'as side'))).toBe('changed')
    // a name that comes later in the alphabet, or was saved later, is there for it as well
    expect(program.live.of('finance', 'colours')).toEqual({ wall: 'as side' })
    await write(program, 'doors.side', null, 1)
    for (const one of [program, other]) {
      for (let look = 0; look < 3; look++) await one.live.look()
      expect(one.live.of('finance', 'colours')).toEqual({ wall: 'red' })
      expect(one.live.stored('finance').get('colours.wall')).toMatchObject({ row: { value: 'as side' }, not: { why: 'not_usable', problems: [{ path: ['shade'], message: 'is that of no door' }] } })
      expect(one.lines.filter(({ event }) => event === 'setting_not_usable')).toEqual([expect.objectContaining({ name: 'colours.wall', number: 2, why: 'shade is that of no door' })])
    }
    await write(program, 'doors.side', 'garden', 3)
    await other.live.look()
    expect(other.live.of('finance', 'colours')).toEqual({ wall: 'as side' })
    // what this program begins with after a new start is the same
    expect((await start({ finance: { hasNoDoors: true } })).live.of('finance', 'colours')).toEqual({})
    expect((await start(files)).live.of('finance', 'colours')).toEqual({ wall: 'as side' })
  })

  test('another way needs a second person, also when the first one took it away before', async () => {
    const program = await start()
    expect(codeOf(await change(program, 'doors.front', 'garden'))).toBe('changed')
    expect(codeOf(await change(program, 'doors.front', 'street', 1))).toBe('waits')
    const [proposal] = await sql`select id from area_setting_proposals`
    expect(codeOf(await program.desk.refuse('finance', proposal.id, 'bo', 'no') as SettingAnswer)).toBe('ended')
    // nobody needs help to take it away
    expect(codeOf(await back(program, 'doors.front', 0, 1))).toBe('changed')
    expect(program.live.of('finance', 'doors')).toEqual({})
    expect(codeOf(await change(program, 'doors.front', 'street', 2))).toBe('waits')
    await sql`truncate area_setting_proposals`
    expect(codeOf(await change(program, 'doors.front', 'garden', 2))).toBe('changed')
    // another name has never led anywhere
    expect(codeOf(await change(program, 'doors.back', 'street'))).toBe('changed')
  })

  test('what else stands in the database is written with the change, and never without it', async () => {
    const program = await start()
    await change(program, 'doors.front', 'garden')
    await change(program, 'doors.front', 'street', 1)
    expect(doorsOf(program)).toEqual([['front', undefined, 'garden', 'ada']])
    const [{ id, value }] = await sql`select id, value from area_setting_proposals`
    expect(codeOf(await program.desk.agree('finance', id, 'bo', settingDigest(value as Json)))).toBe('changed')
    await back(program, 'doors.front', 0, 2, 'cy')
    // whoever made it hold: the second person
    expect(doorsOf(program).slice(1)).toEqual([['front', 'garden', 'street', 'bo'], ['front', 'street', undefined, 'cy']])
    // it cannot be written: then the change is not there either
    await expect(change(program, 'doors.cellar', 'broken')).rejects.toThrow('The door broke.')
    expect(await newest('doors.cellar')).toBeNull()
    expect((await events()).filter(({ details }) => (details as { name?: string }).name === 'doors.cellar')).toEqual([])
  })

  test('a row that somebody wrote by hand is no reason to trust: nothing held before, and a second person is needed', async () => {
    const program = await start()
    await change(program, 'doors.front', 'garden')
    await sql`update area_settings set value = '"street"'::jsonb where number = 1`
    await program.live.look()
    expect(codeOf(await change(program, 'doors.front', 'street', 1))).toBe('waits')
    await sql`truncate area_setting_proposals`
    expect(codeOf(await back(program, 'doors.front', 0, 1))).toBe('waits')
  })

  test('what only a question outside can say is asked before anything is written, for a change, the way back and the second person', async () => {
    const program = await start()
    expect(await change(program, 'doors.front', 'nowhere')).toMatchObject({ code: 'not_usable', problems: [{ message: 'leads nowhere' }] })
    await write(program, 'doors.front', 'nowhere')
    await write(program, 'doors.front', 'garden', 1)
    await program.live.look()
    expect(codeOf(await back(program, 'doors.front', 1, 2))).toBe('not_usable')
    expect(await sql`select 1 from area_setting_proposals`).toHaveLength(0)
  })

  test('with its part switched off there is no such setting, and what was saved holds again with it', async () => {
    const program = await start()
    await change(program, 'doors.front', 'garden')
    const without = await start({ finance: { hasNoDoors: true } })
    expect(without.live.of('finance', 'doors')).toEqual({})
    expect(without.live.stored('finance').get('doors.front')).toMatchObject({ not: { why: 'off' } })
    expect(codeOf(await change(without, 'doors.side', 'garden'))).toBe('unknown')
    expect((await start()).live.of('finance', 'doors')).toEqual({ front: 'garden' })
  })
})

describe('several changes that stand on each other', () => {
  const together = (program: Program, changes: Array<[name: string, value: Json, replaces?: number | null]>, by = 'ada') =>
    program.desk.changeTogether('finance', changes.map(([name, value, replaces = null]) => ({ name, value, replaces })), { by, reason: 'why not' })
  const rows = () => t.store.inArea('finance', (tx) => listSettingChanges(tx, {}))

  test('all of them are made, each looked at with the others beside it, and each has its line in the record', async () => {
    const [program, other] = [await start({ finance: { rule: 2 } }), await start({ finance: { rule: 2 } })]
    // alone it cannot be, with the wall it can
    expect(codeOf(await change(program, 'colours.door', 'red'))).toBe('not_usable')
    const before = (await events()).length
    expect(await together(program, [['colours.door', 'red'], ['colours.wall', 'blue']])).toEqual([{ name: 'colours.door', answer: { kind: 'changed', number: 1 } }, { name: 'colours.wall', answer: { kind: 'changed', number: 2 } }])
    expect(program.live.of('finance', 'colours')).toEqual({ door: 'red', wall: 'blue' })
    await other.live.look()
    expect(other.live.of('finance', 'colours')).toEqual({ door: 'red', wall: 'blue' })
    expect((await events()).slice(0, (await events()).length - before).map(({ type, details }) => [type, details.name])).toEqual([['setting.changed', 'colours.wall'], ['setting.changed', 'colours.door']])
  })

  test('one of them cannot be: none is made, and the answer names it', async () => {
    const program = await start()
    const before = (await events()).length
    expect(await together(program, [['colours.door', 'red'], ['colours.wall', 'red']])).toEqual([{ name: 'colours.door', answer: expect.objectContaining({ kind: 'refused', code: 'not_usable' }) }])
    expect(await together(program, [['colours.door', 'red'], ['colours.wall', 'gone']])).toEqual([{ name: 'colours.wall', answer: expect.objectContaining({ kind: 'refused', code: 'not_usable' }) }])
    await change(program, 'colours.wall', 'blue', null, 'bo')
    // somebody was faster with the second one, after the first was written
    const [first, ...more] = await together(program, [['colours.door', 'red'], ['colours.wall', 'green']])
    expect([first!.name, codeOf(first!.answer), more]).toEqual(['colours.wall', 'behind', []])
    expect([(await rows()).map(({ name }) => name), (await events()).length - before, program.live.of('finance', 'colours')]).toEqual([['colours.wall'], 1, { wall: 'blue' }])
  })

  test('somebody installs a release at the same moment: nobody waits for the other one, although only the second change looks at the releases', async () => {
    const program = await start({ finance: { holds: lockReleases } })
    const [reached, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    // as the desk of the releases does it: the releases first, and at its end the record of the area
    const installed = t.store.inArea('finance', async (tx) => {
      await lockReleases(tx)
      reached.resolve()
      await goOn.promise
      return addAreaEvent(tx, program.clock, { type: 'release.installed', v: 1, actor: { kind: 'system' }, details: {} })
    })
    await reached.promise
    const changed = together(program, [['colours.wall', 'green'], ['doors.garden', 'left']])
    while ((await sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(2)
    goOn.resolve()
    expect([(await installed).number > 0, (await changed).map(({ answer }) => codeOf(answer))]).toEqual([true, ['changed', 'changed']])
  }, 20_000)

  test('what holds already holds up no other one, and the same again is one change', async () => {
    const program = await start()
    await change(program, 'colours.wall', 'blue')
    const both: Array<[string, Json, (number | null)?]> = [['colours.wall', 'blue', 1], ['colours.door', 'red']]
    const answers = await together(program, both, 'bo')
    expect(answers.map(({ answer }) => codeOf(answer))).toEqual(['unchanged', 'changed'])
    await Promise.all(Array.from({ length: 5 }, () => together(program, both, 'bo')))
    expect((await rows()).map(({ number, name }) => [number, name])).toEqual([[2, 'colours.door'], [1, 'colours.wall']])
  })

  test('where one of them needs a second person, that one waits and the other is made', async () => {
    const program = await start({ finance: { twoPeople: ['colours.wall'] } })
    const answers = await together(program, [['colours.wall', 'blue'], ['colours.door', 'red']])
    expect(answers.map(({ answer }) => codeOf(answer))).toEqual(['waits', 'changed'])
    expect(program.live.of('finance', 'colours')).toEqual({ door: 'red' })
  })
})

test('a kind that says what else an area has is heard before all others, also when the switch of the settings is off, and whoever listens hears what holds again', async () => {
  const files: Record<string, Files> = { finance: { hasNoDoors: true, isOn: false } }
  const heard: Array<[value: unknown, changed: string[]]> = []
  const first = {
    id: 'colours',
    take(areaId: string, value: unknown, changed: ReadonlySet<string>) {
      if (areaId !== 'finance') return
      heard.push([value, [...changed].toSorted()])
      const colours = value as Record<string, string>
      files.finance!.hasNoDoors = colours.front === undefined
      files.finance!.isOn = colours.switch !== undefined
    },
  }
  const program = await start(files, { first })
  const names: string[][] = []
  program.live.onChange((told) => void names.push([...told.names].toSorted()))
  await write(program, 'doors.garden', 'left')
  await write(program, 'colours.front', 'red')
  await program.live.look()
  // the switch is off: this kind holds all the same, and the others do not
  expect([heard.at(-1), program.live.of('finance', 'colours'), program.live.of('finance', 'doors')]).toEqual([[{ front: 'red' }, ['front']], { front: 'red' }, {}])
  await write(program, 'colours.switch', 'on')
  await program.live.look()
  expect(program.live.of('finance', 'doors')).toEqual({ garden: 'left' })
  // the door was not changed, and holds from now on
  expect(names.at(-1)).toEqual(['colours.switch', 'doors.garden'])
  await write(program, 'colours.front', null, 2)
  await program.live.look()
  expect([heard.at(-1), program.live.of('finance', 'doors'), names.at(-1)]).toEqual([[{ switch: 'on' }, ['front', 'switch']], {}, ['colours.front', 'doors.garden']])
})
