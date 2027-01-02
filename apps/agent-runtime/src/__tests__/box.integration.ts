/** The routes of the sealed boxes, with the real service of the boxes over HTTP. Only the boxes themselves are made up. */
import { LIMITS, MadeUpMaker, until } from '@nexgile/agent-runtime/box/testing'
import { BoxKeeper, serveBoxes } from '@nexgile/agent-runtime/box'
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const KEY = 'made-up-key-of-a-test-0123456789abcdef'
const BOX = '/api/v1/areas/finance/box'
let t: TestInstallation
let maker: MadeUpMaker
let keeper: BoxKeeper
let service: ReturnType<typeof serveBoxes>
beforeAll(async () => {
  t = await createInstallation()
  maker = new MadeUpMaker()
  keeper = new BoxKeeper({ maker, clock: { now: () => new Date('2026-12-28T10:00:00Z') }, limits: LIMITS, most: 10, warm: 0, waitMs: 1000, againMs: 20, log: { info: () => {}, warn: () => {} } })
  service = serveBoxes({ keeper, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => { throw error } })
  keeper.start()
  await until(() => keeper.state.way !== null)
})
afterAll(async () => {
  await t?.drop()
  await service?.stop()
  await keeper?.stop()
})

/** One Runtime after the other: a process has one engine. */
async function withProgram(address: string | null, { isHere = true, key = KEY }: { isHere?: boolean; key?: string }, work: (program: Program) => Promise<void>): Promise<void> {
  const settings = t.settings(isHere ? withFeatures('sealed_box') : undefined, isHere ? undefined : ['sealed_box'])
  const program = await t.start({}, { ...settings, boxes: address === null ? null : { address, key } })
  await work(program).finally(() => program.stop())
}
const get = async (program: Program, caller: TestCaller, path = BOX) => await call(program, caller, 'GET', path)
const put = async (program: Program, caller: TestCaller, body: object) => await call(program, caller, 'PUT', BOX, body)

describe('the sealed boxes of an area', () => {
  test('are not there for anybody when the settings do not switch them on', () => withProgram(service.url, { isHere: false }, async (program) => {
    const adam = await addPerson(program, 'Adam', { finance: ['administrator'] })
    expect((await get(program, adam)).status).toBe(404)
    expect((await put(program, adam, { isOn: true, reason: 'x' })).status).toBe(404)
    expect((await program.runtime.code.look('finance')).switch).toBeNull()
    expect(await program.runtime.code.whyOff('finance')).toMatchObject({ code: 'not_here' })
  }))

  test('are off at the beginning; an administrator allows code with a reason, and an operator and an auditor only see it', () => withProgram(service.url, {}, async (program) => {
    const adam = await addPerson(program, 'Adam', { finance: ['administrator'] })
    const [otto, audrey, eve, sam] = await Promise.all((['operator', 'auditor', 'approver', 'builder'] as const).map((role) => addPerson(program, role, { finance: [role] })))
    const before = await get(program, adam)
    expect(before.status).toBe(200)
    expect(before.body).toEqual({
      switch: null, service: 'there', why: null, brokenOff: [],
      state: { way: 'gvisor', why: null, limits: LIMITS, atWork: 0, most: 10, waiting: 0, startMs: expect.any(Number), triedAt: '2026-12-28T10:00:00.000Z', trials: expect.arrayContaining([{ about: 'network', what: 'place 0', refused: true }]) },
    })
    expect(await program.runtime.code.whyOff('finance')).toMatchObject({ code: 'not_allowed' })
    for (const caller of [otto!, audrey!, eve!, sam!, await addKey(program, 'finance', 'administrator')]) expect((await put(program, caller, { isOn: true, reason: 'For the sums.' })).status).toBe(403)
    for (const [caller, status] of [[otto!, 200], [audrey!, 200], [eve!, 403], [sam!, 403]] as const) expect((await get(program, caller)).status).toBe(status)
    for (const body of [{ isOn: true }, { isOn: true, reason: '  ' }, { isOn: 'yes', reason: 'x' }, { reason: 'x' }, { isOn: true, reason: 'x', more: 1 }]) expect([body, (await put(program, adam, body)).status]).toEqual([body, 400])
    expect((await get(program, adam)).body.switch).toBeNull()

    const on = await put(program, adam, { isOn: true, reason: ' For the sums of the month. ' })
    expect(on.body.switch).toEqual({ isOn: true, reason: 'For the sums of the month.', by: { id: adam.id, name: 'Adam' }, at: expect.any(String) })
    expect(await program.runtime.code.whyOff('finance')).toBeNull()
    // pressed twice: it stays with whoever was first, and stands in the record once
    expect((await put(program, adam, { isOn: true, reason: 'Again.' })).body.switch.reason).toBe('For the sums of the month.')
    expect((await put(program, adam, { isOn: false, reason: 'The month is over.' })).body.switch).toMatchObject({ isOn: false, reason: 'The month is over.' })
    const events = await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['code.turned_on', 'code.turned_off'] }))
    expect(events.map(({ type, details, actor }) => [type, details, actor]).reverse()).toEqual([
      ['code.turned_on', { reason: 'For the sums of the month.' }, { kind: 'person', id: adam.id }],
      ['code.turned_off', { reason: 'The month is over.' }, { kind: 'person', id: adam.id }],
    ])
  }), 30_000)

  test('a hole in the walls is on the page, with the words of the service', async () => {
    maker.hole = '/etc/shadow'
    await keeper.stop()
    const holed = new BoxKeeper({ maker, clock: { now: () => new Date('2026-12-28T10:00:00Z') }, limits: LIMITS, most: 10, warm: 0, waitMs: 1000, againMs: 20, log: { info: () => {}, warn: () => {} } })
    const there = serveBoxes({ keeper: holed, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => { throw error } })
    holed.start()
    try {
      await until(() => holed.state.trials.length > 0)
      await withProgram(there.url, {}, async (program) => {
        const { body } = await get(program, await addPerson(program, 'Adam', { finance: ['administrator'] }))
        expect(body).toMatchObject({ service: 'there', state: { way: null, why: expect.stringContaining('/etc/shadow'), trials: expect.arrayContaining([{ about: 'files', what: '/etc/shadow', refused: false }]) } })
      })
    } finally {
      maker.hole = null
      await there.stop()
      await holed.stop()
    }
  }, 30_000)

  test('the page of a connection offers a browser only when the service has boxes with one', async () => {
    const withBrowser = new BoxKeeper({ maker: new MadeUpMaker(), runs: 'browser', clock: { now: () => new Date('2026-12-28T10:00:00Z') }, limits: LIMITS, most: 1, warm: 0, waitMs: 1000, againMs: 20, log: { info: () => {}, warn: () => {} } })
    const both = serveBoxes({ keeper, browser: withBrowser, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => { throw error } })
    withBrowser.start()
    try {
      await until(() => withBrowser.state.way !== null)
      for (const [address, isThere] of [[both.url, true], [service.url, false], [null, false]] as const) {
        const program = await t.start({}, { ...t.settings(withFeatures('web', 'connections', 'settings')), boxes: address === null ? null : { address, key: KEY } })
        try {
          const { status, body } = await get(program, await addPerson(program, 'Adam', { finance: ['administrator'] }), '/api/v1/areas/finance/connection-forms')
          const web = (body.forms as Array<{ kind: string }>).find(({ kind }) => kind === 'web')
          expect([address, status, JSON.stringify(web).includes('"browser"'), JSON.stringify(web).includes('"forms"')]).toEqual([address, 200, isThere, isThere])
        } finally {
          await program.stop()
        }
      }
    } finally {
      await withBrowser.stop()
    }
  }, 30_000)

  test('without a service, with one that is away and with one that does not take the key, the page says so, and the switch works all the same', async () => {
    for (const [address, key, is, why] of [[null, KEY, 'none', null], ['http://127.0.0.1:1', KEY, 'silent', null], [service.url, 'another-key-0123456789abcdef-0123456789', 'silent', 'The service of the sealed boxes does not take the key of this Runtime.']] as const) {
      await withProgram(address, { key }, async (program) => {
        const adam = await addPerson(program, 'Adam', { finance: ['administrator'] })
        const { status, body } = await get(program, adam)
        expect([status, body.service, body.why, body.state]).toEqual([200, is, why, null])
        const { body: { code } } = await get(program, adam, '/api/v1/areas/finance/outside-places')
        expect([code.is, code.why]).toEqual([why === null ? is : 'off', why])
        expect(JSON.stringify(body)).not.toContain('127.0.0.1')
        expect((await put(program, adam, { isOn: true, reason: 'x' })).body.switch.isOn).toBe(true)
        await put(program, adam, { isOn: false, reason: 'y' })
      })
    }
    expect(JSON.stringify(t.lines)).not.toContain(KEY)
  }, 30_000)
})
