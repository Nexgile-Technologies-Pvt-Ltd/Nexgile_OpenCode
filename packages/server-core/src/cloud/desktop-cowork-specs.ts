/**
 * CWK-1 on a computer: the specs of the repository that a chat's folder is a clone of, for the person who is signed in to
 * Nexgile Cloud here (`cloud-account.ts`). The cloud workspace's half is the runner's `specs-connection.ts`.
 *
 * - **Which projects:** the platform says once, for all of the person's projects, which repositories each is connected to
 *   (`list_projects` with `repositories`), and the folder's `origin` is compared with them here, by owner and name as
 *   `local-targets.ts` does. So the platform is not told which folders are open. The list is used for half a
 *   minute, and for five seconds by a folder that is in none of it.
 * - **One press:** a workspace of this computer has them once its person said so (`setOn`). Until then the answer is `offer`,
 *   which the chat shows over the message box and the agent does not hear of. A workspace whose Nexgile Specs source was set
 *   up in Settings said so there.
 * - **A folder that is not trusted has none**, and is not asked for its `origin`: what a stranger's repository says about
 *   itself gives it nothing.
 * - **The access** is the account's own for `/mcp` (an hour at most, renewed while the person is signed in), in this
 *   process's memory. No program that the agent runs is given it.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { saveFileSync } from '@nexgile/shared/utils/files'
import { dirname } from 'node:path'
import { z } from 'zod'
import { parseAnswer } from '@nexgile/platform-client/newer-answers'
import { cloudMcpUrl } from '@nexgile/shared/cloud/config'
import { isFolderTrusted } from '@nexgile/shared/config'
import { CraftMcpClient } from '@nexgile/shared/mcp'
import { NO_COWORK_SPECS, type CoworkSpecs, type CoworkSpecsHost, type CoworkSpecsPlace, type CoworkSpecsProject } from '@nexgile/shared/specs/cowork-specs'
import { originUrlOf, remoteNamesRepository, repositoryOfRemote } from '../work-items/local-targets'
import { signedSpecsFetch } from '../sessions/session-manager/cowork-specs'
import { CloudNotSignedInError } from './cloud-account'

/** The list of projects is used this long, and after an answer that did not come nobody waits for another one this long. */
export const PROJECTS_KEPT_MS = 30_000
/** A list without a project for the folder is asked for again after this long: one may have been connected in this moment. */
export const NONE_KEPT_MS = 5_000
const ANSWER_MS = 8_000

const UNREACHABLE: CoworkSpecs = { ...NO_COWORK_SPECS, state: 'unreachable' }

type Listed = Pick<CoworkSpecsProject, 'id' | 'key' | 'name' | 'path' | 'repositories'> & { offered: boolean }

export interface DesktopCoworkSpecsDeps {
  /** The Cloud address that this computer is signed in to and may use; null when there is none. */
  address(): string | null
  account: { getMcpToken(address: string): Promise<string>; mcpTokenRefused(token: string): void }
  /** The workspace's own Nexgile Specs source (Settings, Nexgile Cloud) of this address, when it is on. */
  source: { isOn(workspaceId: string, address: string): boolean; switchOff(workspaceId: string): void }
  /** Where each workspace's yes or no is kept. */
  file: string
  log: { warn(message: string): void }
  originOf?: (folder: string) => Promise<string | null>
  isTrusted?: (folder: string) => boolean
  now?: () => number
  send?: Parameters<typeof signedSpecsFetch>[2]
}

const Switches = z.record(z.string(), z.boolean())

export class DesktopCoworkSpecs implements CoworkSpecsHost {
  /** Whoever uses this computer: every turn is theirs. */
  readonly self = 'this-computer'
  private readonly listeners = new Set<() => void>()
  private switches: Record<string, boolean>
  private list: { address: string; at: number; projects: Promise<Listed[] | null> } | null = null
  private last = ''

  constructor(private readonly deps: DesktopCoworkSpecsDeps) {
    this.switches = this.readSwitches()
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private readSwitches(): Record<string, boolean> {
    if (!existsSync(this.deps.file)) return {}
    try {
      return Switches.parse(JSON.parse(readFileSync(this.deps.file, 'utf8')))
    } catch {
      this.deps.log.warn('[cowork-specs] cowork-specs.json could not be read: every workspace is asked again')
      return {}
    }
  }

  /** The account signed in or out, or the Cloud address changed. */
  accountChanged(): void {
    this.list = null
    this.tell()
  }

  private tell(): void {
    for (const listener of this.listeners) listener()
  }

  onChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  isOffered(): boolean {
    return this.deps.address() !== null && Object.values(this.switches).includes(true)
  }

  setOn(workspaceId: string, on: boolean): void {
    if (!on) {
      const address = this.deps.address()
      if (address && this.deps.source.isOn(workspaceId, address)) this.deps.source.switchOff(workspaceId)
    }
    if (this.switches[workspaceId] === on) return
    const next = { ...this.switches, [workspaceId]: on }
    mkdirSync(dirname(this.deps.file), { recursive: true })
    saveFileSync(this.deps.file, `${JSON.stringify(next, null, 2)}\n`, 0o600)
    this.switches = next
    this.tell()
  }

  async specsOf(_personId: string, place: CoworkSpecsPlace): Promise<CoworkSpecs> {
    const address = this.deps.address()
    if (!address || !place.folder || !(this.deps.isTrusted ?? isFolderTrusted)(place.folder)) return NO_COWORK_SPECS
    const origin = await (this.deps.originOf ?? originUrlOf)(place.folder)
    const repository = origin ? repositoryOfRemote(origin) : null
    if (!origin || !repository) return NO_COWORK_SPECS
    const choice = this.deps.source.isOn(place.workspaceId, address) || this.switches[place.workspaceId]
    const ofFolder = async (keptMs: number) => (await this.projects(address, keptMs))?.filter(project => project.repositories.some(name => remoteNamesRepository(origin, name)))
    let here = await ofFolder(PROJECTS_KEPT_MS)
    if (here?.length === 0) here = await ofFolder(NONE_KEPT_MS)
    // Somebody who never said yes misses nothing when the platform is away
    if (!here) return choice === true ? UNREACHABLE : NO_COWORK_SPECS
    const offered = here.filter(project => project.offered)
    if (offered.length === 0) return here.length > 0 ? { ...NO_COWORK_SPECS, state: 'off', offBy: 'organisation' } : NO_COWORK_SPECS
    if (choice === false) return { ...NO_COWORK_SPECS, state: 'off', offBy: 'workspace' }
    const projects = offered.map(({ offered: _, ...project }) => ({ ...project, repositories: [repository] }))
    return { state: choice === true ? 'on' : 'offer', offBy: null, projects }
  }

  async accessOf(_personId: string): Promise<{ url: string; token: string }> {
    const address = this.deps.address()
    if (!address) throw new Error('This computer is not signed in to Nexgile Cloud, so nothing is read from Nexgile Specs. Go on without it.')
    try {
      return { url: cloudMcpUrl(address), token: await this.deps.account.getMcpToken(address) }
    } catch (error) {
      if (error instanceof CloudNotSignedInError) throw new Error('The sign-in to Nexgile Cloud on this computer has ended. Go on without Nexgile Specs, and tell the person to sign in again in Settings.')
      throw new Error('Nexgile Specs does not answer just now. Try again in a minute, or go on without it.')
    }
  }

  refused(_personId: string, token: string): void {
    this.list = null
    this.deps.account.mcpTokenRefused(token)
  }

  /** The person's projects with their repositories; null while the platform does not answer. */
  private projects(address: string, keptMs: number): Promise<Listed[] | null> {
    const have = this.list
    if (have && have.address === address && this.now() - have.at < keptMs) return have.projects
    const projects = this.read().catch((error) => {
      this.deps.log.warn(`[cowork-specs] the projects of this computer's account were not read: ${error instanceof Error ? error.name : 'error'}`)
      return null
    })
    this.list = { address, at: this.now(), projects }
    void projects.then((now) => {
      const said = JSON.stringify(now)
      if (this.last !== '' && now && said !== this.last) this.tell()
      if (now) this.last = said
    })
    return projects
  }

  private async read(): Promise<Listed[]> {
    const { url } = await this.accessOf(this.self)
    const client = new CraftMcpClient(
      { transport: 'http', url, fetch: signedSpecsFetch(this, () => ({ kind: 'person', id: this.self }), this.deps.send) as typeof fetch },
      { logSource: 'cowork-specs', serverName: 'Nexgile Specs' },
    )
    try {
      const answer = await client.callTool('list_projects', { repositories: true }, { timeoutMs: ANSWER_MS }) as { structuredContent?: unknown; isError?: boolean }
      const { SPECS_MCP_TOOLS } = await import('@nexgile/platform-client/mcp-tools')
      const parsed = answer.isError ? null : parseAnswer(SPECS_MCP_TOOLS.list_projects.output, answer.structuredContent)
      if (!parsed?.success) throw new Error('list_projects was not answered')
      return parsed.data.projects.map(project => ({
        id: project.id, key: project.key, name: project.name,
        path: `/o/${encodeURIComponent(project.organisation)}/specs/${encodeURIComponent(project.key)}`,
        repositories: project.repositories ?? [], offered: project.inCowork !== false,
      }))
    } finally {
      await client.close().catch(() => {})
    }
  }
}
