/**
 * Reading plugins from where they stand, and looking there again (CTL-14): when somebody adds one, when somebody asks for it, and once a day by itself. A look
 * only ever adds a version that waits: workspaces get it when an administrator took it over, after reading what it changes.
 *
 * Each plugin of a marketplace is kept as soon as it was read, so a look that broke off goes on where it was; and while the folder of one looks as it did the
 * last time, no file of it is read (`seen`).
 */
import type { OrgTx } from '@nexgile/db'
import { ORG_PLUGIN_BUNDLE_TYPE, ORG_PLUGIN_LIMITS as L, type OrgPluginProblem } from '@nexgile/platform-client'
import type { MarketplacePlugin } from '@nexgile/shared/marketplaces/manifest'
import { PluginBundleError } from '@nexgile/shared/plugins/bundle'
import { toPluginName } from '@nexgile/shared/plugins/paths'
import { ApiError } from '../../http/errors.ts'
import type { LookEnv } from '../../studio/skills/from/follow.ts'
import type { ObjectsService } from '../storage/objects-service.ts'
import type { CheckedPlugin, PluginGiven } from './check.ts'
import type { PluginNotices } from './notices.ts'
import { PLUGIN_BUNDLE_CLASS, pluginBundleOwnerRef } from './object-class.ts'
import { addressOf, behindOf, manifestOf, placeOfEntry, Reading } from './places.ts'
import * as db from './store.ts'
import { PluginRefused, readPlugin } from './thread.ts'

const HOUR = 3_600_000
export const LOOK_EVERY_MS = 24 * HOUR
/** Plugins of one marketplace that are read beside each other. */
const AT_ONCE = 4
/** A change of how a folder is read asks for reading it once more. */
const SEEN = '1'

export interface PluginLookEnv extends LookEnv {
  objects: Pick<ObjectsService, 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload' | 'delete'>
  notices: PluginNotices
}

// ── keeping a version ────────────────────────────────────────────────────────

/** Nothing is kept, and the upload is given up: what was read is what stands there already. */
class SameAsBefore extends Error {
  constructor(readonly pluginId: string, readonly number: number) {
    super('the same as before')
  }
}

export interface Kept {
  pluginId: string
  number: number
  isNew: boolean
}
/**
 * Keeps what was read as the next version. `of` says in the same transaction to which plugin it belongs, or refuses. The same files twice are one version, also
 * when two people hand them over at the same moment.
 */
export async function keepVersion(env: PluginLookEnv, orgId: string, by: { personId: string | null; userId: string | null }, plugin: CheckedPlugin, commit: string | null, of: (tx: OrgTx) => Promise<{ id: string; newest: number; standing: db.PluginRow['standing'] }>, then: (tx: OrgTx, kept: Kept) => Promise<void>): Promise<Kept> {
  const sizeBytes = plugin.tar.byteLength
  const ref = await env.objects.beginServerUpload({ orgId, class: PLUGIN_BUNDLE_CLASS, contentType: ORG_PLUGIN_BUNDLE_TYPE })
  let kept: Kept | null = null
  try {
    await env.objects.putServerPart(ref, 1, plugin.tar, sizeBytes)
    await env.objects.finishServerUpload(
      { ...ref, partCount: 1, sizeBytes, sha256: plugin.sha256, fileName: `${plugin.name}.tar`, contentType: ORG_PLUGIN_BUNDLE_TYPE, createdBy: by.personId, lock: db.holdList },
      async (tx, object) => {
        const { id, newest, standing } = await of(tx)
        if (newest > 0 && (await db.contentOf(tx, id, newest)) === plugin.contentHash) throw new SameAsBefore(id, newest)
        const number = newest + 1
        await tx.named('org_plugins.bundle_owner')`update objects set owner_ref = ${pluginBundleOwnerRef(id, number)} where id = ${object.id} and org_id = ${tx.orgId}`
        const at = new Date(env.now())
        await db.insertVersion(tx, { pluginId: id, number, commit, objectId: object.id, plugin }, by.personId, at)
        // workspaces know it by its newest files too
        if (standing === 'forbidden') await db.newStamp(tx, at)
        for (const old of await db.dropOldVersions(tx, id)) await env.objects.delete(tx, orgId, old)
        kept = { pluginId: id, number, isNew: true }
        await then(tx, kept)
      },
    )
  } catch (error) {
    await env.objects.abortServerUpload(ref).catch(() => undefined)
    if (!(error instanceof SameAsBefore)) throw error
    const same: Kept = { pluginId: error.pluginId, number: error.number, isNew: false }
    await env.db.withOrg(orgId, (tx) => then(tx, same), { ...(by.userId && { userId: by.userId }), name: 'org_plugins.same' })
    return same
  }
  return kept!
}

// ── reading one ──────────────────────────────────────────────────────────────

export interface ReadThere {
  plugin: CheckedPlugin
  spot: { address: string; ref: string | null; path: string }
  commit: string
  seen: string
}

const inWords = async (given: PluginGiven | Promise<PluginGiven>): Promise<CheckedPlugin> => {
  try {
    return await readPlugin(await given)
  } catch (error) {
    throw error instanceof PluginBundleError ? new PluginRefused({ reason: error.reason, words: error.message, ...(error.file !== undefined && { file: error.file }) }) : error
  }
}
const nameIn = (spot: { path: string }, place: { name: string }): string => toPluginName(spot.path.split('/').at(-1) || place.name.split('/').at(-1)!)

/** The one plugin behind an address that a person gave. */
/** `at`: the branch, tag or commit and the folder said apart from the address, as a program knows them. */
export async function readPluginAt(env: LookEnv, orgId: string, userId: string, said: string, { ref, path }: { ref?: string | undefined; path?: string | undefined } = {}): Promise<ReadThere> {
  const address = addressOf(said)
  const reading = await Reading.open(env, orgId, userId, address, ref === undefined && path === undefined ? address.behind : behindOf({ ref: ref ?? null, path: path ?? '' }))
  let at = ''
  const plugin = await inWords((async (): Promise<PluginGiven> => {
    const { folder, files } = await reading.plugin(reading.spot.path, false)
    at = folder
    return { kind: 'folder', files, fallback: nameIn({ path: folder }, reading.place), entry: null }
  })())
  return { plugin, spot: { ...reading.spot, path: at }, commit: reading.commit, seen: `${SEEN}:${await reading.lookOf(at)}` }
}

// ── looking again ────────────────────────────────────────────────────────────

/** Why a place gave nothing, for the page. Null: that is no word about the place, but a mistake of ours. */
export function problemOf(error: unknown, at: Date, before: OrgPluginProblem | null): OrgPluginProblem | null {
  const say = (code: OrgPluginProblem['code'], words: string): OrgPluginProblem => ({ code, words: words.slice(0, 600), at: before?.code === code ? before.at : at.toISOString() })
  if (error instanceof PluginRefused) return say('refused', error.message)
  if (error instanceof PluginBundleError) return say('refused', error.message)
  if (!(error instanceof ApiError)) return null
  const reason = (error.details as { reason?: string } | undefined)?.reason
  if (error.code === 'not_found' || reason === 'no_marketplace' || reason === 'repository_removed' || reason === 'no_branch') return say('gone', error.message)
  return say('not_read', error.message)
}
/** After 1, 2, 4, … hours, and then once a day. */
export const nextAfter = (at: Date, tries: number): Date => new Date(at.getTime() + (tries === 0 ? LOOK_EVERY_MS : Math.min(LOOK_EVERY_MS, HOUR * 2 ** Math.min(tries - 1, 5))))

/** Looks at a plugin that stands in a repository of its own. */
export async function lookAtPlugin(env: PluginLookEnv, orgId: string, pluginId: string, userId: string | null = null): Promise<void> {
  const row = await env.db.withOrg(orgId, (tx) => db.findPlugin(tx, { id: pluginId }), { name: 'org_plugins.look_at' })
  if (!row || row.came !== 'repository' || row.address === null) return
  const at = new Date(env.now())
  try {
    const reading = await Reading.open(env, orgId, userId, addressOf(row.address), behindOf(row))
    const seen = `${SEEN}:${await reading.lookOf(row.path)}`
    const isSame = seen === row.seen
    if (!isSame) {
      const { files } = await reading.plugin(row.path, true)
      await keepNext(env, orgId, row, await inWords({ kind: 'folder', files, fallback: row.name, entry: null }), reading.commit)
    }
    await env.db.withOrg(orgId, (tx) => db.saveLook(tx, pluginId, { seen, problem: null, tries: 0, next: nextAfter(at, 0) }), { name: 'org_plugins.looked' })
  } catch (error) {
    await failed(env, orgId, row, error, at)
  }
}

async function failed(env: PluginLookEnv, orgId: string, row: db.PluginRow, error: unknown, at: Date): Promise<void> {
  const problem = problemOf(error, at, row.problem)
  if (!problem) throw error
  const tries = row.tries + 1
  await env.db.withOrg(orgId, async (tx) => {
    await db.saveLook(tx, row.id, { problem, tries, next: row.came === 'repository' ? nextAfter(at, tries) : null })
    await env.notices.place(tx, { id: row.id, name: row.name, isMarketplace: false }, problem, tries)
  }, { name: 'org_plugins.not_looked' })
}

/** The next version of a plugin that is here already. It waits, and who may take it over hears of it. */
async function keepNext(env: PluginLookEnv, orgId: string, row: Pick<db.PluginRow, 'id' | 'name'>, plugin: CheckedPlugin, commit: string): Promise<Kept> {
  if (plugin.name !== row.name) throw new PluginRefused({ reason: 'name', words: `This plugin is called ${plugin.name} now, and no longer ${row.name}. Add it under its new name.` })
  return keepVersion(env, orgId, { personId: null, userId: null }, plugin, commit, async (tx) => {
    const now = await db.findPlugin(tx, { id: row.id }, true)
    if (!now) throw new ApiError('not_found')
    return now
  }, async (tx, { number, isNew }) => {
    if (isNew) await env.notices.versions(tx, [{ id: row.id, name: row.name, number, version: plugin.version }], null)
  })
}

const notFound = (error: unknown): boolean => error instanceof ApiError && error.code === 'not_found' && error.details === undefined

/** Looks at a marketplace: its list, and each plugin on it. `only`: one of them. */
export async function lookAtMarketplace(env: PluginLookEnv, orgId: string, marketplaceId: string, { userId = null, only, signal }: { userId?: string | null; only?: string; signal?: AbortSignal } = {}): Promise<void> {
  const { market, known } = await env.db.withOrg(orgId, async (tx) => ({ market: await db.findMarket(tx, marketplaceId), known: await db.pluginsOfMarket(tx, marketplaceId) }), { name: 'org_plugins.look_at_market' })
  if (!market || market.standing === 'forbidden') return
  const at = new Date(env.now())
  let reading: Reading
  let listed: Awaited<ReturnType<typeof manifestOf>>
  try {
    reading = await Reading.open(env, orgId, userId, addressOf(market.address), behindOf(market))
    listed = await manifestOf(reading)
  } catch (error) {
    const problem = problemOf(error, at, market.problem)
    if (!problem) throw error
    const tries = market.tries + 1
    await env.db.withOrg(orgId, async (tx) => {
      await db.saveMarketLook(tx, market.id, { name: null, leftOut: null, problem, tries, readAt: null, next: nextAfter(at, tries) })
      await env.notices.place(tx, { id: market.id, name: market.name, isMarketplace: true }, problem, tries)
    }, { name: 'org_plugins.market_not_looked' })
    return
  }
  const leftOut: Array<{ name: string; words: string }> = listed.warnings.map((words) => ({ name: /^"([^"]+)"/.exec(words)?.[1]?.slice(0, 200) ?? '', words: words.slice(0, 600) }))
  const entries = listed.plugins.slice(0, L.ofMarketplace).filter(({ name }) => only === undefined || toPluginName(name) === only || name === only)
  if (listed.plugins.length > L.ofMarketplace) leftOut.push({ name: '', words: `This marketplace has ${listed.plugins.length} plugins. The first ${L.ofMarketplace} are read.` })
  const byName = new Map(known.map((row) => [row.name, row]))
  const others = new Map<string, Promise<Reading>>()
  const there = new Set<string>()
  const rest = [...entries]
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let entry = rest.shift(); entry && !signal?.aborted; entry = rest.shift()) {
      try {
        there.add(await lookAtEntry(env, orgId, userId, market, reading, entry, byName, others))
      } catch (error) {
        if (notFound(error)) return
        const problem = problemOf(error, at, byName.get(entry.name)?.problem ?? null)
        if (!problem) throw error
        leftOut.push({ name: entry.name.slice(0, 200), words: problem.words })
        const row = byName.get(toPluginName(entry.name))
        if (row) {
          there.add(row.name)
          await failed(env, orgId, row, error, at)
        }
      }
    }
  }))
  if (signal?.aborted) return
  const gone: OrgPluginProblem = { code: 'gone', words: 'This plugin is not in its marketplace any more. The version that is used stays.', at: at.toISOString() }
  await env.db.withOrg(orgId, async (tx) => {
    for (const row of known) if (!there.has(row.name) && (only === undefined || only === row.name) && row.problem?.code !== 'gone') await db.saveLook(tx, row.id, { problem: gone, tries: row.tries + 1, next: null })
    if (only !== undefined) return
    await db.saveMarketLook(tx, market.id, { name: listed.name.slice(0, 200), leftOut: leftOut.slice(0, L.ofMarketplace), problem: null, tries: 0, readAt: at, next: nextAfter(at, 0) })
    const found = await db.newlyTold(tx, market.id)
    // who added it looks at the page right now, and needs no message about what stands there
    if (market.readAt) await env.notices.versions(tx, found.filter(({ waits }) => waits), listed.name.slice(0, 200))
  }, { name: 'org_plugins.market_looked' })
}

async function lookAtEntry(env: PluginLookEnv, orgId: string, userId: string | null, market: db.MarketRow, listing: Reading, entry: MarketplacePlugin, known: ReadonlyMap<string, db.PluginRow>, others: Map<string, Promise<Reading>>): Promise<string> {
  const { reading, folder } = await placeOfEntry(env, orgId, userId, listing, entry, others)
  // the entry itself can be the manifest of the plugin
  const seen = `${SEEN}:${Bun.hash(JSON.stringify(entry.raw)).toString(36)}:${await reading.lookOf(folder)}`
  const before = [...known.values()].find((row) => row.seen === seen && row.path === folder)
  if (before && before.problem === null) return before.name
  const { files } = await reading.plugin(folder, true)
  if (files.length === 0) throw new PluginRefused({ reason: 'no_plugin', words: `The folder "${folder}" of this plugin is not there, or it is empty.` })
  const plugin = await inWords({ kind: 'folder', files, fallback: toPluginName(entry.name), entry })
  const at = new Date(env.now())
  await keepVersion(env, orgId, { personId: null, userId: null }, plugin, reading.commit, async (tx) => {
    const row = await db.findPlugin(tx, { name: plugin.name }, true)
    if (row && row.marketplaceId === market.id) return row
    // only its name was forbidden so far: now it is known what it is
    if (row && row.came === 'nowhere') {
      await db.savePlace(tx, row.id, { came: 'marketplace', fileName: null, address: reading.spot.address, ref: reading.spot.ref, path: folder, marketplaceId: market.id, next: null })
      return row
    }
    if (row) throw new PluginRefused({ reason: 'name', words: `There is a plugin "${plugin.name}" already, and it comes from somewhere else. Two cannot have one name.` })
    if (!(await db.findMarket(tx, market.id))) throw new ApiError('not_found')
    if ((await db.countPlugins(tx)) >= L.plugins) throw new PluginRefused({ reason: 'too_many_files', words: `The list of an organisation can have at most ${L.plugins} plugins.` })
    const id = Bun.randomUUIDv7()
    await db.insertPlugin(tx, { id, name: plugin.name, description: plugin.description, standing: null, came: 'marketplace', fileName: null, address: reading.spot.address, ref: reading.spot.ref, path: folder, marketplaceId: market.id, next: null }, null, at)
    return { id, newest: 0, standing: null }
  }, (tx, { pluginId }) => db.saveLook(tx, pluginId, { seen, problem: null, tries: 0, next: null }))
  return plugin.name
}
