/**
 * ORG-4 on PostgreSQL through platform-api: who locks a project, a folder or a file and who unlocks, who hears of it, how a lock ends, and
 * what it holds. That the whole project's lock holds every route is in every-way.integration.ts; Git and the assistant have files of their own.
 *
 * Run by `bun run test:platform studio/locks` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_LOCK_LIMITS as L, StudioLocked, StudioLocks, StudioProject, StudioSaved, StudioSittingList, type StudioFileInput } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { accessWorld, FILE, type AccessWorld } from '../../access/__tests__/access-world.ts'
import { studioPersonalPart } from '../../privacy.ts'
import { LEDGER_AT, LEDGER, PAY } from './locks-files.ts'

setDefaultTimeout(120_000)
const HOUR = 3_600_000
const WHY = 'Audit of 2027. Mara Voss reads version 1 until Friday.'

let s: AccessWorld
let olivia: Person, adam: Person, eddie: Person, mia: Person, victor: Person
beforeAll(async () => {
  s = await accessWorld('locks')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.c.members.A)
  mia = await s.member('mia', 'editor')
}, 180_000)
afterAll(() => s?.close(), 60_000)
// somebody may change only so much in a minute
beforeEach(() => {
  s.w.clock.now += 61_000
})

const at = (ms: number): string => new Date(s.w.clock.now + ms).toISOString()
const lock = (id: string, body: Record<string, unknown> = {}, who = olivia): Promise<Answer> => s.call(who, 'POST', `/projects/${id}/locks`, { reason: WHY, ...body })
const locked = async (id: string, body: Record<string, unknown> = {}, who = olivia): Promise<string> => {
  const answer = await lock(id, body, who)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([201, expect.any(String)])
  return StudioLocks.parse(answer.body).open.find(({ path }) => path === (body.path ?? ''))!.id
}
const locks = async (id: string, who = olivia): Promise<StudioLocks> => StudioLocks.parse(await s.ok(who, 'GET', `/projects/${id}/locks`))
const ask = (id: string, lockId: string, who = eddie, words = ''): Promise<Answer> => s.call(who, 'POST', `/projects/${id}/locks/${lockId}/asks`, { words })
const unlock = (id: string, lockId: string, who = olivia): Promise<Answer> => s.call(who, 'POST', `/projects/${id}/locks/${lockId}/unlock`)
const project = async (id: string, who = eddie): Promise<StudioProject> => StudioProject.parse(await s.ok(who, 'GET', `/projects/${id}`))
const save = async (id: string, files: StudioFileInput[], { who = eddie, deleted = [] as string[], base }: { who?: Person; deleted?: string[]; base?: number } = {}): Promise<Answer> =>
  s.call(who, 'POST', `/projects/${id}/versions`, { base: base ?? (await project(id, who)).version, files, deleted })
const refusedAs = (answer: Answer): StudioLocked => {
  expect([answer.status, answer.body.error?.code]).toEqual([409, 'conflict'])
  return StudioLocked.parse(answer.body.error.details)
}
const pay = (content: string): StudioFileInput => ({ path: FILE.path, content: `${FILE.content}${content}\n` })
const told = async (type: string): Promise<Array<{ who: string; payload: Record<string, unknown> }>> =>
  (await s.w.t.admin`select user_id::text as who, payload from notifications where type = ${type} order by created_at, user_id`) as Array<{ who: string; payload: Record<string, unknown> }>
const recorded = async (action: string, id: string) => (await auditRows(s.w.t.admin, s.A, action)).filter((row) => row.target_id === id)
/** Three files in two folders, by Eddie, who manages it. */
const withFolders = (title: string, who = eddie): Promise<string> => s.project(title, who, { files: [FILE, PAY, LEDGER] })

describe('the whole project', () => {
  test('locked for an audit: Eddie cannot save and reads why, asks, Olivia unlocks, and he goes on', async () => {
    await s.w.t.admin`delete from notifications`
    const id = await s.project('Bills')
    for (const n of [2, 3]) expect((await save(id, [pay(`# ${n}`)])).status).toBe(200)
    const until = at(72 * HOUR)
    const lockId = await locked(id, { until })
    const said = { id: lockId, path: '', reason: WHY, version: 3, by: { id: olivia.userId, name: expect.any(String) }, at: at(0), until, ended: null }
    expect((await project(id)).locks).toEqual([said] as never)

    const refused = await save(id, [pay('# in the audit')])
    expect(refusedAs(refused)).toEqual({ reason: 'locked', lock: said, files: [], total: 0 } as never)
    expect(refused.body.error.message).toBe('This project is locked. Who locked it, or whoever manages the project, can unlock it.')
    expect(refusedAs(await s.call(eddie, 'PATCH', `/projects/${id}`, { title: 'Another name' })).lock.id).toBe(lockId)
    // Eddie made the project, so he manages it: Mia may only change it
    await s.ok(mia, 'POST', `/projects/${id}/locks/${lockId}/asks`, { words: 'A wrong limit has to go out today.' })
    expect((await ask(id, lockId, mia, 'again')).status).toBe(200)
    expect(await told('studio.lock.asked')).toEqual([{ who: olivia.userId, payload: { projectId: id, name: 'Bills', actorName: expect.any(String), part: 'project' } }])
    const words = [{ by: { id: mia.userId, name: expect.any(String) }, words: 'A wrong limit has to go out today.', at: at(0) }]
    expect((await locks(id)).open[0]!.asks).toEqual(words as never)
    // others see their own ask alone, and whoever only reads sees the lock and its reason
    expect((await locks(id, mia)).open[0]!.asks).toEqual(words as never)
    expect(await locks(id, victor)).toMatchObject({ open: [{ ...said, asks: [] }], mayLock: false, mayAsk: false, nobodyUnlocks: false })

    s.w.clock.now += HOUR
    const after = StudioLocks.parse((await unlock(id, lockId)).body)
    expect(after).toEqual({ open: [], ended: [{ ...said, ended: { at: at(0), by: { id: olivia.userId, name: expect.any(String) }, byItself: false } }], mayLock: true, mayAsk: true, nobodyUnlocks: false } as never)
    expect(await told('studio.lock.ended')).toEqual([{ who: mia.userId, payload: { projectId: id, name: 'Bills', actorName: expect.any(String), part: 'project' } }])
    expect((await project(id)).locks).toBeUndefined()
    expect(StudioSaved.parse((await save(id, [pay('# after the audit')])).body).version.version).toBe(4)

    expect((await recorded('studio.lock.set', id)).map(({ actor_id, details }) => [actor_id, details])).toEqual([[olivia.userId, { lockId, part: 'project', version: 3, until, reason: WHY }]])
    expect((await recorded('studio.lock.asked', id)).map(({ actor_id, details }) => [actor_id, details])).toEqual([[mia.userId, { lockId }]])
    expect((await recorded('studio.lock.ended', id)).map(({ actor_id, details }) => [actor_id, details])).toEqual([[olivia.userId, { lockId, part: 'project', asked: 1 }]])
    // the words of whoever asked are gone with the lock
    expect(await s.w.t.admin`select 1 from studio_unlock_asks where project_id = ${id}`).toHaveLength(0)
  })

  test('the list of versions names the version that was locked, and it is not joined with others', async () => {
    const id = await s.project('Marked')
    for (const n of [2, 3, 4]) {
      expect((await save(id, [pay(`# ${n}`)])).status).toBe(200)
      if (n === 3) expect((await unlock(id, await locked(id))).status).toBe(200)
    }
    const { sittings } = StudioSittingList.parse(await s.ok(victor, 'GET', `/projects/${id}/sittings`))
    expect(sittings.map(({ first, last, marks }) => [first, last.version, marks])).toEqual([[4, 4, []], [3, 3, ['lock']], [1, 2, []]] as never)
  })

  test('reading, comparing and a copy of one’s own go on, and the copy is not locked', async () => {
    const id = await s.project('Read on')
    expect((await save(id, [pay('# 2')])).status).toBe(200)
    await locked(id)
    for (const rest of ['', '/versions', '/versions/2/package', '/compare?from=1&to=2', '/map', '/release', '/tests']) expect([rest, (await s.call(victor, 'GET', `/projects/${id}${rest}`)).status]).toEqual([rest, 200])
    const copy = StudioProject.parse(await s.ok(mia, 'POST', '/projects', { title: 'A copy', from: { projectId: id, version: 2 } }))
    expect((await project(copy.id, mia)).locks).toBeUndefined()
    expect((await save(copy.id, [pay('# mine')], { who: mia })).status).toBe(200)
    expect((await project(id)).version).toBe(2)
  })
})

describe('a file or a folder', () => {
  const cases: Array<[name: string, path: string, change: { files?: StudioFileInput[]; deleted?: string[] }, refused: string[]]> = [
    ['the file itself', FILE.path, { files: [pay('# new')] }, [FILE.path]],
    ['the file, together with another one', FILE.path, { files: [pay('# new'), { ...PAY, content: 'id: payer\ntitle: Other\n' }] }, [FILE.path]],
    ['the file is taken away', FILE.path, { deleted: [FILE.path] }, [FILE.path]],
    ['the file gets another name', FILE.path, { files: [{ path: 'workflows/pay-2.yaml', content: FILE.content }], deleted: [FILE.path] }, [FILE.path]],
    ['another file', FILE.path, { files: [{ ...PAY, content: 'id: payer\ntitle: Other\n' }] }, []],
    ['the same text once more, and another file', FILE.path, { files: [FILE, { ...PAY, content: 'id: payer\ntitle: Other\n' }] }, []],
    ['a file whose name begins the same', FILE.path, { files: [{ path: 'workflows/pay-2.yaml', content: 'id: pay-2\n' }] }, []],
    ['a file in the folder', LEDGER_AT, { files: [{ ...LEDGER, content: 'id: ledger\ntitle: New\n' }] }, [LEDGER.path]],
    ['a new file in the folder', LEDGER_AT, { files: [{ path: `${LEDGER_AT}new.yaml`, content: 'x: 1\n' }] }, [`${LEDGER_AT}new.yaml`]],
    ['a new folder in the folder', 'ontology/', { files: [{ path: 'ontology/objects/bill.yaml', content: 'id: bill\n' }] }, ['ontology/objects/bill.yaml']],
    ['the folder is taken away', LEDGER_AT, { deleted: [LEDGER.path] }, [LEDGER.path]],
    ['a file beside the folder', LEDGER_AT, { files: [{ path: 'ontology/objects/bill.yaml', content: 'id: bill\n' }] }, []],
  ]
  for (const [name, path, { files = [], deleted = [] }, refused] of cases) {
    test(`${name}: ${refused.length > 0 ? 'refused' : 'saved'}`, async () => {
      const id = await withFolders(name)
      const lockId = await locked(id, { path })
      const answer = await save(id, files, { deleted })
      if (refused.length === 0) return expect([answer.status, (await project(id)).version]).toEqual([200, 2])
      expect(refusedAs(answer)).toMatchObject({ lock: { id: lockId, path }, files: refused, total: refused.length })
      expect((await project(id)).version).toBe(1)
    })
  }

  test('an old version is taken back only when it leaves what is locked as it is', async () => {
    const id = await withFolders('Taken back')
    expect((await save(id, [{ ...PAY, content: 'id: payer\ntitle: Two\n' }])).status).toBe(200)
    await locked(id, { path: FILE.path })
    expect((await s.call(eddie, 'POST', `/projects/${id}/versions/1/restore`, { base: 2 })).status).toBe(200)
    const other = await withFolders('Taken back, too')
    expect((await save(other, [pay('# 2')])).status).toBe(200)
    await locked(other, { path: FILE.path })
    expect(refusedAs(await s.call(eddie, 'POST', `/projects/${other}/versions/1/restore`, { base: 2 })).files).toEqual([FILE.path])
  })

  test('changes of two people at once: what is locked by now is refused, also when it is brought together', async () => {
    const id = await withFolders('Together')
    expect((await save(id, [{ ...PAY, content: 'id: payer\ntitle: Two\n' }])).status).toBe(200)
    await locked(id, { path: LEDGER_AT })
    // Mia has version 1 before her
    expect(refusedAs(await save(id, [{ ...LEDGER, content: 'id: ledger\ntitle: Hers\n' }], { who: mia, base: 1 })).files).toEqual([LEDGER.path])
    expect(StudioSaved.parse((await save(id, [pay('# hers')], { who: mia, base: 1 })).body).version.version).toBe(3)
    // Both changed the same place, and it is locked: she is not asked first which words are right
    await locked(id, { path: PAY.path })
    expect(refusedAs(await save(id, [{ ...PAY, content: 'id: payer\ntitle: Hers\n' }], { who: mia, base: 1 })).files).toEqual([PAY.path])
  })

  test('its name and its settings change, but nobody deletes the project with it', async () => {
    const id = await withFolders('In part')
    const lockId = await locked(id, { path: LEDGER_AT })
    expect((await s.call(eddie, 'PATCH', `/projects/${id}`, { title: 'In part, renamed' })).status).toBe(200)
    expect((await s.call(adam, 'PATCH', `/projects/${id}/map`, { peopleForFinal: 1 })).status).toBe(200)
    const refused = await s.call(eddie, 'DELETE', `/projects/${id}`)
    expect(refusedAs(refused)).toMatchObject({ lock: { id: lockId }, files: [], total: 0 })
    expect(refused.body.error.message).toStartWith('A part of this project is locked.')
    expect((await unlock(id, lockId)).status).toBe(200)
    expect((await s.call(eddie, 'DELETE', `/projects/${id}`)).status).toBeLessThan(300)
  })

  test('many files of a change are locked: the first 20 are named, and how many there are', async () => {
    const id = await withFolders('Many')
    await locked(id, { path: LEDGER_AT })
    const files = Array.from({ length: 30 }, (_, n) => ({ path: `${LEDGER_AT}file-${String(n).padStart(2, '0')}.yaml`, content: `n: ${n}\n` }))
    expect(refusedAs(await save(id, files))).toMatchObject({ files: files.slice(0, 20).map(({ path }) => path), total: 30 })
  })
})

describe('how it ends', () => {
  test('by itself at its time, to the second, without anybody doing something', async () => {
    const id = await s.project('Until Friday')
    const until = at(HOUR)
    const lockId = await locked(id, { until })
    s.w.clock.now += HOUR - 1
    refusedAs(await save(id, [pay('# too early')]))
    s.w.clock.now += 1
    expect((await save(id, [pay('# on time')])).status).toBe(200)
    expect((await project(id)).locks).toBeUndefined()
    expect((await locks(id)).ended).toMatchObject([{ id: lockId, ended: { at: until, by: null, byItself: true } }])
    // it has ended: nothing to unlock, and nothing to ask for
    await s.w.t.admin`delete from notifications`
    expect([(await unlock(id, lockId)).status, (await ask(id, lockId, mia)).status]).toEqual([200, 200])
    expect([await recorded('studio.lock.ended', id), await recorded('studio.lock.asked', id), await told('studio.lock.asked')]).toEqual([[], [], []])
    // and the project can be locked again
    const again = await locked(id)
    expect((await locks(id)).ended).toMatchObject([{ id: lockId, ended: { at: until, by: null, byItself: true } }])
    expect(again).not.toBe(lockId)
  })

  test('the one who locked it has left: whoever manages the project is asked, and an administrator can unlock', async () => {
    const leaver = await s.member('leaver', 'admin')
    const [managed, open] = [await s.project('Left to its manager'), await s.project('Left to the Admins')]
    // nobody manages the second one any more
    await s.w.t.admin`delete from studio_project_people where project_id = ${open}`
    const [first, second] = [await locked(managed, {}, leaver), await locked(open, {}, leaver)]
    await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${leaver.userId}`
    const heard = async (id: string, lockId: string) => {
      await s.w.t.admin`delete from notifications`
      expect((await ask(id, lockId, mia)).status).toBe(200)
      return (await told('studio.lock.asked')).map(({ who }) => who).sort()
    }
    expect(await heard(managed, first)).toEqual([eddie.userId])
    expect(await heard(open, second)).toEqual([adam.userId, olivia.userId].sort())
    for (const [id, lockId] of [[managed, first], [open, second]] as const) {
      expect((await unlock(id, lockId, adam)).status).toBe(200)
      expect((await save(id, [pay('# goes on')], { who: mia })).status).toBe(200)
    }
  })

  test('nobody who could unlock sees the project any more: the page says so, and an Admin lets themselves in first', async () => {
    const leaver = await s.member('leaver', 'editor')
    const id = await s.project('Left behind')
    await s.shut(id, [[mia, 'change'], [leaver, 'manage']])
    const lockId = await locked(id, {}, leaver)
    expect((await locks(id, mia)).nobodyUnlocks).toBe(false)
    await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${leaver.userId}`
    await s.w.t.admin`delete from studio_project_people where project_id = ${id} and user_id = ${eddie.userId}`
    expect((await locks(id, mia)).nobodyUnlocks).toBe(true)
    await s.w.t.admin`delete from notifications`
    expect((await ask(id, lockId, mia)).status).toBe(200)
    // not even the name of a project that is shut to them goes to the Owners and Admins
    expect(await told('studio.lock.asked')).toEqual([])
    expect((await unlock(id, lockId, adam)).status).toBe(404)
    await s.ok(adam, 'POST', `/access/shut/${id}`, { may: 'manage', reason: 'Nobody is left who can unlock it.' })
    expect((await locks(id, adam)).open[0]!.asks).toHaveLength(1)
    expect((await unlock(id, lockId, adam)).status).toBe(200)
    expect((await save(id, [pay('# goes on')], { who: mia })).status).toBe(200)
  })

  test('somebody else who manages it unlocks, and whoever locked it hears of that', async () => {
    const id = await s.project('Unlocked by another')
    const lockId = await locked(id, {}, olivia)
    await s.w.t.admin`delete from notifications`
    expect((await unlock(id, lockId, eddie)).status).toBe(200)
    expect((await told('studio.lock.ended')).map(({ who }) => who)).toEqual([olivia.userId])
  })

  test('nobody hears of a project that they do not see any more', async () => {
    const id = await s.project('Out of sight')
    const lockId = await locked(id, {}, eddie)
    expect((await ask(id, lockId, mia)).status).toBe(200)
    await s.shut(id)
    await s.w.t.admin`delete from notifications`
    expect((await unlock(id, lockId, eddie)).status).toBe(200)
    expect(await told('studio.lock.ended')).toEqual([])
  })
})

describe('who may', () => {
  test('whoever manages the project or approves its releases locks and unlocks, whoever changes it asks, and whoever reads sees it', async () => {
    const id = await s.project('Rights', adam)
    const manager = await s.member('manager', 'editor')
    await s.ok(adam, 'PUT', `/projects/${id}/access`, { access: 'people', was: 'everyone' })
    const release = await s.member('releaser', 'admin')
    for (const [who, may] of [[mia, 'change'], [victor, 'look'], [manager, 'manage'], [release, 'release'], [olivia, 'change']] as const) {
      await s.ok(adam, 'POST', `/projects/${id}/access/people`, { kind: 'person', id: who.userId, may })
    }
    const lockId = await locked(id, {}, adam)
    const seen: Record<string, unknown> = {}
    for (const [name, who] of Object.entries({ adam, manager, release, mia, olivia, victor, eddie, stranger: s.c.members.B.owner })) {
      s.w.clock.now += 61_000
      const view = await s.call(who, 'GET', `/projects/${id}/locks`)
      const tries = [await lock(id, { path: FILE.path }, who), await ask(id, lockId, who)]
      seen[name] = [view.status, view.body.mayLock, view.body.mayAsk, ...tries.map(({ status, body }) => (status < 300 ? status : [status, body.error.details?.reason ?? body.error.code]))]
      if (tries[0]!.status === 201) expect((await unlock(id, StudioLocks.parse(tries[0]!.body).open.find(({ path }) => path === FILE.path)!.id, who)).status).toBe(200)
      else expect((await unlock(id, lockId, who)).status).toBe(tries[0]!.status)
    }
    const [none, outside] = [[404, 'not_found'], [404, undefined, undefined, [404, 'not_found'], [404, 'not_found']]]
    expect(seen).toEqual({
      adam: [200, true, true, 201, 200],
      manager: [200, true, true, 201, 200],
      release: [200, true, true, 201, 200],
      mia: [200, false, true, [403, 'project_right'], 200],
      // an Owner has in a project that is shut only what it gives them
      olivia: [200, false, true, [403, 'project_right'], 200],
      victor: [200, false, false, [403, 'forbidden'], [403, 'forbidden']],
      eddie: [404, undefined, undefined, none, none],
      stranger: outside,
    })
    expect((await locks(id, adam)).open.map((one) => one.id)).toEqual([lockId])
  })

  test('a right that somebody takes away while the request waits for the project counts, for a lock, an ask and an unlock', async () => {
    const id = await s.project('Taken meanwhile', adam)
    await s.ok(adam, 'PUT', `/projects/${id}/access`, { access: 'people', was: 'everyone' })
    await s.ok(adam, 'POST', `/projects/${id}/access/people`, { kind: 'person', id: mia.userId, may: 'release' })
    const lockId = await locked(id, {}, adam)
    for (const request of [() => lock(id, { path: FILE.path }, mia), () => ask(id, lockId, mia), () => unlock(id, lockId, mia)]) {
      await s.w.t.admin`update studio_project_people set may = 'release' where project_id = ${id} and user_id = ${mia.userId}`
      const waits = await s.w.t.admin.begin(async (tx) => {
        await tx`select id from studio_projects where id = ${id} for update`
        const answer = request()
        // until it stands at the row, with the right that it was let in with
        const isWaiting = async () => {
          await tx`select pg_stat_clear_snapshot()`
          return (await tx`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length > 0
        }
        while (!(await isWaiting())) await Bun.sleep(5)
        await tx`update studio_project_people set may = 'look' where project_id = ${id} and user_id = ${mia.userId}`
        return { answer }
      })
      const { status, body } = await waits.answer
      expect([status, body.error?.details?.reason]).toEqual([403, 'project_right'])
    }
    const { open } = await locks(id, adam)
    expect(open.map((one) => [one.id, one.asks])).toEqual([[lockId, []]])
  })

  test('a lock of another project or of nobody is not found', async () => {
    const [one, two] = [await s.project('One'), await s.project('Two')]
    const lockId = await locked(one)
    for (const answer of [await unlock(two, lockId), await ask(two, lockId), await unlock(one, Bun.randomUUIDv7()), await ask(one, Bun.randomUUIDv7())]) expect(answer.status).toBe(404)
    expect((await unlock(one, 'not-an-id')).status).toBe(400)
    expect((await locks(one)).open).toHaveLength(1)
  })

  test('a deleted project has no locks to look at', async () => {
    const id = await s.project('Gone')
    await s.w.t.admin`update studio_projects set deleted_at = now(), deleted_by = ${eddie.userId} where id = ${id}`
    expect([(await s.call(olivia, 'GET', `/projects/${id}/locks`)).status, (await lock(id)).status]).toEqual([404, 404])
  })
})

describe('what is asked for', () => {
  test('bodies that say nothing useful are refused with the field that is wrong', async () => {
    const id = await withFolders('Bodies')
    const wrong: Array<[unknown, string]> = [
      [undefined, ''], [{}, 'reason'], [{ reason: '' }, 'reason'], [{ reason: '  ' }, 'reason'], [{ reason: 7 }, 'reason'], [{ reason: 'x'.repeat(L.reason + 1) }, 'reason'], [{ reason: 'two\nlines' }, 'reason'],
      [{ reason: 'right \u202E left' }, 'reason'], [{ reason: WHY, until: 'Friday' }, 'until'], [{ reason: WHY, until: at(0) }, 'until'], [{ reason: WHY, until: at(-HOUR) }, 'until'],
      [{ reason: WHY, until: at((L.days + 1) * 24 * HOUR) }, 'until'], [{ reason: WHY, path: 'nothing/there.yaml' }, 'path'], [{ reason: WHY, path: LEDGER_AT.slice(0, -1) }, 'path'], [{ reason: WHY, path: `${FILE.path}/` }, 'path'],
      [{ reason: WHY, path: '/' }, 'path'], [{ reason: WHY, path: '../' }, 'path'], [{ reason: WHY, path: 'x'.repeat(5_000) }, 'path'], [{ reason: WHY, path: null }, 'path'],
    ]
    for (const [body, field] of wrong) {
      const answer = await s.call(olivia, 'POST', `/projects/${id}/locks`, body)
      expect([body, answer.status, answer.body.error.code]).toEqual([body, 400, 'validation_failed'])
      expect(JSON.stringify(answer.body.error.details)).toContain(field)
    }
    expect((await s.call(olivia, 'POST', `/projects/${id}/locks`, { reason: WHY, everything: true })).text).toContain('everything')
    const lockId = await locked(id)
    for (const body of [{ words: 7 }, { words: 'x'.repeat(L.words + 1) }, { words: 'a\u0000b' }, { other: 1 }]) expect([body, (await s.call(eddie, 'POST', `/projects/${id}/locks/${lockId}/asks`, body)).status]).toEqual([body, 400])
    expect((await locks(id)).open).toMatchObject([{ asks: [] }])
  })

  test('a reason in any script, with signs of HTML, is kept as it was typed', async () => {
    const id = await s.project('Words')
    const reason = 'Prüfung <b>2027</b> 审计 🔒 مراجعة'
    await locked(id, { reason: `  ${reason} ` })
    expect((await locks(id)).open[0]!.reason).toBe(reason)
  })

  test('the same request twice, one after the other and at the same moment: one lock, one row in the record', async () => {
    const id = await s.project('Twice')
    const until = at(HOUR)
    const answers = await Promise.all(Array.from({ length: 5 }, () => lock(id, { until })))
    answers.push(await lock(id, { until }))
    expect(answers.map(({ status }) => status)).toEqual(Array(6).fill(201))
    expect([(await locks(id)).open.length, (await recorded('studio.lock.set', id)).length]).toEqual([1, 1])
    const lockId = (await locks(id)).open[0]!.id
    await s.w.t.admin`delete from notifications`
    const asked = await Promise.all(Array.from({ length: 5 }, () => ask(id, lockId, mia)))
    expect(asked.map(({ status }) => status)).toEqual(Array(5).fill(200))
    expect([(await told('studio.lock.asked')).length, (await recorded('studio.lock.asked', id)).length]).toEqual([1, 1])
    const ended = await Promise.all(Array.from({ length: 5 }, () => unlock(id, lockId)))
    expect(ended.map(({ status }) => status)).toEqual(Array(5).fill(200))
    expect([(await told('studio.lock.ended')).length, (await recorded('studio.lock.ended', id)).length]).toEqual([1, 1])
  })

  test('two people lock it at the same moment: the second one reads who was first, and nothing of the first one is lost', async () => {
    const id = await s.project('Both')
    const answers = await Promise.all([lock(id, { reason: 'Olivia’s reason' }), lock(id, { reason: 'Adam’s reason' }, adam)])
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409])
    const { error } = answers.find(({ status }) => status === 409)!.body
    const [open] = (await locks(id)).open
    expect(error.details).toEqual({ reason: 'locked_already', lock: { ...open, asks: undefined } })
    // and the same person with another reason is told, too
    expect((await lock(id, { reason: 'Something else' })).status).toBe(409)
  })

  test('a save at the moment of the lock: it is in the version that the lock names, or it is refused', async () => {
    for (let round = 0; round < 12; round++) {
      s.w.clock.now += 61_000
      const id = await s.project(`At once ${round}`)
      const [saved, made] = await Promise.all([save(id, [pay(`# ${round}`)], { base: 1 }), lock(id)])
      expect(made.status).toBe(201)
      const { version } = StudioLocks.parse(made.body).open[0]!
      expect([saved.status, version]).toEqual(saved.status === 200 ? [200, 2] : [409, 1])
      expect((await project(id)).version).toBe(version)
    }
  })

  test(`at most ${L.open} locks at once, and the last ${L.ended} that ended are kept`, async () => {
    const files = Array.from({ length: L.open + 1 }, (_, n) => ({ path: `ontology/rules/rule-${n}.yaml`, content: `n: ${n}\n` }))
    const id = await s.project('Limits', eddie, { files })
    await s.w.t.admin`
      insert into studio_project_locks (id, org_id, project_id, path, reason, version, locked_by)
      select gen_random_uuid(), ${s.A}, ${id}, 'ontology/rules/rule-' || n || '.yaml', 'n', 1, ${olivia.userId} from generate_series(1, ${L.open}) n`
    const full = await lock(id, { path: files[0]!.path })
    expect([full.status, full.body.error.code, full.body.error.details]).toEqual([422, 'limit_reached', { limit: 'studio_locks', max: L.open }])
    await s.w.t.admin`
      insert into studio_project_locks (id, org_id, project_id, path, reason, version, locked_by, locked_at, ended_at, ended_by)
      select gen_random_uuid(), ${s.A}, ${id}, '', 'old ' || n, 1, ${olivia.userId}, now() - interval '9 days', now() - interval '8 days' + n * interval '1 minute', ${olivia.userId} from generate_series(1, ${L.ended + 30}) n`
    const { open } = await locks(id)
    const answer = StudioLocks.parse((await unlock(id, open[0]!.id)).body)
    expect([answer.open.length, answer.ended.length]).toEqual([L.open - 1, L.ended])
    await locked(id, { path: files[0]!.path })
    const [{ n }] = (await s.w.t.admin`select count(*)::int as n from studio_project_locks where project_id = ${id} and ended_at is not null`) as [{ n: number }]
    expect(n).toBeLessThan(L.ended)
    expect((await locks(id)).ended[0]!.ended!.byItself).toBe(false)
  })
})

test('what somebody locked, unlocked and asked for is in their own export, without the title of a project that is shut to them now', async () => {
  const person = await s.member('exported', 'admin')
  const [id, shut] = [await s.project('Exported'), await s.project('Later shut')]
  const first = await locked(id, { reason: 'Mine' }, person)
  s.w.clock.now += HOUR
  expect((await unlock(id, first, person)).status).toBe(200)
  const second = await locked(shut, { path: FILE.path })
  s.w.clock.now += HOUR
  expect((await ask(shut, second, person, 'Please')).status).toBe(200)
  await s.shut(shut)
  const files: Record<string, unknown> = {}
  const ctx = { db: s.w.t.db, userId: person.userId, archive: { addRedactedJson: (name: string, value: unknown) => { files[name] = value } }, count: () => {} }
  await studioPersonalPart(ctx as unknown as ExportPartContext)
  const by = { orgId: s.A, at: expect.any(String) }
  expect(files['studio-locks.json']).toEqual([
    { ...by, projectId: id, project: 'Exported', path: '', step: 'locked', words: 'Mine' },
    { ...by, projectId: id, project: 'Exported', path: '', step: 'unlocked', words: null },
    { ...by, projectId: shut, project: null, path: FILE.path, step: 'asked', words: 'Please' },
  ])
})
