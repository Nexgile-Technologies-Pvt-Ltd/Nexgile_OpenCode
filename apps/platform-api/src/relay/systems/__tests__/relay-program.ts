/** The relay as a company runs it (MCH-12): its own program with its file, in a process of its own, for the tests that want the real one. */
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { until } from './systems-world.ts'

const RELAY = resolve(import.meta.dirname, '../../../../../relay/src/main.ts')

export class RelayProgram {
  readonly folder = mkdtempSync(join(tmpdir(), 'nx-relay-program-'))
  /** All that it said since the beginning. */
  said = ''
  process: ChildProcess | null = null

  /** The relay's file. It is read when the program starts. */
  write(file: { server: string; hosts: string[]; systems: object[] }): void {
    writeFileSync(join(this.folder, 'relay.json'), JSON.stringify({ certificates: 'ca.pem', state: 'state', ...file }))
  }
  private command(...words: string[]): ChildProcess {
    const one = spawn(process.execPath, [RELAY, ...words, '--config', join(this.folder, 'relay.json')], { cwd: this.folder, stdio: ['ignore', 'pipe', 'pipe'] })
    for (const out of [one.stdout!, one.stderr!]) out.on('data', (text: Buffer) => (this.said += text.toString()))
    return one
  }
  async pair(code: string): Promise<void> {
    const pairing = this.command('pair', code)
    await ended(pairing)
    if (pairing.exitCode !== 0) throw new Error(this.said)
  }
  async start(): Promise<void> {
    const from = this.said.length
    this.process = this.command('run')
    await until(() => this.said.slice(from).includes('"relay.started"'), 20_000)
  }
  async stop(signal: 'SIGTERM' | 'SIGKILL'): Promise<void> {
    this.process!.kill(signal)
    await ended(this.process!)
  }
  async close(): Promise<void> {
    if (this.process) await this.stop('SIGKILL')
    rmSync(this.folder, { recursive: true, force: true })
  }
}
export const ended = (one: ChildProcess): Promise<void> => ((one.exitCode ?? one.signalCode) !== null ? Promise.resolve() : new Promise((done) => one.once('exit', () => done())))
