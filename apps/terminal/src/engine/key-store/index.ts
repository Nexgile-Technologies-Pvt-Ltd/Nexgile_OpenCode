/**
 * The saved keys of this computer in the system's own key store, with the key that the desktop app uses (CLI-1, #2370): what one program
 * saves, the other one reads, and a copy of the file is of no use elsewhere. Where the app keeps the keys in a file that only the person can
 * read (no key store, a server, `NEXGILE_CREDENTIAL_STORE=file`), this program does so too.
 *
 * Nothing is lost when the store does not open: the file stays as it is, reads as empty, and refuses to be written, until it does.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CREDENTIALS_HEADER_SIZE, FLAG_OS_PROTECTED, OsProtectorKeyUnavailableError, setOsSecretProtector, type OsSecretProtector } from '@nexgile/shared/credentials'
import { decryptCbc, decryptGcm, encryptCbc, encryptGcm } from '@nexgile/shared/credentials/chromium-cipher'
import { whileAsking } from './asking'
import { isAbsent, LINUX_STORES, linuxStore, storeOfDesktop } from './linux'
import { Keychain } from './mac'
import type { KeyStore } from './store'
import { AppState } from './windows'

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

export function protectorOf(store: Pick<KeyStore, 'name' | 'cipher' | 'version'>, key: Buffer): OsSecretProtector {
  return {
    name: store.name,
    encrypt: (plain) => (store.cipher === 'cbc' ? encryptCbc : (data: Buffer, by: Buffer, version: string) => encryptGcm(data, by, undefined, version))(Buffer.from(plain, 'utf8'), key, store.version),
    decrypt(data) {
      const body = data.subarray(store.version.length)
      const plain = data.subarray(0, store.version.length).toString('latin1') !== store.version ? null : store.cipher === 'cbc' ? decryptCbc(body, key) : decryptGcm(body, key)
      const text = plain?.toString('utf8')
      // Never "damaged": the store would then put the file aside and begin an empty one, and the app's saved keys were gone
      if (text === undefined || !isJson(text)) throw new OsProtectorKeyUnavailableError('the saved keys were encrypted with another key')
      return text
    },
  }
}

/** What the store holds that protects the file now; null for a file with the computer's own key, or none. */
function protectedPart(configDir: string): Buffer | null {
  try {
    const file = readFileSync(join(configDir, 'credentials.enc'))
    return file.length > CREDENTIALS_HEADER_SIZE && file.readUInt32LE(8) & FLAG_OS_PROTECTED ? file.subarray(CREDENTIALS_HEADER_SIZE) : null
  } catch {
    return null
  }
}

/** The stores to look at, the app's own first. For a file that is encrypted already any of them may have the key: over SSH no desktop has a name. */
export function storesOf(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, isProtected: boolean): (() => Promise<KeyStore>)[] {
  if (platform === 'darwin') return [async () => new Keychain(env)]
  if (platform === 'win32') return [async () => new AppState(env)]
  if (platform !== 'linux') return []
  const own = storeOfDesktop(env)
  const names = [...(own ? [own] : []), ...(isProtected ? LINUX_STORES.filter((one) => one !== own) : [])]
  return names.map((name) => () => linuxStore(name, env))
}

/** A window of the system can be seen here. macOS says so itself. */
const hasScreen = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv): boolean => platform !== 'linux' || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY)

export interface KeyStoreOptions {
  configDir: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  stores?: (() => Promise<KeyStore>)[]
  say?: (message: string) => void
}

/** Called once by the engine, before it reads the first saved key. Gives the name of the store, or null for the file of the person. */
export async function useKeyStore({ configDir, env = process.env, platform = process.platform, stores, say = () => {} }: KeyStoreOptions): Promise<string | null> {
  if (env.NEXGILE_CREDENTIAL_STORE === 'file') {
    setOsSecretProtector(null, 'disabled')
    return null
  }
  const saved = protectedPart(configDir)
  const find = async (): Promise<OsSecretProtector | null> => {
    for (const open of stores ?? storesOf(platform, env, saved !== null)) {
      let store: KeyStore | null = null
      try {
        store = await open()
        // Asked for the saved keys only: a window at the first start, before anything is saved, would say nothing to a person
        const key = await store.find(saved !== null && hasScreen(platform, env)) ?? (saved ? null : await store.make())
        if (!key) continue
        const protector = protectorOf(store, key)
        if (saved) protector.decrypt(saved)
        return protector
      } catch (error) {
        if (!isAbsent(error)) say(`${store?.name ?? 'The key store'}: ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        store?.close?.()
      }
    }
    return null
  }
  const protector = await (saved ? whileAsking(configDir, find()) : find())
  setOsSecretProtector(protector, saved ? 'key-unavailable' : 'no-secret-store')
  return protector?.name ?? null
}
