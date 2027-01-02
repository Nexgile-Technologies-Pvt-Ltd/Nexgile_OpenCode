/**
 * A company's network beside the browser: one system that only a relay reaches, in a process of its own, and the relay itself, which is the
 * real program (`apps/relay`). The system is a made-up one of the relay's database tests (`apps/platform-api/src/relay/__tests__/company-*.ts`),
 * with a certificate of the company's own, under an address that only this test knows.
 */
import { fork, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect } from '@playwright/test'
import { setFlag } from '../../support/admin.ts'
import { stack } from '../../support/stack.ts'
import { clientOf, type SpecsTeam } from './specs-fixtures.ts'

const RELAY = resolve(import.meta.dirname, '../../../../relay/src/main.ts')
const SYSTEMS = resolve(import.meta.dirname, '../../../../platform-api/src/relay/__tests__')
const BUN = process.env.NEXGILE_E2E_BUN ?? 'bun'

/** What each of them says when it runs. */
export interface Started {
  address: string
  certificate: string
}
interface PlantOptions<At extends Started> {
  /** The file of the system in `SYSTEMS`, or its whole path. */
  system: string
  /** What it is started with, after the tokens. */
  args?: readonly string[]
  /** What the relay signs in with, by the name of its file: in the relay's folder and nowhere else, and what the system is started with. */
  tokens: readonly string[]
  /** The part of the relay's file that names the system. */
  named(plant: { tag: string; at: At }): object
}

/** `Ask`: what the system can be asked. Its own types would bring platform-api into this app's type check. */
export class Plant<At extends Started, Ask extends { do: string }> {
  readonly tag = randomUUID().slice(0, 8)
  readonly folder = mkdtempSync(join(tmpdir(), 'nexgile-plant-e2e-'))
  readonly tokens: Readonly<Record<string, string>>
  at!: At
  /** All that the relay's program said. */
  said = ''
  private system: ChildProcess | null = null
  private readonly programs = new Set<ChildProcess>()
  private readonly waiting = new Map<number, (answer: unknown) => void>()
  private readonly options: PlantOptions<At>

  constructor(options: PlantOptions<At>) {
    this.options = options
    this.tokens = Object.fromEntries(options.tokens.map((name) => [name, `made-up-${name}-${randomUUID()}`]))
  }

  async open(): Promise<void> {
    const started = new Promise<unknown>((done) => this.waiting.set(0, done))
    const system = (this.system = fork(resolve(SYSTEMS, this.options.system), [...Object.values(this.tokens), ...(this.options.args ?? [])], { execPath: BUN, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'], cwd: this.folder }))
    system.on('message', ({ id, answer }: { id: number; answer: unknown }) => this.waiting.get(id)?.(answer))
    this.at = (await started) as At
    for (const [name, token] of Object.entries(this.tokens)) writeFileSync(join(this.folder, name), `${token}\n`)
    writeFileSync(join(this.folder, 'ca.pem'), this.at.certificate)
  }
  ask<T>(what: Ask): Promise<T> {
    const id = this.waiting.size
    return new Promise((done) => {
      this.waiting.set(id, done as (answer: unknown) => void)
      this.system!.send({ id, ask: what })
    })
  }

  /** The relay's file, with or without the system. */
  write(isNamed: boolean): void {
    writeFileSync(join(this.folder, 'relay.json'), JSON.stringify({ server: stack.api, hosts: [new URL(this.at.address).host], certificates: 'ca.pem', state: 'state', ...(isNamed ? this.options.named(this) : {}) }))
  }

  /** `nexgile-relay <command>` on the company's server. */
  run(...command: string[]): Promise<number | null> {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^https?_proxy$/i.test(name)))
    const program = spawn(BUN, [RELAY, ...command, '--config', join(this.folder, 'relay.json')], { cwd: this.folder, stdio: ['ignore', 'pipe', 'pipe'], env })
    this.programs.add(program)
    for (const out of [program.stdout, program.stderr]) out.on('data', (text: Buffer) => (this.said += text.toString()))
    return new Promise((done, fail) => {
      program.on('error', fail)
      program.on('exit', (code) => {
        this.programs.delete(program)
        done(code)
      })
    })
  }
  /** A connection of the kind `relay` with this name, and the program paired with it. */
  async pair(team: SpecsTeam, name: string): Promise<void> {
    const client = clientOf(team)
    const { connection } = await client.call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'relay', name } }, { idempotencyKey: randomUUID() })
    const { code } = await client.call('specs.knowledgeConnections.pairingCode', { params: { orgId: team.orgId, connectionId: connection.id } })
    expect(await this.run('pair', code), this.said).toBe(0)
  }
  /** The relay's program ends as it does when its service is stopped. */
  stopRelay(): void {
    for (const program of this.programs) program.kill('SIGTERM')
  }
  close(): void {
    for (const program of this.programs) program.kill('SIGKILL')
    if (this.system) this.end(this.system)
    rmSync(this.folder, { recursive: true, force: true })
  }
  protected end(system: ChildProcess): void {
    system.kill('SIGKILL')
  }
}

/** The switches for relays, for one organisation. */
export async function turnRelaysOn(team: SpecsTeam): Promise<void> {
  const keys = ['specs.knowledge_connected_sources', 'specs.knowledge_relay'] as const
  for (const key of keys) await setFlag(key, '--allow-org', team.orgSlug)
  await expect
    .poll(async () => {
      const { flags } = await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })
      return keys.every((key) => flags[key])
    }, { timeout: 30_000 })
    .toBe(true)
}
