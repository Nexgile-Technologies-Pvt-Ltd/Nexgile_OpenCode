/** Hash keys of an area: where they come from, and what a step hears when one cannot be used. The way through a run is in hash-keys.integration.ts. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NotNow } from '@nexgile/agent-runtime/contracts'
import { StepProblem } from '@nexgile/agent-runtime/interpreter'
import { AreaSecrets, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { hashKeysOf, lookAtHashKeys, type HashKeySetting } from '../hash-keys.ts'
import { jsonLog } from '../log.ts'

const KEY = 'a made-up key of these tests 0001'
let folder = ''
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'hash-keys-'))
  writeFileSync(join(folder, 'partner'), `${KEY}\n`)
  writeFileSync(join(folder, 'bytes'), `whsec_${Buffer.alloc(24, 7).toString('base64')}`)
  writeFileSync(join(folder, 'short'), 'x'.repeat(23))
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const area = (id: string, ...hashKeys: HashKeySetting[]) => ({ id, hashKeys }) as never
const key = (name: string, file = name): HashKeySetting => ({ name, place: { file: `./${file}` } })
/** The part that reads places, as the program has it. Nobody hears its troubles here. */
const secrets = () => new AreaSecrets({ store: { inArea: () => Promise.resolve(undefined) }, keys: undefined, env: { PARTNER_KEY: KEY }, clock: { now: () => new Date() }, log: jsonLog(() => undefined) } as never)
const keysOf = (areas: never[], more: { development?: boolean; secrets?: Pick<AreaSecrets, 'readPlace'> } = {}) => hashKeysOf({ areas, folder, development: (more.development ?? false) as never }, more.secrets ?? secrets())
const problemOf = async (work: Promise<unknown>): Promise<unknown> => work.then((value) => ({ value }), (error: unknown) => (error instanceof StepProblem || error instanceof NotNow ? { is: error.constructor.name, message: error.message, ...('code' in error && { code: error.code }) } : Promise.reject(error)))

describe('a hash key of an area', () => {
  test('is a text, or bytes in base64 behind "whsec_", and the line break of an editor is cut', async () => {
    const keys = keysOf([area('finance', key('partner'), key('bytes'), { name: 'from-env', place: { env: 'PARTNER_KEY' } })])
    expect(new TextDecoder().decode((await keys.read('finance', 'partner'))!)).toBe(KEY)
    expect(await keys.read('finance', 'bytes')).toEqual(new Uint8Array(24).fill(7))
    expect(new TextDecoder().decode((await keys.read('finance', 'from-env'))!)).toBe(KEY)
  })

  test('is read anew each time', async () => {
    const keys = keysOf([area('finance', key('changed'))])
    writeFileSync(join(folder, 'changed'), KEY)
    expect(new TextDecoder().decode((await keys.read('finance', 'changed'))!)).toBe(KEY)
    writeFileSync(join(folder, 'changed'), `${KEY}, and changed`)
    expect(new TextDecoder().decode((await keys.read('finance', 'changed'))!)).toBe(`${KEY}, and changed`)
  })

  test('belongs to its area: the same name in another one is another key, or none', async () => {
    const keys = keysOf([area('finance', key('partner')), area('sales', key('partner', 'bytes')), area('support')])
    expect(await keys.read('sales', 'partner')).toEqual(new Uint8Array(24).fill(7))
    expect(await keys.read('support', 'partner')).toBeNull()
    expect(await keys.read('nowhere', 'partner')).toBeNull()
    for (const name of ['Partner', 'partner ', '../partner', '__proto__', 'constructor', '']) expect([name, await keys.read('finance', name)]).toEqual([name, null])
  })

  test('that cannot be used fails the step with a reason that names no place and no value', async () => {
    const keys = keysOf([area('finance', key('short'), key('lost', 'secret-place'))])
    expect(await problemOf(keys.read('finance', 'short'))).toEqual({ is: 'StepProblem', code: 'hash_key', message: '[hash_key] The hash key "short" of the area cannot be used. It has fewer than 24 bytes, and somebody could find it out by trying.' })
    expect(await problemOf(keys.read('finance', 'lost'))).toEqual({ is: 'StepProblem', code: 'hash_key', message: '[hash_key] The hash key "lost" of the area cannot be read. An operator of the area finds the reason there.' })
  })

  test('in a key service that is away: the step waits and is not failed', async () => {
    const away = { readPlace: () => Promise.reject(new SecretUnreadable('away', 'The key service does not answer.')) }
    expect(await problemOf(keysOf([area('finance', key('partner'))], { secrets: away }).read('finance', 'partner'))).toMatchObject({ is: 'NotNow', message: 'The hash key "partner" cannot be read now. The key service does not answer.' })
    const broken = { readPlace: () => Promise.reject(new TypeError('a mistake of the program')) }
    expect(await keysOf([area('finance', key('partner'))], { secrets: broken }).read('finance', 'partner').catch((error: unknown) => String(error))).toBe('TypeError: a mistake of the program')
  })

  test('without a place is the key of the tests, on the machine of a developer alone', async () => {
    expect(new TextDecoder().decode((await keysOf([area('development')], { development: true }).read('development', 'partner'))!)).toBe('test:partner')
    expect(new TextDecoder().decode((await keysOf([area('development', key('partner'))], { development: true }).read('development', 'partner'))!)).toBe(KEY)
  })
})

test('the start says which keys are missing or too short, asks no key service, and names no value', async () => {
  const lines: string[] = []
  const asked: string[] = []
  const real = secrets()
  const reading = { readPlace: (...args: Parameters<AreaSecrets['readPlace']>) => (asked.push(args[1]), real.readPlace(...args)) }
  await lookAtHashKeys({ areas: [area('finance', key('partner'), key('short'), key('lost', 'secret-place'), { name: 'far', place: { vault: 'secret/data/keys#far' } }), area('sales', key('bytes'))], folder }, reading, jsonLog((line) => lines.push(line)))
  expect(asked).toEqual(['hashKeys.partner', 'hashKeys.short', 'hashKeys.lost', 'hashKeys.bytes'])
  expect(lines.map((line) => JSON.parse(line)).map(({ event, level, field }) => [event, level, field])).toEqual([['hash_key_short', 'warn', 'areas.finance.hashKeys.short'], ['hash_key_missing', 'warn', 'areas.finance.hashKeys.lost']])
  expect(lines.join()).not.toContain('xxxxx')
})
