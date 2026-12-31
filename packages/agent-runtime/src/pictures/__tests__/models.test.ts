/** The model that makes pictures (FIL-6): how both providers are asked, what becomes of each of their answers, and who may ask at all. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { whoseTexts } from '../../classes/index.ts'
import type { Stop, StopQuestion } from '../../contracts/index.ts'
import { quickClock } from '../../models/__tests__/setup.ts'
import { type ModelNotice, readModelSettings, statesInMemory } from '../../models/index.ts'
import { localSecrets } from '../../secrets/local.ts'
import { PICTURE_KEY, startPictureVendors } from '../../testing/picture-vendors.ts'
import { createPictureModels, isMarked, MadeUpPictures, type PictureModelsParts, type PicturesAsked, type PicturesMade, tryPictures } from '../index.ts'

const vendors = startPictureVendors()
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
const env = { KEY: PICTURE_KEY, WRONG: 'MARKER-another-key', GOOGLE: JSON.stringify({ client_email: 'runtime@example.test', private_key_id: 'x', private_key: privateKey, token_uri: `${vendors.address}/token` }) }
const CONNECTIONS = {
  openai: { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: { env: 'KEY' }, labels: ['eu'] },
  google: { kind: 'google-vertex', project: 'made-up', location: 'europe-west4', address: vendors.address, access: { serviceAccount: { env: 'GOOGLE' } }, labels: ['eu'] },
  wrong: { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: { env: 'WRONG' } },
  missing: { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: { env: 'NOT_THERE' } },
  nobody: { kind: 'openai-compatible', address: 'http://127.0.0.1:9/v1', key: 'none' },
}
const PICTURE = { connection: 'openai', model: 'made-up-image-1', pictures: { price: '0.07' } }

function modelsWith(picture: Record<string, unknown> | null = PICTURE, more: Partial<PictureModelsParts> & { stop?: (question: StopQuestion) => Stop | null } = {}) {
  const reading = readModelSettings({ connections: CONNECTIONS, areas: { finance: { main: { connection: 'openai', model: 'words' }, ...(picture && { picture }) } } })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  const { stop, ...parts } = more
  const notices: ModelNotice[] = []
  const clock = quickClock(Date.now())
  const models = createPictureModels({
    settings: () => reading.settings, secrets: localSecrets(env), network: { fetch: (input, init) => fetch(input, init), secrets: [] }, clock,
    stops: { covering: async (question) => stop?.(question) ?? null }, isOn: () => true, tell: async (notice) => void notices.push(notice), ...parts,
  })
  return { models, notices, clock }
}
const ASKS = { areaId: 'finance', runId: 'run-1', releaseDigest: 'digest' }
const ASKED: PicturesAsked = { words: 'Two parcels on a table.', size: 'wide', number: 2 }
const never = new AbortController().signal
const make = async (picture: Record<string, unknown> = PICTURE, asked: Partial<PicturesAsked> = {}, more: Parameters<typeof modelsWith>[1] = {}) => {
  const with_ = modelsWith(picture, more)
  return { ...with_, made: await with_.models.make(ASKS, { ...ASKED, ...asked }, never) }
}
type Made = Extract<PicturesMade, { kind: 'made' }>
const GOOGLE = { ...PICTURE, connection: 'google', model: 'gemini-3.1-flash-image' }

describe('each provider', () => {
  test('of OpenAI is asked once for all pictures of a call, with their shape and quality, and says what it used', async () => {
    const { made } = await make({ ...PICTURE, pictures: { price: '0.07', quality: 'high' } })
    expect(vendors.asked).toEqual([{ model: 'made-up-image-1', words: ASKED.words, size: '1536x1024', number: 2, quality: 'high' }])
    expect(made).toMatchObject({ kind: 'made', model: { connection: 'openai', model: 'made-up-image-1', version: 'made-up-image-1-2026-11-18' }, usage: { input: 40, output: 2_112, estimated: false }, costUsd: '0.14' })
    expect((made as Made).pictures.map(({ bytes, type, width, height }) => [type, width, height, isMarked(bytes)])).toEqual([['image/png', 1536, 1024, true], ['image/png', 1536, 1024, true]])
  })

  test('of Google is asked once for each picture, and its draft is not taken for the picture', async () => {
    const { made } = await make(GOOGLE)
    expect(vendors.asked).toEqual(Array.from({ length: 2 }, () => ({ model: 'gemini-3.1-flash-image', words: ASKED.words, size: '3:2', number: 1, quality: null })))
    expect(made).toMatchObject({ kind: 'made', model: { connection: 'google', version: 'gemini-3.1-flash-image-001' }, usage: { input: 80, output: 2_240 }, costUsd: '0.14' })
    expect((made as Made).pictures.map(({ type, width, height }) => [type, width, height])).toEqual([['image/png', 1248, 832], ['image/png', 1248, 832]])
  })

  test('makes each of the three shapes', async () => {
    for (const picture of [PICTURE, GOOGLE]) for (const size of ['square', 'wide', 'tall'] as const) {
      const [one] = ((await make(picture, { size, number: 1 })).made as Made).pictures
      expect([size, Math.sign(one!.width - one!.height)]).toEqual([size, { square: 0, wide: 1, tall: -1 }[size]])
    }
  })

  test('gives another kind of file or another shape than asked: the picture is kept as it is, and says so', async () => {
    for (const picture of [PICTURE, GOOGLE]) for (const kind of ['jpeg', 'webp'] as const) {
      vendors.always = kind
      const { pictures } = (await make(picture)).made as Made
      expect(pictures.map(({ bytes, type, width, height }) => [type, width, height, isMarked(bytes)])).toEqual([[`image/${kind}`, 60, 90, true], [`image/${kind}`, 60, 90, true]])
    }
  })

  test('gives fewer than asked for: those that came are taken, and only they cost something', async () => {
    vendors.next = ['fewer']
    expect((await make()).made).toMatchObject({ kind: 'made', pictures: [{}], costUsd: '0.07' })
    vendors.next = ['refuse']
    expect((await make(GOOGLE)).made).toMatchObject({ kind: 'made', pictures: [{}], costUsd: '0.07' })
  })
})

describe('no picture', () => {
  test('when the provider refuses the words: they are sent once, and nothing in their place', async () => {
    for (const picture of [PICTURE, GOOGLE]) {
      vendors.reset()
      vendors.always = 'refuse'
      const { made, notices } = await make(picture, { number: 1 })
      expect([made, vendors.asked.map(({ words }) => words), notices]).toEqual([{ kind: 'refused', model: { connection: picture.connection, model: picture.model, version: null } }, [ASKED.words], []])
    }
  })

  test('when the answer has no picture that can be kept: a GIF, words, or an address, which nobody follows', async () => {
    const fetched: string[] = []
    const network = { secrets: [], fetch: ((input, init) => (fetched.push(String(input)), fetch(input, init))) as PictureModelsParts['network']['fetch'] }
    for (const [picture, odd] of [[PICTURE, 'gif'], [PICTURE, 'address'], [PICTURE, 'no_picture'], [GOOGLE, 'gif'], [GOOGLE, 'no_picture']] as const) {
      vendors.always = odd
      const { made } = await make(picture, { number: 1 }, { network })
      expect([picture.connection, odd, made]).toMatchObject([picture.connection, odd, { kind: 'failed', code: 'broken_answer', isAway: false, mayHaveCost: true, message: expect.stringContaining(picture.model) }])
    }
    expect(vendors.asked).toHaveLength(5)
    expect(fetched.filter((address) => !address.startsWith(vendors.address))).toEqual([])
  })

  test('for now, when the provider is away or has too much to do: it is asked three times, after as long as it says', async () => {
    for (const picture of [PICTURE, GOOGLE]) {
      vendors.reset()
      vendors.always = { status: 503 }
      const { made, clock } = await make(picture, { number: 1 })
      expect([made, vendors.asked.length, clock.waits]).toMatchObject([{ kind: 'failed', code: 'server_error', isAway: true, mayHaveCost: false }, 3, [1_000, 4_000]])
    }
    vendors.reset()
    vendors.next = [{ busyForSeconds: 7 }]
    const busy = await make(PICTURE, { number: 1 })
    expect([busy.made.kind, busy.clock.waits]).toEqual(['made', [7_000]])
    vendors.next = [{ busyForSeconds: 600 }]
    const busier = await make(PICTURE, { number: 1 })
    expect([busier.made, busier.clock.waits]).toMatchObject([{ kind: 'failed', code: 'rate_limited', isAway: true, retryAfterMs: 600_000 }, []])
    vendors.next = ['break']
    expect((await make(PICTURE, { number: 1 })).made.kind).toBe('made')
    expect((await make({ ...PICTURE, connection: 'nobody' })).made).toMatchObject({ kind: 'failed', code: 'server_error', isAway: true })
  })

  test('when the provider said nothing for a minute: it may have drawn, so it is asked once and what it can have cost counts', async () => {
    const { clock } = modelsWith()
    const silent = (async () => {
      await clock.waitUntil(new Date(clock.now().getTime() + 60_000))
      throw new Error('The connection broke.')
    }) as unknown as PictureModelsParts['network']['fetch']
    const { made } = await make(PICTURE, {}, { clock, network: { secrets: [], fetch: silent } })
    expect([made, clock.waits]).toMatchObject([{ kind: 'failed', code: 'server_error', isAway: true, mayHaveCost: true }, [60_000]])
  })

  test('when only somebody who looks after the settings can help: it is said to them, with the name of the model and no key', async () => {
    for (const [picture, code] of [[{ ...PICTURE, connection: 'wrong' }, 'not_allowed'], [{ ...PICTURE, connection: 'missing' }, 'not_allowed'], [{ ...PICTURE, model: 'gone' }, 'model_gone']] as const) {
      const { made, notices } = await make(picture)
      expect(made).toMatchObject({ kind: 'failed', code, isAway: false })
      expect(notices).toMatchObject([{ areaId: 'finance', code, about: { connection: picture.connection, model: picture.model } }])
      expect(JSON.stringify([made, notices])).not.toContain('MARKER')
    }
  })

  test('is remembered of the model until it answers again, for the alerts and the page Models', async () => {
    const states = statesInMemory()
    const known = async () => [...(await states.of('finance')).away.values()].map(({ model, reason, failures }) => ({ model, reason, failures }))
    const { models } = modelsWith(PICTURE, { states })
    vendors.always = { status: 503 }
    await models.make(ASKS, ASKED, never)
    expect(await known()).toEqual([{ model: 'made-up-image-1', reason: 'away', failures: 3 }])
    vendors.always = 'refuse'
    await models.make(ASKS, ASKED, never)
    expect(await known()).toEqual([])
  })

  test('when a person has stopped the model or its connection: the provider is not asked', async () => {
    const seen: StopQuestion[] = []
    const { made } = await make(PICTURE, {}, { stop: (question) => (seen.push(question), { stopId: 'stop-1' } as Stop) })
    expect([made, seen, vendors.asked]).toEqual([{ kind: 'stopped', stopId: 'stop-1' }, [{ areaId: 'finance', connection: 'openai', model: 'made-up-image-1' }], []])
  })

  test('a cancel ends the call at once, and is no failure', async () => {
    vendors.always = 'silent'
    const { models } = modelsWith()
    const cancel = new AbortController()
    const made = models.make(ASKS, ASKED, cancel.signal)
    while (vendors.asked.length === 0) await Bun.sleep(5)
    cancel.abort(new Error('canceled'))
    await expect(made).rejects.toThrow('canceled')
  })
})

describe('who may ask', () => {
  const none = async (picture: Record<string, unknown> | null, asks: object = {}, more: Parameters<typeof modelsWith>[1] = {}) => {
    const { models, notices } = modelsWith(picture, more)
    const [of, made] = [await models.of({ ...ASKS, ...asks }), await models.make({ ...ASKS, ...asks }, ASKED, never)]
    expect([of, made]).toMatchObject([null, { kind: 'failed', code: 'not_set_up' }])
    return notices.map(({ code, message }) => [code, message])
  }

  test('an agent of an area whose settings name a model for pictures, with its price and how many it makes at once', async () => {
    expect(await modelsWith().models.of(ASKS)).toEqual({ connection: 'openai', model: 'made-up-image-1', usdOfOne: '0.07', mostAtOnce: 4 })
    expect(await modelsWith({ ...PICTURE, pictures: { price: '0.2', mostAtOnce: 1 } }).models.of(ASKS)).toMatchObject({ usdOfOne: '0.2', mostAtOnce: 1 })
  })

  test('nobody without the role, in another area, where the role writes texts, or where the area has no files. Nobody has to be told', async () => {
    expect(await none(null)).toEqual([])
    expect(await none(PICTURE, { areaId: 'sales' })).toEqual([])
    expect(await none({ connection: 'openai', model: 'words' })).toEqual([])
    expect(await none(PICTURE, {}, { isOn: () => false })).toEqual([])
    expect(vendors.asked).toEqual([])
  })

  test('no agent that asks for a label which the connection lacks, and none for which a rule above forbids the model. An operator hears why', async () => {
    expect(await none(PICTURE, { labels: ['eu', 'no-training'] })).toEqual(Array.from({ length: 2 }, () => ['not_for_agent', expect.stringContaining('no-training')]))
    expect(await none(PICTURE, {}, { whyNot: () => 'The organisation does not allow it.' })).toEqual(Array.from({ length: 2 }, () => ['not_for_agent', expect.stringContaining('The organisation does not allow it.')]))
    expect(await none(PICTURE, {}, { refuses: async (_of, names) => (names.includes('made-up-image-1') ? 'The unit does not allow it.' : null) })).toEqual(Array.from({ length: 2 }, () => ['not_for_agent', expect.stringContaining('The unit does not allow it.')]))
    // the words for a picture are of a case, and its class can say which models may have them (GRD-3)
    const classes = (own: string) => ({ classes: { isOn: () => true, whyNoModel: async (areaId: string, _of: object, { name }: { name: string }) => (areaId === 'finance' && name !== own ? 'It has the class PROTECTED.' : null) } })
    expect(await none(PICTURE, {}, classes('own-au'))).toEqual(Array.from({ length: 2 }, () => ['not_for_agent', expect.stringContaining('It has the class PROTECTED.')]))
    expect(await modelsWith(PICTURE, classes('openai')).models.of(ASKS)).not.toBeNull()
    expect(await modelsWith().models.of({ ...ASKS, labels: ['eu'] })).not.toBeNull()
    expect(vendors.asked).toEqual([])
  })
})

describe('a test of the model', () => {
  test('has one parcel made, and says how large the picture is, how long it took and what it cost', async () => {
    const { models } = modelsWith()
    expect(await tryPictures(models, ASKS, never)).toMatchObject({ problem: null, line: { state: 'yes', message: 'It made a picture of 1024 × 1024 dots, as PNG.', ms: expect.any(Number) }, costUsd: '0.07' })
    expect(vendors.asked).toMatchObject([{ number: 1, words: expect.stringContaining('parcel') }])
    vendors.next = ['webp']
    expect((await tryPictures(models, ASKS, never)).line.message).toBe('It made a picture of 60 × 90 dots, as WEBP. It was asked for 1024 × 1024.')
  })

  test('is about no case: rules for classes do not count it as one of the highest class', async () => {
    const said: unknown[] = []
    const classes = { isOn: () => true, whyNoModel: async () => { said.push(whoseTexts()); return whoseTexts().textsOf === undefined ? 'It has the class PROTECTED.' : null } }
    const { models } = modelsWith(PICTURE, { classes })
    expect(await tryPictures(models, ASKS, never)).toMatchObject({ problem: null, line: { state: 'yes' } })
    expect(said).toEqual([{ textsOf: [] }])
    expect(await models.make(ASKS, { words: 'One parcel', size: 'square', number: 1 }, never)).toMatchObject({ kind: 'failed', code: 'not_set_up' })
  })

  test('says in plain words why there is none', async () => {
    const problemOf = async (picture: Record<string, unknown>) => (await tryPictures(modelsWith(picture).models, ASKS, never)).problem
    expect(await problemOf({ ...PICTURE, connection: 'wrong' })).toMatchObject({ code: 'not_allowed', passes: false })
    vendors.always = 'refuse'
    expect(await problemOf(PICTURE)).toMatchObject({ code: 'filtered', passes: false, message: expect.stringContaining('refuses even the words') })
    vendors.always = { status: 500 }
    expect(await problemOf(PICTURE)).toMatchObject({ code: 'server_error', passes: true })
    expect(await tryPictures({ make: async () => ({ kind: 'stopped', stopId: 's' }) }, ASKS, never)).toMatchObject({ problem: { code: 'stopped', passes: true }, costUsd: '0' })
  })
})

test('what stands in while a package is tested draws the same for the same words, asks nobody and costs nothing', async () => {
  const made = async (words: string) => (await new MadeUpPictures().make(ASKS, { ...ASKED, words }, never)) as Made
  const [one, same, other] = [await made('a'), await made('a'), await made('b')]
  expect(one).toMatchObject({ kind: 'made', costUsd: '0', pictures: [{ width: 1536, height: 1024 }, {}] })
  expect(one.pictures.every(({ bytes }) => isMarked(bytes))).toBe(true)
  const digest = ({ pictures }: Made) => pictures.map(({ bytes }) => Bun.hash(bytes))
  expect([digest(one), new Set([...digest(one), ...digest(other)]).size]).toEqual([digest(same), 4])
  expect(vendors.asked).toEqual([])
})
