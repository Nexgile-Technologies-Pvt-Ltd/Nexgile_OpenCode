/** The secrets of an area with the Runtime's own tables, real files, and made-up key services. */
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readRuntimeKeys, type RuntimeKeys } from '../../record/index.ts'
import { deleteSecret, listTroubles, noteTrouble, putSecret } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/index.ts'
import { AreaSecrets, FRESH_MS, HOLDS_MS, keyServices, localSecrets, sealSecret, secretServicesSettings, SecretUnreadable } from '../index.ts'
import { madeUpVault } from '../../testing/key-services.ts'

const KEYS = readRuntimeKeys([{ id: 'k-2027', key: Buffer.alloc(32, 7).toString('base64') }, { id: 'k-2026', key: Buffer.alloc(32, 6).toString('base64') }])
const OLD: RuntimeKeys = { current: 'k-2026', keys: KEYS.keys }

let t: TestStore
let clock: ManualClock
let folder: string
let env: Record<string, string>
let logged: Array<[string, Record<string, string | number | null>]>
let secrets: AreaSecrets
let vault: ReturnType<typeof madeUpVault>
beforeAll(async () => {
  t = await createTestStore()
}, 60_000)
afterAll(() => t.drop())

const make = (keys = KEYS, store: Pick<TestStore['store'], 'inArea'> = t.store): AreaSecrets =>
  new AreaSecrets({
    store,
    clock,
    keys,
    env,
    services: keyServices(secretServicesSettings.parse({ vault: { address: vault.service.url, access: { token: { env: 'VAULT_TOKEN' } } } }), { fetch: (input, init) => fetch(input, init), own: localSecrets({ VAULT_TOKEN: 't-root' }), now: () => clock.now() }),
    log: { warn: (event, details) => void logged.push([event, details]) },
  })
beforeEach(async () => {
  vault = madeUpVault()
  await vault.service.open()
  clock = new ManualClock()
  folder = mkdtempSync(join(tmpdir(), 'area-secrets-'))
  env = { FINANCE_LEDGER: 'variable-value-1', DATABASE_URL: 'postgres://made-up' }
  logged = []
  secrets = make()
})
afterEach(async () => {
  await vault.service.close()
  const sql = new SQL(t.ownerUrl, { max: 1 })
  await sql`delete from secrets`
  await sql`delete from troubles`
  await sql.close()
})

type Where = Parameters<typeof putSecret>[1] extends infer S ? (S extends { source: Exclude<string, 'stored'>; reference: string } ? [S['source'], string] : never) : never
const put = (name: string, [source, reference]: Where, area = 'finance') => t.store.inArea(area, (tx) => putSecret(tx, { name, source, reference, by: 'ada', at: clock.now() } as Parameters<typeof putSecret>[1]))
const store = (name: string, value: string, { area = 'finance', keys = KEYS, as = name } = {}) => t.store.inArea(area, (tx) => putSecret(tx, { name, source: 'stored', ...sealSecret(keys, ['secret', area, as], value), by: 'ada', at: clock.now() }))
const codeOf = async (name: string, area = 'finance', from = secrets): Promise<string> => from.read(area, name).catch((error: unknown) => (error instanceof SecretUnreadable ? error.code : Promise.reject(error)))
const troubles = () => t.store.inArea('finance', (tx) => listTroubles(tx))

describe('a stored secret', () => {
  test('is encrypted with a key that is not in the database, and a new one is used at once', async () => {
    await store('ledger', 'geheim ✓ 你好 "\\')
    expect(await secrets.read('finance', 'ledger')).toBe('geheim ✓ 你好 "\\')
    await store('ledger', 'another')
    expect(await secrets.read('finance', 'ledger')).toBe('another')
    const sql = new SQL(t.ownerUrl, { max: 1 })
    const [row] = await sql`select ciphertext, key_id, version from secrets`
    await sql.close()
    expect(row).toMatchObject({ key_id: 'k-2027', version: 2 })
    expect(Buffer.from(row.ciphertext as Uint8Array).toString('latin1')).not.toContain('another')
  })

  test('of an older key opens as long as the settings have this key', async () => {
    await store('ledger', 'old', { keys: OLD })
    expect(await secrets.read('finance', 'ledger')).toBe('old')
    const without = { current: 'k-2027', keys: new Map([['k-2027', KEYS.keys.get('k-2027')!]]) }
    expect(await codeOf('ledger', 'finance', make(without))).toBe('away')
    expect((await troubles())[0]!.message).toContain('the key "k-2026", which is not in the settings of this program')
    // waiting does not help any more
    expect(await codeOf('ledger', 'finance', make({ ...without, lost: ['k-2026'] }))).toBe('not_usable')
    expect((await troubles())[0]!.message).toContain('the key "k-2026", and nobody has that any more. Store it again.')
  })

  test('that somebody copied to another name or area does not open there', async () => {
    await store('mine', 'value', { as: 'ledger' })
    expect(await codeOf('mine')).toBe('not_usable')
    await t.store.inArea('sales', (tx) => putSecret(tx, { name: 'ledger', source: 'stored', ...sealSecret(KEYS, ['secret', 'finance', 'ledger'], 'value'), by: 'ada', at: clock.now() }))
    expect(await codeOf('ledger', 'sales')).toBe('not_usable')
  })

  test('of another area is not there, and neither is a deleted one', async () => {
    await store('ledger', 'value')
    expect(await codeOf('ledger', 'sales')).toBe('not_there')
    await t.store.inArea('finance', (tx) => deleteSecret(tx, 'ledger'))
    expect(await codeOf('ledger')).toBe('not_there')
  })
})

describe('a secret that is no row of the area', () => {
  const read = (source: 'environment' | 'file' | 'vault', reference: string) => secrets.readPlace('finance', 'events.shop.secret', { source, reference }, 'its events are refused')

  test('is read at its place, each time anew', async () => {
    expect(await read('environment', 'FINANCE_LEDGER')).toBe('variable-value-1')
    env.FINANCE_LEDGER = 'variable-value-2\n'
    expect(await read('environment', 'FINANCE_LEDGER')).toBe('variable-value-2')
    expect((await troubles()).map(({ code, about }) => ({ code, about }))).toEqual([{ code: 'secret.line_break', about: { secret: 'events.shop.secret' } }])
    // somebody takes it out, and the operators have nothing more to read. When it comes again, they read it again
    for (const [value, count] of [['variable-value-3', 0], ['variable-value-4\n', 1]] as const) {
      env.FINANCE_LEDGER = value
      await read('environment', 'FINANCE_LEDGER')
      expect(await troubles()).toHaveLength(count)
    }
  })

  test('that cannot be read is told to the operators, with what does not work without it', async () => {
    for (const again of [1, 2]) await expect(read('file', join(folder, `nothing-${again}`))).rejects.toMatchObject({ code: 'not_there' })
    env.FINANCE_LEDGER = ''
    await expect(read('environment', 'FINANCE_LEDGER')).rejects.toMatchObject({ code: 'not_there', message: 'Its value is empty.' })
    expect((await troubles())[0]!.message).toBe('The secret "events.shop.secret" cannot be read, so its events are refused. Its value is empty.')
  })
})

describe('a variable and a file', () => {
  test('are read again each time', async () => {
    await put('ledger', ['environment', 'FINANCE_LEDGER'])
    expect(await secrets.read('finance', 'ledger')).toBe('variable-value-1')
    env.FINANCE_LEDGER = 'variable-value-2'
    expect(await secrets.read('finance', 'ledger')).toBe('variable-value-2')
    delete env.FINANCE_LEDGER
    expect(await codeOf('ledger')).toBe('not_there')
    await put('ledger', ['file', join(folder, 'ledger')])
    writeFileSync(join(folder, 'ledger'), 'file-value-1')
    expect(await secrets.read('finance', 'ledger')).toBe('file-value-1')
    writeFileSync(join(folder, 'ledger'), 'file-value-2')
    expect(await secrets.read('finance', 'ledger')).toBe('file-value-2')
  })

  test('with a line break at the end: it is cut, and the operators hear it once', async () => {
    await put('ledger', ['file', join(folder, 'ledger')])
    for (const [text, value] of [['value\n', 'value'], ['value\r\n', 'value'], ['value\n\n', 'value'], ['two\nlines\n', 'two\nlines'], ['with a space \n', 'with a space ']] as const) {
      writeFileSync(join(folder, 'ledger'), text)
      expect(await secrets.read('finance', 'ledger')).toBe(value)
    }
    expect(await troubles()).toMatchObject([{ code: 'secret.line_break', about: { secret: 'ledger' }, times: 1, message: 'The value of the secret "ledger" ends with a line break. It is cut for each call. Take it out where the secret lies.' }])
    expect(await secrets.look('finance', 'ledger')).toEqual({ value: 'with a space ', wasCut: true })
    writeFileSync(join(folder, 'ledger'), '\n')
    expect(await codeOf('ledger')).toBe('not_there')
  })

  test('of several lines, such as a private key: its last line ends as it should, and nobody is bothered (#2087)', async () => {
    await put('ledger', ['file', join(folder, 'ledger')])
    const key = '-----BEGIN PRIVATE KEY-----\nTUFSS0VS\n-----END PRIVATE KEY-----'
    for (const end of ['\n', '\r\n', '\n\n']) {
      writeFileSync(join(folder, 'ledger'), key + end)
      expect(await secrets.read('finance', 'ledger')).toBe(key)
    }
    expect(await secrets.look('finance', 'ledger')).toEqual({ value: key, wasCut: false })
    expect(await troubles()).toEqual([])
  })

  test('that is no secret: a folder, a very long file, bytes that are no text', async () => {
    mkdirSync(join(folder, 'folder'))
    writeFileSync(join(folder, 'long'), 'x'.repeat(64 * 1024 + 1))
    writeFileSync(join(folder, 'longest'), 'x'.repeat(64 * 1024))
    writeFileSync(join(folder, 'bytes'), new Uint8Array([0xff, 0xfe, 0x00]))
    writeFileSync(join(folder, 'windows'), '\uFEFFvalue\r\n')
    await put('ledger', ['file', join(folder, 'windows')])
    expect(await secrets.read('finance', 'ledger')).toBe('value')
    for (const [file, code] of [['folder', 'not_usable'], ['long', 'not_usable'], ['bytes', 'not_usable'], ['nothing', 'not_there']] as const) {
      await put('ledger', ['file', join(folder, file)])
      expect([file, await codeOf('ledger')]).toEqual([file, code])
    }
    await put('ledger', ['file', join(folder, 'longest')])
    expect((await secrets.read('finance', 'ledger')).length).toBe(64 * 1024)
  })
})

describe('a key service', () => {
  const asked = () => vault.service.asked.length
  beforeEach(() => put('ledger', ['vault', 'kv/finance/ledger#key']))

  test('is asked once a minute, and once for many calls at the same moment', async () => {
    expect(await Promise.all(Array.from({ length: 20 }, () => secrets.read('finance', 'ledger')))).toEqual(Array(20).fill('vault-value-1'))
    expect(asked()).toBe(1)
    vault.secrets['finance/ledger']!.key = 'vault-value-2'
    await clock.advance(FRESH_MS - 1)
    expect(await secrets.read('finance', 'ledger')).toBe('vault-value-1')
    await clock.advance(1)
    expect(await secrets.read('finance', 'ledger')).toBe('vault-value-2')
    expect(asked()).toBe(2)
  })

  test('is asked at once after an administrator wrote the secret again, with the same reference or another one', async () => {
    await secrets.read('finance', 'ledger')
    vault.secrets['finance/ledger']!.key = 'vault-value-2'
    await put('ledger', ['vault', 'kv/finance/ledger#key'])
    expect(await secrets.read('finance', 'ledger')).toBe('vault-value-2')
    await t.store.inArea('finance', (tx) => deleteSecret(tx, 'ledger'))
    vault.secrets['finance/second'] = { key: 'second' }
    for (const reference of ['kv/finance/ledger#key', 'kv/finance/second#key']) {
      await t.store.inArea('finance', (tx) => deleteSecret(tx, 'ledger'))
      await put('ledger', ['vault', reference])
      await secrets.read('finance', 'ledger')
    }
    expect(await secrets.read('finance', 'ledger')).toBe('second')
  })

  test('that the settings do not name, or a path that leads elsewhere in it: nothing is asked', async () => {
    await put('ledger', ['aws', 'finance/ledger'])
    expect(await codeOf('ledger')).toBe('not_allowed')
    expect((await troubles())[0]!.message).toEndWith('The settings of the installation have no access to AWS Secrets Manager ("secrets.aws").')
    await put('ledger', ['vault', 'kv/finance/../../sys/mounts#key'])
    expect(await codeOf('ledger')).toBe('not_usable')
    expect(asked()).toBe(0)
  })

  test('that is away for 10 minutes stops nothing; after 15 minutes calls do not leave any more, and it works again by itself', async () => {
    await secrets.read('finance', 'ledger')
    vault.service.fault = { status: 503 }
    for (let minute = 1; minute <= 14; minute++) {
      await clock.advance(60_000)
      expect(await secrets.read('finance', 'ledger')).toBe('vault-value-1')
      // the next call does not wait for the service
      const before = asked()
      expect(await secrets.read('finance', 'ledger')).toBe('vault-value-1')
      expect(asked()).toBe(before)
    }
    expect(logged[0]).toEqual(['key_service_away', { why: 'Vault has a problem (HTTP 503).', holds_for_s: 14 * 60 }])
    expect(await troubles()).toEqual([])
    await clock.advance(HOLDS_MS - 14 * 60_000)
    expect(await codeOf('ledger')).toBe('away')
    expect(await codeOf('ledger')).toBe('away')
    expect(await troubles()).toMatchObject([{ code: 'secret.unreadable', about: { secret: 'ledger' }, times: 1, message: 'The secret "ledger" cannot be read, so calls that need it do not leave. Vault has a problem (HTTP 503).' }])
    vault.service.fault = 'none'
    expect(await secrets.read('finance', 'ledger')).toBe('vault-value-1')
    expect(await troubles()).toEqual([])
  })

  test('that is away when the program starts: the call does not leave', async () => {
    await vault.service.close()
    expect(await codeOf('ledger')).toBe('away')
    await vault.service.open()
    expect(await secrets.read('finance', 'ledger')).toBe('vault-value-1')
  })

  test('that takes the secret back is obeyed at the next question, and the old value is forgotten', async () => {
    await secrets.read('finance', 'ledger')
    delete vault.secrets['finance/ledger']
    await clock.advance(FRESH_MS)
    expect(await codeOf('ledger')).toBe('not_there')
    vault.service.fault = { status: 503 }
    expect(await codeOf('ledger')).toBe('away')
  })
})

describe('a named secret that is a key for steps that encrypt and sign (#2169)', () => {
  const KEY = 'made-up-key-of-the-area'
  const withKey = () => new AreaSecrets({ store: t.store, clock, keys: KEYS, env, services: {}, isKey: (area, secret) => area === 'finance' && secret === 'north-pgp', log: { warn: () => {} } })
  beforeEach(async () => {
    for (const [name, value] of [['named:north-pgp', KEY], ['named:shop', 'token-of-the-shop']] as const) await store(name, value)
    for (const [name, secret] of [['ledger', 'north-pgp'], ['orders', 'shop']] as const) await put(name, ['named', secret])
  })
  const refused = async (work: Promise<unknown>) => {
    const error = await work.then(() => null, (error: unknown) => error)
    expect(error).toBeInstanceOf(SecretUnreadable)
    expect(error).toMatchObject({ code: 'not_allowed' })
    expect((error as Error).message).toContain('north-pgp')
    expect((error as Error).message).not.toContain(KEY)
  }

  test('goes to the step, and to nothing that would send it out of the house', async () => {
    const all = withKey()
    expect(await all.readKey('finance', 'north-pgp', 'no step can use it')).toEqual([KEY])
    // a connection, an address, a check of a signature and the look of an administrator, each by its row or by its place in the settings
    await refused(all.read('finance', 'ledger'))
    await refused(all.look('finance', 'ledger'))
    const place = { source: 'named', reference: 'north-pgp' } as const
    await refused(all.readPlace('finance', 'site.shop', place, 'the address cannot be asked'))
    await refused(all.readBoth('finance', 'events.shop', place, 'no signature is checked'))
    await refused(all.lookAtPlace('finance', 'site.shop', place))
    // operators hear of it, without the key
    const told = JSON.stringify(await troubles())
    expect(told).toContain('north-pgp')
    expect(told).not.toContain(KEY)
  })
  test('stands in the way of no other secret, and of no other area that has one of the same name', async () => {
    const all = withKey()
    expect(await all.read('finance', 'orders')).toBe('token-of-the-shop')
    await store('named:north-pgp', 'token-of-sales', { area: 'sales' })
    await put('ledger', ['named', 'north-pgp'], 'sales')
    expect(await all.read('sales', 'ledger')).toBe('token-of-sales')
  })
})

test('operators hear of the same thing again after ten minutes, also when they took note of it', async () => {
  await put('ledger', ['environment', 'FINANCE_NOTHING'])
  expect([await codeOf('ledger'), await codeOf('ledger')]).toEqual(['not_there', 'not_there'])
  const [first] = await troubles()
  expect(first!.times).toBe(1)
  await t.store.inArea('finance', (tx) => noteTrouble(tx, first!.id, { times: 1, by: 'olga', at: clock.now() }))
  await clock.advance(10 * 60_000)
  await codeOf('ledger')
  expect(await troubles()).toMatchObject([{ times: 2, notedBy: null }])
})

test('operators who could not be told are told at the next call', async () => {
  await put('ledger', ['environment', 'FINANCE_NOTHING'])
  let isBroken = true
  const store: Pick<typeof t.store, 'inArea'> = { inArea: (area, work, name) => (isBroken && name === 'secrets.tell' ? Promise.reject(new Error('made-up')) : t.store.inArea(area, work, name)) }
  const from = make(KEYS, store)
  expect(await codeOf('ledger', 'finance', from)).toBe('not_there')
  expect(logged).toEqual([['operators_not_told', { area: 'finance', code: 'secret.unreadable', why: 'Error' }]])
  isBroken = false
  await codeOf('ledger', 'finance', from)
  expect((await troubles()).length).toBe(1)
})

test('no message of a secret that cannot be read holds a value', async () => {
  await store('ledger', 'marker-9f2c')
  const sql = new SQL(t.ownerUrl, { max: 1 })
  await sql`update secrets set ciphertext = set_byte(ciphertext, 20, get_byte(ciphertext, 20) # 1)`
  await sql.close()
  const error = await secrets.read('finance', 'ledger').catch((reason: unknown) => reason)
  expect(error).toBeInstanceOf(SecretUnreadable)
  expect(`${String(error)}${JSON.stringify([await troubles(), logged])}`).not.toContain('marker-9f2c')
})
