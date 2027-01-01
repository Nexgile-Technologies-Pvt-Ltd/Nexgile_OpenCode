/** macOS: the password of the key lies in the Keychain, as the entry "<app> Safe Storage" (Chromium's `keychain_password_mac.mm`). */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { deriveCbcKey, MAC_ROUNDS } from '@nexgile/shared/credentials/chromium-cipher'
import { appName, newPassword, StoreClosedError, type KeyStore } from './store'

const PROGRAM = '/usr/bin/security'
/** `security` ends with this when there is no such entry (errSecItemNotFound) */
const NOT_THERE = 44

export type Run = (args: string[], input?: string) => Promise<{ code: number; out: string; err: string }>

export const runSecurity: Run = (args, input) => new Promise((done, failed) => {
  const child = spawn(PROGRAM, args, { stdio: ['pipe', 'pipe', 'pipe'] })
  let out = ''
  let err = ''
  child.stdout.on('data', (part: Buffer) => { out += part.toString() })
  child.stderr.on('data', (part: Buffer) => { err += part.toString() })
  child.once('error', failed)
  child.once('close', (code) => done({ code: code ?? 1, out, err }))
  child.stdin.on('error', () => {})
  child.stdin.end(input ?? '')
})

const quoted = (text: string): string => `"${text.replace(/["\\]/g, '\\$&')}"`

export class Keychain implements KeyStore {
  readonly name = 'keychain'
  readonly cipher = 'cbc'
  readonly version = 'v10'
  private readonly service: string
  private readonly account: string

  constructor(env: NodeJS.ProcessEnv, private readonly run: Run = runSecurity) {
    this.service = `${appName(env)} Safe Storage`
    this.account = `${appName(env)} Key`
  }

  private async read(account: string): Promise<string | null> {
    // macOS itself asks the person whether `security` may read an entry that the app made
    const { code, out, err } = await this.run(['find-generic-password', '-w', '-s', this.service, '-a', account])
    if (code === 0 && out.trim()) return out.trim()
    if (code === NOT_THERE) return null
    throw new StoreClosedError(`The Keychain does not give the key: ${err.trim() || `security ended with ${code}`}`)
  }

  async find(): Promise<Buffer | null> {
    // An app of before had its own name as the account; the app of now takes that entry over at its next start
    const password = await this.read(this.account) ?? await this.read(this.account.slice(0, -' Key'.length))
    return password === null ? null : deriveCbcKey(password, MAC_ROUNDS)
  }

  async make(): Promise<Buffer> {
    const app = `/Applications/${this.service.slice(0, -' Safe Storage'.length)}.app`
    // Read from its input: what stands on a command line can be seen by every program
    const words = ['add-generic-password', '-s', quoted(this.service), '-a', quoted(this.account), '-T', PROGRAM, ...(existsSync(app) ? ['-T', quoted(app)] : []), '-w', quoted(newPassword())]
    const { err } = await this.run(['-i'], `${words.join(' ')}\n`)
    const key = await this.find()
    if (!key) throw new StoreClosedError(`The Keychain takes no new entry: ${err.trim()}`)
    return key
  }
}
