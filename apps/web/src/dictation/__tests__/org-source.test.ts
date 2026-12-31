/** EVR-3: which ways a page without a workspace has to turn speech into text, what it sends, and how a refusal is told (`../org-source.ts`). */
import { describe, expect, test } from 'bun:test'
import { type OrgDictation, PlatformApiError } from '@nexgile/platform-client'
import { modelAddresses, orgSource, waysOf } from '../org-source'

const everywhere = { connection: 'speech', name: 'Our speech service', model: 'whisper-1', isEverywhere: true }
const stored = (o: Partial<OrgDictation> = {}): OrgDictation => ({ place: { kind: 'any' }, isGone: false, connections: [everywhere], maySend: true, mayChange: false, version: 0, updatedAt: null, ...o })
const only = { ...everywhere, connection: 'inside', name: 'Inside', isEverywhere: false }
type Call = Parameters<typeof orgSource>[0]['call']
const clientOf = (answer: (route: string, input: unknown) => unknown) => ({ call: (async (route: string, input: unknown) => answer(route, input)) as unknown as Call })
const request = { samples: new Float32Array(1_600), language: 'de' as const, before: 'Was vorher war', names: ['total.ts'], signal: new AbortController().signal }

describe('who listens', () => {
  test.each<[string, Partial<OrgDictation>, ReturnType<typeof waysOf>]>([
    ['anybody may', {}, { connections: [{ slug: 'speech', name: 'Our speech service' }] }],
    ['the chosen one alone', { place: { kind: 'connection', connection: 'other' }, connections: [everywhere, { ...everywhere, connection: 'other', name: 'Other' }] }, { connections: [{ slug: 'other', name: 'Other' }] }],
    ['the chosen one is reached from workspaces only', { place: { kind: 'connection', connection: 'inside' }, connections: [everywhere, only] }, { connections: [], without: 'none' }],
    ['the chosen one is gone: no other one instead', { place: { kind: 'connection', connection: 'old' }, isGone: true }, { connections: [], without: 'gone' }],
    ['only on the computer', { place: { kind: 'browser' } }, { connections: [], without: 'browser' }],
    ['a person who only reads', { maySend: false }, { connections: [], without: 'reads' }],
    ['no connection can', { connections: [] }, { connections: [], without: 'none' }],
    ['no connection can, for a person who only reads', { connections: [], maySend: false }, { connections: [], without: 'none' }],
  ])('%s', (_, given, ways) => {
    expect(waysOf(stored(given))).toEqual(ways)
  })
})

describe('a piece of speech', () => {
  test('the sound, its language and the connection go to the platform, and nothing else', async () => {
    const asked: unknown[] = []
    const source = orgSource(clientOf((route, input) => { asked.push([route, input]); return { ok: true, text: 'Hallo', language: 'de' } }), 'org')
    expect(await source.hear('speech', request)).toEqual({ ok: true, text: 'Hallo', language: 'de' })
    expect(asked).toEqual([['ai.dictation.transcribe', { params: { orgId: 'org' }, body: { audio: expect.any(String), language: 'de', connection: 'speech' } }]])
    const { audio } = (asked as [[string, { body: { audio: string } }]])[0][1].body
    expect(Buffer.from(audio, 'base64').subarray(0, 4).toString()).toBe('RIFF')
    expect(await source.names()).toEqual([])
  })

  test('a language that is not in the list is not named', async () => {
    const source = orgSource(clientOf(() => ({ ok: true, text: 'Saluton', language: 'eo' })), 'org')
    expect(await source.hear('speech', request)).toEqual({ ok: true, text: 'Saluton', language: null })
  })

  test.each<[number, string]>([[403, 'not_allowed'], [429, 'busy'], [503, 'busy'], [500, 'network'], [0, 'network'], [400, 'request_failed'], [404, 'request_failed']])('a refusal with %i is %s', async (status, code) => {
    const source = orgSource(clientOf(() => { throw new PlatformApiError({ status, code: 'internal', message: 'x' }) }), 'org')
    expect(await source.hear('speech', request)).toEqual({ ok: false, code } as never)
  })

  test('what is no answer at all is the network', async () => {
    const source = orgSource(clientOf(() => { throw new TypeError('Failed to fetch') }), 'org')
    expect(await source.hear('speech', request)).toEqual({ ok: false, code: 'network' })
  })
})

describe('the files of a model', () => {
  const wait = async () => {}
  test('waits until the platform has them, then names each part at this address and nowhere else', async () => {
    const states = ['copying', 'copying', 'ready']
    const addresses = await modelAddresses(clientOf(() => ({ state: states.shift(), copiedBytes: 0, totalBytes: 1 })), 'org', { model: 'small', device: 'cpu' }, () => 'not fetched', wait)
    expect(states).toEqual([])
    const parts = Object.values(addresses).flat()
    expect(Object.keys(addresses)).toHaveLength(7)
    expect(parts.every((address) => address.startsWith('/api/v1/orgs/org/dictation/models/small/file?device=cpu&sha256='))).toBe(true)
    expect(Object.values(addresses).some((list) => list.length > 1), 'a large file in parts').toBe(true)
  })

  test('the platform could not get them, or never does: it is told', async () => {
    const failed = modelAddresses(clientOf(() => ({ state: 'failed' })), 'org', { model: 'small', device: 'cpu' }, () => 'not fetched', wait)
    await expect(failed).rejects.toThrow('not fetched')
    const never = modelAddresses(clientOf(() => ({ state: 'copying' })), 'org', { model: 'small', device: 'cpu' }, () => 'not fetched', wait)
    await expect(never).rejects.toThrow('not fetched')
  })
})
