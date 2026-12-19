/**
 * The feedback routes (SAG-05 step 3, `packages/platform-client/src/schemas/specs-feedback.ts`): intake by members and
 * PLT-14 tokens, the inbox, an item and its triage, themes (and the work item or spec made from one), links, and the
 * form's settings. The public form's two routes are in public-form.ts, an item's files in attachments.ts, Suggest
 * themes and its proposals in theme-proposal-routes.ts. Quotes (FB-1): a theme's quotes, quoting an item's words in a
 * theme, and removing a quote.
 *
 * Who may do what is PLT-04's `feedback.read`, `feedback.triage` and `feedback.submit`, given by the resolvers of
 * authz.ts from the caller's role on the project (404 without one). Create work item and Create spec also need the
 * project's `specs.workItem.write` and `specs.spec.create` (SPC-01's check: 403 without them).
 *
 * Rate limits (step 2 and step 10): intake 120 an hour per token and 60 an hour per member (counted in the handler,
 * after an idempotent replay, which counts nothing), triage, theme, link and form writes 120 a minute per person,
 * reads 600 a minute.
 */
import { FEEDBACK_LIMITS, FEEDBACK_QUOTE_LIMITS, normalizeExternalUrl, themeKey, workItemKey, type SPECS_FEEDBACK_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { cut } from '../modules/identity/store.ts'
import { specsCheckOf } from '../specs/authz.ts'
import { actorOf, specsContext, traceProject } from '../specs/http.ts'
import { createSpec } from '../specs/store.ts'
import { workItemsContext } from '../specs/work-items/routes.ts'
import { createWorkItem } from '../specs/work-items/service.ts'
import {
  feedbackActionsOn,
  feedbackItemResource,
  feedbackLinkResource,
  feedbackProjectResource,
  feedbackQuoteResource,
  feedbackThemeResource,
  FEEDBACK_ITEM_RESOURCE,
  FEEDBACK_THEME_RESOURCE,
} from './authz.ts'
import { FEEDBACK_READS, MEMBER_POSTS, TOKEN_POSTS, TRIAGE_WRITES } from './limits.ts'
import { feedbackAttachmentHandlers } from './attachments.ts'
import { FEEDBACK_OWN_AUDIT, hitLimit, publicFormHandlers } from './public-form.ts'
import { themeProposalHandlers } from './theme-proposal-routes.ts'
import {
  addQuote,
  auditLink,
  checkItemFields,
  createFeedbackItem,
  createTheme,
  memberIntake,
  removeQuote,
  rotateForm,
  themeWorkItemPurpose,
  tokenIntake,
  triageItem,
  updateForm,
  updateTheme,
  type FeedbackActor,
  type FeedbackEnv,
} from './service.ts'
import {
  deleteLink,
  ensureForm,
  formJson,
  insertExternalLink,
  insertLink,
  itemJson,
  linkView,
  linksOf,
  listItems,
  listThemes,
  projectOfTarget,
  quoteCounts,
  quotesOfTheme,
  quoteView,
  readItem,
  readLink,
  readQuote,
  readTheme,
  themeCounts,
  themeExtras,
  themeItemNumbers,
  themeJson,
  themeLabelsOfProject,
  type LinkRow,
  type ThemeRow,
} from './store.ts'

/** The keys a work item made from a theme lists, at most (then "and N more"). */
export const THEME_WORK_ITEM_KEYS = 200

function feedbackEnv(deps: AppDeps, ctx: RequestContext): FeedbackEnv {
  return {
    audit: deps.auditSink,
    now: deps.now,
    requestId: ctx.requestId,
    log: ctx.log,
    onItem: (source) => deps.metrics.feedbackItems.inc({ source }),
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  }
}

/** The signed-in person a change is made by. */
function personOf(ctx: RequestContext): FeedbackActor {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { userId: ctx.principal.userId, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

/** The signed-in person reading (null for a token). */
const viewerOf = (ctx: RequestContext): string | null => (ctx.principal.kind === 'user' ? ctx.principal.userId : null)

/** Whether the caller may triage in the project (the submitter's name and email are shown only then). */
async function canTriage(ctx: RequestContext, tx: OrgTx, projectId: string): Promise<boolean> {
  if (ctx.principal.kind !== 'user') return false
  return Boolean((await feedbackActionsOn(tx, ctx.principal.userId, projectId))?.has('feedback.triage'))
}

async function themeDetail(tx: OrgTx, theme: ThemeRow) {
  const counts = await themeCounts(tx, [theme.id])
  const quotes = await quoteCounts(tx, [theme.id])
  const extras = await themeExtras(tx, [theme])
  const base = themeJson(theme, counts.get(theme.id) ?? { total: 0, new: 0, triaged: 0, planned: 0, done: 0, declined: 0, duplicate: 0 }, quotes.get(theme.id) ?? 0, extras.get(theme.id))
  return { ...base, brief: theme.brief, links: await linksOf(tx, 'theme', theme.id) }
}

async function liveTheme(ctx: RequestContext, tx: OrgTx, themeId: string, forUpdate = false): Promise<ThemeRow> {
  const theme = await readTheme(tx, themeId, { forUpdate })
  if (!theme) throw new ApiError('not_found')
  traceProject(ctx, theme.projectId)
  return theme
}

/** The organisation's slug and the project's key (for links back to the web app). */
async function projectPlace(tx: OrgTx, projectId: string): Promise<{ orgSlug: string; projectKey: string }> {
  const rows = await tx.named('feedback.project_place')<{ orgSlug: string; projectKey: string }>`
    select o.slug as "orgSlug", p.key as "projectKey" from spec_projects p join organizations o on o.id = p.org_id
    where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  if (!rows[0]) throw new ApiError('not_found')
  return rows[0]
}

/** The web app's page of a theme, by its key (`…/feedback/themes/THM-3`, as apps/web/src/specs/paths.ts routes it). */
export function themeUrl(publicUrl: string, place: { orgSlug: string; projectKey: string }, themeNumber: number): string {
  return `${publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(place.orgSlug)}/specs/${encodeURIComponent(place.projectKey)}/feedback/themes/${themeKey(themeNumber)}`
}

/** A spec made from a theme: its title as the name, or with the theme's key when that name is taken or has no letters. */
function specNamesFor(theme: ThemeRow): string[] {
  const key = themeKey(theme.number)
  return [theme.title, `${theme.title} (${key})`, `${key} ${theme.title}`]
}

export function feedbackHandlers(deps: AppDeps): Handlers<typeof SPECS_FEEDBACK_ROUTES> {
  const check = specsCheckOf(deps)
  return {
    ...publicFormHandlers(deps),
    ...feedbackAttachmentHandlers(deps),
    ...themeProposalHandlers(deps),

    'specs.feedback.submit': {
      authz: { action: 'feedback.submit', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      // a flood guard per person (or a token's owner); the step 2 limits are counted below
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const p = ctx.principal
        const intake = p.kind === 'api_token' ? tokenIntake(p.tokenId, p.userId) : p.kind === 'user' ? memberIntake(p.userId) : null
        if (!intake) throw new ApiError('forbidden')
        if (p.kind === 'api_token') await hitLimit(deps, 'token', TOKEN_POSTS, `token:${p.tokenId}`)
        else await hitLimit(deps, 'member', MEMBER_POSTS, `user:${intake.actorUserId}`)
        checkItemFields(body)
        const row = await createFeedbackItem(tx, feedbackEnv(deps, ctx), intake, params.projectId, body)
        return { item: { id: row.id, key: `FB-${row.number}` } }
      },
    },

    'specs.feedback.list': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        return listItems(tx, params.projectId, query)
      },
    },

    'specs.feedback.get': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackItemResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await readItem(tx, params.itemId)
        if (!row) throw new ApiError('not_found')
        traceProject(ctx, row.projectId)
        return { item: await itemJson(tx, row, await canTriage(ctx, tx, row.projectId), viewerOf(ctx)) }
      },
    },

    'specs.feedback.update': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackItemResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const person = personOf(ctx)
        const row = await triageItem(tx, feedbackEnv(deps, ctx), person, params.itemId, body)
        traceProject(ctx, row.projectId)
        return { item: await itemJson(tx, row, true, person.userId) }
      },
    },

    'specs.feedback.form': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        // the form is made (off, with its link) the first time someone who may change it opens its settings
        return formJson(await ensureForm(tx, params.projectId, new Date(deps.now())))
      },
    },

    'specs.feedback.updateForm': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        return formJson(await updateForm(tx, feedbackEnv(deps, ctx), personOf(ctx), params.projectId, body))
      },
    },

    'specs.feedback.rotateForm': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        return formJson(await rotateForm(tx, feedbackEnv(deps, ctx), personOf(ctx), params.projectId))
      },
    },

    'specs.themes.list': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const { sort, assignee, ...filters } = query
        // FB-2: `assignee=me` is the person asking (a token's or a client's person too); without one, nobody's
        const me = 'userId' in ctx.principal ? ctx.principal.userId : null
        const who = assignee === 'me' ? me : assignee
        const labels = await themeLabelsOfProject(tx, params.projectId)
        if (assignee === 'me' && !who) return { items: [], labels }
        return { items: await listThemes(tx, params.projectId, { ...filters, ...(who ? { assignee: who } : {}) }, sort), labels }
      },
    },

    'specs.themes.create': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const theme = await createTheme(tx, feedbackEnv(deps, ctx), personOf(ctx), params.projectId, body)
        return { theme: await themeDetail(tx, theme) }
      },
    },

    'specs.themes.get': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return { theme: await themeDetail(tx, await liveTheme(ctx, tx, params.themeId)) }
      },
    },

    'specs.themes.update': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const theme = await updateTheme(tx, feedbackEnv(deps, ctx), personOf(ctx), params.themeId, body)
        traceProject(ctx, theme.projectId)
        return { theme: await themeDetail(tx, theme) }
      },
    },

    'specs.themes.createWorkItem': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const person = personOf(ctx)
        const theme = await liveTheme(ctx, tx, params.themeId, true)
        const actor = actorOf(ctx)
        await check(tx, actor, 'workItem.write', { projectId: theme.projectId })
        const place = await projectPlace(tx, theme.projectId)
        const items = await themeItemNumbers(tx, theme.id, THEME_WORK_ITEM_KEYS)
        const purpose = themeWorkItemPurpose({
          description: theme.description,
          themeKey: themeKey(theme.number),
          themeUrl: themeUrl(deps.config.publicUrl, place, theme.number),
          itemNumbers: items.numbers,
          itemTotal: items.total,
        })
        const made = await createWorkItem(tx, workItemsContext(deps, ctx), actor, theme.projectId, { title: theme.title, type: 'feature', description: { purpose } })
        const { row } = await insertLink(tx, { projectId: theme.projectId, fromKind: 'theme', fromId: theme.id, toKind: 'work_item', toId: made.id, createdBy: person.userId, now: new Date(deps.now()) })
        await auditLink(tx, feedbackEnv(deps, ctx), person, 'feedback.link_added', row)
        const link = await linkView(tx, row.id)
        if (!link) throw new Error('feedback: the new link was not found')
        return { workItem: { id: made.id, key: workItemKey(place.projectKey, made.number) }, link }
      },
    },

    'specs.themes.createSpec': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const person = personOf(ctx)
        const theme = await liveTheme(ctx, tx, params.themeId, true)
        const actor = actorOf(ctx)
        await check(tx, actor, 'spec.create', { projectId: theme.projectId })
        const sctx = specsContext(deps, ctx)
        const description = theme.description ?? undefined
        let created: Awaited<ReturnType<typeof createSpec>> | null = null
        let lastError: unknown = null
        // the theme's title, else with its key (a taken name, or a title without letters or digits for a folder name)
        for (const name of specNamesFor(theme)) {
          try {
            created = await createSpec(tx, sctx, actor, theme.projectId, { name, type: body.type, description })
            break
          } catch (err) {
            const retry = err instanceof ApiError && (err.code === 'invalid_name' || (err.code === 'conflict' && (err.details as { reason?: string } | undefined)?.reason === 'slug_taken'))
            if (!retry) throw err
            lastError = err
          }
        }
        if (!created) throw lastError
        const { row } = await insertLink(tx, { projectId: theme.projectId, fromKind: 'theme', fromId: theme.id, toKind: 'spec', toId: created.spec.id, createdBy: person.userId, now: new Date(deps.now()) })
        await auditLink(tx, feedbackEnv(deps, ctx), person, 'feedback.link_added', row)
        const link = await linkView(tx, row.id)
        if (!link) throw new Error('feedback: the new link was not found')
        return { spec: { id: created.spec.id, slug: created.spec.slug }, link }
      },
    },

    'specs.feedbackLinks.create': {
      authz: {
        action: 'feedback.triage',
        orgFrom: 'params.orgId',
        resource: (i) => ({ type: i.body.fromKind === 'item' ? FEEDBACK_ITEM_RESOURCE : FEEDBACK_THEME_RESOURCE, id: i.body.fromId, orgId: i.params.orgId }),
      },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { body }) {
        const { tx } = orgScope(ctx)
        const person = personOf(ctx)
        // the row lock of the item or theme serialises the links added to it (one address once, the external limit)
        const from = body.fromKind === 'item' ? await readItem(tx, body.fromId, { forUpdate: true }) : await readTheme(tx, body.fromId, { forUpdate: true })
        if (!from) throw new ApiError('not_found')
        traceProject(ctx, from.projectId)
        const now = new Date(deps.now())
        let added: { row: LinkRow; created: boolean }
        if (body.toKind === 'external') {
          // WI-7: an https address, stored as `new URL(...).href` and never fetched
          const url = normalizeExternalUrl(body.url)
          if (!url) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.url', message: 'must be an https address with a host' }] })
          const out = await insertExternalLink(tx, { projectId: from.projectId, fromKind: body.fromKind, fromId: from.id, url, title: body.title ?? null, createdBy: person.userId, now })
          if ('full' in out) {
            const limit = body.fromKind === 'item' ? 'external_links_per_feedback_item' : 'external_links_per_theme'
            throw new ApiError('limit_reached', `The limit ${limit} (${FEEDBACK_LIMITS.externalLinks}) is reached.`, { details: { limit, max: FEEDBACK_LIMITS.externalLinks } })
          }
          added = out
        } else {
          // a spec or a work item of the same project (another project's, or one that is not there, is not found)
          if ((await projectOfTarget(tx, body.toKind, body.toId)) !== from.projectId) throw new ApiError('not_found', 'There is no such spec or work item in this project.')
          added = await insertLink(tx, { projectId: from.projectId, fromKind: body.fromKind, fromId: from.id, toKind: body.toKind, toId: body.toId, createdBy: person.userId, now })
        }
        const { row, created } = added
        if (created) await auditLink(tx, feedbackEnv(deps, ctx), person, 'feedback.link_added', row)
        const link = await linkView(tx, row.id)
        if (!link) throw new Error('feedback: the new link was not found')
        return { link }
      },
    },

    'specs.themeQuotes.list': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const theme = await liveTheme(ctx, tx, params.themeId)
        return quotesOfTheme(tx, theme.id, FEEDBACK_QUOTE_LIMITS.themePage)
      },
    },

    'specs.themeQuotes.create': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const person = personOf(ctx)
        const theme = await liveTheme(ctx, tx, params.themeId)
        const { row } = await addQuote(tx, feedbackEnv(deps, ctx), person, theme, body)
        const quote = await quoteView(tx, row.id)
        if (!quote) throw new Error('feedback: the new quote was not found')
        return { quote }
      },
    },

    'specs.themeQuotes.delete': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackQuoteResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const person = personOf(ctx)
        const row = await readQuote(tx, params.quoteId)
        if (!row) throw new ApiError('not_found')
        traceProject(ctx, row.projectId)
        await removeQuote(tx, feedbackEnv(deps, ctx), person, row)
        return { deleted: true as const }
      },
    },

    'specs.feedbackLinks.delete': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackLinkResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const person = personOf(ctx)
        const row = await readLink(tx, params.linkId)
        if (!row) throw new ApiError('not_found')
        traceProject(ctx, row.projectId)
        if (!(await deleteLink(tx, row.id))) throw new ApiError('not_found')
        await auditLink(tx, feedbackEnv(deps, ctx), person, 'feedback.link_removed', row)
        return { deleted: true as const }
      },
    },
  }
}
