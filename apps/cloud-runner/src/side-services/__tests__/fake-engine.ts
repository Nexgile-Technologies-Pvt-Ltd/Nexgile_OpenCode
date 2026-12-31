/** A server of a database that is a folder: `databases/<name>` holds the lines that were written into it. Enough for what `one-service.ts` and `service.ts` decide. */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Engine, EngineOptions } from '../engine.ts'

export class FakeEngine implements Engine {
  isRunning = false
  starts = 0
  /** The next call of this name throws it. */
  readonly breaks = new Map<string, string>()

  constructor(readonly o: EngineOptions, private readonly did: string[]) {}

  private file(database: string): string {
    return join(this.o.data, 'databases', database)
  }

  private step(name: string, more = ''): void {
    this.did.push(more ? `${name} ${more}` : name)
    const why = this.breaks.get(name)
    this.breaks.delete(name)
    if (why !== undefined) throw new Error(why)
  }

  async create(): Promise<void> {
    this.step('create', this.o.version)
    mkdirSync(join(this.o.data, 'databases'), { recursive: true })
    writeFileSync(join(this.o.data, 'password'), this.o.password)
    writeFileSync(this.file('app'), '')
    this.isRunning = true
  }

  async start(): Promise<void> {
    if (this.isRunning) return
    this.step('start')
    if (readFileSync(join(this.o.data, 'password'), 'utf8') !== this.o.password) throw new Error('password authentication failed')
    this.starts++
    this.isRunning = true
    this.o.say('listening')
  }

  async stop(): Promise<void> {
    if (this.isRunning) this.did.push('stop')
    this.isRunning = false
  }

  async kill(): Promise<void> {
    this.isRunning = false
  }

  async setPasswords(): Promise<void> {
    this.step('setPasswords')
    writeFileSync(join(this.o.data, 'password'), this.o.password)
  }

  socketOf(): string {
    return join(this.o.run, 'socket')
  }

  async has(database: string): Promise<boolean> {
    return existsSync(this.file(database))
  }

  async copyMain(database: string): Promise<void> {
    this.step('copyMain', database)
    cpSync(this.file('app'), this.file(database))
  }

  async drop(database: string): Promise<void> {
    this.step('drop', database)
    rmSync(this.file(database), { force: true })
  }

  async emptyMain(): Promise<void> {
    this.step('emptyMain')
    writeFileSync(this.file('app'), '')
  }

  async isEmpty(): Promise<boolean> {
    return this.read('app') === ''
  }

  async fill(file: string): Promise<void> {
    this.step('fill', file)
    for (const [i, line] of readFileSync(file, 'utf8').split('\n').filter(Boolean).entries()) {
      if (line.startsWith('WRONG')) throw new Error(`line ${i + 1}: ${line}`)
      this.write('app', line)
    }
  }

  async takeFrom(old: Engine): Promise<void> {
    await old.start()
    await this.create()
    cpSync(join((old as FakeEngine).o.data, 'databases'), join(this.o.data, 'databases'), { recursive: true })
    this.step('takeFrom', (old as FakeEngine).o.version)
  }

  write(database: string, line: string): void {
    writeFileSync(this.file(database), `${this.read(database)}${line}\n`)
  }

  read(database: string): string {
    return readFileSync(this.file(database), 'utf8')
  }

  crash(why: string): void {
    this.isRunning = false
    this.o.crashed(why)
  }
}
