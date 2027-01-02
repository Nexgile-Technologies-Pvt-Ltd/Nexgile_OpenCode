/**
 * The routes of the graph of the company map (GRF-1, `COMPANY_MAP_GRAPH_ROUTES`; docs/cloud/company-map-graph.md). Everybody gets the entries that `seenEntries` gives them, and the places of
 * those boxes only. Whoever may write also moves them, for everybody: where a box stands says nothing about the map, so nobody has to approve it and the audit log has no row of it.
 *
 * What somebody changes in the picture (GRF-2) goes the same way as what they write in the form: `saveTogether` of the store asks for the same rights and writes the same rows.
 */
import type { OrgTx } from '@nexgile/db'
import { GRAPH_KINDS, graphKey, hasWords, shortOf } from '@nexgile/agent-ontology/graph'
import { COMPANY_MAP_GRAPH_LIMITS, type COMPANY_MAP_GRAPH_ROUTES, type CompanyMapGraph, type CompanyMapGraphFound, type CompanyMapGraphPlaces } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { type DataEnv, dataEnv } from '../../data-connections/env.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { mayApprove, mayWrite, type Viewer } from '../access.ts'
import { type SeenEntry, seenEntries, seenEntry } from '../counting.ts'
import { keyOfName } from '../needs.ts'
import { SignedIn } from '../people.ts'
import { deciderOf } from '../routes.ts'
import { saveTogether } from '../service.ts'
import { viewerOf } from '../viewer.ts'
import { withFaces } from './faces.ts'
import { tellLook } from './looking.ts'
import { partsFor } from './parts.ts'
import { placesFor, toKeep } from './places.ts'
import { keepPlaces, namesOfOwners, readPlaces } from './store.ts'
import { textsFor } from './texts.ts'
import { tryLink } from './try-link.ts'

/** A page reads it once a minute, and after a change that it hears of. */
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** What is in the boxes that somebody looks at, whenever the picture rests. */
const PARTS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Each word that somebody stops at while they type. */
const FINDS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each box that somebody lets go of is one. */
const MOVES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each entry that somebody opens, and one in half a minute for each of their windows. */
const LOOKS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each asks two sources several times, and a page asks again when somebody chooses another field. */
const TRIES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const SAVES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const seenGraph = async (tx: OrgTx, viewer: Viewer): Promise<Pick<CompanyMapGraph, 'entries' | 'sources'>> => withFaces(tx, viewer, await seenEntries(tx, viewer))
/** What the picture has no box for, so that the page counts the same entries as the list does. */
function besideGraph(seen: readonly Pick<SeenEntry, 'kind' | 'state' | 'leaving' | 'proposed'>[]): Pick<CompanyMapGraph, 'beside'> {
  const others = seen.filter(({ kind, state }) => state !== 'removed' && !(GRAPH_KINDS as readonly string[]).includes(kind))
  return others.length === 0 ? {} : { beside: { entries: others.length, waiting: others.filter(({ state, leaving, proposed }) => state !== 'approved' || leaving || proposed).length } }
}

export async function graphFor(tx: OrgTx, viewer: Viewer): Promise<CompanyMapGraph> {
  const seen = await seenEntries(tx, viewer)
  const { entries, sources } = await withFaces(tx, viewer, seen)
  const people = await namesOfOwners(tx, [...new Set(entries.flatMap(({ owner }) => (owner?.startsWith('person:') ? [owner] : [])))])
  const isShort = entries.length > COMPANY_MAP_GRAPH_LIMITS.whole
  return {
    entries: isShort ? entries.map(shortOf) : entries, sources, people, places: placesFor(entries, await readPlaces(tx)),
    may: { write: viewer.isPerson && mayWrite(viewer), approve: viewer.isPerson && mayApprove(viewer) }, ...(isShort && { short: true }), ...besideGraph(seen),
  }
}

/** Looks in what this person sees of each entry, and nowhere else: a field of a part that is closed for them does not say that it is there. */
async function foundIn(tx: OrgTx, viewer: Viewer, words: string): Promise<CompanyMapGraphFound> {
  const keys = (await seenGraph(tx, viewer)).entries.filter(hasWords(words)).map(graphKey)
  const { found } = COMPANY_MAP_GRAPH_LIMITS
  return { keys: keys.slice(0, found), ...(keys.length > found && { more: true }) }
}

/** Keeps the places of the boxes that the person has. One of a box that is not there for them is left out without a word, whether somebody else has it or not. */
export async function moveBoxes(tx: OrgTx, viewer: Viewer, { view, places }: CompanyMapGraphPlaces): Promise<void> {
  // a group is there when something in it is, which only the whole map knows; of a few boxes it is enough to read them
  const keys = places.map(({ key }) => key)
  const isFew = keys.length <= COMPANY_MAP_GRAPH_LIMITS.textsOf && !keys.some((key) => key.startsWith('group/'))
  const { entries } = isFew ? await partsFor(tx, viewer, { of: keys }) : await seenGraph(tx, viewer)
  await keepPlaces(tx, view, toKeep(entries, view, places))
}

export const companyMapGraphHandlers = (deps: AppDeps, data: DataEnv = dataEnv(deps)): Handlers<typeof COMPANY_MAP_GRAPH_ROUTES> => ({
  'companyMapGraph.get': { authz: { action: 'company_map.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null, handle: (ctx) => graphFor(orgScope(ctx).tx, viewerOf(ctx)) },
  'companyMapGraph.parts': { authz: { action: 'company_map.read', orgFrom: 'params.orgId' }, rateLimit: PARTS, audit: null, handle: (ctx, { query }) => partsFor(orgScope(ctx).tx, viewerOf(ctx), query) },
  'companyMapGraph.find': { authz: { action: 'company_map.read', orgFrom: 'params.orgId' }, rateLimit: FINDS, audit: null, handle: (ctx, { query }) => foundIn(orgScope(ctx).tx, viewerOf(ctx), query.words) },
  'companyMapGraph.place': {
    authz: { action: 'company_map.write', orgFrom: 'params.orgId' },
    rateLimit: MOVES,
    audit: { none: 'where a box stands in the picture changes nothing in the map, and whoever moves the next one moves it again' },
    async handle(ctx, { body }) {
      await moveBoxes(orgScope(ctx).tx, viewerOf(ctx), body)
      return undefined
    },
  },
  'companyMapGraph.here': {
    authz: { action: 'company_map.read', orgFrom: 'params.orgId' },
    rateLimit: LOOKS,
    audit: { none: 'who looks at the picture is kept nowhere, and is over when they close it' },
    async handle(ctx, { params: { orgId }, body: { window, entry, gone } }) {
      const { tx } = orgScope(ctx)
      const { userId } = SignedIn.of(ctx)
      const isThere = entry !== null && !gone && (await seenEntry(tx, viewerOf(ctx), keyOfName(entry))) !== null
      await tellLook(tx, { orgId, userId, window, entry: isThere ? entry : null }, gone === true)
      return undefined
    },
  },
  'companyMapGraph.texts': { authz: { action: 'company_map.write', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null, handle: (ctx, { query }) => textsFor(orgScope(ctx).tx, viewerOf(ctx), query.of) },
  'companyMapGraph.tryLink': {
    // it waits for the sources, and holds no transaction while it does
    authz: { action: 'company_map.write', orgFrom: 'params.orgId', transaction: 'authz-only' },
    rateLimit: TRIES,
    audit: { none: 'every question to a source is written there with what became of it (data.asked); the try itself changes nothing' },
    handle(ctx, { params, body }) {
      const { userId } = deciderOf(ctx).person
      return tryLink(data, { orgId: params.orgId, userId, manages: memberAllows(ctx.org!.standing, 'data.manage') }, body, ctx.signal)
    },
  },
  'companyMapGraph.save': {
    authz: { action: 'company_map.write', orgFrom: 'params.orgId' },
    rateLimit: SAVES,
    audit: { none: 'writes its own company_map.* rows in the transaction of the save, one for each entry' },
    handle: (ctx, { body }) => saveTogether({ audit: deps.auditSink, now: deps.now }, orgScope(ctx).tx, deciderOf(ctx), body),
  },
})
