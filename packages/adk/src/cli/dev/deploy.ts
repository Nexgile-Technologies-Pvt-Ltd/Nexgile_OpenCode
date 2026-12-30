/**
 * Brings the package of a folder into the Runtime, as a build server does: checked, signed, installed, activated. Each state of the files
 * is a version of its own, `1.0.0-dev.<number>`, because a release never changes. Open runs stay with theirs.
 */
import { createHash } from 'node:crypto'
import { stringify } from 'yaml'
import { APPS } from '@nexgile/agent-connectors/all'
import { exampleSettings } from '@nexgile/agent-connectors/settings'
import { digestPackage, keySigner, signRelease } from '@nexgile/agent-spec/release'
import { bytesOfDraft } from '@nexgile/agent-spec/files'
import type { AgentPackage, Connection } from '@nexgile/agent-spec/schema'
import { CommandError } from '../exit.ts'
import { MEMORY, type Finding, type Hidden } from '../findings.ts'
import { checkFolder, openPackage } from '../folder.ts'
import type { Surroundings } from '../command.ts'
import { listed, type Release } from '../releases.ts'
import { furnishBases } from './bases.ts'
import type { Person } from './people.ts'
import type { Place } from './place.ts'

const MANIFEST = 'agent-package.yaml'
/** What stands in the settings about a business system. docs/agents/runtime.md has all of it. */
const EXAMPLES: Record<string, string> = {
  a2a: '{ kind: a2a, settings: { url: "https://agents.example.com/.well-known/agent-card.json", sign_in: bearer }, secret: { env: OTHER_AGENT_KEY } }',
  http: '{ kind: http, settings: { url: "http://127.0.0.1:8080", sign_in: none } }',
  mcp: '{ kind: mcp, settings: { url: "http://127.0.0.1:8080/mcp", sign_in: none } }',
  sql: '{ kind: sql, settings: { system: postgresql, host: 127.0.0.1, database: orders, user: reader, tls: "off" }, secret: { env: ORDERS_PASSWORD } }',
}

/** Some kinds of connections are switched on by themselves. */
const SWITCH_OF: Partial<Record<Connection['kind'], string>> = { a2a: 'a2a', app: 'connections' }

/** A connection in its right form, in one line of YAML. */
export function exampleFor({ kind, app }: Partial<Connection> = {}): string {
  if (kind !== 'app' || app === undefined || !Object.hasOwn(APPS, app)) return EXAMPLES[kind ?? 'http'] ?? EXAMPLES.http!
  return stringify({ kind, settings: exampleSettings(APPS[app]!), secret: { env: `${app.toUpperCase().replaceAll('-', '_')}_KEY` } }, { collectionStyle: 'flow', lineWidth: 0 }).trim()
}

export interface Source {
  files: Map<string, Uint8Array>
  /** Null: an error stands in the way. */
  package: AgentPackage | null
  findings: Finding[]
  hidden: Hidden
  /** Of the release that it makes. Empty with an error. */
  digest: string
  /** The same for the same bytes, also with errors. */
  state: string
}

export async function readSource(folder: string, around: Surroundings): Promise<Source> {
  const read = await openPackage(folder, around)
  const { files } = read
  const { package: found, findings, hidden } = checkFolder(read)
  const digest = found ? await digestPackage(files) : null
  const state = createHash('sha256')
  for (const [path, bytes] of files) state.update(`${path}\0${bytes.length}\0`).update(bytes)
  for (const unread of read.findings) state.update(JSON.stringify(unread))
  return { files, package: digest?.ok ? found : null, findings, hidden, digest: digest?.ok ? digest.digest : '', state: state.digest('hex') }
}

export interface Deployed {
  release: string
  version: string
  /** What was done beside it, for people. */
  notes: string[]
}

/** What stands in the way beside the findings, one line each. */
export class NotDeployed extends Error {
  constructor(readonly lines: string[]) {
    super(lines.join('\n'))
  }
}

interface Missing {
  missingConnections: string[]
  missingModels: string[]
  missingFeatures?: string[]
}

export class Deployer {
  private readonly rolesGiven = new Set<string>()

  constructor(
    private readonly place: Place,
    /** The developer, and everybody who may decide something here. */
    private readonly people: readonly [Person, ...Person[]],
    /** The name of the file in which connections stand. */
    private readonly settingsFile: string,
    private readonly isReplay = false,
    private readonly now = () => new Date(),
  ) {}

  private get developer(): Person {
    return this.people[0]
  }

  /** The release that is active already, if it is this state of the files. */
  async isActive({ digest }: Source): Promise<boolean> {
    const { active } = this.place.state
    if (active?.digest !== digest) return false
    const release = await this.developer.call<Release>('/api/v1/areas/:area/releases/:release', { params: { release: active.release } }).catch((err: unknown) => {
      if (err instanceof CommandError && err.code === 'not_found') return null
      throw err
    })
    return release?.isActive === true
  }

  async deploy(source: Source, reason: string): Promise<Deployed> {
    const pkg = source.package!
    const version = `${pkg.manifest.version}${pkg.manifest.version.includes('-') ? '.' : '-'}dev.${this.now().getTime()}`
    const files = new Map(source.files)
    files.set(MANIFEST, bytesOfDraft(MANIFEST, { ...pkg.manifest, version }, files.get(MANIFEST)))
    const key = await keySigner(this.place.keys.signing.private_key)
    if (!key.ok) throw new NotDeployed([`The key of this folder cannot be used: ${key.message} "nexgile-agents dev --forget" deletes it.`])
    const signed = await signRelease({ files, released_by: `person:${this.developer.email}`, signers: [key.signer], time: this.now(), memory: MEMORY })
    // the check above finds everything that this refuses, but for a version that is too long now
    if (!signed.ok) throw new NotDeployed(signed.problems.map(({ file, message }) => `${file}: ${message}`))

    const { release, missingConnections, missingModels, missingFeatures = [] } = await this.asked(() => this.developer.call<{ release: Release } & Missing>('/api/v1/areas/:area/releases', { method: 'POST', body: signed.archive }))
    const switches = [...new Set(missingConnections.flatMap((name) => SWITCH_OF[pkg.connections?.connections[name]?.kind ?? 'http'] ?? []))].sort()
    if (missingConnections.length > 0 || missingModels.length > 0 || missingFeatures.length > 0) {
      await this.remove(release.id)
      // a recording has no place in which somebody could write that
      if (this.isReplay && missingModels.length === 0) throw new NotDeployed([
        ...(missingConnections.length === 0 ? [] : [`The package uses ${listed(missingConnections, 'connection')}, and a replay cannot stand in for ${missingConnections.length === 1 ? 'it' : 'them'}: there each person agrees with an account of their own.`]),
        ...(missingFeatures.length === 0 ? [] : [`The package uses ${listed(missingFeatures, 'part')} of the Runtime, and ${missingFeatures.length === 1 ? 'that was' : 'those were'} off when the runs were recorded. Record them again with what the package needs now.`]),
      ])
      throw new NotDeployed([
        ...(missingModels.length === 0 ? [] : [`There is no model for ${listed(missingModels, 'role')}. Set ANTHROPIC_API_KEY or OPENAI_API_KEY and start again, or name one with --model and --model-service.`]),
        ...(missingConnections.length === 0 ? [] : [
          `The package uses ${listed(missingConnections, 'connection')}. Say in ${this.settingsFile} where to find ${missingConnections.length === 1 ? 'it' : 'them'}, for example:`,
          'connections:',
          ...missingConnections.map((name) => `  ${name}: ${exampleFor(pkg.connections?.connections[name])}`),
          ...(missingFeatures.length === 0 && switches.length > 0 ? [`features: [${switches.join(', ')}]`] : []),
        ]),
        ...(missingFeatures.length === 0 ? [] : [`The package uses ${listed(missingFeatures, 'part')} of the Runtime, and ${missingFeatures.length === 1 ? 'that is' : 'those are'} switched off here. Write in ${this.settingsFile}:`, `features: [${missingFeatures.join(', ')}]`]),
      ])
    }
    await this.letIn(pkg)
    const notes = await this.asked(() => furnishBases(this.place, this.developer, pkg, this.isReplay))
    const { before } = await this.asked(() => this.developer.call<{ before: Release | null }>('/api/v1/areas/:area/releases/:release/activate', { method: 'POST', params: { release: release.id }, body: { reason } }))
    this.place.keep({ ...this.place.state, active: { digest: source.digest, release: release.id, version } })
    // one that no run has used is in nobody's way later
    if (before && before.id !== release.id) await this.remove(before.id)
    return { release: release.id, version, notes }
  }

  /** The Runtime names every place that it does not take. */
  private async asked<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call()
    } catch (err) {
      if (!(err instanceof CommandError) || err.exit !== 1) throw err
      const fields = (err.more.fields as Array<{ field: string; message: string }> | undefined) ?? []
      throw new NotDeployed([err.message, ...fields.map(({ field, message }) => `${field} ${message}`)])
    }
  }

  /** The Runtime keeps one that a run has used, and says so. */
  private async remove(release: string): Promise<void> {
    await this.developer.call('/api/v1/areas/:area/releases/:release/delete', { method: 'POST', params: { release }, body: { reason: 'A newer state of the folder is there' } }).catch((err: unknown) => {
      if (!(err instanceof CommandError) || err.exit !== 1) throw err
    })
  }

  /** Everybody here gets the roles that the package names, for its approvals and questions. */
  private async letIn(pkg: AgentPackage): Promise<void> {
    for (const role of rolesIn(pkg)) {
      if (this.rolesGiven.has(role)) continue
      for (const { id } of this.people) await this.developer.call('/api/v1/areas/:area/people/:person/roles/:role', { method: 'PUT', params: { person: id, role } })
      this.rolesGiven.add(role)
    }
  }
}

/** Every `role:finance-lead` in it, without `role:`. */
export function rolesIn(pkg: AgentPackage): string[] {
  const found = new Set<string>()
  const look = (value: unknown): void => {
    if (typeof value === 'string') {
      const role = /^role:([a-z0-9][a-z0-9-]{0,63})$/.exec(value)?.[1]
      if (role !== undefined) found.add(role)
    } else if (typeof value === 'object' && value !== null) for (const item of Object.values(value)) look(item)
  }
  look(pkg)
  return [...found].sort()
}
