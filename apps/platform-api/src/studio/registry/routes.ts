/**
 * The routes of the list of agents with what is noted about them (LIB-1, `STUDIO_REGISTRY_ROUTES`; docs/agents/agents-list.md). Every member reads
 * it and keeps views of their own. Whoever may change packages notes something and adds agents of other platforms. Owners and Admins decide
 * whether a release needs somebody who answers for each agent.
 */
import type { STUDIO_REGISTRY_ROUTES, StudioRegistryFilters } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { slugForFile } from '../../modules/orgs/file-name.ts'
import { runExportFileName } from '../../testing/run-csv.ts'
import { actorOf } from '../projects/routes.ts'
import { requireInProjects } from '../rights.ts'
import { agentPage } from './agent.ts'
import { registryCsv } from './csv.ts'
import { cardRules } from './env.ts'
import { changeField, deleteField, makeField } from './fields.ts'
import { choose, everything, listRegistry } from './list.ts'
import { deleteFolder, deleteView, keepView, listViews, makeFolder, note, record, registryOf, renameFolder, setSettings, type RegistryEnv } from './notes.ts'
import { offerValues, registryFields } from './offers.ts'
import { addOutside, changeOutside, deleteOutside, outsidePage, showCard } from './outside.ts'
import { lookValuesFile, takeValuesFile } from './values-file.ts'
import { notesOf, setValues, type Reader } from './values.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const FILES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each of them makes Studio ask an address that a person typed. */
const CARDS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.runtime.manage', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.registry.* audit row in the transaction of the change (none when nothing changed)' } as const
const OWN_VIEWS = { none: 'a view is a filter that a person keeps for themselves: nobody else sees it, and it changes no agent' } as const

/** One answer reads files for a part of a second only. A file with all agents waits for the rest, but not for ever. */
const ROUNDS = 40

async function allThatFit(tx: OrgTx, filters: StudioRegistryFilters, now: number) {
  let all = await everything(tx, now)
  for (let round = 1; all.waiting > 0 && round < ROUNDS; round++) all = await everything(tx, now)
  return { rows: choose(all, filters, now), fields: all.fields, isWhole: !all.isCut && all.waiting === 0 }
}

function readerOf(ctx: Parameters<typeof orgScope>[0]): Reader {
  return { userId: actorOf(ctx).userId, standing: orgScope(ctx).standing }
}

export function studioRegistryHandlers(deps: AppDeps): Handlers<typeof STUDIO_REGISTRY_ROUTES> {
  const env: RegistryEnv = { audit: deps.auditSink, now: deps.now }
  return {
    'studio.registry.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { query }) => listRegistry(orgScope(ctx).tx, query, readerOf(ctx), deps.now()) },
    'studio.registry.csv': {
      authz: { ...VIEW, transaction: 'authz-only' }, rateLimit: FILES, audit: { none: 'studio.registry.exported is recorded with the number of agents in the file' },
      async handle(ctx, { params, query: { separator, ...query } }) {
        const by = actorOf(ctx)
        const { rows, fields, isWhole, slug } = await deps.db.withOrg(params.orgId, async (tx) => {
          const chosen = await allThatFit(tx, query, deps.now())
          await record(env, tx, by, 'studio.registry.exported', registryOf(tx), { agents: chosen.rows.length })
          return { ...chosen, slug: await slugForFile(tx) }
        }, { userId: by.userId, name: 'studio.registry.csv' })
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: registryCsv(rows, fields, { separator, timeZone: query.timeZone }), contentType: 'text/csv; charset=utf-8', fileName: runExportFileName(`${slug} agents ${new Date(deps.now()).toISOString().slice(0, 10)}${isWhole ? '' : ' not all'}`) }
      },
    },
    'studio.registry.agent': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => agentPage(orgScope(ctx).tx, params.projectId, params.agent, deps.now()) },
    'studio.registry.note': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { body }) {
        const { tx, standing } = orgScope(ctx)
        const by = actorOf(ctx)
        const projects = body.agents.flatMap((ref) => ('projectId' in ref ? [ref.projectId] : []))
        await requireInProjects(tx, 'studio.package.edit', projects, { ...standing, userId: by.userId })
        return note(env, tx, by, body)
      },
    },
    'studio.registry.makeFolder': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => makeFolder(env, orgScope(ctx).tx, actorOf(ctx), body) },
    'studio.registry.renameFolder': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => renameFolder(env, orgScope(ctx).tx, actorOf(ctx), params.folderId, body) },
    'studio.registry.deleteFolder': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteFolder(env, orgScope(ctx).tx, actorOf(ctx), params.folderId)
        return undefined
      },
    },
    'studio.registry.addOutside': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => addOutside(env, orgScope(ctx).tx, actorOf(ctx), body) },
    'studio.registry.outside': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => outsidePage(orgScope(ctx).tx, params.outsideId) },
    'studio.registry.changeOutside': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => changeOutside(env, orgScope(ctx).tx, actorOf(ctx), params.outsideId, body) },
    'studio.registry.deleteOutside': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteOutside(env, orgScope(ctx).tx, actorOf(ctx), params.outsideId)
        return undefined
      },
    },
    'studio.registry.readCard': { authz: { ...EDIT, transaction: 'authz-only' }, rateLimit: CARDS, audit: { none: 'reads a card for a form and keeps nothing: adding the agent writes the audit row' }, handle: (_ctx, { body }) => showCard(body, cardRules()) },
    'studio.registry.views': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => listViews(orgScope(ctx).tx, actorOf(ctx).userId) },
    'studio.registry.keepView': { authz: VIEW, rateLimit: CHANGES, audit: OWN_VIEWS, handle: (ctx, { body }) => keepView(env, orgScope(ctx).tx, actorOf(ctx), body) },
    'studio.registry.deleteView': {
      authz: VIEW, rateLimit: CHANGES, audit: OWN_VIEWS,
      async handle(ctx, { params }) {
        await deleteView(orgScope(ctx).tx, actorOf(ctx).userId, params.viewId)
        return undefined
      },
    },
    'studio.registry.fields': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => registryFields(orgScope(ctx).tx, deps.now()) },
    'studio.registry.makeField': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => makeField(env, orgScope(ctx).tx, actorOf(ctx), body) },
    'studio.registry.changeField': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => changeField(env, orgScope(ctx).tx, actorOf(ctx), params.fieldId, body) },
    'studio.registry.deleteField': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteField(env, orgScope(ctx).tx, actorOf(ctx), params.fieldId)
        return undefined
      },
    },
    'studio.registry.agentNotes': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params: { projectId, agent } }) => notesOf(orgScope(ctx).tx, { projectId, agent }, readerOf(ctx)) },
    'studio.registry.outsideNotes': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params: { outsideId } }) => notesOf(orgScope(ctx).tx, { outsideId }, readerOf(ctx)) },
    'studio.registry.offerValues': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { query }) => offerValues(orgScope(ctx).tx, query, deps.now()) },
    'studio.registry.setValues': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => setValues(env, orgScope(ctx).tx, actorOf(ctx), readerOf(ctx), body) },
    'studio.registry.lookValuesFile': { authz: EDIT, rateLimit: FILES, audit: { none: 'reads a file for a look and keeps nothing: taking it in writes the audit row' }, handle: (ctx, { body }) => lookValuesFile(orgScope(ctx).tx, readerOf(ctx), body) },
    'studio.registry.takeValuesFile': { authz: EDIT, rateLimit: FILES, audit: OWN_ROWS, handle: (ctx, { body }) => takeValuesFile(env, orgScope(ctx).tx, actorOf(ctx), readerOf(ctx), body) },
    'studio.registry.settings': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => setSettings(env, orgScope(ctx).tx, actorOf(ctx), body) },
  }
}
