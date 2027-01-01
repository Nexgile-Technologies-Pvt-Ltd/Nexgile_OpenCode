/**
 * MCH-11: the program that sees and uses the screen of a company's Windows or Mac for this runner, which does neither itself. On Windows it is made here, once, from
 * ./windows.cs and the text that the desktop app uses too, by the compiler that every Windows has; on macOS it is ./macos.ts. One line goes in for each request, and one
 * comes out, with the pixels behind it.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, win32 } from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { WIN32_HELPER_SOURCE } from '@nexgile/shared/computer-use/win32-helper'
import type { OwnSystem } from '@nexgile/shared/sandbox/own-system'
import type { SaidPart } from './parts.ts'

const ANSWERS_WITHIN_MS = 20_000

export interface Said {
  error?: string
  why?: string
  width?: number
  height?: number
  windows?: Array<Record<string, unknown>>
  pointer?: { x: number; y: number }
  text?: string
  /** Of a phone in Xcode's simulator: where its screen is on that of the Mac, and what is on it. */
  frame?: SaidPart['box']
  parts?: SaidPart[]
  /** The pixels that came behind the line; null when it had none. */
  bytes: Buffer | null
}

export interface Hands {
  ask(op: string, ...words: Array<string | number>): Promise<Said>
  /** It ended by itself. */
  readonly ended: Promise<string>
  readonly pid: number | undefined
  end(): void
}

/** The whole source of the program for Windows. */
export function windowsSource(): string {
  const more = ['System.Drawing', 'System.Drawing.Imaging', 'System.IO'].map((name) => `using ${name};\n`).join('')
  return `${WIN32_HELPER_SOURCE.replace('using System;\n', `using System;\n${more}`).replace('public static class', 'public static partial class')}\n${readFileSync(join(import.meta.dir, 'windows.cs'), 'utf8')}`
}

async function windowsProgram(folder: string, root = process.env.SystemRoot ?? 'C:\\Windows'): Promise<string[]> {
  const source = windowsSource()
  const program = join(folder, `nexgile-screen-${createHash('sha256').update(source).digest('hex').slice(0, 12)}.exe`)
  if (!existsSync(program)) {
    const compiler = ['Framework64', 'FrameworkArm64', 'Framework'].map((kind) => win32.join(root, 'Microsoft.NET', kind, 'v4.0.30319', 'csc.exe')).find((path) => existsSync(path))
    if (!compiler) throw new Error('this Windows has no .NET Framework 4')
    mkdirSync(folder, { recursive: true })
    const [text, beside] = [join(folder, 'screen.cs'), `${program}.new.exe`]
    writeFileSync(text, source)
    const parts = ['System.dll', 'System.Core.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll'].map((part) => `/reference:${part}`)
    await promisify(execFile)(compiler, ['/nologo', '/target:exe', '/platform:anycpu', '/optimize+', `/out:${beside}`, ...parts, text], { timeout: 120_000, windowsHide: true })
      .catch((error: { stdout?: string; message: string }) => { throw new Error(error.stdout?.split('\n').find((line) => line.includes('error'))?.trim().slice(0, 300) ?? error.message.slice(0, 300)) })
    rmSync(text, { force: true })
    renameSync(beside, program)
  }
  return [program]
}

/** `program`: another one than this system's, for the tests. */
export async function startHands(system: OwnSystem, folder: string, program?: readonly string[]): Promise<Hands> {
  const [file, ...args] = program ?? (system === 'windows' ? await windowsProgram(folder) : [process.execPath, '--no-env-file', join(import.meta.dir, 'macos.ts')])
  return new HandsOf(spawn(file!, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }))
}

class HandsOf implements Hands {
  readonly ended: Promise<string>
  private readonly asked = new Map<number, { resolve(said: Said): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>()
  private n = 0
  private parts: Buffer[] = []
  private length = 0
  /** A line that was read, and how many bytes come behind it. */
  private head: { id: number; said: Omit<Said, 'bytes'>; bytes: number } | null = null
  private complaint = ''

  constructor(private readonly child: ChildProcess) {
    child.stdout!.on('data', (part: Buffer) => this.read(part))
    child.stderr!.on('data', (part: Buffer) => { this.complaint = `${this.complaint}${part.toString()}`.slice(-500) })
    child.stdin!.on('error', () => {})
    this.ended = new Promise((resolve) => {
      const over = (how: string) => {
        for (const { reject, timer } of this.asked.values()) {
          clearTimeout(timer)
          reject(new Error('the program of the screen ended'))
        }
        this.asked.clear()
        resolve(how)
      }
      child.once('exit', (code, signal) => over(`exit ${code ?? signal} ${this.complaint.trim().split('\n').at(-1) ?? ''}`.trim()))
      child.once('error', (error) => over(error.message))
    })
  }

  get pid(): number | undefined {
    return this.child.pid
  }

  ask(op: string, ...words: Array<string | number>): Promise<Said> {
    const id = ++this.n
    return new Promise((resolve, reject) => {
      if (this.child.exitCode !== null || this.child.signalCode !== null) return reject(new Error('the program of the screen ended'))
      const timer = setTimeout(() => {
        this.asked.delete(id)
        reject(new Error('the program of the screen does not answer'))
        // its next answers would come behind this one's
        this.child.kill('SIGKILL')
      }, ANSWERS_WITHIN_MS)
      this.asked.set(id, { resolve, reject, timer })
      this.child.stdin!.write(`${[id, op, ...words].join('\t')}\n`)
    })
  }

  end(): void {
    this.child.stdin!.end()
    this.child.kill('SIGKILL')
  }

  private read(part: Buffer): void {
    this.parts.push(part)
    this.length += part.length
    for (;;) {
      if (!this.head) {
        // a line is short: it is there as a whole, or nearly
        const found = this.parts.at(-1)!.indexOf(10) >= 0 || this.parts.length > 1 ? this.all().indexOf(10) : -1
        if (found < 0) return
        const { id, bytes = 0, ...said } = JSON.parse(this.take(found + 1).toString('utf8')) as { id: number; bytes?: number }
        this.head = { id, said, bytes }
      }
      if (this.length < this.head.bytes) return
      const { id, said, bytes } = this.head
      this.head = null
      const pixels = bytes > 0 ? this.take(bytes) : null
      const waits = this.asked.get(id)
      this.asked.delete(id)
      if (waits) {
        clearTimeout(waits.timer)
        const { error } = said as Said
        if (error !== undefined) waits.reject(new Error(error.slice(0, 300)))
        else waits.resolve({ ...said, bytes: pixels })
      }
      if (this.length === 0) return
    }
  }

  private all(): Buffer {
    if (this.parts.length !== 1) this.parts = [Buffer.concat(this.parts)]
    return this.parts[0]!
  }

  private take(bytes: number): Buffer {
    const all = this.all()
    this.parts = all.length > bytes ? [all.subarray(bytes)] : []
    this.length -= bytes
    return all.subarray(0, bytes)
  }
}
