/**
 * What an administrator does with the plugins of an organisation (CTL-14, docs/cloud/plugin-rules.md): who may do it is the action `rules.manage`, and each
 * change stands in the audit log with the name of the plugin, its version and what holds for it.
 */
import type { OrgTx } from '@nexgile/db'
import { ORG_PLUGIN_LIMITS as L, type OrgPluginDetail, type OrgPluginMarketplace, type OrgPluginRules, type OrgPluginStanding, type PluginsAllowed, SETTINGS_PROTECTED_SCOPE } from '@nexgile/platform-client'
import { marketplaceAddressKey } from '@nexgile/shared/marketplaces/address'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { RuleActor } from '../rule-sets/service.ts'
import { enqueueLook, HELD_MS } from './jobs.ts'
import { type Kept, keepVersion, LOOK_EVERY_MS, lookAtPlugin, type PluginLookEnv, readPluginAt } from './look.ts'
import { addressOf, manifestOf, Reading } from './places.ts'
import * as db from './store.ts'
import { PluginRefused, readPlugin } from './thread.ts'

export interface OrgPluginsEnv extends PluginLookEnv {
  audit: AuditSink
}

const missing = (): ApiError => new ApiError('not_found', 'There is no such plugin.')
const noMarket = (): ApiError => new ApiError('not_found', 'There is no such marketplace.')
const conflict = (reason: string, words: string, more: Record<string, unknown> = {}): ApiError => new ApiError('conflict', words, { details: { reason, ...more } })
const isOther = (currentVersion: number): ApiError => new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion } })
const full = (limit: 'org_plugins' | 'org_plugin_marketplaces', max: number, what: string): ApiError => new ApiError('limit_reached', `An organisation can have at most ${max} ${what}. Remove one that nobody needs.`, { details: { limit, max } })

export interface PluginActor extends RuleActor {
  /** Whether they may say that more is used than before. */
  allows: 'yes' | 'with the scope' | 'no'
}
/** A plugin runs programs in everybody's work, and somebody has to have read what it does. */
const byPerson = ({ allows }: PluginActor): void => {
  if (allows === 'no') throw new ApiError('forbidden', 'A token can add a plugin and forbid one. That more may be used says a person who is signed in.', { details: { reason: 'person_needed' } })
  if (allows === 'with the scope') throw new ApiError('forbidden', 'That more plugins may be used is said by a person who is signed in, or by a token with the scope settings_protected:write besides, which lasts a day at most.', { details: { requiredScopes: [SETTINGS_PROTECTED_SCOPE] } })
}

const STRICTNESS: readonly PluginsAllowed[] = ['all', 'list', 'none']

type PluginAction = 'org_plugins.rules_changed' | 'org_plugin.added' | 'org_plugin.version_added' | 'org_plugin.changed' | 'org_plugin.removed' | 'org_plugin_marketplace.added' | 'org_plugin_marketplace.changed' | 'org_plugin_marketplace.removed'
const record = <A extends PluginAction>(env: Pick<OrgPluginsEnv, 'audit'>, tx: OrgTx, actor: PluginActor, action: A, id: string, details: AuditDetailsOf<A>): Promise<void> =>
  env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: actor.tokenId ? { type: 'api_token', id: actor.tokenId } : { type: 'user', id: actor.userId },
      target: action === 'org_plugins.rules_changed' ? { type: 'organization', id } : { type: action.startsWith('org_plugin_marketplace.') ? 'plugin_marketplace' : 'plugin', id },
      outcome: 'success',
      details,
      ip: actor.ip,
      userAgent: actor.userAgent,
      requestId: actor.requestId,
    },
    tx,
  )

/** What keeps files from being a plugin is 422 with the reason, and the file when it is one. */
async function readable<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof PluginRefused)) throw error
    const { reason, file } = error.refusal
    throw new ApiError('bundle_invalid', error.message, { details: { rule: reason, ...(file !== undefined && { file }) } })
  }
}

// ── reading ──────────────────────────────────────────────────────────────────

export async function rulesOf(tx: OrgTx, now: number): Promise<OrgPluginRules> {
  const { allowed, revision, changedBy, changedByName, changedAt } = await db.readRules(tx)
  return {
    allowed,
    revision,
    changedBy: changedBy ? { id: changedBy, name: (changedByName ?? '').slice(0, 200) } : null,
    changedAt: changedAt?.toISOString() ?? null,
    counts: await db.countsOf(tx),
    marketplaces: await db.listMarkets(tx),
    workspaces: await db.heldWhere(tx, new Date(now)),
  }
}

export async function detailOf(tx: OrgTx, id: string): Promise<OrgPluginDetail> {
  const plugin = await db.getPlugin(tx, id)
  if (!plugin) throw missing()
  const versions = await db.versionsOf(tx, id)
  return { plugin, versions, brings: versions.find(({ number }) => number === plugin.used?.number)?.brings ?? null, troubles: await db.troublesOf(tx, id), sets: await db.setsWith(tx, plugin.name) }
}

// ── changing ─────────────────────────────────────────────────────────────────

export async function setAllowed(env: OrgPluginsEnv, tx: OrgTx, actor: PluginActor, to: { allowed: PluginsAllowed; expectedVersion: number }): Promise<OrgPluginRules> {
  await db.holdList(tx)
  const was = await db.readRules(tx)
  if (was.revision !== to.expectedVersion) throw isOther(was.revision)
  if (was.allowed !== to.allowed) {
    if (STRICTNESS.indexOf(to.allowed) < STRICTNESS.indexOf(was.allowed)) byPerson(actor)
    await db.saveAllowed(tx, to.allowed, actor.personId, new Date(env.now()))
    await record(env, tx, actor, 'org_plugins.rules_changed', tx.orgId, { allowed: to.allowed, allowed_before: was.allowed })
  }
  return rulesOf(tx, env.now())
}

type From = Pick<db.PluginRow, 'came' | 'fileName' | 'address' | 'ref' | 'path'>

/** Keeps what was read: a new plugin that waits for somebody to say what holds for it, or the next version of one that came from the same place. */
async function add(env: OrgPluginsEnv, orgId: string, actor: PluginActor, read: Parameters<typeof keepVersion>[3], commit: string | null, from: From, seen: string | null): Promise<OrgPluginDetail> {
  const at = new Date(env.now())
  const next = from.came === 'repository' ? new Date(at.getTime() + LOOK_EVERY_MS) : null
  let isNew = false
  let detail: OrgPluginDetail | null = null
  await keepVersion(env, orgId, actor, read, commit, async (tx) => {
    const row = await db.findPlugin(tx, { name: read.name }, true)
    if (row && row.came === 'nowhere') {
      await db.savePlace(tx, row.id, { ...from, marketplaceId: null, next })
      return row
    }
    if (row && row.came === from.came && (from.came === 'file' || (row.address?.toLowerCase() === from.address?.toLowerCase() && row.path === from.path))) {
      // another file name, or another branch of the same repository
      if (row.fileName !== from.fileName || row.ref !== from.ref) await db.savePlace(tx, row.id, { ...from, marketplaceId: null, next })
      return row
    }
    if (row) throw conflict('name_taken', `There is a plugin "${read.name}" already, and it comes from somewhere else. Remove it first, or give this one another name.`, { pluginId: row.id })
    if ((await db.countPlugins(tx)) >= L.plugins) throw full('org_plugins', L.plugins, 'plugins on its list')
    isNew = true
    const id = Bun.randomUUIDv7()
    await db.insertPlugin(tx, { id, name: read.name, description: read.description, standing: null, ...from, marketplaceId: null, next }, actor.personId, at)
    return { id, newest: 0, standing: null }
  }, async (tx, kept: Kept) => {
    if (seen !== null) await db.saveLook(tx, kept.pluginId, { seen, problem: null, tries: 0, next })
    if (isNew) await record(env, tx, actor, 'org_plugin.added', kept.pluginId, { plugin: read.name, from: from.came === 'file' ? 'file' : 'repository', version: read.version, number: kept.number })
    else if (kept.isNew) await record(env, tx, actor, 'org_plugin.version_added', kept.pluginId, { plugin: read.name, version: read.version, number: kept.number })
    detail = await detailOf(tx, kept.pluginId)
  })
  return detail!
}

export async function addFile(env: OrgPluginsEnv, orgId: string, actor: PluginActor, bytes: Uint8Array, fileName: string): Promise<OrgPluginDetail> {
  const read = await readable(() => readPlugin({ kind: 'archive', bytes, fileName }))
  return add(env, orgId, actor, read, null, { came: 'file', fileName, address: null, ref: null, path: '' }, null)
}

export async function addRepository(env: OrgPluginsEnv, orgId: string, actor: PluginActor, { address, ...at }: { address: string; ref?: string | undefined; path?: string | undefined }): Promise<OrgPluginDetail> {
  const { plugin, spot, commit, seen } = await readable(() => readPluginAt(env, orgId, actor.userId, address, at))
  return add(env, orgId, actor, plugin, commit, { came: 'repository', fileName: null, ...spot }, seen)
}

/** Forbids a plugin of which nobody has more than its name, or also where it comes from. */
export async function forbid(env: OrgPluginsEnv, tx: OrgTx, actor: PluginActor, { name, address }: { name: string; address?: string | undefined }): Promise<OrgPluginDetail['plugin']> {
  await db.holdList(tx)
  const there = await db.findPlugin(tx, { name })
  if (there) throw conflict('name_taken', `The plugin "${name}" is on the list already. Say there that it is forbidden.`, { pluginId: there.id })
  if ((await db.countPlugins(tx)) >= L.plugins) throw full('org_plugins', L.plugins, 'plugins on its list')
  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  await db.insertPlugin(tx, { id, name, description: '', standing: 'forbidden', came: 'nowhere', fileName: null, address: address ?? null, ref: null, path: '', marketplaceId: null, next: null }, actor.personId, at)
  await db.newStamp(tx, at)
  await record(env, tx, actor, 'org_plugin.added', id, { plugin: name, from: 'nowhere', version: null, number: null, standing: 'forbidden' })
  return (await db.getPlugin(tx, id))!
}

export async function updatePlugin(env: OrgPluginsEnv, tx: OrgTx, actor: PluginActor, id: string, { standing, use, expectedVersion }: { standing?: OrgPluginStanding | null | undefined; use?: number | undefined; expectedVersion: number }): Promise<OrgPluginDetail> {
  if ((standing !== 'forbidden' && standing !== null) || use !== undefined) byPerson(actor)
  await db.holdList(tx)
  const row = await db.findPlugin(tx, { id }, true)
  if (!row) throw missing()
  if (row.revision !== expectedVersion) throw isOther(row.revision)
  await (standing === null ? waitAgain(env, tx, actor, row) : change(env, tx, actor, row, { standing, use }))
  return detailOf(tx, id)
}

/** What somebody said about it is taken back: no version of it is used, and it stands among those that wait. */
async function waitAgain(env: OrgPluginsEnv, tx: OrgTx, actor: PluginActor, row: NonNullable<Awaited<ReturnType<typeof db.findPlugin>>>): Promise<void> {
  if (row.standing === null) return
  if (row.standing === 'forbidden') byPerson(actor)
  if (row.newest === 0) throw conflict('version_needed', 'Only the name of this plugin is known, so it can only be forbidden. Remove it from the list instead.')
  const at = new Date(env.now())
  await db.saveStanding(tx, row.id, { standing: null, used: null, isOwn: false }, actor.personId, at)
  await db.newStamp(tx, at)
  await record(env, tx, actor, 'org_plugin.changed', row.id, { plugin: row.name, standing: null, standing_before: row.standing, number: null, number_before: row.used })
}

async function change(env: OrgPluginsEnv, tx: OrgTx, actor: PluginActor, row: NonNullable<Awaited<ReturnType<typeof db.findPlugin>>>, to: { standing?: OrgPluginStanding | undefined; use?: number | undefined }): Promise<void> {
  const standing = to.standing ?? row.standing ?? 'allowed'
  const used = to.use ?? row.used
  if (row.isMarketForbidden) throw conflict('marketplace_forbidden', 'The marketplace of this plugin is forbidden, and all that is in it. Allow the marketplace first.')
  if (standing !== 'forbidden' && used === null) throw conflict('version_needed', row.newest === 0 ? 'Nobody has read this plugin yet: only its name is known. Add it as a file, from its repository or with its marketplace.' : 'Say which version of this plugin is used.')
  if (standing === row.standing && used === row.used) return
  const at = new Date(env.now())
  if (to.use !== undefined && to.use !== row.used && !(await db.takeVersion(tx, row.id, to.use, actor.personId, at))) throw new ApiError('not_found', 'This version of the plugin is not kept.', { details: { reason: 'no_version' } })
  await db.saveStanding(tx, row.id, { standing, used, isOwn: row.ownStanding || to.standing !== undefined }, actor.personId, at)
  await db.newStamp(tx, at)
  await record(env, tx, actor, 'org_plugin.changed', row.id, { plugin: row.name, standing, standing_before: row.standing, number: used, number_before: row.used })
}

export async function takeOver(env: OrgPluginsEnv, tx: OrgTx, actor: PluginActor, wanted: ReadonlyArray<{ id: string; number: number }>): Promise<{ taken: number; left: Array<{ id: string; why: 'gone' | 'newer' }> }> {
  byPerson(actor)
  await db.holdList(tx)
  const left: Array<{ id: string; why: 'gone' | 'newer' }> = []
  let taken = 0
  for (const { id, number } of new Map(wanted.map((one) => [one.id, one])).values()) {
    const row = await db.findPlugin(tx, { id }, true)
    if (!row || row.isMarketForbidden || row.standing === 'forbidden') left.push({ id, why: 'gone' })
    else if (row.newest !== number) left.push({ id, why: 'newer' })
    else {
      await change(env, tx, actor, row, { use: number })
      taken++
    }
  }
  return { taken, left }
}

/** One of a marketplace goes back to those of which nobody has said anything: the next look would find it again. */
export async function removePlugin(env: OrgPluginsEnv, tx: OrgTx, actor: PluginActor, id: string, expectedVersion: number): Promise<void> {
  await db.holdList(tx)
  const row = await db.findPlugin(tx, { id }, true)
  if (!row) throw missing()
  if (row.revision !== expectedVersion) throw isOther(row.revision)
  if (row.standing === 'forbidden') byPerson(actor)
  const at = new Date(env.now())
  if (row.marketplaceId !== null) await db.saveStanding(tx, id, { standing: null, used: null, isOwn: false }, actor.personId, at)
  else for (const objectId of await db.deletePlugins(tx, [id])) await env.objects.delete(tx, tx.orgId, objectId)
  await db.newStamp(tx, at)
  await record(env, tx, actor, 'org_plugin.removed', id, { plugin: row.name })
}

/** Looks now, and not only once a day. */
export async function lookNow(env: OrgPluginsEnv, orgId: string, actor: PluginActor, id: string): Promise<void> {
  const row = await env.db.withOrg(orgId, (tx) => db.findPlugin(tx, { id }), { userId: actor.userId, name: 'org_plugins.to_look' })
  if (!row) throw missing()
  if (row.came === 'marketplace' && row.marketplaceId) return env.db.withOrg(orgId, (tx) => enqueueLook(tx, { marketplaceId: row.marketplaceId!, only: row.name }), { userId: actor.userId, name: 'org_plugins.look_later' })
  if (row.came !== 'repository') throw conflict('no_source', 'This plugin comes from a file. Hand over a newer file.')
  await lookAtPlugin(env, orgId, id, actor.userId)
}

// ── marketplaces ─────────────────────────────────────────────────────────────

const oneMarket = async (tx: OrgTx, id: string): Promise<OrgPluginMarketplace> => {
  const [market] = await db.listMarkets(tx, id)
  if (!market) throw noMarket()
  return market
}

/** Reads its list at once, so that an address that is none is refused. Its plugins are read by a job, and the page shows them as they come. */
export async function addMarketplace(env: OrgPluginsEnv, orgId: string, actor: PluginActor, { address: said, forbid: isForbidden }: { address: string; forbid: boolean }): Promise<OrgPluginMarketplace> {
  const address = addressOf(said)
  let spot = { address: address.repository, ref: null as string | null, path: '' }
  let name = address.name
  if (!isForbidden) {
    const reading = await Reading.open(env, orgId, actor.userId, address)
    spot = reading.spot
    name = (await manifestOf(reading)).name
  }
  return env.db.withOrg(orgId, async (tx) => {
    await db.holdList(tx)
    const place = marketplaceAddressKey(spot.address)
    const there = await db.marketAt(tx, place)
    if (there) throw conflict('already_there', 'This marketplace is on the list already.', { marketplaceId: there })
    if ((await db.countMarkets(tx)) >= L.marketplaces) throw full('org_plugin_marketplaces', L.marketplaces, 'marketplaces')
    const id = Bun.randomUUIDv7()
    const at = new Date(env.now())
    await db.insertMarket(tx, { id, ...spot, place, name: name.slice(0, 200), standing: isForbidden ? 'forbidden' : null }, isForbidden ? null : new Date(at.getTime() + HELD_MS), actor.personId, at)
    if (isForbidden) await db.newStamp(tx, at)
    else await enqueueLook(tx, { marketplaceId: id })
    await record(env, tx, actor, 'org_plugin_marketplace.added', id, { marketplace: name.slice(0, 200), standing: isForbidden ? 'forbidden' : null })
    return oneMarket(tx, id)
  }, { userId: actor.userId, name: 'org_plugins.add_market' })
}

export async function updateMarketplace(env: OrgPluginsEnv, tx: OrgTx, actor: PluginActor, id: string, to: { standing: 'allowed' | 'forbidden' | null; expectedVersion: number }): Promise<OrgPluginMarketplace> {
  if (to.standing === 'allowed') byPerson(actor)
  await db.holdList(tx)
  const row = await db.findMarket(tx, id, true)
  if (!row) throw noMarket()
  if (row.revision !== to.expectedVersion) throw isOther(row.revision)
  if (to.standing === null && row.standing === 'forbidden') byPerson(actor)
  const at = new Date(env.now())
  const isNew = to.standing !== row.standing
  if (isNew) await db.saveMarketStanding(tx, id, to.standing, actor.personId, at)
  const allowed = to.standing === 'allowed' ? await db.allowRest(tx, id, actor.personId, at) : []
  if (isNew && to.standing === null) await db.waitRest(tx, id, actor.personId, at)
  if (!isNew && allowed.length === 0) return oneMarket(tx, id)
  await db.newStamp(tx, at)
  // it was forbidden from the start, so nobody has read it yet
  if (to.standing !== 'forbidden' && !row.readAt) await enqueueLook(tx, { marketplaceId: id })
  await record(env, tx, actor, 'org_plugin_marketplace.changed', id, { marketplace: row.name, standing: to.standing, standing_before: row.standing, plugins: allowed.length })
  return oneMarket(tx, id)
}

export async function lookAtMarketplaceNow(env: Pick<OrgPluginsEnv, 'now'>, tx: OrgTx, id: string): Promise<OrgPluginMarketplace> {
  const row = await db.findMarket(tx, id, true)
  if (!row) throw noMarket()
  if (row.standing === 'forbidden') throw conflict('marketplace_forbidden', 'This marketplace is forbidden, so nobody looks there.')
  const at = new Date(env.now())
  // somebody asked already, and that look goes on
  if (row.askedAt && at.getTime() - row.askedAt.getTime() < HELD_MS) return oneMarket(tx, id)
  await db.readAgain(tx, id, at)
  await enqueueLook(tx, { marketplaceId: id })
  return oneMarket(tx, id)
}

/** A plugin of which somebody said what holds stays, and is followed in its repository from then on. */
export async function removeMarketplace(env: OrgPluginsEnv, tx: OrgTx, actor: PluginActor, id: string, expectedVersion: number): Promise<void> {
  await db.holdList(tx)
  const row = await db.findMarket(tx, id, true)
  if (!row) throw noMarket()
  if (row.revision !== expectedVersion) throw isOther(row.revision)
  if (row.standing === 'forbidden') byPerson(actor)
  const at = new Date(env.now())
  const plugins = await db.pluginsOfMarket(tx, id)
  const [stay, go] = [plugins.filter(({ ownStanding }) => ownStanding), plugins.filter(({ ownStanding }) => !ownStanding)]
  for (const one of stay) await db.savePlace(tx, one.id, { ...one, came: 'repository', fileName: null, marketplaceId: null, next: new Date(at.getTime() + LOOK_EVERY_MS) })
  if (go.length > 0) for (const objectId of await db.deletePlugins(tx, go.map((one) => one.id))) await env.objects.delete(tx, tx.orgId, objectId)
  await db.deleteMarket(tx, id)
  await db.newStamp(tx, at)
  await record(env, tx, actor, 'org_plugin_marketplace.removed', id, { marketplace: row.name, removed: go.length, kept: stay.length })
}
