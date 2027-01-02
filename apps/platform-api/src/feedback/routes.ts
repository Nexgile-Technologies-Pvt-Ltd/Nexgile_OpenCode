/**
 * The feedback routes (SAG-05 step 3, `packages/platform-client/src/schemas/specs-feedback.ts`): intake by members and
 * PLT-14 tokens, the inbox, an item and its triage, themes (and the work item or spec made from one), links, and the
 * form's settings. The public form's two routes are in public-form.ts, an item's files in attachments.ts, Suggest
 * themes and its proposals in theme-proposal-routes.ts, the senders of a customer's own application in senders.ts and its
 * messages in send.ts (BTN-1), the work item for an agent and test messages in connect.ts, forwarded emails in mail/ (BTN-3), the alarms of a monitoring tool and their address in alarms/ (BTN-4). Quotes (FB-1): a theme's quotes, quoting an item's words in a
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
import { FEEDBACK_LIMITS, FEEDBACK_QUOTE_LIMITS, normalizeExternalUrl, REQUIREMENT_SOURCE_LIMITS, themeKey, workItemKey, type SPECS_FEEDBACK_ALARM_ROUTES, type SPECS_FEEDBACK_MAIL_ROUTES, type SPECS_FEEDBACK_ROUTES, type SPECS_FEEDBACK_SENDER_ROUTES, type ThemeFixWay } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { resolveSourceAnchor, sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { decide, orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { cut } from '../modules/identity/store.ts'
import { specsCheckOf } from '../specs/authz.ts'
import { actorOf, specsContext, traceProject } from '../specs/http.ts'
import { checkSourceTarget, insertSources, readerOf, recordSourcesAdded, requirementSourcesEnv, sourcesOn } from '../specs/requirement-sources.ts'
import { createSpec, getProject } from '../specs/store.ts'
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
import { alarmAddressHandlers } from './alarms/address.ts'
import { alarmHandlers } from './alarms/receive.ts'
import { alarmsOfThemes } from './alarms/view.ts'
import { answeredOf, THEME_WORK_ITEM_KEYS, themeNext, whoMayStart } from './answers.ts'
import { caseIntroduction, caseOfTheme, caseStatement, caseStates, THEME_CASES_FLAG } from './cases.ts'
import { coverageOf, coverWord, peopleBehind, reportsAround } from './evidence.ts'
import { FEEDBACK_READS, MEMBER_POSTS, TOKEN_POSTS, TRIAGE_WRITES } from './limits.ts'
import { feedbackAttachmentHandlers } from './attachments.ts'
import { FEEDBACK_OWN_AUDIT, hitLimit, publicFormHandlers } from './public-form.ts'
import { feedbackConnectHandlers } from './connect.ts'
import { feedbackMailHandlers } from './mail/address.ts'
import { sendFeedbackHandlers } from './send.ts'
import { feedbackSenderHandlers } from './senders.ts'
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
  itemsAround,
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
import { holdMessage, liveState, markLive, takeBackLive, tellFromPage, toldBefore, TOLD_FLAG, type LiveEnv } from './live.ts'
import { livesOfList } from './lives.ts'
import { auditForgotten, forgetSender } from './told.ts'
import { agentProblemOf, verdictEnvOf } from './verdict-work.ts'
import { verdictState, verdictWords } from './verdicts.ts'

export function feedbackEnv(deps: AppDeps, ctx: RequestContext): FeedbackEnv {
  return {
    audit: deps.auditSink,
    now: deps.now,
    requestId: ctx.requestId,
    log: ctx.log,
    onItem: (source) => deps.metrics.feedbackItems.inc({ source }),
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  }
}

/** What following a theme that is live needs: the same, who is notified, and what is switched on (FDB-3). */
function liveEnv(deps: AppDeps, ctx: RequestContext): LiveEnv {
  return { feedback: feedbackEnv(deps, ctx), notifier: deps.notifier, flagEnabled: (key, about) => deps.flags.isEnabled(key, about) }
}

/** The signed-in person a change is made by. */
export function personOf(ctx: RequestContext): FeedbackActor {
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

/** SCP-8: whether cases are on for the caller. */
const casesOn = (deps: AppDeps, ctx: RequestContext, orgId: string): boolean =>
  deps.flags.isEnabled(THEME_CASES_FLAG, { orgId, ...('userId' in ctx.principal && ctx.principal.userId ? { userId: ctx.principal.userId } : {}) })

async function themeDetail(deps: AppDeps, ctx: RequestContext, tx: OrgTx, theme: ThemeRow) {
  const counts = await themeCounts(tx, [theme.id])
  const quotes = await quoteCounts(tx, [theme.id])
  const extras = await themeExtras(tx, [theme])
  const base = themeJson(theme, counts.get(theme.id) ?? { total: 0, new: 0, triaged: 0, planned: 0, done: 0, declined: 0, duplicate: 0 }, quotes.get(theme.id) ?? 0, extras.get(theme.id))
  const businessCase = await caseOfTheme(tx, theme.id, deps.now())
  const covering = (await coverageOf(tx, theme.projectId, [theme.id])).get(theme.id)!
  const next = await themeNext(tx, theme, deps.now(), await fixWayOf(deps, ctx, tx, theme), covering.item)
  const triager = (await canTriage(ctx, tx, theme.projectId)) ? viewerOf(ctx) : null
  const live = await liveState(tx, theme, { viewer: triager, mayTell: triager !== null && deps.flags.isEnabled(TOLD_FLAG, { orgId: tx.orgId, userId: triager }), now: deps.now() })
  const look = await verdictState(tx, theme.id, agentProblemOf(tx, verdictEnvOf(deps), theme.projectId))
  return {
    ...base,
    caseState: businessCase?.state ?? null,
    verdict: look.verdict?.verdict ?? null,
    people: next.often.people,
    peopleThisWeek: next.often.weeks.at(-1)!.people,
    alarms: (await alarmsOfThemes(tx, [theme.id])).get(theme.id) ?? null,
    cover: coverWord(covering),
    answered: next.current && { answer: next.current.answer, lookAgainOn: next.current.lookAgainOn, decidedAt: next.current.decidedAt },
    look,
    next,
    brief: theme.brief,
    links: await linksOf(tx, 'theme', theme.id),
    liveSince: live.now?.since ?? null,
    cameBack: live.back !== null,
    live,
    case: businessCase,
    casesOn: casesOn(deps, ctx, tx.orgId),
  }
}

/** FDB-3: a change to whether the theme is live, under its row lock; answers the theme as it is then. */
async function changeLive(deps: AppDeps, ctx: RequestContext, themeId: string, change: (tx: OrgTx, theme: ThemeRow) => Promise<void>) {
  const { tx } = orgScope(ctx)
  const theme = await liveTheme(ctx, tx, themeId, true)
  await change(tx, theme)
  return { theme: await themeDetail(deps, ctx, tx, (await readTheme(tx, theme.id))!) }
}

/** FDB-2: whether runs in the cloud are on for a person of the organisation. */
export const runsOnFor =
  (deps: AppDeps, orgId: string) =>
  (userId: string): boolean =>
    deps.flags.isEnabled('specs.run_in_cloud', { orgId, userId })

/** Whether the caller starts Cowork themselves, asks somebody who may, or nobody can (then only the work item is made). */
export async function fixWayOf(deps: AppDeps, ctx: RequestContext, tx: OrgTx, theme: Pick<ThemeRow, 'projectId'>): Promise<ThemeFixWay> {
  const userId = viewerOf(ctx)
  if (!userId) return 'off'
  const runsOn = runsOnFor(deps, tx.orgId)
  if (runsOn(userId) && (await decide(tx, ctx.principal, 'workspace.create', { orgId: tx.orgId })).allow) return 'may'
  return (await whoMayStart(tx, { projectId: theme.projectId, not: userId, themeAssigneeId: null, itemId: null }, runsOn)).length > 0 ? 'ask' : 'off'
}

async function liveTheme(ctx: RequestContext, tx: OrgTx, themeId: string, forUpdate = false): Promise<ThemeRow> {
  const theme = await readTheme(tx, themeId, { forUpdate })
  if (!theme) throw new ApiError('not_found')
  traceProject(ctx, theme.projectId)
  return theme
}

/**
 * The theme that a spec or a work item is made from, its row held, after the project's: both are counted in the project. The other way round, this
 * and somebody who is taken off the project at that moment (whose themes go back to nobody) wait for each other.
 */
export async function themeToBuildFrom(ctx: RequestContext, tx: OrgTx, themeId: string): Promise<ThemeRow> {
  const { projectId } = await liveTheme(ctx, tx, themeId)
  if (!(await getProject(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
  return liveTheme(ctx, tx, themeId, true)
}

/**
 * Two people who press **Create work item** (**Create spec**) of one theme at one moment make one: `seen` holds the links
 * that stood beside the button, so the second is told that there is one now. Without `seen` a second one is made.
 * The theme's row is locked before.
 */
async function nothingMadeSince(tx: OrgTx, themeId: string, kind: 'work_item' | 'spec', seen: readonly string[] | undefined): Promise<void> {
  if (!seen) return
  const isNew = (await linksOf(tx, 'theme', themeId)).some((l) => l.toKind === kind && !seen.includes(l.id))
  if (isNew) throw new ApiError('conflict', 'Somebody has made or linked one for this theme in the meantime.', { details: { reason: 'made_meanwhile' } })
}

/** `CreateSpecBody.description`'s limit. */
const SPEC_DESCRIPTION_CHARS = 10_000

/** SCP-8: the case as the first source of the new spec's first document, at its introduction (nothing while sources are off). */
async function addCaseSource(deps: AppDeps, ctx: RequestContext, tx: OrgTx, specId: string, statement: string): Promise<void> {
  const env = requirementSourcesEnv(deps)
  const actor = actorOf(ctx)
  if (!sourcesOn(env, tx.orgId, actor.userId)) return
  const [doc] = await tx.named('feedback.case_spec_document')<{ id: string; projectId: string; specId: string; kind: string; markdown: string }>`
    select id, project_id as "projectId", spec_id as "specId", kind, markdown from spec_documents
    where org_id = ${tx.orgId} and spec_id = ${specId} and kind in ('requirements', 'bugfix', 'design') and deleted_at is null
    order by array_position(array['requirements', 'bugfix', 'design'], kind) limit 1`
  if (!doc) return
  const places = sourceAnchorsOf(doc.markdown, doc.kind)
  const anchor = resolveSourceAnchor('#introduction', places) ?? places[0]
  if (!anchor) return
  const checked = await checkSourceTarget(tx, readerOf(ctx.principal), doc.projectId, { kind: 'statement', statement })
  const [made] = await insertSources(tx, actor, doc, [{ anchor, checked, suggestionId: null }], new Date(deps.now()))
  if (made && 'id' in made) await recordSourcesAdded(tx, env.events, actor, doc, [{ id: made.id, kind: checked.kind, proposed: false }])
}

/** The organisation's slug and the project's key (for links back to the web app). */
export async function projectPlace(tx: OrgTx, projectId: string): Promise<{ orgSlug: string; projectKey: string }> {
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

/** Makes a spec from a theme and links it (403 without the project's `specs.spec.create`). */
export async function specOfTheme(deps: AppDeps, ctx: RequestContext, tx: OrgTx, person: FeedbackActor, theme: ThemeRow, type: 'feature' | 'bugfix') {
  const actor = actorOf(ctx)
  await specsCheckOf(deps)(tx, actor, 'spec.create', { projectId: theme.projectId })
  const sctx = specsContext(deps, ctx)
  // SCP-8: a theme whose case is decided Yes hands the case over, as the text the spec starts with and its first source
  const decided = casesOn(deps, ctx, tx.orgId) ? await caseOfTheme(tx, theme.id, deps.now()) : null
  const accepted = decided?.state === 'yes' ? decided : null
  const description = accepted ? [...caseIntroduction(theme, accepted)].slice(0, SPEC_DESCRIPTION_CHARS).join('') : (theme.description ?? undefined)
  let created: Awaited<ReturnType<typeof createSpec>> | null = null
  let lastError: unknown = null
  // the theme's title, else with its key (a taken name, or a title without letters or digits for a folder name)
  for (const name of specNamesFor(theme)) {
    try {
      created = await createSpec(tx, sctx, actor, theme.projectId, { name, type, description })
      break
    } catch (err) {
      const retry = err instanceof ApiError && (err.code === 'invalid_name' || (err.code === 'conflict' && (err.details as { reason?: string } | undefined)?.reason === 'slug_taken'))
      if (!retry) throw err
      lastError = err
    }
  }
  if (!created) throw lastError
  if (accepted) await addCaseSource(deps, ctx, tx, created.spec.id, caseStatement(theme, accepted, REQUIREMENT_SOURCE_LIMITS.quoteChars))
  const { row } = await insertLink(tx, { projectId: theme.projectId, fromKind: 'theme', fromId: theme.id, toKind: 'spec', toId: created.spec.id, createdBy: person.userId, now: new Date(deps.now()) })
  await auditLink(tx, feedbackEnv(deps, ctx), person, 'feedback.link_added', row)
  const link = await linkView(tx, row.id)
  if (!link) throw new Error('feedback: the new link was not found')
  return { spec: { id: created.spec.id, slug: created.spec.slug }, link }
}

export function feedbackHandlers(deps: AppDeps): Handlers<typeof SPECS_FEEDBACK_ROUTES & typeof SPECS_FEEDBACK_SENDER_ROUTES & typeof SPECS_FEEDBACK_ALARM_ROUTES & typeof SPECS_FEEDBACK_MAIL_ROUTES> {
  const check = specsCheckOf(deps)
  return {
    ...feedbackSenderHandlers(deps, (ctx) => feedbackEnv(deps, ctx), personOf),
    ...feedbackConnectHandlers(deps, (ctx) => feedbackEnv(deps, ctx), personOf),
    ...feedbackMailHandlers(deps, personOf),
    ...sendFeedbackHandlers(deps, (ctx) => feedbackEnv(deps, ctx)),
    ...alarmAddressHandlers(deps, (ctx) => feedbackEnv(deps, ctx), personOf),
    ...alarmHandlers(deps),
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
        return listItems(tx, params.projectId, query, deps.now())
      },
    },

    'specs.feedback.around': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        return query.saidIn ? reportsAround(tx, params.projectId, query.saidIn, query) : itemsAround(tx, params.projectId, query, deps.now())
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
        return { item: await itemJson(tx, row, await canTriage(ctx, tx, row.projectId), viewerOf(ctx), deps.now()) }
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
        return { item: await itemJson(tx, row, true, person.userId, deps.now()) }
      },
    },

    // FDB-3: somebody asked the team to delete who they are: their name and address go from everything they sent to the project
    'specs.feedback.forgetSender': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackItemResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const person = personOf(ctx)
        const row = await readItem(tx, params.itemId, { forUpdate: true })
        if (!row) throw new ApiError('not_found')
        traceProject(ctx, row.projectId)
        const items = await forgetSender(tx, row, new Date(deps.now()))
        if (items > 0) await auditForgotten(tx, deps.auditSink, { projectId: row.projectId, items, by: 'person', actorId: person.userId, requestId: ctx.requestId }, ctx.log)
        return { item: await itemJson(tx, (await readItem(tx, row.id))!, true, person.userId, deps.now()), items }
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
        return formJson(await ensureForm(tx, params.projectId, new Date(deps.now())), await toldBefore(tx, params.projectId))
      },
    },

    'specs.feedback.updateForm': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        return formJson(await updateForm(tx, feedbackEnv(deps, ctx), personOf(ctx), params.projectId, body), await toldBefore(tx, params.projectId))
      },
    },

    'specs.feedback.rotateForm': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        return formJson(await rotateForm(tx, feedbackEnv(deps, ctx), personOf(ctx), params.projectId), await toldBefore(tx, params.projectId))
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
        const { themes: items, more } = await listThemes(tx, params.projectId, { ...filters, ...(who ? { assignee: who } : {}) }, sort)
        const ids = items.map((t) => t.id)
        const states = await caseStates(tx, ids, deps.now())
        const verdicts = await verdictWords(tx, ids)
        const people = await peopleBehind(tx, ids, deps.now())
        const alarms = await alarmsOfThemes(tx, ids)
        const covers = await coverageOf(tx, params.projectId, ids)
        const answered = await answeredOf(tx, ids, deps.now())
        const lives = await livesOfList(tx, ids)
        return {
          items: items.map((t) => ({
            ...t,
            caseState: states.get(t.id) ?? null,
            verdict: verdicts.get(t.id) ?? null,
            people: people.get(t.id)!.people,
            peopleThisWeek: people.get(t.id)!.thisWeek,
            alarms: alarms.get(t.id) ?? null,
            cover: coverWord(covers.get(t.id)),
            answered: answered.get(t.id) ?? null,
            ...lives.get(t.id),
          })),
          ...(more > 0 ? { more } : {}),
          labels,
        }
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
        return { theme: await themeDetail(deps, ctx, tx, theme) }
      },
    },

    'specs.themes.get': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return { theme: await themeDetail(deps, ctx, tx, await liveTheme(ctx, tx, params.themeId)) }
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
        return { theme: await themeDetail(deps, ctx, tx, theme) }
      },
    },

    'specs.themes.live': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      handle: (ctx, { params, body }) => changeLive(deps, ctx, params.themeId, (tx, theme) => markLive(tx, liveEnv(deps, ctx), personOf(ctx), theme, body)),
    },

    'specs.themes.notLive': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      handle: (ctx, { params }) => changeLive(deps, ctx, params.themeId, (tx, theme) => takeBackLive(tx, liveEnv(deps, ctx), personOf(ctx), theme)),
    },

    'specs.themes.tell': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      handle: (ctx, { params, body }) => changeLive(deps, ctx, params.themeId, (tx, theme) => tellFromPage(tx, liveEnv(deps, ctx), personOf(ctx), theme, body)),
    },

    'specs.themes.holdMessage': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: 'what goes out by itself waits for a person instead; nothing was sent, and sending is recorded' },
      handle: (ctx, { params }) => changeLive(deps, ctx, params.themeId, (tx, theme) => holdMessage(tx, theme.id)),
    },

    'specs.themes.createWorkItem': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const person = personOf(ctx)
        const theme = await themeToBuildFrom(ctx, tx, params.themeId)
        await nothingMadeSince(tx, theme.id, 'work_item', body?.seen)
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
        const theme = await themeToBuildFrom(ctx, tx, params.themeId)
        await nothingMadeSince(tx, theme.id, 'spec', body.seen)
        return specOfTheme(deps, ctx, tx, person, theme, body.type)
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
