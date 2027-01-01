/**
 * CTL-14 (#2394): which plugins the organisations of whoever uses this computer allow, held here (docs/cloud/plugin-rules.md).
 *
 *   the folders in which a workspace works → asked at the platform, by checksums of their addresses → what holds in the workspace → `plugins/rules`
 *
 * - The rules of an organisation hold in a workspace of this app as soon as the folder of the workspace, or the one of a chat in it, is a checkout of a
 *   repository that the organisation connected. In all others nothing holds. Where two organisations say something, the stricter one counts for each plugin.
 * - The platform gets to know no folder and no address: it gets checksums, and answers which of them are repositories of its own.
 * - What was heard is kept on the disk, so that it holds from the start and without a network, and also after a sign-out. It goes when the platform says
 *   that the switch is off, or that the person does not belong to the organisation any more.
 * - The files of the plugins are fetched and looked after by `plugins/copies`, one folder for each organisation.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statfsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
// The whole client, with the shapes of all its answers, comes only when the cloud is asked
import type { PlatformClient, Routes } from '@nexgile/platform-client'
import { PlatformApiError } from '@nexgile/platform-client/errors'
import { PluginRulesToHold } from '@nexgile/platform-client/schemas/org-plugins'
import { repositoryKey } from '@nexgile/shared/chat-moves/addresses'
import { alignListedPlugins, getPluginRecord, hasPluginRules, joinPluginRules, listOwnPluginFolders, type PluginRules, type PluginRuleSource } from '@nexgile/shared/plugins'
import { PluginCopies, type PluginToHold, removeCopies } from '@nexgile/shared/plugins/copies'
import { z } from 'zod'
import { FoldersInGit } from '../all-work/repository'
import type { NexgileCloudAccount } from './cloud-account'
import { readCapped } from './cloud-library-skills'

/** The account as this module reads it. */
export type OrgPluginsAccount = Pick<NexgileCloudAccount, 'status' | 'getProfile' | 'getApiToken'>

/** A workspace of this computer and the folders in which it works. */
export interface SpaceHere {
  root: string
  folders: readonly string[]
}

export interface DesktopOrgPluginsOptions {
  account: OrgPluginsAccount
  /** `<config>/org-plugins`, which no agent writes to. */
  dir: string
  spaces(): readonly SpaceHere[]
  /** Other plugins are used in these workspaces now. */
  changed(roots: readonly string[]): void | Promise<void>
  log: { info(message: string): void; warn(message: string): void }
  fetch?: typeof fetch
  now?(): number
  /** For tests: one second of waiting. */
  secondMs?: number
  /** For tests: the disk, in bytes. */
  disk?(): { free: number; all: number }
}

const FILE = 'heard.json'
const ASK_SECONDS = 60
/** So long the folders of the workspaces are what they were. */
const FOLDERS_SECONDS = 5
/** So many folders are asked about at once. */
const FOLDERS_MOST = 500
const FETCH_SECONDS = 120
/** So much of the disk stays free for everybody else: a share of it, or this much where that is less. */
const FREE_SHARE = 0.05
const FREE_BYTES = 2 ** 30

const ORG = /^[0-9a-f-]{36}$/i

const Sum = z.string().regex(/^[0-9a-f]{64}$/)
const HeardOfOrg = z.object({ stamp: z.string(), rules: PluginRulesToHold.nullable(), here: z.array(Sum) })
type HeardOfOrg = z.infer<typeof HeardOfOrg>
const Heard = z.object({ address: z.string(), orgs: z.record(z.string(), HeardOfOrg) })
type Heard = z.infer<typeof Heard>

const sumOf = (key: string): string => createHash('sha256').update(key).digest('hex')
const wordsOf = (error: unknown): string => (error instanceof PlatformApiError ? `${error.status} ${error.code}` : error instanceof Error ? error.message : String(error))

export class DesktopOrgPlugins {
  readonly source: PluginRuleSource = {
    rules: (workspaceRoot) => (workspaceRoot === undefined ? null : this.rulesOf(workspaceRoot)),
    copyOf: (plugin) => this.copiesWith(plugin.id)?.copyOf(plugin as PluginToHold) ?? this.want(plugin as PluginToHold),
    changed: (plugin) => this.copiesWith(plugin.id)?.changed(plugin as PluginToHold),
    ready: async (plugin) => (await this.copiesWith(plugin.id)?.ready(plugin as PluginToHold)) ?? false,
  }
  private heard: Heard | null
  private readonly folders: FoldersInGit
  private readonly copies = new Map<string, PluginCopies>()
  /** The repositories of each workspace, by their checksums. */
  private spaces: { at: number; sums: Map<string, readonly string[]> } = { at: -Infinity, sums: new Map() }
  /** What was asked about the last time. */
  private asked = new Set<string>()
  private joined = new Map<string, PluginRules | null>()
  /** What held in each workspace when it was last told. */
  private told = new Map<string, string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private isAskedAgain = false
  private isStopped = false

  constructor(private readonly o: DesktopOrgPluginsOptions) {
    this.folders = new FoldersInGit(o.now)
    this.heard = this.read()
  }

  /** From now on it asks every minute. */
  start(): Promise<void> {
    return this.ask()
  }

  stop(): void {
    this.isStopped = true
    if (this.timer) clearTimeout(this.timer)
    for (const one of this.copies.values()) one.stop()
  }

  /** Somebody signed in or out, or the address of the cloud is another. */
  accountChanged(): void {
    void this.ask()
  }

  /** Asks every organisation what holds now. Ends when what is used is here. */
  ask(): Promise<void> {
    if (this.isStopped) return Promise.resolve()
    if (this.running) {
      this.isAskedAgain = true
      return this.running
    }
    if (this.timer) clearTimeout(this.timer)
    this.running = this.askAll()
      .catch((error: unknown) => this.o.log.warn(`[org-plugins] ${wordsOf(error)}`))
      .finally(() => {
        this.running = null
        const isSoon = this.isAskedAgain
        this.isAskedAgain = false
        if (!this.isStopped) this.later(isSoon ? 0.1 : ASK_SECONDS)
      })
    return this.running
  }

  private later(seconds: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.ask(), seconds * (this.o.secondMs ?? 1_000))
    this.timer.unref?.()
  }

  private now(): number {
    return this.o.now?.() ?? Date.now()
  }

  // ── what holds ───────────────────────────────────────────────────────────────

  private sumsOf(workspaceRoot: string): readonly string[] {
    if (this.now() - this.spaces.at >= FOLDERS_SECONDS * 1_000) this.lookAtFolders()
    return this.spaces.sums.get(workspaceRoot) ?? []
  }

  private lookAtFolders(): void {
    const ofFolder = new Map<string, string[]>()
    const sums = new Map<string, readonly string[]>()
    for (const { root, folders } of this.o.spaces()) {
      const own = new Set<string>()
      for (const folder of folders) {
        let found = ofFolder.get(folder)
        if (!found) ofFolder.set(folder, found = this.folders.of(folder).addresses.flatMap((address) => repositoryKey(address) ?? []).map(sumOf))
        for (const sum of found) own.add(sum)
      }
      sums.set(root, [...own].sort())
    }
    this.spaces = { at: this.now(), sums }
    // A folder nobody asked about yet, such as the one of a new chat, or a workspace in which other rules hold since then: that is seen to now and not in a minute
    if (!this.timer || this.running) return
    const isNew = this.isSignedIn() && [...sums.values()].some((own) => own.some((sum) => !this.asked.has(sum)))
    if (isNew || [...sums].some(([root, own]) => this.stateOf(own) !== (this.told.get(root) ?? ''))) this.later(0.1)
  }

  private rulesOf(workspaceRoot: string): PluginRules | null {
    if (!this.heard) return null
    const sums = this.sumsOf(workspaceRoot)
    if (sums.length === 0) return null
    const holding = this.holding(sums)
    if (holding.length === 0) return null
    const key = holding.map(([id]) => id).join(' ')
    if (!this.joined.has(key)) this.joined.set(key, joinPluginRules(holding.map(([, { rules }]) => toRules(rules!))))
    return this.joined.get(key)!
  }

  private holding(sums: readonly string[]): Array<[id: string, HeardOfOrg]> {
    return Object.entries(this.heard?.orgs ?? {}).filter(([, { rules, here }]) => rules !== null && here.some((sum) => sums.includes(sum)))
  }

  /** Another one when something else holds. */
  private stateOf(sums: readonly string[]): string {
    return this.holding(sums).map(([id, { stamp }]) => `${id} ${stamp}`).join(' ')
  }

  // ── the platform ─────────────────────────────────────────────────────────────

  private isSignedIn(): boolean {
    const { address, signedIn } = this.o.account.status()
    return Boolean(address) && signedIn
  }

  private async askAll(): Promise<void> {
    const { address, signedIn } = this.o.account.status()
    if (address && signedIn) await this.askPlatform(address)
    await this.follow()
  }

  private async askPlatform(address: string): Promise<void> {
    const profile = await this.o.account.getProfile(address).catch(() => null)
    if (!profile || this.isStopped) return
    this.lookAtFolders()
    const all = new Set([...this.spaces.sums.values()].flat())
    const sums = [...all].slice(0, FOLDERS_MOST)
    // Also when it does not answer: then the next try is in a minute
    this.asked = all
    const before = this.heard?.address === address ? this.heard.orgs : {}
    const orgs: Record<string, HeardOfOrg> = {}
    const client = await this.client(address)
    await Promise.all(profile.organisations.filter(({ id }) => ORG.test(id)).map(async ({ id }) => {
      const known = before[id]
      try {
        // Without a repository there is nothing that could be one of theirs
        const answer = sums.length === 0 ? null : await client.call('orgPlugins.mine', { params: { orgId: id }, body: { repositories: sums, known: known?.stamp ?? null } })
        if (answer === null) orgs[id] = { stamp: known?.stamp ?? '', rules: known?.rules ?? null, here: [] }
        else if (answer.rules !== undefined || known) orgs[id] = { stamp: answer.stamp, rules: answer.rules === undefined ? known!.rules : answer.rules, here: answer.here }
      } catch (error) {
        // The switch is off there, or the person is no member any more. Everything else, such as a platform that is away, changes nothing
        if (error instanceof PlatformApiError && (error.code === 'feature_disabled' || error.status === 404)) return
        this.o.log.warn(`[org-plugins] ${id}: ${wordsOf(error)}`)
        if (known) orgs[id] = known
      }
    }))
    const after = this.o.account.status()
    // Somebody signed out or in while this was asked
    if (this.isStopped || after.address !== address || !after.signedIn) return
    const next: Heard = { address, orgs }
    if (JSON.stringify(next) === JSON.stringify(this.heard)) return
    this.heard = next
    this.joined.clear()
    this.write(next)
  }

  /** The copies that are needed, and the workspaces in which something is different now. */
  private async follow(): Promise<void> {
    this.lookAtFolders()
    const roots = [...this.spaces.sums.keys()]
    const needed = new Map<string, Map<string, PluginToHold>>()
    for (const root of roots) {
      const own = new Set(listOwnPluginFolders(root).map(({ name }) => name))
      for (const [id, { rules }] of this.holding(this.spaces.sums.get(root)!)) {
        const plugins = needed.get(id) ?? needed.set(id, new Map()).get(id)!
        for (const plugin of rules!.allowed === 'none' ? [] : rules!.plugins) {
          if (plugin.standing === 'everybody' || own.has(plugin.name) || getPluginRecord(root, plugin.name)?.source.type === 'organization') plugins.set(plugin.id, plugin)
        }
      }
    }
    await this.announce()
    const orgs = this.heard?.orgs ?? {}
    for (const entry of existsSync(this.o.dir) ? readdirSync(this.o.dir) : []) {
      if (!ORG.test(entry) || orgs[entry]) continue
      this.copies.get(entry)?.stop()
      this.copies.delete(entry)
      removeCopies(join(this.o.dir, entry))
    }
    await Promise.all(Object.keys(orgs).map((id) => (needed.has(id) || this.copies.has(id) ? this.copiesOf(id).hold([...(needed.get(id)?.values() ?? [])]) : undefined)))
  }

  private async announce(isCopy = false): Promise<void> {
    if (this.isStopped) return
    const others: string[] = []
    for (const root of this.spaces.sums.keys()) {
      const state = this.stateOf(this.spaces.sums.get(root)!)
      if (state === (this.told.get(root) ?? '') && !(isCopy && state !== '')) continue
      this.told.set(root, state)
      others.push(root)
      try {
        if (hasPluginRules(root)) alignListedPlugins(root)
      } catch (error) {
        this.o.log.warn(`[org-plugins] ${wordsOf(error)}`)
      }
    }
    if (others.length > 0) await this.o.changed(others)
  }

  // ── the files ────────────────────────────────────────────────────────────────

  private copiesWith(pluginId: string): PluginCopies | null {
    const org = Object.entries(this.heard?.orgs ?? {}).find(([, { rules }]) => rules?.plugins.some(({ id }) => id === pluginId))
    return org ? this.copiesOf(org[0]) : null
  }

  private want(plugin: PluginToHold): null {
    this.copiesWith(plugin.id)?.want(plugin)
    return null
  }

  private copiesOf(orgId: string): PluginCopies {
    const before = this.copies.get(orgId)
    if (before) return before
    let arrived: ReturnType<typeof setTimeout> | null = null
    const made = new PluginCopies({
      root: join(this.o.dir, orgId),
      fetch: (plugin, signal) => this.fetchCopy(orgId, plugin, signal),
      // Several that arrive one after the other are told of once
      arrived: () => { arrived ??= setTimeout(() => { arrived = null; void this.announce(true) }, 100) },
      troubles: (list) => { for (const { id, number, what, words } of list) this.o.log.warn(`[org-plugins] ${id} ${number}: ${what}: ${words}`) },
      hasRoom: (bytes) => this.hasRoom(bytes),
      ...(this.o.now && { now: this.o.now }),
      ...(this.o.secondMs !== undefined && { secondMs: this.o.secondMs }),
    })
    this.copies.set(orgId, made)
    return made
  }

  private hasRoom(bytes: number): boolean {
    try {
      const { free, all } = this.o.disk?.() ?? diskOf(this.o.dir)
      return free - Math.min(all * FREE_SHARE, FREE_BYTES) > bytes
    } catch {
      return true
    }
  }

  private async fetchCopy(orgId: string, { id, number, bytes }: PluginToHold, signal: AbortSignal): Promise<Uint8Array> {
    const { address } = this.o.account.status()
    if (!address || address !== this.heard?.address) throw new Error('nobody is signed in')
    const client = await this.client(address)
    const answer = await client.download('orgPlugins.bundle', { params: { orgId, pluginId: id, number } }, { signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_SECONDS * 1_000)]) })
    return readCapped(answer, bytes)
  }

  private async client(address: string): Promise<PlatformClient<Routes>> {
    const { createPlatformClient } = await import('@nexgile/platform-client')
    return createPlatformClient({
      baseUrl: address.replace(/\/+$/, ''), auth: { type: 'token', token: () => this.o.account.getApiToken(address) }, fetch: this.o.fetch ?? fetch, clientName: 'desktop-org-plugins',
    })
  }

  // ── the disk ─────────────────────────────────────────────────────────────────

  private read(): Heard | null {
    let text: string
    try {
      text = readFileSync(join(this.o.dir, FILE), 'utf8')
    } catch {
      return null
    }
    try {
      return Heard.parse(JSON.parse(text))
    } catch {
      this.o.log.warn(`[org-plugins] ${FILE} could not be read: the organisations are asked again`)
      return null
    }
  }

  private write(heard: Heard): void {
    mkdirSync(this.o.dir, { recursive: true })
    const file = join(this.o.dir, FILE)
    writeFileSync(`${file}.new`, JSON.stringify(heard), { mode: 0o600 })
    renameSync(`${file}.new`, file)
  }
}

function diskOf(dir: string): { free: number; all: number } {
  const { bavail, blocks, bsize } = statfsSync(dir)
  return { free: bavail * bsize, all: blocks * bsize }
}

const toRules = ({ allowed, organization, plugins, forbidden, forbiddenMarketplaces }: PluginRulesToHold): PluginRules => ({ which: allowed, organization, plugins, forbidden, forbiddenMarketplaces })
