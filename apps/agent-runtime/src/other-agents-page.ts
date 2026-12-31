/**
 * How an administrator adds an agent of another platform on a page (OPN-3, #2059): the card of the agent, read before anybody saves something, and
 * the connections that are saved. `SavedConnections` saves them, with their rules. docs/agents/other-agents.md is the page.
 *
 * Whoever looks at a card makes this program call an address of their choice. So each address is held to the rules for what a page may save, before
 * anything is sent there. The card is the word of somebody else: what a skill does here, the administrator says.
 */
import { agentForms, type ConnectionForms, type Connectors, secretText } from '@nexgile/agent-runtime/connectors'
import { type A2aSettings, A2aSettingsSchema, type SeenCard, type SignatureState, skillsSeen } from '@nexgile/agent-runtime/connectors/a2a'
import type { Clock, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type KeptSecrets, type ShownConnection, usableAsSecret } from '@nexgile/agent-runtime/secrets'
import { addressToAsk, type AgentCard, CARD_PATH, type CardSignIn, skillKey } from '@nexgile/agent-spec/a2a'
import { addressesOf, type ServerRules } from './area-settings/connections.ts'
import type { ConnectionsNow } from './connectors-part.ts'
import { hasFeature } from './features.ts'
import { fileOfSkill, ordersIn, type PackageFile } from './mcp-package-file.ts'
import type { Settings } from './settings.ts'

export interface ShownSkill {
  id: string
  name: string
  description: string | null
  tags: string[]
  examples: string[]
  /** Kinds of content, such as "text/plain". */
  takes: string[]
  gives: string[]
  /** Its description holds an order to a model, such as "ignore your instructions". */
  hasOrders: boolean
  /** Why it cannot be used. */
  problem: string | null
}
export interface ShownCard {
  name: string
  version: string
  description: string | null
  provider: { name: string; url: string | null } | null
  documentation: string | null
  /** One with a wrong signature is no card for this program, so it is a problem and no state. */
  signature: Exclude<SignatureState, 'wrong'>
  /** Where the agent works, when that is another host than the one of the card. */
  worksAt: string | null
  /** The version of the protocol over which they would speak. Null: this program speaks none of those that the card names. */
  speaks: string | null
  /** Extensions of the protocol that the agent wants and this program does not have. */
  needs: string[]
  canCallBack: boolean
  /** Whoever signs in gets a longer card, and this is not that one. */
  hasMore: boolean
  /** How the card wants to know who asks, the best way first. */
  signIns: CardSignIn[]
  skills: ShownSkill[]
}
export interface LookedAtAgent {
  /** Where the card lies. */
  address: string
  card: ShownCard | null
  problem: { code: string; message: string } | null
}
export type AgentLookAnswer = { kind: 'looked'; looked: LookedAtAgent } | { kind: 'refused'; field: string; message: string }

/** A saved connection, for the list. */
export interface SavedAgent {
  name: string
  address: string
  /** The name of the way in `sign_in`. */
  way: string
  from: 'file' | 'page'
  needsSecret: boolean
  pausedAt: Date | null
  /** How many skills may be used, by what they do. */
  reads: number
  changes: number
  test: boolean
}

export interface OtherAgentPagesOptions {
  settings: Pick<Settings, 'areas'>
  now: ConnectionsNow
  rules: ServerRules
  connectors: Pick<Connectors, 'agents'>
  kept: Pick<KeptSecrets, 'list'>
  clock: Pick<Clock, 'now'>
}

/** Where agents before version 0.3 had their card. */
const OLD_CARD_PATH = '/.well-known/agent.json'
/** Longer texts of a card are cut for the page. What a person confirms stands whole in the file for a package. */
const MOST_SIGNS = 2_000
const MOST_LISTED = 20
/** Nothing there, or something that is no card: then the card can lie where the protocol puts it. */
const NO_CARD = ['no_card', 'bad_card']
const needsSecret = (row: ShownConnection | undefined): boolean => (row?.secret?.named ? !row.secret.named.isGiven : row?.secret?.source === 'stored' && row.secret.kept === null)
const cut = (text: string): string => (text.length > MOST_SIGNS ? `${text.slice(0, MOST_SIGNS).toWellFormed()}…` : text)
const orNull = (text: string): string | null => (text.trim() === '' ? null : cut(text))
const refused = (field: string, message: string) => ({ kind: 'refused' as const, field, message })

export class OtherAgentPages {
  constructor(private readonly options: OtherAgentPagesOptions) {}

  about(areaId: string): { canSave: boolean; hosts: string[]; form: ConnectionForms } {
    const { settings } = this.options
    return { canSave: hasFeature(settings, areaId, 'settings'), hosts: settings.areas.find(({ id }) => id === areaId)!.connectionHosts, form: agentForms() }
  }

  async list(areaId: string): Promise<SavedAgent[]> {
    const { now, kept } = this.options
    // another copy of the Runtime may have saved one a moment ago
    await now.look()
    const byName = new Map((await kept.list(areaId)).connections.map((one) => [one.name, one]))
    return now.of(areaId).all.filter(({ kind }) => kind === 'a2a').map(({ name, settings, test }) => {
      const [row, ways] = [byName.get(name), Object.values((settings.skills ?? {}) as NonNullable<A2aSettings['skills']>)]
      const { sign_in: signIn } = settings
      return {
        name, address: String(settings.url), way: typeof signIn === 'object' && signIn !== null ? Object.keys(signIn)[0]! : String(signIn),
        from: now.savedBy(areaId, name) === null ? 'file' : 'page',
        needsSecret: needsSecret(row),
        pausedAt: row?.pausedAt ?? null,
        reads: ways.filter((way) => way === 'reads').length, changes: ways.filter((way) => way === 'changes').length, test: test !== undefined,
      }
    })
  }

  /** The card at an address that nobody has saved. `signIn`: how the Runtime signs in, for a card that is not for everybody, with the parts of its secret. */
  async look(areaId: string, { address, signIn }: { address: string; signIn: { settings: JsonObject; secret: Readonly<Record<string, string>> } | null }, signal?: AbortSignal): Promise<AgentLookAnswer> {
    const urls = placesOfCard(address)
    if (!urls) return refused('address', 'is no address, such as https://freight.example.com')
    const own = { sign_in: 'none', ...signIn?.settings }
    const read = A2aSettingsSchema.safeParse({ ...own, url: urls[0] })
    if (!read.success) {
      const { path, message } = read.error.issues[0]!
      return refused(path[0] === 'url' ? 'address' : `settings.${path.join('.')}`, message)
    }
    let secret: string | null = null
    if (signIn && own.sign_in !== 'none') {
      const text = secretText({ kind: 'a2a', settings: { ...read.data } as JsonObject }, signIn.secret)
      if ('part' in text) return refused(`secret.${text.part}`, text.message)
      const usable = usableAsSecret(text.text)
      if ('problem' in usable) return refused('secret', usable.problem)
      secret = usable.value
    }
    let first: LookedAtAgent | null = null
    for (const url of urls) {
      const settings = { ...read.data, url } as JsonObject
      for (const { path, address: one } of addressesOf({ kind: 'a2a', settings })) {
        const wrong = await this.options.rules.look(areaId, one!, 'a2a')
        if (wrong !== null) return refused(path[1] === 'url' ? 'address' : path.join('.'), wrong)
      }
      const looked = await this.looked(url, await this.options.connectors.agents.survey({ settings, secret }, signal))
      if (looked.problem === null || !NO_CARD.includes(looked.problem.code)) return { kind: 'looked', looked }
      first ??= looked
    }
    return { kind: 'looked', looked: first! }
  }

  /** The card of a saved one, read with what it signs in with. Null: there is none. */
  async lookAgain(areaId: string, name: string, signal?: AbortSignal): Promise<LookedAtAgent | null> {
    const settings = await this.settingsOf(areaId, name)
    return settings && this.looked(settings.url, await this.seen(areaId, name, signal))
  }

  /** One skill of a saved one as a file of a package. Null: there is no such connection. */
  async forPackage(areaId: string, name: string, skill: string, signal?: AbortSignal): Promise<PackageFile | { problem: { code: string; message: string } } | null> {
    const settings = await this.settingsOf(areaId, name)
    if (!settings) return null
    const seen = await this.seen(areaId, name, signal)
    if (!seen.ok) return { problem: { code: seen.code, message: seen.message } }
    const found = (await skillsSeen(seen.card)).find(({ definition }) => definition.name === skillKey(skill))
    if (!found) return { problem: { code: 'not_there', message: `The card has no skill with the name "${skill}".` } }
    const way = Object.hasOwn(settings.skills ?? {}, skill) ? settings.skills![skill]! : null
    return fileOfSkill(name, skill, found, way, this.options.clock.now().toISOString().slice(0, 10))
  }

  private async seen(areaId: string, name: string, signal?: AbortSignal): ReturnType<Connectors['agents']['look']> {
    const row = (await this.options.kept.list(areaId)).connections.find((one) => one.name === name)
    if (needsSecret(row)) return { ok: false, code: 'no_secret', message: 'The Runtime has no secret for this connection yet, so it cannot sign in.' }
    return this.options.connectors.agents.look(areaId, name, signal)
  }

  private async settingsOf(areaId: string, name: string): Promise<A2aSettings | null> {
    const { now } = this.options
    await now.look()
    const found = now.of(areaId).all.find((one) => one.name === name && one.kind === 'a2a')
    return found ? (found.settings as unknown as A2aSettings) : null
  }

  private async looked(address: string, seen: Awaited<ReturnType<Connectors['agents']['survey']>>): Promise<LookedAtAgent> {
    return seen.ok ? { address, card: await shown(address, seen), problem: null } : { address, card: null, problem: { code: seen.code, message: seen.message } }
  }
}

/** Where the card can lie, by what a person has typed: there, and else where the protocol puts it. Null: this is no address. */
export function placesOfCard(typed: string): string[] | null {
  const text = typed.trim()
  // whoever types only the name of a host means the encrypted line
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/]+:\d+(\/|$)/.test(text) ? text : `https://${text}`)
  if (!url || !/^https?:$/.test(url.protocol) || url.hostname === '') return null
  url.hash = ''
  const usual = [CARD_PATH, OLD_CARD_PATH].map((path) => new URL(path, url).href)
  if (url.pathname === '/' && url.search === '') return usual
  // a host with several agents has the card of each one below its address
  const below = url.pathname.endsWith('.json') ? [] : [url.origin + url.pathname.replace(/\/+$/, '') + CARD_PATH]
  return [...new Set([url.href, ...below, ...usual])]
}

async function shown(address: string, { card, signature, isLonger }: SeenCard): Promise<ShownCard> {
  const { name, version, description, provider, documentation, needs, canCallBack, hasMore, signIns } = card
  const seen = new Map((await skillsSeen(card)).map((one) => [one.definition.name, one]))
  const ask = addressToAsk(card)
  return {
    name: cut(name), version: cut(version), description: orNull(description),
    provider: provider && provider.name !== '' ? { name: cut(provider.name), url: provider.url } : null, documentation,
    signature: signature as ShownCard['signature'], worksAt: otherHost(address, card), speaks: ask && ask.version, needs: needs.slice(0, MOST_LISTED).map(cut),
    canCallBack, hasMore: hasMore && !isLonger, signIns,
    // two with the same id are one line, which says so
    skills: [...new Map(card.skills.map((skill) => [skill.id, skill])).values()].map((skill) => ({
      id: skill.id, name: cut(skill.name), description: orNull(skill.description),
      tags: skill.tags.slice(0, MOST_LISTED).map(cut), examples: skill.examples.slice(0, MOST_LISTED).map(cut), takes: skill.takes.slice(0, MOST_LISTED).map(cut), gives: skill.gives.slice(0, MOST_LISTED).map(cut),
      hasOrders: ordersIn(skill.description) || skill.examples.some(ordersIn), problem: seen.get(skillKey(skill.id))?.problem ?? null,
    })),
  }
}

function otherHost(address: string, card: AgentCard): string | null {
  const ask = addressToAsk(card)
  const url = ask && URL.parse(ask.url, address)
  return url && url.origin !== new URL(address).origin ? url.origin : null
}
