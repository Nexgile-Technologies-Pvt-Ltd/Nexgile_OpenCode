/** Starts by events of other systems (RTM-7): who may send them, what is in them, and the same one again. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SecretUnreadable } from '../../secrets/index.ts'
import { StoredFacts } from '../../gateway/facts.ts'
import type { EventFromSender, EventResult } from '../index.ts'
import { BY_SHOP, SECRET, SHOP, StartsWorld, type TestArea, workflow } from './world.ts'

let world: StartsWorld
let area: TestArea
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  area = await world.area()
  await area.activate(workflow({ triggers: BY_SHOP }))
})

const wordOf = (result: EventResult): string => (result.kind === 'refused' ? result.reason : result.kind === 'started' ? `started ${result.isNew ? 'a new run' : 'nothing new'}` : result.kind)
const idOf = (result: EventResult): string => {
  if (result.kind !== 'started') throw new Error(`Nothing was started: ${JSON.stringify(result)}`)
  return result.runId
}
const told = async () => (await area.troubles()).map(({ code, about, times }) => `${code} ${Object.values(about).sort().join(' ')} ${times}`).sort()

describe('an event', () => {
  test('starts a run with what the workflow names of it, and the rest is not kept', async () => {
    const result = await area.event(area.signed({ order: 'A-17', pieces: 2, customer: { name: 'Ada Example' }, note: 'broken' }))
    const run = await area.run(idOf(result))
    expect(run).toMatchObject({ workflow: 'returns', state: 'queued', caseKey: 'A-17', startedBy: { kind: 'event', id: SHOP }, input: { inline: { order: 'A-17', pieces: 2, note: 'broken' } } })
    await area.program.keeper.idle()
    expect(area.program.given).toMatchObject([{ scope: { runId: run.id }, startedBy: { kind: 'event', id: SHOP }, forPerson: null, input: { order: 'A-17', pieces: 2, note: 'broken' } }])
    expect(await area.troubles()).toEqual([])
  })

  test('that comes 100 times at once, at two programs, starts one run, and each time gives its id', async () => {
    const event = area.signed({ order: 'A-1' })
    const other = area.newProgram({ isNewProcess: true })
    const results = await Promise.all(Array.from({ length: 100 }, (_, at) => area.event(event, at % 2 ? other : area.program)))
    expect(new Set(results.map(idOf)).size).toBe(1)
    expect(results.filter((one) => one.kind === 'started' && one.isNew)).toHaveLength(1)
    expect(await area.runs()).toBe(1)
    await Promise.all([area.program.keeper.idle(), other.keeper.idle()])
    expect(area.program.given.length + other.given.length).toBe(1)
  })

  test('is known by its id, also when the sender signs it anew and changes something in it', async () => {
    const run = idOf(await area.event(area.signed({ order: 'A-1' }, { id: 'evt-1' })))
    await area.clock.advance(60_000)
    const again = await area.event(area.signed({ order: 'A-2', attempt: 2 }, { id: 'evt-1' }))
    expect(again).toEqual({ kind: 'started', runId: run, isNew: false })
    // Another event of the same order is the same case, and one of another order is not
    expect(await area.event(area.signed({ order: 'A-1' }, { id: 'evt-2' }))).toEqual({ kind: 'started', runId: run, isNew: false })
    expect(wordOf(await area.event(area.signed({ order: 'A-2' }, { id: 'evt-3' })))).toBe('started a new run')
  })

  test('is one start, also when it comes many times at once and says something else each time', async () => {
    const results = await Promise.all(Array.from({ length: 40 }, (_, at) => area.event(area.signed({ order: `A-${at}` }, { id: 'evt-1' }))))
    expect(new Set(results.map(idOf)).size).toBe(1)
    expect(await area.runs()).toBe(1)
  })

  test('and a person who comes to the same case: whoever is second gets the run of the first', async () => {
    const byEvent = idOf(await area.event(area.signed({ order: 'A-1' })))
    expect(await area.start({ order: 'A-1' }, { by: { kind: 'person', id: 'mia' } })).toEqual({ kind: 'started', runId: byEvent, isNew: false })
    const byMia = await area.started({ order: 'A-2' }, { by: { kind: 'person', id: 'mia' } })
    expect(await area.event(area.signed({ order: 'A-2' }))).toEqual({ kind: 'started', runId: byMia, isNew: false })
  })

  test('keeps each digit of a long number, for an amount and for the number of an order', async () => {
    await area.activate(workflow({ triggers: '- { id: shop, kind: event, proof: signature }', more: '    total: { type: string, format: decimal, sent_as: number }\n' }))
    const run = idOf(await area.event(area.signed(Buffer.from('{"order":1234567890123456789,"total":123456789012345678.91}'))))
    expect((await area.run(run))!.input).toMatchObject({ inline: { order: '1234567890123456789', total: '123456789012345678.91' } })
    expect(await area.event(area.signed(Buffer.from('{"order":"A-1","pieces":1234567890123456789}')))).toMatchObject({ fields: [{ field: 'pieces', message: expect.stringContaining('not 1234567890123456789') }] })
  })

  test('that does not fit is refused, and the operators see the fields and no value', async () => {
    const words: Array<[unknown, string]> = [
      [{ pieces: 2 }, 'input_wrong'], [{ order: 17 }, 'input_wrong'], [[{ order: 'Ada' }], 'input_wrong'], ['"Ada"', 'input_wrong'], ['7', 'input_wrong'], ['null', 'input_wrong'],
      ['{"order": "Ada"', 'no_json'], ['', 'no_json'], ['order=Ada', 'no_json'], [{ order: '  ' }, 'no_case_key'], [{ order: '' }, 'no_case_key'],
    ]
    for (const [value, word] of words) expect([value, wordOf(await area.event(area.signed(value)))]).toEqual([value, word])
    // {"ÿ":1} in another encoding than UTF-8
    expect(wordOf(await area.event(area.signed(new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]))))).toBe('no_json')
    expect(await area.event(area.signed({ pieces: 0 }))).toMatchObject({ fields: [{ field: 'order' }, { field: 'pieces' }] })
    expect(await area.runs()).toBe(0)
    expect(await told()).toEqual([`start.refused input_wrong ${SHOP} 7`, `start.refused no_case_key ${SHOP} 2`, `start.refused no_json ${SHOP} 4`])
    expect(JSON.stringify(await area.troubles())).not.toContain('Ada')
  })

  test('for a workflow that was retired meanwhile starts nothing, an operator hears it, and what began before goes on', async () => {
    const first = area.signed({ order: 'A-1' })
    const run = idOf(await area.event(first))
    await area.retire((await area.run(run)).releaseId)
    expect(wordOf(await area.event(area.signed({ order: 'A-2' })))).toBe('no_such_workflow')
    expect(await told()).toEqual([`start.refused no_such_workflow ${SHOP} 1`])
    // The sender did not get the answer and comes again: its run is there
    expect(await area.event(first)).toEqual({ kind: 'started', runId: run, isNew: false })
    await area.program.keeper.idle()
    expect(area.program.given.map(({ scope }) => scope.runId)).toEqual([run])
    // Back in use, the event that was refused is as good as new
    await area.activate(workflow({ triggers: BY_SHOP }))
    expect(wordOf(await area.event(area.signed({ order: 'A-2' })))).toBe('started a new run')
  })

  test('that comes while a release is changed takes the old one or the new one, and none is lost', async () => {
    const events = Array.from({ length: 40 }, (_, at) => area.signed({ order: `A-${at}` }))
    const releases = (async () => {
      for (let at = 0; at < 4; at++) await area.activate(workflow({ triggers: BY_SHOP }))
    })()
    const results = await Promise.all(events.map((event) => area.event(event)))
    await releases
    // A sender comes again when the releases changed under it five times
    const left = events.filter((_, at) => wordOf(results[at]!) !== 'started a new run')
    expect(results.filter((one) => one.kind !== 'started').every((one) => wordOf(one) === 'busy')).toBe(true)
    for (const event of left) idOf(await area.event(event))
    expect(await area.runs()).toBe(40)
  })
})

describe('the proof', () => {
  test('a wrong signature, an old time, a changed body and an unknown address all get the same answer and start nothing', async () => {
    const right = area.signed({ order: 'A-1' })
    const { proof } = right as { proof: Extract<EventFromSender['proof'], { kind: 'signature' }> }
    const wrong: Record<string, EventFromSender> = {
      'another secret': area.signed({ order: 'A-1' }, { secret: 'another secret with enough bytes' }),
      'no signature': { ...right, proof: { kind: 'signature', id: '', timestamp: '', signature: '' } },
      'a changed body': { ...right, body: new TextEncoder().encode('{"order":"A-2"}') },
      'a changed id': { ...right, proof: { ...proof, id: 'evt-other' } },
      'a changed time': { ...right, proof: { ...proof, timestamp: String(Number(proof.timestamp) + 1) } },
      'an old time': area.signed({ order: 'A-1' }, { at: new Date(area.clock.now().getTime() - 301_000) }),
      'a time to come': area.signed({ order: 'A-1' }, { at: new Date(area.clock.now().getTime() + 301_000) }),
      'an unknown start': { ...right, trigger: 'orders.returns.shop-2' },
      'a start by hand': { ...right, trigger: 'orders.returns.by-hand' },
      'another area': { ...right, areaId: 'nowhere' },
    }
    for (const [name, event] of Object.entries(wrong)) expect([name, await area.event(event)]).toEqual([name, { kind: 'not_proven' }])
    expect(await area.runs()).toBe(0)
    // The right one still counts
    expect(wordOf(await area.event(right))).toBe('started a new run')
  })

  test('the operators hear why, once in a minute, however often somebody tries', async () => {
    const wrong = area.signed({ order: 'A-1' }, { secret: 'another secret with enough bytes' })
    const old = area.signed({ order: 'A-1' }, { at: new Date(area.clock.now().getTime() - 301_000) })
    for (let at = 0; at < 20; at++) await Promise.all([area.event(wrong), area.event(old), area.event({ ...wrong, trigger: 'orders.returns.nothing' })])
    expect(await told()).toEqual([`event.refused old_time ${SHOP} 1`, `event.refused ${SHOP} wrong_signature 1`])
    await area.clock.advance(60_000)
    await area.event(wrong)
    expect(await told()).toEqual([`event.refused old_time ${SHOP} 1`, `event.refused ${SHOP} wrong_signature 2`])
  })

  test('a secret can be changed without a gap: the one before holds as long as the settings name it', async () => {
    const NEW = 'whsec_YW5vdGhlciBvbmUgZm9yIHRoZXNlIHRlc3Rz'
    area.secrets.set(SHOP, [() => Promise.resolve(NEW), () => Promise.resolve(SECRET)])
    expect(wordOf(await area.event(area.signed({ order: 'A-1' })))).toBe('started a new run')
    expect(wordOf(await area.event(area.signed({ order: 'A-2' }, { secret: NEW })))).toBe('started a new run')
    area.secrets.set(SHOP, [() => Promise.resolve(NEW)])
    expect(wordOf(await area.event(area.signed({ order: 'A-3' })))).toBe('not_proven')
    // The old one is gone from its place already, and the new one holds all the same
    area.secrets.set(SHOP, [() => Promise.resolve(NEW), () => Promise.reject(new SecretUnreadable('not_there', 'It is gone.'))])
    expect(wordOf(await area.event(area.signed({ order: 'A-3' }, { secret: NEW })))).toBe('started a new run')
  })

  test('without a secret, or with a short one, nothing starts, and the operators read what to do', async () => {
    area.secrets.delete(SHOP)
    expect(wordOf(await area.event(area.signed({ order: 'A-1' })))).toBe('not_proven')
    area.secrets.set(SHOP, [() => Promise.resolve('too short')])
    expect(wordOf(await area.event(area.signed({ order: 'A-1' })))).toBe('not_proven')
    expect(await told()).toEqual([`event.refused no_secret ${SHOP} 1`, `event.refused ${SHOP} short_secret 1`])
    expect((await area.troubles()).map(({ message }) => message).join(' ')).toContain(`"areas.<area>.events.${SHOP}.secret"`)
  })

  test('while the key service is away, the sender comes again later: nobody says that its signature is wrong', async () => {
    const away = new SecretUnreadable('away', 'It does not answer.')
    area.secrets.set(SHOP, [() => Promise.reject(away)])
    await expect(area.event(area.signed({ order: 'A-1' }))).rejects.toBe(away)
    area.secrets.set(SHOP, [() => Promise.reject(new SecretUnreadable('not_there', 'It is gone.'))])
    expect(wordOf(await area.event(area.signed({ order: 'A-1' })))).toBe('not_proven')
  })

  test('with an access key, only where the workflow says so, and whoever made the key counts as the one who started', async () => {
    const withKey = (value: unknown, { trigger = 'orders.returns.partner', eventId = null as string | null, keyId = 'key-of-olga' } = {}): EventFromSender => ({ ...area.signed(value), trigger, proof: { kind: 'access_key', keyId, eventId } })
    await area.activate(workflow({ triggers: `${BY_SHOP}\n  - { id: partner, kind: event, proof: access_key }` }))
    await area.addKey('key-of-olga', 'olga')
    const run = idOf(await area.event(withKey({ order: 'A-1' })))
    expect((await area.run(run)).startedBy).toEqual({ kind: 'event', id: 'orders.returns.partner' })
    expect((await new StoredFacts(world.t.store).run(area.id, run))?.startedBy).toEqual(['olga'])
    expect(wordOf(await area.event(withKey({ order: 'A-2' }, { trigger: SHOP })))).toBe('not_proven')
    expect(wordOf(await area.event({ ...area.signed({ order: 'A-2' }), trigger: 'orders.returns.partner' }))).toBe('not_proven')
    expect(await told()).toEqual([`event.refused needs_access_key orders.returns.partner 1`, `event.refused needs_signature ${SHOP} 1`])
    // With a name, the same event is known. Two keys may use the same names
    const named = idOf(await area.event(withKey({ order: 'B-1' }, { eventId: '1' })))
    expect(idOf(await area.event(withKey({ order: 'B-2' }, { eventId: '1' })))).toBe(named)
    expect(idOf(await area.event(withKey({ order: 'B-3' }, { eventId: '1', keyId: 'key-2' })))).not.toBe(named)
  })
})

test('above its limit, events wait in line and all are taken', async () => {
  await area.activate(workflow({ triggers: '- { id: shop, kind: event, proof: signature, limit: { at_once: 2 } }' }))
  const runs = (await Promise.all(Array.from({ length: 5 }, (_, at) => area.event(area.signed({ order: `A-${at}` }))))).map(idOf)
  await area.pass(3_000)
  expect(area.program.given).toHaveLength(2)
  for (let left = 5; left > 0; left--) {
    await area.end(area.program.given[5 - left]!.scope.runId)
    await area.pass(1_000)
  }
  expect(area.program.given.map(({ scope }) => scope.runId).sort()).toEqual(runs.sort())
})
