/**
 * System packages in the workspace (MCH-5, #2330): `apt-get install` works in every command, and what it installed stays.
 *
 * The workspace's own system folders lie on its disk (`<data>/system`), and `infra/runner/system/system.sh` in the image does
 * everything in them: it says how it works. The runner prepares them at its start, before the first command, tells the
 * sandboxes that they are ready (`@nexgile/shared/sandbox/system-tree`), and installs what somebody adds on the page.
 *
 * The folders are the commands' to change, so the runner never starts a program from them and never writes into them itself:
 * each step runs in a sandbox, like a command of the workspace.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { constants, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join, posix } from 'node:path'
import type { SystemPackagesState } from '@nexgile/shared/protocol'
import type { CommandLauncher, LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { SYSTEM_READY_FILE } from '@nexgile/shared/sandbox/system-tree'
import { logEvent } from '../log.ts'

export const systemFolder = (dataDir: string): string => posix.join(dataDir, 'system')
/** In the image. */
export const SYSTEM_PROGRAM = '/opt/nexgile/libexec/system'

const PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
const LOOK_MS = 4_000
/** Making the folders ready takes a moment; packages may be large and the line slow. */
const START_LIMIT_MS = 60_000
const INSTALL_LIMIT_MS = 30 * 60_000
const AGAIN_MS = 10 * 60_000
const OUTPUT_KEPT = 16_000
const LIST_LIMIT_BYTES = 64 << 20

export const SYSTEM_MESSAGES = {
  off: 'Your organisation has not turned on Docker and system packages for its workspaces.',
  image: 'The image of this workspace has no system packages yet. Start the workspace again to get the newest one.',
  broken: 'The system folders of this workspace could not be used and were put back to the image\'s: what was installed there is gone.',
  unusable: 'The system folders of this workspace cannot be used here, so its commands have those of the image.',
  again: (names: string) => `The workspace has a newer image, and these packages could not be installed again: ${names}`,
  againFailed: (why: string) => `The workspace has a newer image, and its packages could not be installed again: ${why}`,
} as const

export interface SystemPackagesOptions {
  launch: CommandLauncher
  folder: string
  program?: string
  /** Why this machine can have none, whatever programs are there. */
  unsupported?: string
  homeDir?: string
  timeScale?: number
}

interface Ran {
  code: number | null
  output: string
}

/** What a person has to know of what apt said: its errors, or the last sentence. */
export function whyFailed(output: string): string {
  const lines = output.split('\n').map(line => line.replace(/\u001b\[[\d;]*[A-Za-z]/g, '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim()).filter(Boolean)
  const errors = [...new Set(lines.filter(line => /^E: /.test(line)).map(line => line.slice(3)))]
  return (errors.length > 0 ? errors.slice(0, 3).join(' ') : lines.at(-1) ?? 'It ended without saying why.').slice(0, 600)
}

const installed = (status: string): Map<string, number> => {
  const packages = new Map<string, number>()
  for (const entry of status.split('\n\n')) {
    if (!/^Status: \S+ \S+ installed$/m.test(entry)) continue
    const name = /^Package: (.+)$/m.exec(entry)?.[1]
    if (name) packages.set(name, Number(/^Installed-Size: (\d+)$/m.exec(entry)?.[1] ?? 0) * 1024)
  }
  return packages
}

/** What somebody asked for beside the image's packages, and not what those needed. */
export function askedFor(status: string, image: string, states: string): string[] {
  const [there, before] = [installed(status), installed(image)]
  const automatic = new Set<string>()
  for (const entry of states.split('\n\n')) if (/^Auto-Installed: 1$/m.test(entry)) automatic.add(/^Package: (.+)$/m.exec(entry)?.[1] ?? '')
  return [...there.keys()].filter(name => !before.has(name) && !automatic.has(name)).sort()
}

/** With their versions, those that the image does not have in the same one. */
export function besideImage(status: string, image: string, states: string): Array<{ name: string; version: string; isAsked: boolean }> {
  const versions = (text: string) => new Map(text.split('\n\n').flatMap(entry => {
    const [name, version] = [/^Package: (.+)$/m.exec(entry)?.[1], /^Version: (.+)$/m.exec(entry)?.[1]]
    return name && version ? [[name, version] as const] : []
  }))
  const [now, before, asked] = [versions(status), versions(image), new Set(askedFor(status, image, states))]
  return [...installed(status).keys()].flatMap(name => {
    const version = now.get(name)
    return version && before.get(name) !== version ? [{ name, version, isAsked: asked.has(name) }] : []
  })
}

export class SystemPackages {
  private readonly program: string
  private readonly scale: number
  private readonly ready: string
  private readonly listeners = new Set<() => void>()
  private readonly children = new Set<ChildProcess>()
  private readonly looker: ReturnType<typeof setInterval>
  private isOn = false
  private isReady = false
  private isFirstLook = false
  private isEnding = false
  private lastLook: Promise<unknown> = Promise.resolve()
  /** Steps run one after the other. */
  private last: Promise<unknown> = Promise.resolve()
  private waiting: string[] = []
  private reason = ''
  private unsupported: string | null
  private names: string[] = []
  private bytes = 0
  private seen = ''
  private againAt = 0

  constructor(private readonly o: SystemPackagesOptions) {
    this.program = o.program ?? SYSTEM_PROGRAM
    this.scale = o.timeScale ?? 1
    this.ready = join(o.folder, SYSTEM_READY_FILE)
    this.unsupported = o.unsupported ?? (existsSync(this.program) ? null : SYSTEM_MESSAGES.image)
    // What a runner before this one left says nothing about this image
    this.withdraw()
    this.looker = setInterval(() => void this.look().then(() => this.goOnAgain()), Math.max(200, LOOK_MS * this.scale))
    this.looker.unref()
  }

  /** On while the organisation has Docker and system packages in workspaces. Resolves when the next command has the folders. */
  setOn(isOn: boolean): Promise<void> {
    if (isOn === this.isOn) return this.last.then(() => undefined)
    this.isOn = isOn
    if (!isOn) {
      this.withdraw()
      this.tell()
      return Promise.resolve()
    }
    if (this.unsupported) {
      this.tell()
      return Promise.resolve()
    }
    this.tell()
    const prepared = this.next(() => this.prepare())
    void prepared.then(() => this.goOnAgain())
    return prepared
  }

  state(): SystemPackagesState {
    const working = this.waiting[0]
    return {
      status: !this.isOn ? 'off' : this.unsupported ? 'unsupported' : working || !this.isReady || this.isFirstLook ? 'working' : 'ready',
      ...(this.isOn && (this.unsupported ?? this.reason) ? { reason: this.unsupported ?? this.reason } : {}),
      names: this.isOn ? this.names : [],
      ...(working ? { working } : {}),
      bytes: this.isOn ? this.bytes : 0,
    }
  }

  /** Null once a command can install; else why none can, in words. */
  async whyNot(): Promise<string | null> {
    await this.last
    return !this.isOn ? SYSTEM_MESSAGES.off : this.unsupported
  }

  onState(listener: () => void): void {
    this.listeners.add(listener)
  }

  /** Starts it; the state says how it went. */
  add(names: readonly string[]): void {
    this.change(`apt-get install ${names.join(' ')}`, [['apt-get', 'install', '-y', '-q', ...names]])
  }

  remove(names: readonly string[]): void {
    this.change(`apt-get remove ${names.join(' ')}`, [['apt-get', 'purge', '-y', '-q', ...names], ['apt-get', 'autoremove', '-y', '-q', '--purge']])
  }

  /** The image's folders again: everything that was installed goes. */
  async reset(): Promise<void> {
    this.needOn()
    await this.work('reset', async () => {
      const { code, output } = await this.run({ command: this.program, args: ['reset'], purpose: 'script', writable: [this.o.folder], network: 'blocked' }, START_LIMIT_MS)
      this.reason = code === 0 ? '' : whyFailed(output)
      logEvent('system_packages.reset', { result: code === 0 ? 'ok' : 'failed' })
    })
  }

  async shutdown(): Promise<void> {
    this.isEnding = true
    clearInterval(this.looker)
    rmSync(this.ready, { force: true })
    for (const child of this.children) child.kill('SIGTERM')
    await this.last.catch(() => undefined)
  }

  // -- Steps -------------------------------------------------------------------------

  /** The next command has the image's system, and no `sudo`. */
  private withdraw(): void {
    this.isReady = false
    rmSync(this.ready, { force: true })
    rmSync(join(this.o.folder, 'bin'), { recursive: true, force: true })
  }

  private needOn(): void {
    if (!this.isOn) throw new Error(SYSTEM_MESSAGES.off)
    if (this.unsupported) throw new Error(this.unsupported)
  }

  private change(what: string, commands: string[][]): void {
    this.needOn()
    void this.work(what, async () => {
      this.reason = ''
      const started = Date.now()
      for (const [name, ...args] of commands) {
        const { code, output } = await this.run({ command: join(this.o.folder, 'bin', name!), args, purpose: 'setup' }, INSTALL_LIMIT_MS)
        if (code === 0) continue
        this.reason = whyFailed(output)
        logEvent('system_packages.changed', { result: 'failed', command: args[0]!, ms: Date.now() - started }, 'warn')
        return
      }
      logEvent('system_packages.changed', { result: 'ok', command: commands[0]![1]!, ms: Date.now() - started })
    })
  }

  /** What a newer image took away waits in a folder until it is installed again; without a network it is tried again later. */
  private async goOnAgain(): Promise<void> {
    if (this.isReady && this.waiting.length === 0 && Date.now() >= this.againAt && existsSync(join(this.o.folder, 'old'))) await this.again()
  }

  private again(): Promise<void> {
    this.againAt = Date.now() + AGAIN_MS * this.scale
    return this.work('install the packages again for the newer image', async () => {
      const started = Date.now()
      const { code, output } = await this.run({ command: this.program, args: ['again'], purpose: 'setup', writable: [this.o.folder] }, INSTALL_LIMIT_MS)
      const missing = code === 0 ? (await this.read('var/.nexgile/missing')).split('\n').filter(Boolean) : []
      this.reason = code !== 0 ? SYSTEM_MESSAGES.againFailed(whyFailed(output)) : missing.length > 0 ? SYSTEM_MESSAGES.again(missing.join(', ')) : ''
      logEvent('system_packages.again', { result: code === 0 ? 'ok' : 'failed', missing: missing.length, ms: Date.now() - started }, code === 0 ? 'info' : 'warn')
    })
  }

  /** In the order they came, with the first one's name in the state. */
  private work(what: string, step: () => Promise<void>): Promise<void> {
    this.waiting.push(what)
    this.tell()
    return this.next(async () => {
      try {
        if (!this.isEnding && this.isOn) await step()
      } catch (error) {
        this.reason = error instanceof Error ? error.message.slice(0, 600) : String(error)
      } finally {
        // "Ready" is said with the names of now, not with those of before the step
        await this.look(true).finally(() => this.waiting.shift())
        this.tell()
      }
    })
  }

  private next<T>(step: () => Promise<T>): Promise<T> {
    const result = this.last.then(step)
    this.last = result.catch(() => undefined)
    return result
  }

  private async prepare(): Promise<void> {
    if (!this.isOn || this.isEnding) return
    const started = Date.now()
    try {
      mkdirSync(this.o.folder, { recursive: true, mode: 0o755 })
      let why = await this.make('start')
      if (why) {
        // Commands may have done anything to these folders: the image's are always a way back
        logEvent('system_packages.start', { result: 'broken', reason: why }, 'error')
        why = await this.make('reset')
        this.reason = SYSTEM_MESSAGES.broken
      }
      if (why) throw new Error(why)
      this.isReady = this.isOn
      this.isFirstLook = this.isOn
      logEvent('system_packages.start', { result: 'ok', ms: Date.now() - started })
    } catch (error) {
      rmSync(this.ready, { force: true })
      this.unsupported = SYSTEM_MESSAGES.unusable
      logEvent('system_packages.start', { result: 'failed', reason: error instanceof Error ? error.message.slice(0, 300) : String(error) }, 'error')
    }
    await this.look().finally(() => { this.isFirstLook = false })
    this.tell()
  }

  /** Makes the folders and tries a command in them; why it did not work, or nothing. */
  private async make(how: 'start' | 'reset'): Promise<string> {
    rmSync(this.ready, { force: true })
    const made = await this.run({ command: this.program, args: [how], purpose: 'script', writable: [this.o.folder], network: 'blocked' }, START_LIMIT_MS)
    if (made.code !== 0) return whyFailed(made.output)
    if (!this.isOn) return ''
    writeFileSync(this.ready, '')
    const tried = await this.run({ command: '/bin/bash', args: ['-c', 'test -s /etc/passwd && test -s /var/lib/dpkg/status && command -v env > /dev/null && cat /etc/hosts'], purpose: 'setup', network: 'blocked' }, START_LIMIT_MS)
    if (tried.code !== 0) return whyFailed(tried.output)
    return this.isWhole() ? '' : 'What every command needs is not there.'
  }

  private async run(request: Pick<LaunchRequest, 'command' | 'args' | 'purpose' | 'writable' | 'network'>, limitMs: number): Promise<Ran> {
    const plan = await this.o.launch({
      ...request, sessionId: 'system', cwd: '/', cwdReadOnly: true,
      env: { PATH, HOME: this.o.homeDir ?? '/tmp', LANG: 'C.UTF-8', DEBIAN_FRONTEND: 'noninteractive' },
    })
    return new Promise((resolve) => {
      const child = spawn(plan.file, plan.args, { env: plan.env, stdio: ['ignore', 'pipe', 'pipe'] })
      this.children.add(child)
      let output = ''
      const keep = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-OUTPUT_KEPT) }
      child.stdout.on('data', keep)
      child.stderr.on('data', keep)
      const timer = setTimeout(() => {
        output += `\nIt took longer than ${Math.round(limitMs / 60_000)} minutes.`
        child.kill('SIGTERM')
      }, limitMs)
      const end = (code: number | null) => {
        clearTimeout(timer)
        this.children.delete(child)
        resolve({ code, output })
      }
      child.once('error', (error) => {
        output += `\n${error.message}`
        end(null)
      })
      child.once('close', end)
    })
  }

  /** What was installed so far, for the build of an environment. */
  async installed(): Promise<Array<{ name: string; version: string; isAsked: boolean }>> {
    if (!existsSync(join(this.o.folder, 'var/.nexgile/status'))) return []
    const [status, image, states] = await this.lists()
    return besideImage(status, image, states)
  }

  private async lists(): Promise<[status: string, image: string, states: string]> {
    const [status, image, states] = await Promise.all(['var/lib/dpkg/status', 'var/.nexgile/status', 'var/lib/apt/extended_states'].map(path => this.read(path)))
    return [status!, image!, states!]
  }

  // -- What is there -----------------------------------------------------------------

  /**
   * Commands install things too: a look at the list of packages is enough to see it. One look after the other: a step that
   * ends while the clock's look still counts the bytes waits for the names that this one found.
   */
  private look(isEndOfStep = false): Promise<void> {
    const look = this.lastLook.then(() => this.lookNow(isEndOfStep))
    this.lastLook = look.catch(() => undefined)
    return look
  }

  private async lookNow(isEndOfStep: boolean): Promise<void> {
    if (!this.isReady) return
    if (this.waiting.length === (isEndOfStep ? 1 : 0) && !this.isWhole()) {
      logEvent('system_packages.start', { result: 'broken', reason: 'a command took away what every command needs' }, 'warn')
      this.isReady = false
      // Not awaited: a step that looks would wait for the one after it
      void this.next(() => this.prepare())
      return
    }
    // Without a list of the image's packages nothing was installed yet: the folders are links
    const at = existsSync(join(this.o.folder, 'var/.nexgile/status')) ? statSync(join(this.o.folder, 'var/lib/dpkg/status'), { bigint: true, throwIfNoEntry: false }) : undefined
    const seen = at ? `${at.ino}:${at.mtimeNs}:${at.size}` : ''
    if (seen === this.seen) return
    this.seen = seen
    const [status, image, states] = await this.lists()
    const bytes = at ? await this.taken() : 0
    this.names = at ? askedFor(status, image, states) : []
    this.bytes = bytes
    this.tell()
  }

  /**
   * `sudo rm -rf /usr` or a link in place of a mount point, and no command starts any more. It is seen here, and the folders
   * are made anew.
   */
  private isWhole(): boolean {
    const at = (path: string) => lstatSync(join(this.o.folder, path), { throwIfNoEntry: false })
    const image = existsSync('/opt') ? readdirSync('/opt', { withFileTypes: true }).filter(entry => entry.isDirectory()) : []
    return ['etc/hosts', 'etc/hostname', 'etc/resolv.conf', 'etc/passwd'].every(path => at(path)?.isFile())
      && image.every(entry => at(`opt/${entry.name}`)?.isDirectory())
      && ['usr/bin', 'usr/lib', 'usr/lib64', 'var/lib'].every(path => at(path))
      && (!at('usr/bin')!.isDirectory() || ['usr/bin/bash', 'usr/bin/env', 'usr/bin/cat'].every(path => at(path)))
  }

  /** Commands write these files: what is no file, or a very large one, is not read. */
  private async read(path: string): Promise<string> {
    let file
    try {
      file = await open(join(this.o.folder, path), constants.O_RDONLY | constants.O_NONBLOCK)
      const { size } = await file.stat().then(at => (at.isFile() ? at : { size: Infinity }))
      return size > LIST_LIMIT_BYTES ? '' : await file.readFile('utf8')
    } catch {
      return ''
    } finally {
      await file?.close()
    }
  }

  private taken(): Promise<number> {
    return new Promise(resolve => execFile('/usr/bin/du', ['-sx', '--block-size=1', this.o.folder], (_error, stdout) => resolve(Number(stdout.split('\t')[0]) || 0)))
  }

  private tell(): void {
    for (const listener of this.listeners) listener()
  }
}
