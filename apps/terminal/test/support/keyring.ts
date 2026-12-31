/**
 * A session of a desktop of its own, with a real keyring that is open or locked. For Linux with `dbus-daemon` and `gnome-keyring-daemon`;
 * null elsewhere.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PASSWORD = 'made-up'

export class Session {
  private ring: ChildProcess | null = null

  private constructor(readonly address: string, private readonly bus: ChildProcess, readonly home: string) {}

  static async start({ hasKeyring = true }: { hasKeyring?: boolean } = {}): Promise<Session> {
    const home = mkdtempSync(join(tmpdir(), 'nexgile-session-'))
    const bus = spawn('dbus-daemon', ['--session', '--nofork', '--print-address=1'], { stdio: ['ignore', 'pipe', 'ignore'] })
    const address = await new Promise<string>((done, failed) => {
      let out = ''
      bus.stdout!.on('data', (part: Buffer) => { out += part.toString(); if (out.includes('\n')) done(out.trim()) })
      bus.once('error', failed)
      bus.once('exit', () => failed(new Error('dbus-daemon ended')))
    })
    const session = new Session(address, bus, home)
    if (hasKeyring) await session.startKeyring(true)
    return session
  }

  /** What a program of this desktop has in its environment */
  get env(): Record<string, string> {
    return { DBUS_SESSION_BUS_ADDRESS: this.address, XDG_CURRENT_DESKTOP: 'GNOME', XDG_RUNTIME_DIR: join(this.home, 'run') }
  }

  async startKeyring(isOpen: boolean): Promise<void> {
    mkdirSync(join(this.home, 'run'), { recursive: true, mode: 0o700 })
    const env = { PATH: process.env.PATH, HOME: this.home, ...this.env }
    this.ring = spawn('gnome-keyring-daemon', ['--foreground', '--components=secrets', ...(isOpen ? ['--unlock'] : [])], { env, stdio: ['pipe', 'pipe', 'ignore'] })
    this.ring.stdin!.end(isOpen ? PASSWORD : '')
    for (let n = 0; n < 200; n++) {
      const has = spawnSync('dbus-send', [`--bus=${this.address}`, '--print-reply', '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus.NameHasOwner', 'string:org.freedesktop.secrets'], { encoding: 'utf8' })
      if (has.stdout.includes('true')) return
      await Bun.sleep(25)
    }
    throw new Error('The keyring did not start')
  }

  async endKeyring(): Promise<void> {
    const ring = this.ring
    if (!ring || ring.exitCode !== null) return
    const gone = new Promise((done) => { ring.once('exit', done) })
    ring.kill()
    await gone
  }

  async stop(): Promise<void> {
    await this.endKeyring()
    this.bus.kill()
    rmSync(this.home, { recursive: true, force: true })
  }
}

export const canHaveKeyring = process.platform === 'linux' && ['dbus-daemon', 'dbus-send', 'gnome-keyring-daemon'].every((name) => Bun.which(name) !== null)
