/** The key stores of the systems (part D of #2370): the same key as the desktop app's, and nothing lost when a store does not open. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getOsProtectionUnavailableReason, getOsSecretProtector, setOsSecretProtector } from '@nexgile/shared/credentials'
import { deriveCbcKey } from '@nexgile/shared/credentials/chromium-cipher'
import { protectorOf, storesOf, useKeyStore } from '../src/engine/key-store'
import { isAsking, whileAsking } from '../src/engine/key-store/asking'
import { Bus, decode, encode, sessionBus, socketsOf, splitTypes, Variant, type Value } from '../src/engine/key-store/dbus'
import { linuxStore, storeOfDesktop } from '../src/engine/key-store/linux'
import { Keychain, type Run } from '../src/engine/key-store/mac'
import { StoreClosedError, type KeyStore } from '../src/engine/key-store/store'
import { AppState, dpapi, type Protection } from '../src/engine/key-store/windows'
import { canHaveKeyring, Session } from './support/keyring'
import { MadeUpWallet } from './support/wallet'

const folders: string[] = []
const folder = (): string => { const dir = mkdtempSync(join(tmpdir(), 'nexgile-keys-')); folders.push(dir); return dir }
afterEach(() => { setOsSecretProtector(null) })
afterAll(() => { for (const dir of folders) rmSync(dir, { recursive: true, force: true }) })

/** `credentials.enc` as it lies when a key store protects it: the head of 64 bytes, then what the store encrypted */
function protectedFile(configDir: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(64)
  head.write('CRAFT01\0', 'latin1')
  head.writeUInt32LE(1, 8)
  const file = Buffer.concat([head, payload])
  writeFileSync(join(configDir, 'credentials.enc'), file)
  return file
}

const storeWith = (key: Buffer | null, more: Partial<KeyStore> = {}): KeyStore => ({ name: 'made-up', cipher: 'cbc', version: 'v11', find: async () => key, make: async () => { throw new Error('makes none') }, ...more })

describe('the key of the app', () => {
  const PASSWORD = 'bm90IGEgcmVhbCBvbmUhIQ==' // gitleaks:allow: a test value, not a secret (OPS-05)

  test('Linux: one round, the mark v11', () => {
    const protector = protectorOf(storeWith(null), deriveCbcKey(PASSWORD, 1))
    const text = JSON.stringify({ version: 1, credentials: { 'llm::made-up': { value: 'مفتاح 🔑' } } })
    const data = protector.encrypt(text)
    expect(data.subarray(0, 3).toString()).toBe('v11')
    expect(data.length % 16).toBe(3)
    expect(protector.decrypt(data)).toBe(text)
  })

  test('another key, another version and a damaged file never look like an empty store', () => {
    const right = protectorOf(storeWith(null), deriveCbcKey(PASSWORD, 1))
    const data = right.encrypt('{"credentials":{}}')
    // CBC gives garbage with some wrong keys instead of an error: a thousand of them
    for (let n = 0; n < 1000; n++) expect(() => protectorOf(storeWith(null), deriveCbcKey(`other-${n}`, 1)).decrypt(data)).toThrow('another key')
    expect(() => right.decrypt(Buffer.concat([Buffer.from('v10'), data.subarray(3)]))).toThrow('another key')
    expect(() => right.decrypt(data.subarray(0, -1))).toThrow('another key')
    expect(() => right.decrypt(Buffer.alloc(0))).toThrow('another key')
  })

  test('Windows: the key itself, with a new nonce each time', () => {
    const protector = protectorOf({ name: 'dpapi', cipher: 'gcm', version: 'v10' }, Buffer.alloc(32, 7))
    const [a, b] = [protector.encrypt('{"a":1}'), protector.encrypt('{"a":1}')]
    expect(a.equals(b)).toBe(false)
    expect(protector.decrypt(a)).toBe('{"a":1}')
    a[20]! ^= 1
    expect(() => protector.decrypt(a)).toThrow('another key')
  })
})

// Measured with the app's own Electron 45.8.2 on 2026-12-31 (`safeStorage.getSelectedStorageBackend`); null is its "basic_text"
const DESKTOPS: [string, string | null][] = [
  ['XDG_CURRENT_DESKTOP=GNOME', 'gnome_libsecret'], ['XDG_CURRENT_DESKTOP=ubuntu:GNOME', 'gnome_libsecret'], ['XDG_CURRENT_DESKTOP=Budgie:GNOME', 'gnome_libsecret'],
  ['XDG_CURRENT_DESKTOP=Unity', 'gnome_libsecret'], ['XDG_CURRENT_DESKTOP=X-Cinnamon', 'gnome_libsecret'], ['XDG_CURRENT_DESKTOP=Cinnamon', null],
  ['XDG_CURRENT_DESKTOP=Deepin', 'gnome_libsecret'], ['XDG_CURRENT_DESKTOP=DDE', null], ['XDG_CURRENT_DESKTOP=Pantheon', 'gnome_libsecret'],
  ['XDG_CURRENT_DESKTOP=XFCE', 'gnome_libsecret'], ['XDG_CURRENT_DESKTOP=UKUI', 'gnome_libsecret'], ['XDG_CURRENT_DESKTOP=COSMIC', 'gnome_libsecret'],
  ['XDG_CURRENT_DESKTOP=MATE', null], ['XDG_CURRENT_DESKTOP=LXQt', null], ['XDG_CURRENT_DESKTOP=LXDE', null], ['XDG_CURRENT_DESKTOP=i3', null], ['XDG_CURRENT_DESKTOP=sway', null],
  ['XDG_CURRENT_DESKTOP=KDE', 'kwallet'], ['XDG_CURRENT_DESKTOP=KDE KDE_SESSION_VERSION=5', 'kwallet5'], ['XDG_CURRENT_DESKTOP=KDE KDE_SESSION_VERSION=6', 'kwallet6'],
  ['DESKTOP_SESSION=gnome', 'gnome_libsecret'], ['DESKTOP_SESSION=mate', 'gnome_libsecret'], ['DESKTOP_SESSION=deepin', 'gnome_libsecret'], ['DESKTOP_SESSION=ukui', 'gnome_libsecret'],
  ['DESKTOP_SESSION=cinnamon', null], ['DESKTOP_SESSION=kde4', 'kwallet'], ['DESKTOP_SESSION=kde-plasma', 'kwallet'], ['DESKTOP_SESSION=kde', null],
  ['DESKTOP_SESSION=xfce', 'gnome_libsecret'], ['DESKTOP_SESSION=xubuntu', 'gnome_libsecret'], ['DESKTOP_SESSION=ubuntu', null], ['DESKTOP_SESSION=plasma', null],
  ['DESKTOP_SESSION=kde KDE_SESSION_VERSION=5', 'kwallet'], ['GNOME_DESKTOP_SESSION_ID=x', 'gnome_libsecret'], ['KDE_FULL_SESSION=1', null], ['KDE_FULL_SESSION=1 KDE_SESSION_VERSION=5', 'kwallet'],
]

describe('which store', () => {
  test.each(DESKTOPS)('%s: %s', (words, store) => {
    expect(storeOfDesktop(Object.fromEntries(words.split(' ').map((word) => word.split('=') as [string, string])))).toBe(store as never)
  })

  test('a desktop without one keeps the file; a file that is protected already is looked up everywhere', () => {
    expect(storesOf('linux', {}, false)).toHaveLength(0)
    expect(storesOf('linux', {}, true)).toHaveLength(4)
    expect(storesOf('linux', { XDG_CURRENT_DESKTOP: 'GNOME' }, false)).toHaveLength(1)
    expect(storesOf('linux', { XDG_CURRENT_DESKTOP: 'GNOME' }, true)).toHaveLength(4)
    expect(storesOf('darwin', {}, false)).toHaveLength(1)
    expect(storesOf('freebsd', {}, true)).toHaveLength(0)
  })
})

describe('what the engine does with it', () => {
  const key = deriveCbcKey('made-up', 1)
  const payload = protectorOf(storeWith(null), key).encrypt('{"credentials":{}}')

  test('NEXGILE_CREDENTIAL_STORE=file asks no store', async () => {
    const stores = [async (): Promise<KeyStore> => { throw new Error('asked') }]
    expect(await useKeyStore({ configDir: folder(), env: { NEXGILE_CREDENTIAL_STORE: 'file' }, stores })).toBeNull()
    expect(getOsProtectionUnavailableReason()).toBe('disabled')
  })

  test('the first start makes a key, and shows no window for it', async () => {
    const asked: boolean[] = []
    const store = storeWith(null, { find: async (mayAsk) => { asked.push(mayAsk); return null }, make: async () => key })
    expect(await useKeyStore({ configDir: folder(), env: { DISPLAY: ':0' }, platform: 'linux', stores: [async () => store] })).toBe('made-up')
    expect(asked).toEqual([false])
    expect(getOsSecretProtector()?.decrypt(payload)).toBe('{"credentials":{}}')
  })

  test('a protected file: never a new key, and a window only where somebody can see it', async () => {
    const configDir = folder()
    const before = protectedFile(configDir, payload)
    for (const [env, mayAsk] of [[{ DISPLAY: ':0' }, true], [{ WAYLAND_DISPLAY: 'wayland-0' }, true], [{}, false]] as const) {
      const asked: boolean[] = []
      const empty = storeWith(null, { find: async (may) => { asked.push(may); return null }, make: async () => { throw new Error('made one') } })
      expect(await useKeyStore({ configDir, env, platform: 'linux', stores: [async () => empty] })).toBeNull()
      expect(asked).toEqual([mayAsk])
      expect(getOsProtectionUnavailableReason()).toBe('key-unavailable')
    }
    expect(readFileSync(join(configDir, 'credentials.enc')).equals(before)).toBe(true)
  })

  test('the store that has the right key, after one that does not open and one with another key', async () => {
    const configDir = folder()
    protectedFile(configDir, payload)
    const said: string[] = []
    let closed = 0
    const stores = [
      async (): Promise<KeyStore> => { throw new StoreClosedError('no session') },
      async () => storeWith(null, { name: 'locked', find: async () => { throw new StoreClosedError('is locked') }, close: () => { closed++ } }),
      async () => storeWith(deriveCbcKey('another', 1), { name: 'another', close: () => { closed++ } }),
      async () => storeWith(key, { name: 'right', close: () => { closed++ } }),
    ]
    expect(await useKeyStore({ configDir, env: {}, platform: 'linux', stores, say: (message) => said.push(message) })).toBe('right')
    expect(said).toEqual(['The key store: no session', 'locked: is locked', 'another: the saved keys were encrypted with another key'])
    expect(closed).toBe(3)
  })

  test('a store that waits for the person says so to the programs that wait', async () => {
    const configDir = folder()
    const { promise, resolve } = Promise.withResolvers<string>()
    const asking = whileAsking(configDir, promise, 20)
    expect(isAsking(configDir)).toBe(false)
    while (!isAsking(configDir)) await Bun.sleep(5)
    resolve('yes')
    expect(await asking).toBe('yes')
    expect(isAsking(configDir)).toBe(false)
    // One that was killed while it asked
    for (const words of ['999999999', '', '-1', '0', 'x']) {
      writeFileSync(join(configDir, '.nexgile-engine', 'asks'), words)
      expect(isAsking(configDir)).toBe(false)
    }
  })
})

describe('D-Bus', () => {
  test('writes and reads each type, at every place', () => {
    const signature = 'ybnqiuxtdsogvaya{sv}a(ybx)(oayays)aaua{ss}'
    const body: Value[] = [7, true, -5, 65_000, -2_000_000_000, 4_000_000_000, -(2n ** 60n), 2n ** 63n, 1.5, 'مرحبا 👩‍💻', '/a/b', 'a{sv}', new Variant('as', ['x', '']), Buffer.from([1, 2, 3]),
      { one: new Variant('s', 'x'), two: new Variant('a{ss}', { a: 'b' }) }, [[1, false, 9n]], ['/x', Buffer.alloc(0), Buffer.from('secret'), 'text/plain'], [[1, 2], [], [3]], {}]
    for (const lead of ['', 'y', 'yy', 'u', 's']) {
      const bytes = encode({ type: 1, flags: 0, serial: 9, path: '/x', member: 'M', signature: lead + signature, body: [...(lead === 'yy' ? [1, 2] : lead === 's' ? ['abc'] : lead ? [1] : []), ...body] })
      const { message, size } = decode(Buffer.concat([bytes, Buffer.from('more')]))!
      expect(size).toBe(bytes.length)
      expect(message).toMatchObject({ type: 1, serial: 9, path: '/x', member: 'M' })
      const read = message.body.slice(lead.length)
      expect(read.slice(0, 12)).toEqual(body.slice(0, 12) as never)
      expect(read[12]).toEqual(['x', ''])
      expect(read[13]).toEqual(Buffer.from([1, 2, 3]))
      expect({ ...(read[14] as object) }).toMatchObject({ one: 'x' })
      expect(read[15]).toEqual([[1, false, 9n]])
      expect((read[16] as Buffer[])[2]!.toString()).toBe('secret')
      expect(read[17]).toEqual([[1, 2], [], [3]])
      // A message comes in pieces: nothing is read before the last one is there
      for (let n = 0; n < bytes.length; n++) expect(decode(bytes.subarray(0, n))).toBeNull()
    }
  })

  test('refuses what is no message', () => {
    expect(() => splitTypes('a')).toThrow('signature')
    expect(() => splitTypes('(ii')).toThrow('signature')
    expect(() => splitTypes('sZ')).toThrow('signature')
    const bytes = encode({ type: 1, flags: 0, serial: 1, member: 'M', signature: 's', body: ['abc'] })
    const large = Buffer.from(bytes)
    large.writeUInt32LE(0x7fffffff, 4)
    expect(() => decode(large)).toThrow('too large')
    const big = Buffer.from(bytes)
    big[0] = 'B'.charCodeAt(0)
    expect(() => decode(big)).toThrow('order of bytes')
    const wrong = Buffer.from(bytes)
    wrong.writeUInt32LE(200, bytes.length - 8)
    expect(() => decode(wrong)).toThrow('ends too early')
  })

  test('finds the bus of the session, over SSH too', () => {
    const run = folder()
    expect(sessionBus({ DBUS_SESSION_BUS_ADDRESS: 'unix:path=/x' })).toBe('unix:path=/x')
    expect(sessionBus({ XDG_RUNTIME_DIR: run })).toBeNull()
    writeFileSync(join(run, 'bus'), '')
    expect(sessionBus({ XDG_RUNTIME_DIR: run })).toBe(`unix:path=${run}/bus`)
    expect(socketsOf('tcp:host=x,port=1;unix:path=/run/user/1000/bus,guid=12;unix:abstract=/tmp/a%20b,guid=3;unix:tmpdir=/tmp')).toEqual(['/run/user/1000/bus', '\0/tmp/a b'])
  })
})

describe('macOS', () => {
  /** `security` with one keychain, as much of it as is asked for */
  function security(entries: Record<string, string>, refuses?: { code: number; err: string }): { run: Run; commands: string[] } {
    const commands: string[] = []
    return {
      commands,
      run: async (args, input = '') => {
        commands.push([...args, input].join(' '))
        if (refuses) return { code: refuses.code, out: '', err: refuses.err }
        if (args[0] === '-i') {
          const words = [...input.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((one) => (one[1] ?? one[2]!).replace(/\\(.)/g, '$1'))
          const of = (name: string) => words[words.indexOf(name) + 1]!
          entries[`${of('-s')}/${of('-a')}`] = of('-w')
          return { code: 0, out: '', err: '' }
        }
        const found = entries[`${args[args.indexOf('-s') + 1]}/${args[args.indexOf('-a') + 1]}`]
        return found === undefined ? { code: 44, out: '', err: 'could not be found' } : { code: 0, out: `${found}\n`, err: '' }
      },
    }
  }

  test('reads the entry of the app, and that of an app of before', async () => {
    const expected = deriveCbcKey('made-up', 1003)
    expect(await new Keychain({}, security({ 'Nexgile Code Safe Storage/Nexgile Code Key': 'made-up' }).run).find()).toEqual(expected)
    expect(await new Keychain({}, security({ 'Nexgile Code Safe Storage/Nexgile Code': 'made-up' }).run).find()).toEqual(expected)
    expect(await new Keychain({ NEXGILE_APP_NAME: 'Nexgile Code [2]' }, security({ 'Nexgile Code [2] Safe Storage/Nexgile Code [2] Key': 'made-up' }).run).find()).toEqual(expected)
  })

  test('makes one that the app finds, and shows its password on no command line', async () => {
    const entries: Record<string, string> = {}
    const { run, commands } = security(entries)
    const keychain = new Keychain({ NEXGILE_APP_NAME: 'A "made-up" \\ name' }, run)
    expect(await keychain.find()).toBeNull()
    const key = await keychain.make()
    const [[name, password]] = Object.entries(entries) as [[string, string]]
    expect(name).toBe('A "made-up" \\ name Safe Storage/A "made-up" \\ name Key')
    expect(Buffer.from(password, 'base64')).toHaveLength(16)
    expect(key).toEqual(deriveCbcKey(password, 1003))
    expect(commands.filter((one) => one.includes(password)).every((one) => one.startsWith('-i '))).toBe(true)
  })

  test('a person who says no, or a session without a screen, is not "there is no key"', async () => {
    const { run } = security({}, { code: 36, err: 'User interaction is not allowed.' })
    await expect(new Keychain({}, run).find()).rejects.toThrow('User interaction is not allowed.')
    await expect(new Keychain({}, run).make()).rejects.toThrow(StoreClosedError)
  })
})

describe('Windows', () => {
  const madeUp: Protection = { protect: (plain) => Buffer.concat([Buffer.from('for-me:'), plain]), unprotect: (data) => { if (!data.toString('latin1').startsWith('for-me:')) throw new StoreClosedError('not for this person'); return data.subarray(7) } }

  test('reads the key from the file of the app, and makes one that the app finds', async () => {
    const APPDATA = folder()
    const file = join(APPDATA, '@nexgile', 'electron', 'Local State')
    const store = () => new AppState({ APPDATA }, async () => madeUp)
    expect(await store().find()).toBeNull()
    const key = await store().make()
    expect(key).toHaveLength(32)
    expect(await store().find()).toEqual(key)
    // What else the app keeps there stays
    const state = JSON.parse(readFileSync(file, 'utf8'))
    writeFileSync(file, JSON.stringify({ browser: { enabled: 1 }, os_crypt: { audit_enabled: true }, more: state.more }))
    const next = await store().make()
    const { os_crypt: crypt, ...rest } = JSON.parse(readFileSync(file, 'utf8'))
    expect(rest).toEqual({ browser: { enabled: 1 } })
    expect(crypt.audit_enabled).toBe(true)
    expect(Buffer.from(crypt.encrypted_key, 'base64').toString('latin1')).toStartWith('DPAPIfor-me:')
    expect(await store().find()).toEqual(next)
  })

  test('a file that cannot be read, a key of another person and one of another kind are never replaced', async () => {
    const APPDATA = folder()
    mkdirSync(join(APPDATA, '@nexgile', 'electron'), { recursive: true })
    const file = join(APPDATA, '@nexgile', 'electron', 'Local State')
    for (const text of ['{ half', '[]', JSON.stringify({ os_crypt: { encrypted_key: Buffer.from('DPAPInot-me').toString('base64') } }), JSON.stringify({ os_crypt: { encrypted_key: Buffer.from('APPB...').toString('base64') } })]) {
      writeFileSync(file, text)
      await expect(new AppState({ APPDATA }, async () => madeUp).find()).rejects.toThrow(StoreClosedError)
      expect(readFileSync(file, 'utf8')).toBe(text)
    }
    expect(() => new AppState({})).toThrow('APPDATA')
  })

  test.skipIf(process.platform !== 'win32')('Windows encrypts it for this person', async () => {
    const real = await dpapi()
    const wrapped = real.protect(Buffer.from('made-up'))
    expect(wrapped.includes(Buffer.from('made-up'))).toBe(false)
    expect(real.unprotect(wrapped).toString()).toBe('made-up')
    expect(() => real.unprotect(Buffer.from('no such thing'))).toThrow(StoreClosedError)
  })
})

describe.skipIf(!canHaveKeyring)('a real session of a Linux desktop', () => {
  let session: Session
  beforeAll(async () => { session = await Session.start() })
  afterAll(async () => { await session.stop() })

  test('the keyring: makes the key once, finds it again, and waits for nobody while it is locked', async () => {
    const env = { ...session.env, NEXGILE_APP_NAME: 'Made up' }
    const first = await linuxStore('gnome_libsecret', env)
    expect(await first.find(false)).toBeNull()
    const key = await first.make()
    first.close!()
    const second = await linuxStore('gnome_libsecret', env)
    expect(await second.find(false)).toEqual(key)
    // Another app has another one
    expect(await (await linuxStore('gnome_libsecret', session.env)).find(false)).toBeNull()

    // The keyring of somebody who came in without a password: it is there and closed
    await session.endKeyring()
    await session.startKeyring(false)
    const locked = await linuxStore('gnome_libsecret', env)
    await expect(locked.find(false)).rejects.toThrow(StoreClosedError)
    await expect((await linuxStore('gnome_libsecret', { ...env, NEXGILE_APP_NAME: 'New' })).make()).rejects.toThrow('locked')
    await session.endKeyring()
    await session.startKeyring(true)
    expect(await (await linuxStore('gnome_libsecret', env)).find(false)).toEqual(key)
  }, 30_000)

  test('the wallet of KDE: the same entry as the app, closed again after it', async () => {
    const wallet = await MadeUpWallet.start(session.address, '6')
    try {
      const open = () => linuxStore('kwallet6', session.env)
      const first = await open()
      expect(await first.find(false)).toBeNull()
      const key = await first.make()
      first.close!()
      expect([...wallet.entries.keys()]).toEqual(['Chromium Keys/Chromium Safe Storage'])
      expect(key).toEqual(deriveCbcKey([...wallet.entries.values()][0]!, 1))
      expect(await (await open()).find(false)).toEqual(key)
      expect(wallet.openedBy).toEqual(['Nexgile Code', 'Nexgile Code'])

      // A closed wallet is opened for the saved keys only, and the person may say no
      wallet.isOpen = false
      const asked = wallet.asked.length
      await expect((await open()).find(false)).rejects.toThrow('closed')
      expect(wallet.asked.slice(asked)).not.toContain('open')
      wallet.isRefused = true
      await expect((await open()).find(true)).rejects.toThrow('stays closed')
      wallet.isEnabled = false
      await expect((await open()).find(true)).rejects.toThrow('turned off')
    } finally {
      wallet.stop()
    }
    // Without its program
    const gone = await useKeyStore({ configDir: folder(), env: session.env, platform: 'linux', stores: [() => linuxStore('kwallet5', session.env)], say: (message) => { throw new Error(message) } })
    expect(gone).toBeNull()
  })

  test('no session, and a bus that lets nobody in', async () => {
    await expect(linuxStore('gnome_libsecret', { XDG_RUNTIME_DIR: folder() })).rejects.toThrow('no session')
    await expect(Bus.open('unix:path=/nowhere/bus')).rejects.toThrow()
    expect(existsSync('/nowhere')).toBe(false)
  })
})
