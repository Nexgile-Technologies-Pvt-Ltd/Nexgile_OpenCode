/**
 * CTL-14 (#2394): the plugins of the organisation in this workspace (docs/cloud/plugin-rules.md).
 *
 *   the signed rules (`../rules`) → what holds here (`plugins/rules`), and which copies are needed → `plugins/copies` → every place that loads a plugin
 *
 * - The copies lie in `<config>/org-plugins/<organisation>`, which commands read and never write. The runner fetches them itself, with its own sign-in.
 * - Needed are those that everybody gets, those that a set of rules gives to some work, and those that somebody installed here. One that is asked for beside
 *   these, such as a folder that came with a checkout and is called the same, is fetched when it is asked for.
 * - What does not work with one of them is told to the platform, each time all of it, and again until the platform has it.
 */
import { join } from 'node:path'
import { ORG_PLUGIN_BUNDLE_TYPE, ORG_PLUGIN_TROUBLES_ROUTE, orgPluginBundleRoute } from '@nexgile/platform-client/internal'
import type { PluginRulesToHold } from '@nexgile/platform-client'
import { alignListedPlugins, getPluginRecord, hasPluginRules, listOwnPluginFolders, type PluginRules, type PluginRuleSource } from '@nexgile/shared/plugins'
import { PluginCopies, type PluginToHold, type PluginTroubleHere } from '@nexgile/shared/plugins/copies'
import { ORG_PLUGINS_DIR } from '@nexgile/shared/plugins/paths'
import { readCapped } from '../library-skills.ts'
import { logEvent } from '../log.ts'
import { errorCode, INTERNAL_RUNNER_PREFIX, type PlatformApi, PlatformApiError } from '../platform-api.ts'

/** What the signed rules say of plugins. `unknown`: there is no answer yet, so nothing is used. */
export type PluginRulesHere = PluginRulesToHold | 'unknown' | null

export interface OrgPluginsOptions {
  api: PlatformApi
  token: () => string
  configDir: string
  orgId: string
  rules: () => PluginRulesHere
  /** Plugins that some set of rules gives to the work that it holds for. */
  given: () => readonly string[]
  /** The folder of the workspace; null: the engine has none yet. */
  workspaceRoot: () => string | null
  /** Bytes that are free before the disk counts as full; null: nobody knows. */
  room: () => number | null
  /** Other plugins are used now. */
  changed: () => void | Promise<void>
  hasProgram?: (name: string) => boolean
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** For tests: one second of waiting. */
  secondMs?: number
}

const LOG_ROUTE = `GET ${INTERNAL_RUNNER_PREFIX}plugins/:pluginId/versions/:number/bundle`
const FETCH_MS = 120_000
const TELL_AGAIN_SECONDS = 30
const NOT_KNOWN = { which: 'none', organization: 'Your organisation', plugins: [], forbidden: [], forbiddenMarketplaces: [], unknown: true } as const satisfies PluginRules

export class OrgPlugins {
  readonly source: PluginRuleSource = {
    rules: () => this.now(),
    copyOf: (plugin) => this.copies.copyOf(plugin as PluginToHold) ?? this.ask(plugin as PluginToHold),
    changed: (plugin) => this.copies.changed(plugin as PluginToHold),
    ready: (plugin) => this.copies.ready(plugin as PluginToHold),
  }
  private readonly copies: PluginCopies
  private read: { from: PluginRulesHere; rules: PluginRules | null } = { from: null, rules: null }
  /** What the platform was not told yet. */
  private untold: readonly PluginTroubleHere[] | null = null
  private telling: Promise<void> | null = null
  private again: ReturnType<typeof setTimeout> | null = null
  private soon: ReturnType<typeof setTimeout> | null = null
  private isStopped = false

  constructor(private readonly o: OrgPluginsOptions) {
    this.copies = new PluginCopies({
      root: join(o.configDir, ORG_PLUGINS_DIR, o.orgId.toLowerCase()),
      fetch: (plugin, signal) => this.fetch(plugin, signal),
      arrived: () => this.announceSoon(),
      troubles: (list) => {
        for (const { number, what } of list) logEvent('org_plugins.trouble', { what, number }, 'warn')
        this.untold = list
        void this.tell()
      },
      hasRoom: (bytes) => (o.room() ?? Infinity) > bytes,
      hasProgram: o.hasProgram ?? ((name) => Bun.which(name) !== null),
      ...(o.secondMs !== undefined && { secondMs: o.secondMs }),
    })
  }

  /** The rules are others, or the engine has its workspace now. Ends when everything that can be here is. */
  async follow(): Promise<void> {
    const rules = this.now()
    const workspaceRoot = this.o.workspaceRoot()
    const given = this.o.given()
    const own = new Set(workspaceRoot ? listOwnPluginFolders(workspaceRoot).map(({ name }) => name) : [])
    const isNeeded = (plugin: PluginRules['plugins'][number]) => plugin.standing === 'everybody' || given.includes(plugin.name) || own.has(plugin.name)
      || (workspaceRoot !== null && getPluginRecord(workspaceRoot, plugin.name)?.source.type === 'organization')
    await this.announce()
    // What lies here is looked through only when it is known what the workspace needs of it
    if (workspaceRoot && !rules?.unknown) await this.copies.hold(rules?.which === 'none' ? [] : (rules?.plugins ?? []).filter(isNeeded) as PluginToHold[])
  }

  stop(): void {
    this.isStopped = true
    this.copies.stop()
    for (const timer of [this.again, this.soon]) if (timer) clearTimeout(timer)
  }

  private now(): PluginRules | null {
    const from = this.o.rules()
    if (this.read.from !== from) this.read = { from, rules: from === null ? null : from === 'unknown' ? NOT_KNOWN : { which: from.allowed, organization: from.organization, plugins: from.plugins, forbidden: from.forbidden, forbiddenMarketplaces: from.forbiddenMarketplaces } }
    return this.read.rules
  }

  private ask(plugin: PluginToHold): null {
    this.copies.want(plugin)
    return null
  }

  /** Several copies that arrive one after the other are told of once. */
  private announceSoon(): void {
    this.soon ??= setTimeout(() => { this.soon = null; void this.announce() }, 100)
  }

  private async announce(): Promise<void> {
    if (this.isStopped) return
    try {
      const workspaceRoot = this.o.workspaceRoot()
      if (workspaceRoot && hasPluginRules(workspaceRoot)) {
        const { issues } = alignListedPlugins(workspaceRoot, this.o.given())
        for (const { severity } of issues) logEvent('org_plugins.align', { severity }, 'warn')
      }
      await this.o.changed()
    } catch (error) {
      logEvent('org_plugins.align', { reason: wordsOf(error) }, 'error')
    }
  }

  private async fetch({ id, number, bytes }: PluginToHold, signal: AbortSignal): Promise<Uint8Array> {
    const started = performance.now()
    const say = (status: number | string, isBad: boolean) => logEvent('runner.platform_call', { route: LOG_ROUTE, status, attempt: 1, ms: Math.round(performance.now() - started) }, isBad ? 'warn' : 'info')
    let response: Response
    try {
      response = await (this.o.fetch ?? fetch)(`${this.o.api.baseUrl}${INTERNAL_RUNNER_PREFIX}${orgPluginBundleRoute(id, number)}`, {
        headers: { authorization: `Bearer ${this.o.token()}`, accept: ORG_PLUGIN_BUNDLE_TYPE },
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_MS)]),
      })
    } catch (error) {
      say('network', true)
      throw new Error('the platform did not answer', { cause: error })
    }
    say(response.status, !response.ok)
    if (!response.ok) throw new Error(`the platform answered ${response.status}${await errorCode(response).then((code) => (code ? ` (${code})` : ''))}`)
    return readCapped(response, bytes)
  }

  private tell(): Promise<void> {
    this.telling ??= this.tellAll().finally(() => { this.telling = null })
    return this.telling
  }

  private async tellAll(): Promise<void> {
    while (this.untold && !this.isStopped) {
      const troubles = this.untold
      try {
        await this.o.api.call({ method: 'POST', route: ORG_PLUGIN_TROUBLES_ROUTE, token: this.o.token(), body: { troubles } })
        if (this.untold === troubles) this.untold = null
      } catch (error) {
        logEvent('org_plugins.trouble', { result: 'platform_not_told', reason: wordsOf(error) }, 'warn')
        // The platform does not want to hear it, such as one that is older or whose switch is off
        if (error instanceof PlatformApiError && error.status !== null && error.status < 500 && error.status !== 429) {
          if (this.untold === troubles) this.untold = null
          continue
        }
        if (this.again) clearTimeout(this.again)
        this.again = setTimeout(() => void this.tell(), TELL_AGAIN_SECONDS * (this.o.secondMs ?? 1_000))
        this.again.unref()
        return
      }
    }
  }
}

const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 200)
