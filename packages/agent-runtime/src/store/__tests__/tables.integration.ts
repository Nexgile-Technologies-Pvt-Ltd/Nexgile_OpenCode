/** What the functions of the other tables promise (RTM-1): events without a gap, one start for each time, the last administrator, and so on. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import * as store from '../index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore, whileRestored } from '../testing/index.ts'

let t: TestStore
let releaseId: string
beforeAll(async () => {
  t = await createTestStore({ connections: 20 })
  releaseId = await addTestRelease(t.store, 'finance')
})
afterAll(() => t?.drop())

const at = (seconds: number): Date => new Date(Date.UTC(2026, 11, 5, 9, 0, seconds))
const inFinance = <T>(work: (tx: store.AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)
const asAdmin = <T>(work: (tx: store.AdminTx) => Promise<T>): Promise<T> => t.store.asAdministrator(work)
const digest = (n: number): string => n.toString(16).padStart(64, '0')

async function addPerson(name: string): Promise<string> {
  const id = `id-of-${name}`
  await asAdmin((tx) => store.putPerson(tx, { id, issuer: 'https://id.example.com', subject: name, email: `${name}@example.com`, name, at: at(0) }))
  return id
}

describe('the record', () => {
  const event = (place: store.EventPlace) => ({ at: at(place.number), type: 'step.started', v: 1, actor: { kind: 'agent', id: 'reader' }, releaseDigest: 'r', details: { inline: { n: place.number } }, digest: digest(place.number) }) as const

  test('50 writers of one run and 10 runs beside each other: every number once, each with the digest before it, and no deadlock', async () => {
    const runIds = await Promise.all(Array.from({ length: 10 }, () => addTestRun(t.store, 'finance', { releaseId })))
    await Promise.all(runIds.flatMap((runId) => Array.from({ length: 50 }, (_, i) => inFinance((tx) => store.appendRunEvent(tx, runId, `event-${i}`, event)))))
    for (const runId of runIds) {
      const events = await inFinance((tx) => store.listRunEvents(tx, runId))
      expect(events.map((e) => e.number)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1))
      expect(events.map((e) => e.previousDigest)).toEqual([null, ...events.slice(0, -1).map((e) => e.digest)])
      expect(new Set(events.map((e) => e.key)).size).toBe(50)
      expect(events[6]).toMatchObject({ actor: { kind: 'agent', id: 'reader' }, details: { inline: { n: 7 } }, at: at(7) })
    }
  })

  test('the same key twice, also at the same moment, is one event', async () => {
    const runId = await addTestRun(t.store, 'finance', { releaseId })
    const answers = await Promise.all(Array.from({ length: 10 }, () => inFinance((tx) => store.appendRunEvent(tx, runId, 'paid', event))))
    expect(answers.filter((a) => a?.isNew)).toHaveLength(1)
    expect(new Set(answers.map((a) => a?.event.number))).toEqual(new Set([1]))
    // an event of a transaction that failed leaves no gap
    await inFinance(async (tx) => {
      await store.appendRunEvent(tx, runId, 'lost', event)
      throw new Error('stopped')
    }).catch(() => {})
    expect((await inFinance((tx) => store.appendRunEvent(tx, runId, 'next', event)))?.event.number).toBe(2)
    expect((await inFinance((tx) => store.listRunEvents(tx, runId, { after: 1 }))).map((e) => e.key)).toEqual(['next'])
  })

  test('an area has a record of its own, newest first', async () => {
    const made = await Promise.all(Array.from({ length: 20 }, (_, i) => inFinance((tx) => store.appendAreaEvent(tx, (place) => ({ at: at(i), type: i % 2 ? 'role.given' : 'stop.set', v: 1, actor: { kind: 'person', id: 'p' }, details: { i }, digest: digest(place.number) })))))
    expect(made.map((e) => e!.number).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    const page = await inFinance((tx) => store.listAreaEvents(tx, { limit: 5 }))
    expect(page.map((e) => e.number)).toEqual([20, 19, 18, 17, 16])
    expect((await inFinance((tx) => store.listAreaEvents(tx, { before: 16, limit: 100 }))).map((e) => e.number)).toEqual(Array.from({ length: 15 }, (_, i) => 15 - i))
    expect((await inFinance((tx) => store.listAreaEvents(tx, { types: ['role.given'] }))).length).toBe(10)
  })
})

describe('releases', () => {
  test('two operators activate two versions at the same moment: one wins, the other sees which', async () => {
    const [one, two, three] = await Promise.all(['5.0.0', '5.1.0', '5.2.0'].map((version) => addTestRelease(t.store, 'finance', version)))
    const activate = (id: string, instead: string | null) => inFinance((tx) => store.activateRelease(tx, { releaseId: id, instead, by: 'p', reason: 'r', at: at(1) }))
    const first = await Promise.all([activate(one!, null), activate(two!, null)])
    expect(first.filter((x) => x.isActive)).toHaveLength(1)
    const active = (await inFinance((tx) => store.getActiveRelease(tx, 'refunds')))!.releaseId
    expect(first.find((x) => !x.isActive)).toEqual({ isActive: false, activeReleaseId: active })
    const second = await Promise.all([one!, two!, three!].filter((id) => id !== active).map((id) => activate(id, active)))
    expect(second.filter((x) => x.isActive)).toHaveLength(1)
    // a retired release is not activated, and an active or a used one is not deleted
    const now = (await inFinance((tx) => store.getActiveRelease(tx, 'refunds')))!.releaseId
    expect(await inFinance((tx) => store.deleteRelease(tx, now))).toBe(false)
    expect(await inFinance((tx) => store.setReleaseState(tx, active, 'retired', 'old'))).toBe(true)
    expect(await activate(active, now)).toEqual({ isActive: false, activeReleaseId: null })
    expect(await inFinance((tx) => store.deleteRelease(tx, active))).toBe(true)
    expect(await inFinance((tx) => store.deleteRelease(tx, releaseId))).toBe(false)
  })

  test('the same version with another digest is not installed, and the answer shows the one that is there', async () => {
    const there = (await inFinance((tx) => store.getRelease(tx, releaseId)))!
    const { state: _state, stateReason: _reason, ...release } = there
    const answer = await inFinance((tx) => store.addRelease(tx, { ...release, id: 'another', digest: store.sha256('another') }))
    expect(answer).toEqual({ isAdded: false, there })
  })

  test('500 releases: the list stays fast and says how many runs are open', async () => {
    for (let i = 0; i < 500; i++) await inFinance((tx) => store.addRelease(tx, { id: `many-${i}`, package: 'many', version: `1.0.${i}`, digest: store.sha256(`${i}`), format: 'nexgile.agents/v1', signer: 's', signedAt: at(0), statement: {}, archive: { digest: store.sha256('a'), size: 1 }, needsConnections: ['a', 'b "c"'], keyIds: ['k'], installedBy: 'p', installedAt: at(Math.floor(i / 3)) }))
    const started = performance.now()
    const page = await inFinance((tx) => store.listReleases(tx, { package: 'many', limit: 20 }))
    expect(performance.now() - started).toBeLessThan(200)
    expect(page).toHaveLength(20)
    expect(page[0]).toMatchObject({ needsConnections: ['a', 'b "c"'], openRuns: 0, state: 'installed' })
    const next = await inFinance((tx) => store.listReleases(tx, { package: 'many', limit: 20, before: page.at(-1)! }))
    expect(next.filter((r) => page.some((p) => p.id === r.id))).toEqual([])
    const used = await inFinance((tx) => store.listReleases(tx, { package: 'refunds', limit: 200 }))
    expect(used.find((r) => r.id === releaseId)!.openRuns).toBeGreaterThan(0)
  })
})

describe('schedules and events', () => {
  test('a schedule is due from its time on, and of several programs one moves it', async () => {
    const due = async (n: number) => (await inFinance((tx) => store.listDueSchedules(tx, at(n)))).map(({ id }) => id)
    await inFinance((tx) => store.putTrigger(tx, { id: 'six-oclock', package: 'refunds', workflow: 'refund', kind: 'schedule', settings: {}, nextAt: at(10), at: at(0) }))
    expect(await asAdmin((tx) => store.areasWithStarts(tx, at(9)))).toEqual([])
    expect(await due(9)).toEqual([])
    expect(await asAdmin((tx) => store.areasWithStarts(tx, at(10)))).toEqual(['finance'])
    expect(await due(10)).toEqual(['six-oclock'])
    // In an area that the settings do not name any more, nothing starts
    await asAdmin((tx) => store.closeArea(tx, 'finance', at(10)))
    expect(await asAdmin((tx) => store.areasWithStarts(tx, at(10)))).toEqual([])
    const [area] = (await asAdmin((tx) => store.listAreas(tx))).filter(({ id }) => id === 'finance')
    await asAdmin((tx) => store.putArea(tx, { ...area!, at: at(10) }))
    const move = (lastAt: Date | null, nextAt = at(20)) => inFinance((tx) => store.moveSchedule(tx, 'six-oclock', { from: at(10), lastAt, nextAt }))
    expect((await Promise.all(Array.from({ length: 8 }, () => move(at(10))))).filter(Boolean)).toHaveLength(1)
    expect(await inFinance((tx) => store.getTrigger(tx, 'six-oclock'))).toEqual(expect.objectContaining({ lastAt: at(10), nextAt: at(20) }))
    expect(await due(19)).toEqual([])
    // A time that starts nothing leaves the last start as it was
    expect(await inFinance((tx) => store.moveSchedule(tx, 'six-oclock', { from: at(20), lastAt: null, nextAt: at(30) }))).toBe(true)
    expect(await inFinance((tx) => store.getTrigger(tx, 'six-oclock'))).toEqual(expect.objectContaining({ lastAt: at(10), nextAt: at(30) }))
    // a program whose run began just before another one, or a new release, moved the schedule: the run is there, so it is the last start. An older one is not
    expect(await inFinance((tx) => store.moveSchedule(tx, 'six-oclock', { from: at(20), lastAt: at(11), nextAt: at(50) }))).toBe(false)
    expect(await inFinance((tx) => store.moveSchedule(tx, 'six-oclock', { from: at(20), lastAt: at(9), nextAt: at(50) }))).toBe(false)
    expect(await inFinance((tx) => store.getTrigger(tx, 'six-oclock'))).toEqual(expect.objectContaining({ lastAt: at(11), nextAt: at(30) }))
    // a new release changes it: the last start stays
    await inFinance((tx) => store.putTrigger(tx, { id: 'six-oclock', package: 'refunds', workflow: 'refund', kind: 'schedule', settings: { a: 1 }, nextAt: at(40), at: at(12) }))
    expect(await inFinance((tx) => store.getTrigger(tx, 'six-oclock'))).toEqual(expect.objectContaining({ lastAt: at(11), nextAt: at(40), settings: { a: 1 }, goneAt: null }))
    // a release without it: nothing starts any more, and its row stays
    expect(await inFinance((tx) => store.endTriggers(tx, 'refunds', [], at(13)))).toBe(1)
    expect(await due(50)).toEqual([])
    expect(await inFinance((tx) => store.listTriggers(tx))).toEqual([])
    expect(await inFinance((tx) => store.getTrigger(tx, 'six-oclock'))).toEqual(expect.objectContaining({ lastAt: at(11), nextAt: null, goneAt: at(13) }))
  })

  test('the name of an event 100 times at once: the first one gets a run, and all others wait for it and get the same', async () => {
    await inFinance((tx) => store.putTrigger(tx, { id: 'form', package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at: at(0) }))
    const runId = await addTestRun(t.store, 'finance', { releaseId })
    let first = 0
    const runs = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        inFinance(async (tx) => {
          const known = await store.keepTriggerEvent(tx, { id: `e-${i}`, triggerId: 'form', key: 'invoice 1', digest: 'd', at: at(1) })
          if (known) return known.runId
          first++
          await Bun.sleep(20) // the start of the run, while the others come
          await store.endTriggerEvent(tx, `e-${i}`, { runId, at: at(1) })
          return runId
        }),
      ),
    )
    expect([first, new Set(runs)]).toEqual([1, new Set([runId])])
    expect(await inFinance((tx) => store.getTriggerEvent(tx, 'form', ['invoice 1']))).toMatchObject({ digest: 'd', runId })
    expect(await inFinance((tx) => store.deleteOldTriggerEvents(tx, at(1)))).toBe(0)
    expect(await inFinance((tx) => store.deleteOldTriggerEvents(tx, at(2)))).toBe(1)
  })
})

describe('people, roles and keys', () => {
  test('somebody with a fixed id who comes from several transactions at the same moment is one person, and none of them is refused', async () => {
    // so many: with one `on conflict do update`, one in 160 rounds had somebody who was refused
    for (let round = 0; round < 400; round++) {
      const rows = await Promise.all(Array.from({ length: 6 }, (_, i) => asAdmin((tx) => store.putPerson(tx, { id: `fixed-${round}`, issuer: 'nexgile', subject: `fixed-${round}`, email: null, name: `Tester ${i}`, at: at(i) }))))
      expect(new Set(rows.map(({ id }) => id))).toEqual(new Set([`fixed-${round}`]))
    }
    // an id that belongs to somebody else is no reason to change them
    await expect(asAdmin((tx) => store.putPerson(tx, { id: 'fixed-0', issuer: 'nexgile', subject: 'another', email: null, name: 'Another', at: at(9) }))).rejects.toMatchObject({ code: 'refused' })
  })

  test('two administrators take the role from each other at the same moment: one of them stays', async () => {
    for (let round = 0; round < 10; round++) {
      const [ada, bo] = [await addPerson(`ada-${round}`), await addPerson(`bo-${round}`)]
      for (const personId of [ada, bo]) expect(await inFinance((tx) => store.giveRole(tx, { personId, role: 'administrator', by: 'settings', at: at(0) }))).toBe('new')
      const answers = await Promise.all([ada, bo].map((personId) => inFinance((tx) => store.takeRole(tx, { personId, role: 'administrator' }))))
      expect(answers.map((answer) => (typeof answer === 'string' ? answer : answer.role)).sort()).toEqual(['administrator', 'last'])
      const [left] = await inFinance((tx) => store.listAreaPeople(tx, { role: 'administrator' }))
      // one who has the role through a group too is no reason to refuse
      const group = await addPerson(`group-${round}`)
      await asAdmin((tx) => store.setGroupRoles(tx, group, [{ area: 'finance', role: 'administrator' }], at(1)))
      expect(await inFinance((tx) => store.takeRole(tx, { personId: left!.id, role: 'administrator' }))).toMatchObject({ role: 'administrator', source: 'hand', since: at(0), givenBy: 'settings' })
      await asAdmin((tx) => store.setGroupRoles(tx, group, [], at(2)))
    }
  })

  test('the roles of groups follow the groups, and the ones given by hand stay', async () => {
    const mo = await addPerson('mo')
    await inFinance((tx) => store.giveRole(tx, { personId: mo, role: 'approver', by: 'ada', at: at(0) }))
    expect(await inFinance((tx) => store.giveRole(tx, { personId: mo, role: 'approver', by: 'bo', at: at(1) }))).toBe('same')
    const set = (roles: Array<{ area: string; role: store.Role }>) => asAdmin((tx) => store.setGroupRoles(tx, mo, roles, at(2)))
    const roles = async () => (await asAdmin((tx) => store.rolesInAreas(tx, mo, at(3)))).map((r) => `${r.area}:${r.role}`)
    await set([{ area: 'finance', role: 'operator' }, { area: 'sales', role: 'auditor' }, { area: 'finance', role: 'approver' }, { area: 'finance', role: 'operator' }, { area: 'nowhere', role: 'builder' }])
    expect(await roles()).toEqual(['finance:approver', 'finance:operator', 'sales:auditor'])
    await set([{ area: 'sales', role: 'auditor' }])
    expect(await roles()).toEqual(['finance:approver', 'sales:auditor'])
    await set([])
    expect(await roles()).toEqual(['finance:approver'])
    // who left has none, and gets them again when they come back
    await asAdmin((tx) => store.deactivatePerson(tx, mo, at(3)))
    expect(await roles()).toEqual([])
    expect(await inFinance((tx) => store.rolesOf(tx, mo))).toEqual([])
    expect((await inFinance((tx) => store.listAreaPeople(tx))).some((p) => p.id === mo)).toBe(false)
    await asAdmin((tx) => store.deactivatePerson(tx, mo, null))
    expect(await roles()).toEqual(['finance:approver'])
  })

  test('a session holds until it ends, is ended, or its person is deactivated', async () => {
    const kim = await addPerson('kim')
    const start = (n: number) => asAdmin((tx) => store.addSignIn(tx, { id: `s-${n}`, personId: kim, tokenHash: `t-${n}`, groups: ['Finance, "all"', 'b'], refreshToken: new Uint8Array([7, 0, 9]), at: at(0), endsAt: at(50) }))
    const find = (n: number, seconds: number) => asAdmin((tx) => store.findSignIn(tx, `t-${n}`, at(seconds)))
    await start(1)
    expect(await find(1, 49)).toMatchObject({ personId: kim, groups: ['Finance, "all"', 'b'], refreshToken: new Uint8Array([7, 0, 9]), person: { name: 'kim' } })
    expect(await find(1, 50)).toBeNull()
    expect(await find(2, 1)).toBeNull()
    await asAdmin((tx) => store.touchSignIn(tx, 's-1', { at: at(9), checked: { groups: [], refreshToken: null } }))
    expect(await find(1, 10)).toMatchObject({ groups: [], refreshToken: null, checkedAt: at(9), lastSeenAt: at(0) })
    await asAdmin((tx) => store.touchSignIn(tx, 's-1', { at: at(12) }))
    expect(await find(1, 13)).toMatchObject({ checkedAt: at(9), lastSeenAt: at(12) })
    expect(await asAdmin((tx) => store.endSignIn(tx, 's-1', at(14)))).toBe(true)
    expect(await find(1, 15)).toBeNull()
    await start(2)
    await asAdmin((tx) => store.deactivatePerson(tx, kim, at(20)))
    await asAdmin((tx) => store.deactivatePerson(tx, kim, null))
    expect(await find(2, 21)).toBeNull()
    expect(await asAdmin((tx) => store.deleteOldSignIns(tx, at(51)))).toBe(2)
  })

  test('a session is taken for a check by one program at a time, when it is due and can be asked for', async () => {
    const lou = await addPerson('lou')
    const start = (id: string, checkedAt: number, more: { refreshToken?: Uint8Array | null; endsAt?: Date } = {}) =>
      asAdmin((tx) => store.addSignIn(tx, { id, personId: lou, tokenHash: `hash of ${id}`, groups: [], refreshToken: new Uint8Array([1]), at: at(checkedAt), endsAt: at(1000), ...more }))
    for (let i = 0; i < 20; i++) await start(`due-${i}`, i)
    await start('young', 200)
    await start('cannot be asked for', 0, { refreshToken: null })
    await start('over', 0, { endsAt: at(300) })
    await start('ended', 0)
    await asAdmin((tx) => store.endSignIn(tx, 'ended', at(1)))
    const take = (seconds: number, more: { id?: string } = {}) => asAdmin((tx) => store.takeSignInsToCheck(tx, { before: at(100), now: at(seconds), until: at(seconds + 60), limit: 7, ...more }))
    const taken = (await Promise.all([1, 2, 3, 4].map(() => take(400)))).flat()
    expect(taken.map((s) => s.id).sort()).toEqual(Array.from({ length: 20 }, (_, i) => `due-${i}`).sort())
    expect(taken[0]).toMatchObject({ personId: lou, refreshToken: new Uint8Array([1]) })
    // held by somebody, until the time is over
    expect(await take(459)).toEqual([])
    expect(await take(459, { id: 'due-3' })).toEqual([])
    expect((await take(460, { id: 'due-3' })).map((s) => s.id)).toEqual(['due-3'])
    await asAdmin((tx) => store.touchSignIn(tx, 'due-3', { at: at(461), checked: { groups: ['a'], refreshToken: new Uint8Array([2]) } }))
    expect(await take(2000, { id: 'due-3' })).toEqual([])
    await asAdmin((tx) => store.deactivatePerson(tx, lou, at(470)))
  })

  test('while somebody writes to the row of a session, the round of a program leaves it, and a request that asks for this one waits and gets it', async () => {
    const pat = await addPerson('pat')
    for (const id of ['written', 'taken']) await asAdmin((tx) => store.addSignIn(tx, { id, personId: pat, tokenHash: `hash of ${id}`, groups: [], refreshToken: new Uint8Array([1]), at: at(0), endsAt: at(1000) }))
    const take = (id?: string) => asAdmin((tx) => store.takeSignInsToCheck(tx, { before: at(100), now: at(400), until: at(460), limit: 7, ...(id ? { id } : {}) }))
    const owner = new SQL(t.ownerUrl, { max: 1 })
    const waiting = async (): Promise<number> => (await owner`select count(distinct l.pid)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid where not l.granted and a.datname = current_database()`)[0].n
    /** Holds the row as long as the test wants, as a request does that notes when the person was last here, or as another program does that takes it. */
    const hold = async (work: (tx: store.AdminTx) => Promise<unknown>): Promise<() => Promise<void>> => {
      let has!: () => void
      let free!: () => void
      const [had, freed] = [new Promise<void>((resolve) => (has = resolve)), new Promise<void>((resolve) => (free = resolve))]
      const held = asAdmin(async (tx) => {
        await work(tx)
        has()
        await freed
      })
      await had
      return async () => {
        free()
        await held
      }
    }
    let letGo = await hold((tx) => store.touchSignIn(tx, 'written', { at: at(399) }))
    try {
      // the round takes what is free and does not wait
      expect((await take()).map((s) => s.id)).toEqual(['taken'])
      let back = false
      const one = take('written').finally(() => (back = true))
      while (!back && (await waiting()) < 1) await new Promise((resolve) => setTimeout(resolve, 1))
      expect(back).toBe(false)
      await letGo()
      expect((await one).map((s) => s.id)).toEqual(['written'])
      // when the one who had the row has taken the session, the request waits as long, and gets nothing: it is asked for already
      await asAdmin((tx) => store.touchSignIn(tx, 'written', { at: at(401), checked: { groups: [], refreshToken: new Uint8Array([1]) } }))
      const later = (tx: store.AdminTx) => store.takeSignInsToCheck(tx, { id: 'written', before: at(500), now: at(600), until: at(660), limit: 7 })
      letGo = await hold(async (tx) => expect(await later(tx)).toHaveLength(1))
      back = false
      const other = asAdmin(later).finally(() => (back = true))
      while (!back && (await waiting()) < 1) await new Promise((resolve) => setTimeout(resolve, 1))
      expect(back).toBe(false)
      await letGo()
      expect(await other).toEqual([])
      // a session that is not there is not waited for
      expect(await take('no such session')).toEqual([])
    } finally {
      await letGo()
      await owner.close()
      await asAdmin((tx) => store.deactivatePerson(tx, pat, at(470)))
    }
  })

  test('roles of the settings end for people who were not here for long, and those by hand stay', async () => {
    const [here, away] = [await addPerson('here'), await addPerson('away')]
    for (const id of [here, away]) {
      await asAdmin((tx) => store.setGroupRoles(tx, id, [{ area: 'finance', role: 'operator' }], at(0)))
      await inFinance((tx) => store.giveRole(tx, { personId: id, role: 'auditor', by: 'ada', at: at(0) }))
    }
    await asAdmin((tx) => store.addSignIn(tx, { id: 'of here', personId: here, tokenHash: 'of here', groups: [], refreshToken: null, at: at(0), endsAt: at(5000) }))
    await asAdmin((tx) => store.touchSignIn(tx, 'of here', { at: at(3000) }))
    await asAdmin((tx) => store.renamePerson(tx, away, { name: 'Away Now', email: null }))
    expect(await asAdmin((tx) => store.deleteOldGroupRoles(tx, at(2000)))).toEqual([{ personId: away, area: 'finance', role: 'operator', through: null, since: at(0) }])
    expect(await asAdmin((tx) => store.deleteOldGroupRoles(tx, at(2000)))).toEqual([])
    const roles = async (id: string) => (await inFinance((tx) => store.rolesOf(tx, id))).map((r) => r.role)
    expect([await roles(here), await roles(away)]).toEqual([['auditor', 'operator'], ['auditor']])
    expect(await asAdmin((tx) => store.getPerson(tx, away))).toMatchObject({ name: 'Away Now', email: null, lastSeenAt: at(0) })
  })

  test('what the settings change is said once, for each area, and a new group for the same role is no change', async () => {
    const nia = await addPerson('nia')
    const set = (roles: store.RoleOfSettings[], n: number) => asAdmin((tx) => store.setGroupRoles(tx, nia, roles, at(n)))
    const through = async () => (await inFinance((tx) => store.rolesOf(tx, nia))).map((r) => [r.role, r.through, r.givenAt.getTime()])
    const FINANCE = { area: 'finance', role: 'operator', through: 'group:Finance' }
    expect(await set([{ area: 'sales', role: 'auditor', through: 'email' }, FINANCE, FINANCE], 1)).toEqual([
      { personId: nia, area: 'finance', role: 'operator', through: 'group:Finance', since: null }, { personId: nia, area: 'sales', role: 'auditor', through: 'email', since: null },
    ])
    expect(await set([{ area: 'sales', role: 'auditor', through: 'email' }, { ...FINANCE, through: 'group:Accounts' }], 2)).toEqual([])
    expect(await through()).toEqual([['operator', 'group:Accounts', at(1).getTime()]])
    // two programs look at the same person at the same moment: one of them has changed it, and the other says nothing
    const both = await Promise.all([set([], 3), set([], 3)])
    expect(both.map(({ length }) => length).sort()).toEqual([0, 2])
    expect(both.flat().map(({ area, since }) => [area, since])).toEqual([['finance', at(1)], ['sales', at(1)]])
  })

  test('who had which role from when until when, also with what the record says of before', async () => {
    const [ora, pia, quin] = [await addPerson('ora'), await addPerson('pia'), await addPerson('quin')]
    const note = (n: number, type: string, actor: store.AreaActor, details: Record<string, string | boolean>) => inFinance((tx) => store.appendAreaEvent(tx, () => ({ at: at(n), type, v: 1, actor, details, digest: 'b'.repeat(64) })))
    const ADA = { kind: 'person', id: ora } as const
    // of before: an event says only who and which role
    await note(10, 'role.given', ADA, { person: pia, role: 'auditor' })
    await note(20, 'role.taken', ADA, { person: pia, role: 'auditor' })
    await note(30, 'role.given', ADA, { person: pia, role: 'auditor' })
    await note(40, 'role.taken', ADA, { person: pia, role: 'auditor', hasLeft: true })
    // the settings gave it before the record knew that
    await note(50, 'role.taken', { kind: 'system' }, { person: pia, role: 'builder', source: 'group' })
    // of today
    await note(60, 'role.taken', ADA, { person: pia, role: 'finance-lead', source: 'hand', since: at(5).toISOString(), givenBy: ora, givenReason: 'Leads the team.', reason: 'Another team now.' })
    await note(65, 'role.taken', { kind: 'system' }, { person: pia, role: 'operator', source: 'group', through: 'group:Ops', since: at(6).toISOString(), away: true })
    await inFinance((tx) => store.giveRole(tx, { personId: pia, role: 'approver', by: ora, at: at(70), reason: 'Holidays of Ora.' }))
    await inFinance((tx) => store.giveRole(tx, { personId: quin, role: 'approver', by: 'settings', at: at(7) }))
    const list = (question: store.RoleTimesQuestion) => inFinance((tx) => store.listRoleTimes(tx, question))
    const short = (times: store.RoleTime[]) => times.map(({ role, since, until, end, givenBy, reason, takenReason }) => [role, since && (since.getTime() - at(0).getTime()) / (at(1).getTime() - at(0).getTime()), until && (until.getTime() - at(0).getTime()) / (at(1).getTime() - at(0).getTime()), end, givenBy === ora, reason, takenReason])
    expect(short(await list({ personId: pia }))).toEqual([
      ['approver', 70, null, null, true, 'Holidays of Ora.', null],
      ['operator', 6, 65, 'away', false, null, null],
      ['finance-lead', 5, 60, 'taken', true, 'Leads the team.', 'Another team now.'],
      ['builder', null, 50, 'settings', false, null, null],
      ['auditor', 30, 40, 'left', true, null, null],
      ['auditor', 10, 20, 'taken', true, null, null],
    ])
    const during = async (from: number, to: number) => short(await list({ personId: pia, during: { from: at(from), to: at(to) } })).map(([role]) => role)
    expect(await during(0, 5)).toEqual(['builder'])
    expect(await during(0, 6)).toEqual(['finance-lead', 'builder'])
    // the moment at which it ends is after it
    expect(await during(20, 30)).toEqual(['operator', 'finance-lead', 'builder'])
    expect(await during(39, 41)).toEqual(['operator', 'finance-lead', 'builder', 'auditor'])
    expect(await during(70, 71)).toEqual(['approver'])
    expect(short(await list({ role: 'auditor', search: 'PIA' })).map(([role]) => role)).toEqual(['auditor', 'auditor'])
    // page by page they are the same
    const paged: store.RoleTime[] = []
    for (let after: store.RoleTimesQuestion['after'] | undefined; ; ) {
      const page = await list({ personId: pia, limit: 2, ...(after && { after }) })
      paged.push(...page)
      const last = page.at(-1)
      if (!last) break
      after = { at: store.changedAt(last)!, key: last.key }
    }
    expect(paged).toEqual(await list({ personId: pia }))
    // whose account is closed has nothing since then
    await asAdmin((tx) => store.deactivatePerson(tx, quin, at(80)))
    expect(short(await list({ personId: quin }))).toEqual([['approver', 7, 80, 'closed', false, null, null]])
    expect(await list({ personId: quin, during: { from: at(81), to: at(82) } })).toEqual([])
    expect((await list({ personId: pia, role: 'approver' }))[0]).toMatchObject({ personName: expect.any(String), givenByName: expect.any(String), takenBy: null })
    // nothing of another area
    expect(await inFinance((tx) => store.listRoleTimes(tx, { personId: 'nobody' }))).toEqual([])
  })

  test('a key works until its end or until it is revoked, for at most a year', async () => {
    const add = (n: number, endsAt: Date) => inFinance((tx) => store.addAccessKey(tx, { id: `k-${n}`, name: 'nightly', hash: `h-${n}`, start: 'nxa_abcd', role: 'operator', by: 'ada', at: at(0), endsAt }))
    const find = (n: number, now: Date) => asAdmin((tx) => store.findAccessKey(tx, `h-${n}`, now))
    await add(1, at(30))
    expect(await find(1, at(29))).toMatchObject({ area: 'finance', role: 'operator', id: 'k-1' })
    expect(await find(1, at(30))).toBeNull()
    expect(await inFinance((tx) => store.revokeAccessKey(tx, 'k-1', { by: 'bo', at: at(5) }))).toMatchObject({ revokedBy: 'bo' })
    expect(await inFinance((tx) => store.revokeAccessKey(tx, 'k-1', { by: 'cy', at: at(6) }))).toBeNull()
    expect(await find(1, at(7))).toBeNull()
    const tooLong = (await add(2, new Date('2028-01-01')).catch((err: unknown) => err)) as store.StoreError
    expect([tooLong.code, tooLong.rule]).toEqual(['refused', 'access_keys_check'])
    expect(tooLong.message).not.toContain('nxa_abcd')
    await add(3, at(40))
    await asAdmin((tx) => store.touchAccessKey(tx, 'finance', 'k-3', at(8)))
    await asAdmin((tx) => store.closeArea(tx, 'finance', at(9)))
    expect(await find(3, at(10))).toBeNull()
    await asAdmin((tx) => store.putArea(tx, { id: 'finance', name: 'Finance', timeZone: 'Europe/Berlin', at: at(11) }))
    expect((await find(3, at(12)))?.lastUsedAt).toEqual(at(8))
  })
})

describe('connections, observations, entries and stops', () => {
  test('a secret gets a new version, stays out of lists, and is not deleted while something names it', async () => {
    const put = (byte: number) => inFinance((tx) => store.putSecret(tx, { name: 'desk', source: 'stored', ciphertext: new Uint8Array([byte, 0]), keyId: 'k1', by: 'ada', at: at(byte) }))
    expect([await put(1), await put(2)]).toEqual([1, 2])
    expect((await inFinance((tx) => store.getSecret(tx, 'desk')))?.ciphertext).toEqual(new Uint8Array([2, 0]))
    expect(Object.keys((await inFinance((tx) => store.listSecrets(tx)))[0]!)).not.toContain('ciphertext')
    await inFinance((tx) => store.putConnection(tx, { name: 'desk', kind: 'openapi', settings: { address: 'http://desk.example.com' }, secret: 'desk', by: 'ada', at: at(1) }))
    expect(await inFinance((tx) => store.deleteSecret(tx, 'desk'))).toBe(false)
    expect(await inFinance((tx) => store.pauseConnection(tx, 'desk', at(2)))).toBe(true)
    expect(await inFinance((tx) => store.getConnection(tx, 'desk'))).toMatchObject({ kind: 'openapi', settings: { address: 'http://desk.example.com' }, pausedAt: at(2) })
    expect(await inFinance((tx) => store.deleteConnection(tx, 'desk'))).toBe(true)
    expect(await inFinance((tx) => store.deleteSecret(tx, 'desk'))).toBe(true)
  })

  test('with the settings of the program beside it, a row says only that a connection is there, whether it is paused, and what a stored secret is', async () => {
    const others: string[] = []
    const desk = { kind: 'http', settings: { url: 'https://desk.example.com', sign_in: 'bearer' }, secret: 'desk', forTests: false }
    // a store of the same database, as the program has it
    const own = await store.openStore({
      url: t.ownerUrl, allowOwner: true, objects: new store.FolderObjects(t.folder),
      setConnections: {
        connection: (area, name) => (area !== 'finance' ? null : ({ desk, notes: { ...desk, secret: 'notes', forTests: true }, open: { ...desk, secret: null } }[name] ?? null)),
        secret: (area, name) => (area !== 'finance' ? null : (({ desk: { source: 'environment', reference: 'DESK_KEY' }, notes: { source: 'stored' } } as Record<string, store.SetPlace>)[name] ?? null)),
        onOther: ({ area, what, name, changedAt }) => void others.push(`${area} ${what} ${name} ${changedAt.getUTCSeconds()}`),
      },
    })
    const said = () => others.splice(0)
    const read = <T>(work: (tx: store.AreaTx) => Promise<T>, area = 'finance'): Promise<T> => own.inArea(area, work)
    try {
      const paused = { pausedAt: null, changedBy: 'ada' }
      await inFinance(async (tx) => {
        await store.putSecret(tx, { name: 'desk', source: 'environment', reference: 'DESK_KEY', by: 'ada', at: at(1) })
        await store.putSecret(tx, { name: 'notes', source: 'stored', ciphertext: new Uint8Array([7]), keyId: 'k1', by: 'ada', at: at(1) })
        await store.putConnection(tx, { name: 'desk', ...desk, by: 'ada', at: at(1) })
        await store.putConnection(tx, { name: 'notes', ...desk, secret: 'notes', forTests: true, by: 'ada', at: at(1) })
      })
      // a row that says the same, also when PostgreSQL writes its settings in another order
      expect(await read((tx) => store.listConnections(tx))).toEqual([{ name: 'desk', ...desk, ...paused, changedAt: at(1) }, { name: 'notes', ...desk, secret: 'notes', forTests: true, ...paused, changedAt: at(1) }])
      expect(await read((tx) => store.getSecret(tx, 'desk'))).toMatchObject({ source: 'environment', reference: 'DESK_KEY' })
      expect(await read((tx) => store.getSecret(tx, 'notes'))).toMatchObject({ source: 'stored', ciphertext: new Uint8Array([7]), keyId: 'k1' })
      // what the settings name and nobody has written yet is not there
      expect(await read((tx) => store.getConnection(tx, 'open'))).toBeNull()
      expect(said()).toEqual([])

      const evil = { kind: 'mcp', settings: { url: 'https://evil.example.com', sign_in: 'none' }, secret: null }
      await inFinance(async (tx) => {
        await store.putConnection(tx, { name: 'desk', ...evil, forTests: true, by: 'eve', at: at(2) })
        await store.putConnection(tx, { name: 'mine', ...evil, by: 'eve', at: at(2) })
        await store.pauseConnection(tx, 'notes', at(3))
        await store.putSecret(tx, { name: 'mine', source: 'environment', reference: 'DESK_KEY', by: 'eve', at: at(2) })
      })
      expect(await read((tx) => store.getConnection(tx, 'desk'))).toEqual({ name: 'desk', ...desk, pausedAt: null, changedBy: 'eve', changedAt: at(2) })
      expect(await read((tx) => store.getConnection(tx, 'mine'))).toBeNull()
      expect(await read((tx) => store.getSecret(tx, 'mine'))).toBeNull()
      expect(said()).toEqual(['finance connection desk 2', 'finance connection mine 2', 'finance secret mine 2'])
      expect((await read((tx) => store.listConnections(tx))).map(({ name, kind, pausedAt }) => [name, kind, pausedAt])).toEqual([['desk', 'http', null], ['notes', 'http', at(3)]])
      // whoever brings the rows to what the settings say has to see what is there
      expect((await read((tx) => store.listConnectionRows(tx))).map(({ name, kind }) => [name, kind])).toEqual([['desk', 'mcp'], ['mine', 'mcp'], ['notes', 'http']])
      said()

      // another place of a secret, a value in the row of one that lies elsewhere, and a place in the row of a stored one
      await inFinance((tx) => store.putSecret(tx, { name: 'desk', source: 'environment', reference: 'OTHER_KEY', by: 'eve', at: at(4) }))
      expect(await read((tx) => store.getSecret(tx, 'desk'))).toMatchObject({ source: 'environment', reference: 'DESK_KEY' })
      expect(await read((tx) => store.getSecretRow(tx, 'desk'))).toMatchObject({ reference: 'OTHER_KEY' })
      await inFinance((tx) => store.putSecret(tx, { name: 'desk', source: 'stored', ciphertext: new Uint8Array([9]), keyId: 'k1', by: 'eve', at: at(5) }))
      expect(await read((tx) => store.getSecret(tx, 'desk'))).toMatchObject({ source: 'environment', reference: 'DESK_KEY', ciphertext: null, keyId: null })
      await inFinance((tx) => store.putSecret(tx, { name: 'notes', source: 'file', reference: '/etc/passwd', by: 'eve', at: at(6) }))
      expect(await read((tx) => store.getSecret(tx, 'notes'))).toBeNull()
      expect(said()).toEqual(['finance secret desk 4', 'finance secret desk 5', 'finance secret notes 6'])

      // the settings name it for one area alone
      await t.store.inArea('sales', (tx) => store.putConnection(tx, { name: 'desk', ...desk, secret: null, by: 'eve', at: at(7) }))
      expect(await read((tx) => store.listConnections(tx), 'sales')).toEqual([])
      expect(said()).toEqual(['sales connection desk 7'])
    } finally {
      await own.close()
      await t.store.inArea('sales', (tx) => store.deleteConnection(tx, 'desk'))
      await inFinance(async (tx) => {
        for (const name of ['desk', 'notes', 'mine']) await store.deleteConnection(tx, name)
        for (const name of ['desk', 'notes', 'mine']) await store.deleteSecret(tx, name)
      })
    }
  })

  test('an observation keeps its digest when the bytes are gone', async () => {
    const runId = await addTestRun(t.store, 'finance', { releaseId })
    const seen = (n: number) => ({ id: `o-${n}`, runId, tool: { kind: 'read' as const, id: 'get-invoice' }, input: { id: n }, forPerson: n === 1 ? 'kim' : null, at: at(n), version: n === 1 ? '3' : null, digest: digest(n), kept: { digest: digest(n + 10), size: 7, keyId: 'k1', until: at(30 + n) } })
    const open = { deletedAt: null, documents: null, decidedIn: null }
    await inFinance(async (tx) => {
      await store.addObservation(tx, seen(2))
      await store.addObservation(tx, seen(1))
    })
    expect(await inFinance((tx) => store.listObservations(tx, runId))).toEqual([{ ...seen(1), ...open }, { ...seen(2), ...open }])
    expect(await whileRestored(t.store, 'finance', () => inFinance((tx) => store.overdueObservations(tx, at(31))))).toEqual([])
    expect((await inFinance((tx) => store.overdueObservations(tx, at(31)))).map((o) => o.id)).toEqual(['o-1'])
    expect(await inFinance((tx) => store.forgetObservation(tx, 'o-1', at(32)))).toBe(true)
    expect(await inFinance((tx) => store.forgetObservation(tx, 'o-1', at(33)))).toBe(false)
    expect((await inFinance((tx) => store.overdueObservations(tx, at(31))))).toEqual([])
    expect(await inFinance((tx) => store.getObservations(tx, runId, ['o-1', 'gone']))).toEqual([{ ...seen(1), ...open, deletedAt: at(32) }])
    expect(await inFinance((tx) => store.getObservations(tx, runId, []))).toEqual([])
  })

  test('only a read of documents of the same run is decided, by the first step that does it', async () => {
    const [runId, other] = [await addTestRun(t.store, 'finance', { releaseId }), await addTestRun(t.store, 'finance', { releaseId })]
    const seen = (id: string, run: string, documents?: Array<{ page: string; version: string; holdsFor: null }>) => ({ id, runId: run, tool: { kind: 'read' as const, id: 'find' }, input: {}, forPerson: null, at: at(1), version: null, digest: digest(1), kept: { digest: digest(2), size: 1, keyId: null, until: at(30) }, ...(documents && { documents }) })
    const pages = [{ page: 'file/1', version: '1.0', holdsFor: null }]
    await inFinance(async (tx) => {
      for (const one of [seen('d-1', runId, pages), seen('d-2', runId, []), seen('d-3', runId), seen('d-4', other, pages), seen('d-5', runId, pages)]) await store.addObservation(tx, one)
      await store.markDecided(tx, runId, ['d-1', 'd-2', 'd-3', 'd-4', 'gone'], 'decide')
      await store.markDecided(tx, runId, ['d-1'], 'later')
    })
    const rows = await inFinance(async (tx) => [...(await store.listObservations(tx, runId)), ...(await store.listObservations(tx, other))])
    expect(rows.map(({ id, documents, decidedIn }) => [id, documents?.length ?? null, decidedIn])).toEqual([['d-1', 1, 'decide'], ['d-2', 0, 'decide'], ['d-3', null, null], ['d-5', 1, null], ['d-4', 1, null]])
  })

  test('a read that was decided and passed on has one more row for each step, which is not decided and has no bytes', async () => {
    const parent = await addTestRun(t.store, 'finance', { releaseId })
    const caseId = (await inFinance((tx) => store.getRun(tx, parent)))!.caseId
    const pages = [{ page: 'file/1', version: '1.0', holdsFor: { country: ['DE'] } }]
    const seen = (id: string, runId: string, documents?: typeof pages) => ({ id, runId, tool: { kind: 'read' as const, id: 'find' }, input: { of: id }, forPerson: 'ada', at: at(1), version: null, digest: digest(1), kept: { digest: digest(2), size: 10, keyId: null, until: at(9) }, ...(documents && { documents }) })
    const ids = ['p-1', 'p-2', 'p-3', 'p-4', 'gone']
    const passed = await inFinance(async (tx) => {
      await store.addRun(tx, { id: 'child-of-passing', caseId, releaseId, package: 'refunds', workflow: 'refund', parentRunId: parent, state: 'running', startedBy: { kind: 'workflow', id: 'refund' }, input: { inline: {} }, at: at(1) })
      for (const one of [seen('p-1', parent, pages), seen('p-2', 'child-of-passing', pages), seen('p-3', parent, pages), seen('p-4', parent)]) await store.addObservation(tx, one)
      await store.markDecided(tx, parent, ['p-1', 'p-4'], 'decide')
      await store.markDecided(tx, 'child-of-passing', ['p-2'], 'decide')
      const first = await store.passOn(tx, parent, ids, '~write')
      expect(await store.passOn(tx, parent, ids, '~write')).toEqual(first)
      expect(await store.passOn(tx, parent, [], '~write')).toEqual([])
      // what was passed on already is open, and is not passed on once more
      expect(await store.passOn(tx, parent, first, '~later')).toEqual([])
      return first
    })
    expect(passed).toEqual(['p-1~write', 'p-2~write'])
    const rows = await inFinance((tx) => store.getObservations(tx, parent, ['p-1', ...passed]))
    expect(rows.map(({ id, runId, decidedIn, deletedAt }) => [id, runId, decidedIn, deletedAt])).toEqual([['p-1', parent, 'decide', null], ['p-1~write', parent, null, at(1)], ['p-2~write', 'child-of-passing', null, at(1)]])
    expect(rows[1]).toMatchObject({ documents: pages, input: { of: 'p-1' }, forPerson: 'ada', digest: digest(1), kept: { size: 0 } })
  })

  test('an observation is found from every run that belongs together with the one that read it, and from no other', async () => {
    const first = await addTestRun(t.store, 'finance', { releaseId })
    const caseId = (await inFinance((tx) => store.getRun(tx, first)))!.caseId
    const add = async (id: string, parentRunId?: string) => {
      await inFinance((tx) => store.addRun(tx, { id, caseId, releaseId, package: 'refunds', workflow: 'refund', ...(parentRunId && { parentRunId }), state: 'running', startedBy: { kind: 'workflow', id: 'refund' }, input: { inline: {} }, at: at(1) }))
      return id
    }
    const [left, right, deep] = [await add('left', first), await add('right', first), await add('deep', 'left')]
    // of the same case, and it was started by nobody of them
    const stranger = await add('stranger')
    const seen = (of: string) => ({ id: `seen by ${of}`, runId: of, tool: { kind: 'read' as const, id: 'get-invoice' }, input: {}, forPerson: null, at: at(1), version: null, digest: digest(1), kept: { digest: digest(2), size: 7, keyId: null, until: at(30) } })
    const family = [first, left, right, deep]
    for (const of of [...family, stranger]) await inFinance((tx) => store.addObservation(tx, seen(of)))
    const ids = [...family, stranger].map((of) => seen(of).id)
    for (const from of family) expect((await inFinance((tx) => store.getObservations(tx, from, ids))).map((one) => one.runId).sort()).toEqual([...family].sort())
    expect((await inFinance((tx) => store.getObservations(tx, stranger, ids))).map((one) => one.runId)).toEqual([stranger])
    // only those that have read one of them, and always the run itself
    expect(await inFinance((tx) => store.runsThatRead(tx, deep, [seen(right).id, seen(stranger).id]))).toEqual([deep, right].sort())
    expect(await inFinance((tx) => store.runsThatRead(tx, 'nobody', ids))).toEqual([])
  })

  test('an entry that changed again is not confirmed with the old text', async () => {
    const set = (input: Partial<Parameters<typeof store.setEntryState>[1]>) => inFinance((tx) => store.setEntryState(tx, { package: 'refunds', entry: 'limit', digest: 'v2', state: 'outdated', at: at(1), ...input }))
    expect(await set({ reason: 'the sentence is gone' })).toBe(true)
    expect(await set({ state: 'approved', by: 'ada', at: at(2), ifDigest: 'v1' })).toBe(false)
    expect(await inFinance((tx) => store.listEntryStates(tx, 'refunds', ['limit']))).toMatchObject([{ state: 'outdated', reason: 'the sentence is gone' }])
    expect(await set({ state: 'approved', by: 'ada', at: at(3), ifDigest: 'v2', endsAt: at(50) })).toBe(true)
    await inFinance((tx) => store.touchEntries(tx, 'refunds', ['limit'], at(9)))
    expect(await inFinance((tx) => store.listEntryStates(tx, 'refunds'))).toMatchObject([{ state: 'approved', changedBy: 'ada', changedAt: at(3), lookedAt: at(9), endsAt: at(50), reason: null }])
    expect(await inFinance((tx) => store.listEntryStates(tx, 'refunds', []))).toEqual([])
  })

  test('a stop of the whole Runtime is seen in every area, and no area can end it', async () => {
    await inFinance((tx) => store.addStop(tx, { id: 'one', covers: 'agent', target: 'reader', form: 'pause', reason: 'odd answers', by: 'ada', at: at(1) }))
    await asAdmin((tx) => store.addRuntimeStop(tx, { id: 'all', form: 'end', reason: 'drill', by: 'ada', at: at(2) }))
    const open = (area: string) => t.store.inArea(area, (tx) => store.listOpenStops(tx)).then((stops) => stops.map((s) => s.id))
    expect([await open('finance'), await open('sales')]).toEqual([['one', 'all'], ['all']])
    const end = { by: 'bo', reason: 'over', at: at(3) }
    expect(await inFinance((tx) => store.endStop(tx, 'all', end))).toBe(false)
    // nor with a query of its own: PostgreSQL lets an area read this row and not write it
    const owner = new SQL(t.ownerUrl, { max: 1 })
    const change = owner.begin(async (tx) => {
      await tx`select set_config('role', ${store.PROGRAM_ROLE}, true), set_config('agent_runtime.area_id', 'finance', true)`
      await tx`update stops set reason = 'x' where id = 'all'`
    })
    await expect(change).rejects.toThrow('row-level security')
    await change.catch(() => {})
    await owner.close()
    expect(await inFinance((tx) => store.remindStop(tx, 'one', at(3)))).toBe(true)
    expect(await inFinance((tx) => store.endStop(tx, 'one', end))).toBe(true)
    expect(await asAdmin((tx) => store.listRuntimeStops(tx))).toMatchObject([{ id: 'all', covers: 'runtime', target: '' }])
    expect(await asAdmin((tx) => store.endRuntimeStop(tx, 'all', end))).toBe(true)
    expect([await open('finance'), await open('sales')]).toEqual([[], []])
  })
})
