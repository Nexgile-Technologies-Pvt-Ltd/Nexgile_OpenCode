/** What an area says about the servers of the company (SAF-7): which of two choices holds, what is looser, and what the operators read. */
import { afterAll, describe, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { CONTENT_PLACES } from '../../contracts/index.ts'
import { makeCertificates } from '../../testing/databases.ts'
import { type AreaChecks, AWAY_RULES, type CheckServer, type FoundRule, joinChecks, looserChecks, NoAnswer, writeChecks } from '../index.ts'
import { askServer } from '../servers.ts'
import { tellsOfAway } from '../tell.ts'

/** Every choice about two servers, one of them over HTTP. */
const ALL: AreaChecks[] = [undefined, ...AWAY_RULES].flatMap((http) =>
  [undefined, ...AWAY_RULES].flatMap((opa) =>
    [[], ['input'], ['to_system'], ['input', 'to_system']].map((places) => ({
      ...(http && { list: { places: places as never, away: http } }),
      ...(opa && { opa: { places: [], away: opa } }),
    }) as AreaChecks),
  ),
)

describe('two choices for one area', () => {
  test('both hold, in any order, and the result is never looser than one of the two', () => {
    for (const a of ALL) {
      expect(joinChecks(a, a)).toEqual(a)
      expect(looserChecks(a, a)).toEqual([])
      for (const b of ALL) {
        const both = joinChecks(a, b)
        expect(joinChecks(b, a)).toEqual(both)
        expect([looserChecks(a, both), looserChecks(b, both)]).toEqual([[], []])
        // it is what one of them asked for, and nothing more
        if (looserChecks(a, b).length === 0) expect(both).toEqual(b)
        else expect(both).not.toEqual(b)
      }
    }
  })

  test('says what is looser', () => {
    const from: AreaChecks = { list: { places: ['input', 'to_system'], away: 'stop' }, opa: { places: [], away: 'ask' } }
    expect(looserChecks(from, { list: { places: ['to_system'], away: 'ask' } })).toEqual([
      { path: ['list', 'places'], message: 'does not have "input" any more' },
      { path: ['list', 'away'], message: 'is milder than "stop"' },
      { path: ['opa'], message: 'is not asked any more' },
    ])
    // names that every object of JavaScript has are no servers
    const odd = Object.fromEntries(['toString', 'constructor'].map((id) => [id, { places: [], away: 'stop' as const }]))
    expect(looserChecks(odd, {})).toHaveLength(2)
    expect(Object.keys(joinChecks({}, odd))).toEqual(['toString', 'constructor'])
  })

  test('the service of a cloud also says what follows when it finds something: the stricter one holds, and "ask" when nobody says it', () => {
    const one = (found?: FoundRule): AreaChecks => ({ cloud: { places: ['input'], away: 'stop', ...(found && { found }) } })
    expect(joinChecks(one(), one())).toEqual(one())
    for (const [a, b, both] of [['note', undefined, 'ask'], [undefined, 'refuse', 'refuse'], ['note', 'note', 'note'], ['refuse', 'ask', 'refuse']] as const) expect(joinChecks(one(a), one(b))).toEqual(one(both))
    expect(looserChecks(one(), one('note'))).toEqual([{ path: ['cloud', 'found'], message: 'is milder than "ask"' }])
    expect(looserChecks(one('refuse'), one())).toEqual([{ path: ['cloud', 'found'], message: 'is milder than "refuse"' }])
    expect([...looserChecks(one(), one('ask')), ...looserChecks(one('note'), one())]).toEqual([])
    expect(writeChecks(one(), () => 'model-armor')).toEqual({ cloud: { places: ['input'], away: 'stop', found: 'ask' } })
    expect(writeChecks(one('note'), () => 'http')).toEqual({ cloud: { places: ['input'], away: 'stop' } })
  })

  test('is written as the settings file has it: only a server over HTTP has places', () => {
    expect(writeChecks({ list: { places: [...CONTENT_PLACES], away: 'ask' }, opa: { places: [], away: 'stop' } }, (id) => (id === 'list' ? 'http' : 'opa'))).toEqual({ list: { places: [...CONTENT_PLACES], away: 'ask' }, opa: { away: 'stop' } })
  })
})

describe('what the operators hear', () => {
  const server: CheckServer = { kind: 'opa', id: 'prices', name: 'Who may see prices', target: { url: 'http://opa.test', headers: {}, tls: {} }, timeoutMs: 100, path: 'a' }

  test('once in ten minutes for each area and server, with what follows, and the log has each time', async () => {
    let now = Date.UTC(2027, 0, 4)
    const warned: unknown[] = []
    const added: string[] = []
    let isStoreAway = false
    const tx = {} as never
    const store = { inArea: async (area: string, _: (tx: never) => unknown) => { if (isStoreAway) throw new Error('away'); added.push(area); return tx } } as never
    const { onAway: tell } = tellsOfAway({ store, clock: { now: () => new Date(now) }, log: { warn: (event, details) => void warned.push([event, details]) } }, () => 'stop')
    tell('sales', server, new NoAnswer('timeout'))
    tell('sales', server, new NoAnswer('timeout'))
    tell('finance', server, new NoAnswer('timeout'))
    now += 9 * 60_000
    tell('sales', server, new NoAnswer('http_500'))
    now += 61_000
    tell('sales', server, new NoAnswer('wrong_answer', 'The answer is no JSON.'))
    await Bun.sleep(1)
    expect(added).toEqual(['sales', 'finance', 'sales'])
    expect(warned).toHaveLength(5)
    expect(warned.at(-1)).toEqual(['company_check_away', { area: 'sales', check: 'prices', why: 'wrong_answer', problem: 'The answer is no JSON.' }])
    // what could not be written is written the next time
    now += 11 * 60_000
    isStoreAway = true
    tell('sales', server, new NoAnswer('timeout'))
    await Bun.sleep(1)
    isStoreAway = false
    tell('sales', server, new NoAnswer('timeout'))
    await Bun.sleep(1)
    expect(added).toEqual(['sales', 'finance', 'sales', 'sales'])
  })

  test('its first answer takes back what was said, also by the program before this one, and then nobody asks the database again until it is away', async () => {
    const done: string[] = []
    let isStoreAway = true
    const store = { inArea: async (area: string, _: unknown, name: string) => { if (isStoreAway) throw new Error('away'); done.push(`${area} ${name}`) } } as never
    const { onAway, onAnswer } = tellsOfAway({ store, clock: { now: () => new Date('2027-01-04') }, log: { warn: () => {} } }, () => 'stop')
    onAnswer('sales', server)
    await Bun.sleep(1)
    isStoreAway = false
    // the database was away, so it is done at the next one
    for (let i = 0; i < 3; i++) { onAnswer('sales', server); await Bun.sleep(1) }
    expect(done).toEqual(['sales checks.back'])
    // and when it is away again at once, the operators read it at once
    onAway('sales', server, new NoAnswer('timeout'))
    onAnswer('sales', server)
    onAway('sales', server, new NoAnswer('timeout'))
    await Bun.sleep(1)
    expect(done).toEqual(['sales checks.back', 'sales checks.away', 'sales checks.back', 'sales checks.away'])
    onAnswer('sales', server)
    // that a text is too long for it is no matter of a moment: it has an entry of its own, which its next answer does not take away
    done.length = 0
    onAway('sales', server, new NoAnswer('too_large'))
    onAnswer('sales', server)
    onAway('sales', server, new NoAnswer('too_large'))
    onAway('sales', server, new NoAnswer('timeout'))
    await Bun.sleep(1)
    expect(done).toEqual(['sales checks.away', 'sales checks.away'])
  })
})

describe('a server with TLS', () => {
  const folders: string[] = []
  afterAll(() => {
    for (const folder of folders) rmSync(folder, { recursive: true, force: true })
  })

  test('its certificate is checked: with the company\'s own authority from the settings, and never without', async () => {
    const [folder, other] = [await makeCertificates(), await makeCertificates()]
    folders.push(folder, other)
    const file = (where: string, name: string) => Bun.file(`${where}/${name}`).text()
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', tls: { cert: await file(folder, 'server.pem'), key: await file(folder, 'server.key') }, fetch: () => Response.json({ result: true }) })
    const ask = async (tls: { ca?: string }) => askServer({ send: fetch, clock: { now: () => new Date() } }, { target: { url: server.url.href, headers: {}, tls }, timeoutMs: 2_000 }, { url: server.url.href, body: '{}', signal: new AbortController().signal }).catch((err: NoAnswer) => err.code)
    try {
      expect(await ask({ ca: await file(folder, 'ca.pem') })).toBe('{"result":true}')
      expect(await ask({ ca: await file(other, 'ca.pem') })).toBe('certificate')
      expect(await ask({})).toBe('certificate')
    } finally {
      await server.stop(true)
    }
  })
})
