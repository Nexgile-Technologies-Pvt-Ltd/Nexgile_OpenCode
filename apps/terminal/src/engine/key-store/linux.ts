/** The key stores of Linux: the Secret Service (GNOME and most others) and KDE's wallet. */
import { deriveCbcKey, LINUX_ROUNDS } from '@nexgile/shared/credentials/chromium-cipher'
import { Bus, DBusError, sessionBus, Variant, type Value } from './dbus'
import { appName, newPassword, StoreClosedError, type KeyStore } from './store'

export type LinuxStore = 'gnome_libsecret' | 'kwallet' | 'kwallet5' | 'kwallet6'

/** Before a person has answered a window */
export const ASK_MS = 120_000

/**
 * The store that the app takes on this desktop, null where it takes none (it keeps the file then). Chromium decides it by the desktop's
 * name; measured with the app's Electron 45 for each line of `key-store.test.ts`.
 */
export function storeOfDesktop(env: NodeJS.ProcessEnv): LinuxStore | null {
  const byVersion: Record<string, LinuxStore> = { 5: 'kwallet5', 6: 'kwallet6' }
  for (const name of (env.XDG_CURRENT_DESKTOP ?? '').split(':')) {
    if (['GNOME', 'Unity', 'X-Cinnamon', 'Deepin', 'Pantheon', 'XFCE', 'UKUI', 'COSMIC'].includes(name)) return 'gnome_libsecret'
    if (name === 'KDE') return byVersion[env.KDE_SESSION_VERSION ?? ''] ?? 'kwallet'
  }
  const session = env.DESKTOP_SESSION ?? ''
  if (['gnome', 'mate', 'deepin', 'ukui', 'xubuntu'].includes(session) || session.includes('xfce')) return 'gnome_libsecret'
  if (session === 'kde4' || session === 'kde-plasma') return 'kwallet'
  if (session === 'kde') return env.KDE_SESSION_VERSION ? 'kwallet' : null
  if (env.GNOME_DESKTOP_SESSION_ID) return 'gnome_libsecret'
  return env.KDE_FULL_SESSION && env.KDE_SESSION_VERSION ? 'kwallet' : null
}

const keyOf = (password: string): Buffer => deriveCbcKey(password, LINUX_ROUNDS)

const SECRETS = 'org.freedesktop.secrets'
const ROOT = '/org/freedesktop/secrets'
const NONE = '/'

/** https://specifications.freedesktop.org/secret-service/latest/ */
class SecretService implements KeyStore {
  readonly name = 'gnome_libsecret'
  readonly cipher = 'cbc'
  readonly version = 'v11'
  private session: string | null = null
  private readonly attributes: Record<string, string>

  constructor(private readonly bus: Bus, private readonly app: string) {
    this.attributes = { 'xdg:schema': 'chrome_libsecret_os_crypt_password_v2', application: app }
  }

  private call(path: string, of: string, member: string, signature = '', body: Value[] = []): Promise<Value[]> {
    return this.bus.call({ to: SECRETS, path, interface: `org.freedesktop.Secret.${of}`, member, signature, body })
  }

  /** The secret goes over the socket of this person's session as it is; the algorithm `plain` is the one that every service knows. */
  private async open(): Promise<string> {
    this.session ??= String((await this.call(ROOT, 'Service', 'OpenSession', 'sv', ['plain', new Variant('s', '')]))[1])
    return this.session
  }

  /** Opens what is locked. The service shows its own window for it. */
  private async unlock(paths: string[], mayAsk: boolean): Promise<void> {
    const [open, prompt] = await this.call(ROOT, 'Service', 'Unlock', 'ao', [paths]) as [string[], string]
    if (open.length) return
    if (prompt === NONE || !mayAsk) throw new StoreClosedError('The keyring is locked.')
    await this.bus.call({ to: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', interface: 'org.freedesktop.DBus', member: 'AddMatch', signature: 's', body: [`type='signal',sender='${SECRETS}',interface='org.freedesktop.Secret.Prompt',path='${prompt}'`] })
    let forget = () => {}
    let late: ReturnType<typeof setTimeout> | undefined
    // The program must not end while the window is open
    const stay = setInterval(() => {}, 1_000)
    try {
      const answered = new Promise<boolean>((done) => {
        forget = this.bus.onSignal((signal) => { if (signal.member === 'Completed' && signal.path === prompt) done(signal.body[0] === false) })
        late = setTimeout(() => done(false), ASK_MS)
      })
      await this.call(prompt, 'Prompt', 'Prompt', 's', [''])
      if (!await answered) throw new StoreClosedError('The keyring stays locked.')
    } finally {
      clearInterval(stay)
      clearTimeout(late)
      forget()
    }
  }

  /** A locked keyring finds an entry by its app, but not by its kind (`xdg:schema`): that is looked at once it is open. */
  private async search(mayAsk: boolean, isOpened = false): Promise<string | null> {
    const [open, locked] = await this.call(ROOT, 'Service', 'SearchItems', 'a{ss}', [{ application: this.app }]) as [string[], string[]]
    for (const item of open) {
      const [attributes] = await this.bus.call({ to: SECRETS, path: item, interface: 'org.freedesktop.DBus.Properties', member: 'Get', signature: 'ss', body: ['org.freedesktop.Secret.Item', 'Attributes'] }) as [Record<string, string>]
      if (attributes['xdg:schema'] === this.attributes['xdg:schema']) return item
    }
    if (!locked.length || isOpened) return null
    await this.unlock(locked, mayAsk)
    return this.search(false, true)
  }

  async find(mayAsk: boolean): Promise<Buffer | null> {
    const item = await this.search(mayAsk)
    if (!item) return null
    const [secret] = await this.call(item, 'Item', 'GetSecret', 'o', [await this.open()]) as [[string, Buffer, Buffer, string]]
    return keyOf(secret[2].toString('utf8'))
  }

  async make(): Promise<Buffer> {
    const [collection] = await this.call(ROOT, 'Service', 'ReadAlias', 's', ['default']) as [string]
    if (collection === NONE) throw new StoreClosedError('There is no keyring yet.')
    const password = newPassword()
    const [item, prompt] = await this.call(collection, 'Collection', 'CreateItem', 'a{sv}(oayays)b', [
      { 'org.freedesktop.Secret.Item.Label': new Variant('s', 'Chromium Safe Storage'), 'org.freedesktop.Secret.Item.Attributes': new Variant('a{ss}', this.attributes) },
      [await this.open(), Buffer.alloc(0), Buffer.from(password), 'text/plain'],
      false,
    ]) as [string, string]
    // It would have to be opened first: the file stays as it is until the keyring is open
    if (item === NONE || prompt !== NONE) throw new StoreClosedError('The keyring is locked.')
    return keyOf(password)
  }

  close(): void { this.bus.close() }
}

const FOLDER = 'Chromium Keys'
const ENTRY = 'Chromium Safe Storage'

class Wallet implements KeyStore {
  readonly cipher = 'cbc'
  readonly version = 'v11'
  private handle: number | null = null

  constructor(private readonly bus: Bus, private readonly app: string, readonly name: Exclude<LinuxStore, 'gnome_libsecret'>) {}

  private async call<T extends Value>(member: string, signature = '', body: Value[] = [], timeoutMs?: number): Promise<T> {
    const service = `kwalletd${this.name.slice('kwallet'.length)}`
    return (await this.bus.call({ to: `org.kde.${service}`, path: `/modules/${service}`, interface: 'org.kde.KWallet', member, signature, body, ...(timeoutMs ? { timeoutMs } : {}) }))[0] as T
  }

  private async open(mayAsk: boolean): Promise<number> {
    if (this.handle !== null) return this.handle
    if (!await this.call<boolean>('isEnabled')) throw new StoreClosedError('The wallet is turned off.')
    const wallet = await this.call<string>('networkWallet')
    // Opening a closed one shows a window
    if (!mayAsk && !await this.call<boolean>('isOpen', 's', [wallet])) throw new StoreClosedError('The wallet is closed.')
    const handle = await this.call<number>('open', 'sxs', [wallet, 0, this.app], ASK_MS)
    if (handle < 0) throw new StoreClosedError('The wallet stays closed.')
    this.handle = handle
    return handle
  }

  async find(mayAsk: boolean): Promise<Buffer | null> {
    const at = await this.open(mayAsk)
    if (!await this.call<boolean>('hasFolder', 'iss', [at, FOLDER, this.app])) return null
    if (!await this.call<boolean>('hasEntry', 'isss', [at, FOLDER, ENTRY, this.app])) return null
    const password = await this.call<string>('readPassword', 'isss', [at, FOLDER, ENTRY, this.app])
    return password ? keyOf(password) : null
  }

  async make(): Promise<Buffer> {
    const at = await this.open(false)
    if (!await this.call<boolean>('hasFolder', 'iss', [at, FOLDER, this.app]) && !await this.call<boolean>('createFolder', 'iss', [at, FOLDER, this.app])) {
      throw new StoreClosedError('The wallet takes no new folder.')
    }
    const password = newPassword()
    if (await this.call<number>('writePassword', 'issss', [at, FOLDER, ENTRY, password, this.app]) !== 0) throw new StoreClosedError('The wallet takes no new entry.')
    return keyOf(password)
  }

  close(): void {
    if (this.handle !== null) void this.call('close', 'ibs', [this.handle, false, this.app]).catch(() => {}).finally(() => this.bus.close())
    else this.bus.close()
  }
}

export async function linuxStore(name: LinuxStore, env: NodeJS.ProcessEnv): Promise<KeyStore> {
  const address = sessionBus(env)
  if (!address) throw new StoreClosedError('There is no session of a desktop here.')
  const bus = await Bus.open(address)
  return name === 'gnome_libsecret' ? new SecretService(bus, appName(env)) : new Wallet(bus, appName(env), name)
}

export const LINUX_STORES: LinuxStore[] = ['gnome_libsecret', 'kwallet6', 'kwallet5', 'kwallet']

/** Whether a service said that it is not there, which is no reason to look at it again. */
export const isAbsent = (error: unknown): boolean => error instanceof DBusError && /ServiceUnknown|NameHasNoOwner|Spawn\./.test(error.code)
