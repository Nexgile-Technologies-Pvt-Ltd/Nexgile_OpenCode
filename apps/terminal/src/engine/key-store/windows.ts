/**
 * Windows: the key lies in the app's file `Local State`, encrypted by Windows for this person (DPAPI). Chromium makes it at the app's first
 * start, or finds the one that this program made before.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { StoreClosedError, type KeyStore } from './store'

const MARK = 'DPAPI'

export interface Protection {
  protect(plain: Buffer): Buffer
  unprotect(data: Buffer): Buffer
}

/** `CryptProtectData` and its opposite, called in the system's own library: no program is started and nothing stands on a command line. */
export async function dpapi(): Promise<Protection> {
  const { dlopen, ptr, read, toArrayBuffer } = await import('bun:ffi')
  const args = ['ptr', 'ptr', 'ptr', 'ptr', 'ptr', 'u32', 'ptr'] as const
  const crypt = dlopen('crypt32.dll', { CryptProtectData: { args, returns: 'i32' }, CryptUnprotectData: { args, returns: 'i32' } })
  const kernel = dlopen('kernel32.dll', { LocalFree: { args: ['ptr'], returns: 'ptr' } })
  /** No window: an engine without a screen could wait for one forever */
  const NO_WINDOW = 1
  const call = (name: 'CryptProtectData' | 'CryptUnprotectData', data: Buffer): Buffer => {
    // DATA_BLOB: the size (4 bytes, 4 more to the next place of 8) and where the bytes are
    const given = Buffer.alloc(16)
    given.writeUInt32LE(data.length, 0)
    given.writeBigUInt64LE(BigInt(ptr(data)), 8)
    const got = Buffer.alloc(16)
    if (!crypt.symbols[name](ptr(given), null, null, null, null, NO_WINDOW, ptr(got))) throw new StoreClosedError('Windows does not open the key of the app for this person.')
    const at = read.ptr(ptr(got), 8)
    const out = Buffer.from(new Uint8Array(toArrayBuffer(at as never, 0, got.readUInt32LE(0))))
    kernel.symbols.LocalFree(at as never)
    return out
  }
  return { protect: (plain) => call('CryptProtectData', plain), unprotect: (data) => call('CryptUnprotectData', data) }
}

interface LocalState { os_crypt?: { encrypted_key?: unknown } & Record<string, unknown>; [name: string]: unknown }

export class AppState implements KeyStore {
  readonly name = 'dpapi'
  readonly cipher = 'gcm'
  readonly version = 'v10'
  private readonly folder: string

  constructor(env: NodeJS.ProcessEnv, private readonly protection: () => Promise<Protection> = dpapi) {
    if (!env.APPDATA) throw new StoreClosedError('Windows names no folder for the settings of programs (APPDATA).')
    // Where Electron keeps the app's own files: by the name of its package
    this.folder = join(env.APPDATA, '@nexgile', 'electron')
  }

  private get file(): string { return join(this.folder, 'Local State') }

  private state(): LocalState {
    let text: string
    try {
      text = readFileSync(this.file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw error
    }
    try {
      const state: unknown = JSON.parse(text)
      if (state && typeof state === 'object' && !Array.isArray(state)) return state as LocalState
    } catch { /* the app starts it anew */ }
    throw new StoreClosedError(`${this.file} cannot be read.`)
  }

  async find(): Promise<Buffer | null> {
    const saved = this.state().os_crypt?.encrypted_key
    if (typeof saved !== 'string' || !saved) return null
    const wrapped = Buffer.from(saved, 'base64')
    if (wrapped.subarray(0, MARK.length).toString('latin1') !== MARK) throw new StoreClosedError(`The key in ${this.file} is of a kind that this program does not know.`)
    return (await this.protection()).unprotect(wrapped.subarray(MARK.length))
  }

  async make(): Promise<Buffer> {
    const key = randomBytes(32)
    const wrapped = Buffer.concat([Buffer.from(MARK, 'latin1'), (await this.protection()).protect(key)])
    const state = this.state()
    mkdirSync(this.folder, { recursive: true })
    const own = `${this.file}.nexgile-${process.pid}`
    writeFileSync(own, JSON.stringify({ ...state, os_crypt: { ...state.os_crypt, encrypted_key: wrapped.toString('base64') } }))
    renameSync(own, this.file)
    return key
  }
}
