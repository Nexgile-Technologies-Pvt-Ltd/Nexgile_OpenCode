/**
 * The routes of the graph of the company map (GRF-1, `COMPANY_MAP_GRAPH_ROUTES`; docs/cloud/company-map-graph.md). Everybody gets the entries that `seenEntries` gives them, and the places of
 * those boxes only. Whoever may write also moves them, for everybody: where a box stands says nothing about the map, so nobody has to approve it and the audit log has no row of it.
 *
 * What somebody changes in the picture (GRF-2) goes the same way as what they write in the form: `saveTogether` of the store asks for the same rights and writes the same rows.
 */
import type { OrgTx } from '@nexgile/db'
import type { COMPANY_MAP_GRAPH_ROUTES, CompanyMapGraph, CompanyMapGraphPlaces } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { type DataEnv, dataEnv } from '../../data-connections/env.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { askerOf, mayApprove, mayWrite, type Viewer } from '../access.ts'
import { seenEntries } from '../counting.ts'
import { deciderOf } from '../routes.ts'
import { saveTogether } from '../service.ts'
import { facesOfKeys } from '../sources/store.ts'
import { viewerOf } from '../viewer.ts'
import { graphEntriesOf } from './answer.ts'
import { placesFor, toKeep } from './places.ts'
import { keepPlaces, namesOfOwners, readPlaces } from './store.ts'
import { textsFor } from './texts.ts'
import { tryLink } from './try-link.ts'

/** A page reads it once a minute, and after a change that it hears of. */
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** Each box that somebody lets go of is one. */
const MOVES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each asks two sources several times, and a page asks again when somebody chooses another field. */
const TRIES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const SAVES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

/** What somebody sees in the graph. An entry that two joined sources have stands in the one of the list. */
async function seenGraph(tx: OrgTx, viewer: Viewer): Promise<Pick<CompanyMapGraph, 'entries' | 'sources'>> {
  const seen = await seenEntries(tx, viewer)
  const named = [...new Set(graphEntriesOf(seen).flatMap(({ sources }) => sources))]
  const faces = new Map((await facesOfKeys(tx, askerOf(viewer), named)).map((face) => [face.key, face]))
  return { entries: graphEntriesOf(seen, (key) => faces.get(key)?.source ?? key), sources: Object.fromEntries([...faces.values()].map(({ source, name }) => [source, name])) }
}

export async function graphFor(tx: OrgTx, viewer: Viewer): Promise<CompanyMapGraph> {
  const { entries, sources } = await seenGraph(tx, viewer)
  const people = await namesOfOwners(tx, [...new Set(entries.flatMap(({ owner }) => (owner?.startsWith('person:') ? [owner] : [])))])
  return { entries, sources, people, places: placesFor(entries, await readPlaces(tx)), may: { write: viewer.isPerson && mayWrite(viewer), approve: viewer.isPerson && mayApprove(viewer) } }
}

/** Keeps the places of the boxes that the person has. One of a box that is not there for them is left out without a word, whether somebody else has it or not. */
export async function moveBoxes(tx: OrgTx, viewer: Viewer, { view, places }: CompanyMapGraphPlaces): Promise<void> {
  await keepPlaces(tx, view, toKeep((await seenGraph(tx, viewer)).entries, view, places))
}

export const companyMapGraphHandlers = (deps: AppDeps, data: DataEnv = dataEnv(deps)): Handlers<typeof COMPANY_MAP_GRAPH_ROUTES> => ({
  'companyMapGraph.get': { authz: { action: 'company_map.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null, handle: (ctx) => graphFor(orgScope(ctx).tx, viewerOf(ctx)) },
  'companyMapGraph.place': {
    authz: { action: 'company_map.write', orgFrom: 'params.orgId' },
    rateLimit: MOVES,
    audit: { none: 'where a box stands in the picture changes nothing in the map, and whoever moves the next one moves it again' },
    async handle(ctx, { body }) {
      await moveBoxes(orgScope(ctx).tx, viewerOf(ctx), body)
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
