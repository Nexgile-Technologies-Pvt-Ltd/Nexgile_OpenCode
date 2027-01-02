/**
 * The feedback service (SAG-05 steps 3 and 10), inside the caller's `withOrg` transaction: an item arriving
 * (`createFeedbackItem`, shared by the public form, the API, MCP and members), triage, themes, links and the form's
 * settings. Each change writes its `feedback.*` audit row in the same transaction: ids, numbers, sources, statuses and
 * field names only, never a title, a body, a submitter's name or email, or an address.
 *
 * Triage rules (`triageItem`): `updatedAt` must be the value the person saw (409 `version_conflict` with the current
 * item otherwise). Giving a `new` item a theme makes it `triaged`; naming the item it repeats (`duplicateOf`, an item
 * of the same project that does not lead back to this one) makes it `duplicate`; clearing that makes it `triaged`;
 * moving a duplicate to another status clears `duplicateOf`. A status given with the change wins where it fits.
 *
 * Quotes (FB-1, `addQuote`): the words must be what the item's body holds at the offsets given (422 `invalid_feedback`
 * naming `body.text` otherwise), the item and the theme in the same project, and the item under its 100 quotes (422
 * `limit_reached`). The same words quoted again in the same theme are the quote that is there.
 */
import type { OrgTx } from '@nexgile/db'
import {
  checkFeedbackFields,
  checkFormIntro,
  checkQuoteFields,
  FEEDBACK_LIMITS,
  FEEDBACK_QUOTE_LIMITS,
  checkThemeFields,
  feedbackKey,
  type FeedbackFieldProblem,
  type FeedbackMetadata,
  type FeedbackSource,
  type FeedbackStatus,
  type ThemeStatus,
  type UpdateFeedbackBody,
  type UpdateFeedbackFormBody,
  type CreateThemeQuoteBody,
  type UpdateThemeBody,
  withoutBidiControls,
} from '@nexgile/platform-client'
import type { FeedHint } from '../audit/project-feed.ts'
import type { AuditActorType, AuditSink } from '../audit/sink.ts'
import { ApiError } from '../http/errors.ts'
import { refuseOverwriting } from '../http/meanwhile.ts'
import type { Logger } from '../observability/logger.ts'
import { recordSpecsEvent, type SpecsEventSource } from '../specs/activity.ts'
import { labelIds } from '../specs/work-items/service.ts'
import { mayOnFeedback } from './authz.ts'
import { markCaseShipped } from './cases.ts'
import {
  deleteQuote,
  duplicateLoop,
  ensureForm,
  findQuote,
  insertItem,
  insertQuote,
  insertTheme,
  itemJson,
  itemQuoteCount,
  newFormToken,
  readItem,
  readTheme,
  setThemeLabels,
  themeExtras,
  writeForm,
  writeItemTriage,
  writeTheme,
  type FormRow,
  type ItemRow,
  type NewItem,
  type QuoteRow,
  type StoredSubmitter,
  type ThemeRow,
} from './store.ts'
import { liveFromStatus, toldBefore } from './live.ts'
import { queueThemeVerdicts, queueVerdictOfLink, queueVerdictsOfReport } from './verdict-queue.ts'

/** What the service writes besides the tables: the audit sink, the clock, the request's id, the counters and the log. */
export interface FeedbackEnv {
  audit: AuditSink
  now: () => number
  requestId?: string | null
  log?: Pick<Logger, 'info'>
  /** `feedback_items_total{source}`. */
  onItem?: (source: FeedbackSource) => void
  /** `specs_activity_jobs_enqueued_total{subscriber}` (SAG-04's trigger reads `specs.feedback.created`). */
  onActivityJob?: (subscriber: string) => void
}

/** A person making a change (triage, themes, links, the form), for the audit row. */
export interface FeedbackActor {
  userId: string
  userAgent?: string | null
  /** The program that does it for the person: an automation, or an MCP client; absent for what they do themselves. */
  by?: FeedHint
}

/** Who an item comes from: what is stored, the activity event's source and person, and the audit actor. */
export interface Intake {
  source: FeedbackSource
  submitter: StoredSubmitter
  eventSource: SpecsEventSource
  actorUserId: string | null
  auditActor: { type: AuditActorType; id: string | null }
}

/** A member through the app. */
export const memberIntake = (userId: string): Intake => ({
  source: 'member',
  submitter: { kind: 'member', userId },
  eventSource: 'person',
  actorUserId: userId,
  auditActor: { type: 'user', id: userId },
})

/** A team's product through the API, with a PLT-14 token (`userId`: its owner, or the creator of a service token). */
export const tokenIntake = (tokenId: string, userId: string): Intake => ({
  source: 'api',
  submitter: { kind: 'api_token', tokenId, userId },
  eventSource: 'api',
  actorUserId: userId,
  auditActor: { type: 'api_token', id: tokenId },
})

/** A coding agent through MCP, acting for `userId` (HND-06's client name). */
export const mcpIntake = (clientName: string, userId: string): Intake => ({
  source: 'mcp',
  submitter: { kind: 'mcp_client', clientName: clientName.slice(0, 200), userId },
  eventSource: 'mcp',
  actorUserId: userId,
  auditActor: { type: 'user', id: userId },
})

const blankToUndefined = (s: string | undefined): string | undefined => {
  const t = s?.trim()
  return t ? t : undefined
}

/**
 * The public form: a signed-in member when the form takes no anonymous posts (who they are is known, so the name and
 * email typed are not kept), else an outsider with the name and email they chose to give.
 */
export function formIntake(memberUserId: string | null, typed: { name?: string; email?: string; agreed?: boolean }, now: number): Intake {
  if (memberUserId) return { ...memberIntake(memberUserId), source: 'web_form' }
  const name = blankToUndefined(typed.name && withoutBidiControls(typed.name))
  const email = blankToUndefined(typed.email)
  return {
    source: 'web_form',
    // FDB-3: the form says what the address is for; one from a page that did not say it is never written to
    submitter: { kind: 'external', ...(name ? { name } : {}), ...(email ? { email } : {}), ...(email && typed.agreed === true ? { agreedAt: new Date(now).toISOString() } : {}) },
    eventSource: 'system',
    actorUserId: null,
    auditActor: { type: 'anonymous', id: null },
  }
}

/** 422 `invalid_feedback` naming the first field and the rule it breaks (and every problem in `problems`). */
export function invalidFeedback(problems: readonly FeedbackFieldProblem[]): ApiError {
  const first = problems[0] as FeedbackFieldProblem
  return new ApiError('invalid_feedback', undefined, { details: { field: first.field, rule: first.rule, ...(first.max !== undefined ? { max: first.max } : {}), problems } })
}

/** Step 2's limits on an item's fields (422 `invalid_feedback`). */
export function checkItemFields(input: { title: string; body: string; metadata?: Record<string, unknown>; name?: string; email?: string }): void {
  const problems = checkFeedbackFields(input)
  if (problems.length > 0) throw invalidFeedback(problems)
}

/**
 * Store a new item of the project with the next `FB` number, record `specs.feedback.created` (`{ itemId, projectId,
 * source, number }`, through SPC-01's `recordSpecsEvent`) and the audit row `feedback.item_created`. The fields must have
 * passed `checkItemFields`. The title and body are stored trimmed, the title without bidirectional controls.
 */
export async function createFeedbackItem(
  tx: OrgTx,
  env: FeedbackEnv,
  intake: Intake,
  projectId: string,
  fields: { title: string; body: string; metadata?: FeedbackMetadata; application?: NewItem['application'] },
): Promise<ItemRow> {
  const row = await insertItem(tx, {
    projectId,
    title: withoutBidiControls(fields.title).trim(),
    body: fields.body.trim(),
    source: intake.source,
    submitter: intake.submitter,
    metadata: fields.metadata ?? {},
    application: fields.application,
    now: new Date(env.now()),
  })
  await recordSpecsEvent(tx, { audit: env.audit, onActivityJob: env.onActivityJob }, {
    projectId,
    verb: 'specs.feedback.created',
    objectType: 'feedback_item',
    objectId: row.id,
    source: intake.eventSource,
    actorUserId: intake.actorUserId,
    // FB-3: the item's number, so an automation's run names it by its key (`feedback` FB-n of the trigger)
    data: { itemId: row.id, projectId, source: intake.source, number: row.number },
    // never the sender's address or user agent: the request's id only
    meta: { requestId: env.requestId ?? null },
  })
  await env.audit.record(
    {
      action: 'feedback.item_created',
      orgId: tx.orgId,
      actor: intake.auditActor,
      target: { type: 'feedback_item', id: row.id },
      outcome: 'success',
      details: { project_id: projectId, number: row.number, source: intake.source },
      ip: null,
      userAgent: null,
      requestId: env.requestId ?? null,
    },
    tx,
  )
  env.onItem?.(intake.source)
  env.log?.info('Feedback item stored', { event: 'feedback.item_created', source: intake.source, project_id: projectId, item_id: row.id })
  return row
}

const invalidRef = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** The audit row of a person's change. */
function personAudit(env: FeedbackEnv, actor: FeedbackActor) {
  return { actor: { type: 'user' as const, id: actor.userId }, ip: null, userAgent: actor.userAgent ?? null, requestId: env.requestId ?? null, ...(actor.by ? { feed: actor.by } : {}) }
}

/** Triage an item (the rules above). Answers the item as stored after the change (unchanged when nothing changes). */
export async function triageItem(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, itemId: string, body: UpdateFeedbackBody): Promise<ItemRow> {
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  if (new Date(body.updatedAt).getTime() !== new Date(row.updatedAt).getTime()) {
    throw new ApiError('version_conflict', 'Someone else changed this item since you opened it; nothing was changed.', { details: { current: await itemJson(tx, row, true, actor.userId, env.now()) } })
  }

  let themeId = row.themeId
  if (body.themeId !== undefined) {
    if (body.themeId !== null) {
      const theme = await readTheme(tx, body.themeId)
      if (!theme || theme.projectId !== row.projectId) throw invalidRef('body.themeId', 'must be a theme of the same project')
    }
    themeId = body.themeId
  }

  let duplicateOf = row.duplicateOf
  if (body.duplicateOf !== undefined) {
    if (body.duplicateOf !== null) {
      if (body.duplicateOf === row.id) throw invalidRef('body.duplicateOf', 'must be another item')
      const target = await readItem(tx, body.duplicateOf)
      if (!target || target.projectId !== row.projectId) throw invalidRef('body.duplicateOf', 'must be an item of the same project')
      if (await duplicateLoop(tx, row.id, target.id)) throw invalidRef('body.duplicateOf', 'must not be an item that is a duplicate of this one')
    }
    duplicateOf = body.duplicateOf
  }

  let status: FeedbackStatus = row.status
  if (body.status !== undefined) {
    status = body.status
    if (status === 'duplicate' && !duplicateOf) throw invalidRef('body.duplicateOf', 'is required to mark an item a duplicate')
    if (status !== 'duplicate') {
      if (body.duplicateOf) throw invalidRef('body.status', 'must be duplicate when duplicateOf is given')
      duplicateOf = null
    }
  } else if (body.duplicateOf) {
    status = 'duplicate'
  } else if (body.duplicateOf === null && row.status === 'duplicate') {
    status = 'triaged'
  } else if (body.themeId && row.status === 'new') {
    status = 'triaged'
  }

  const fields: Array<'status' | 'theme' | 'duplicateOf'> = []
  if (status !== row.status) fields.push('status')
  if (themeId !== row.themeId) fields.push('theme')
  if (duplicateOf !== row.duplicateOf) fields.push('duplicateOf')
  if (fields.length === 0) return row

  const next = await writeItemTriage(tx, row.id, { status, themeId, duplicateOf }, new Date(env.now()))
  await env.audit.record(
    {
      action: 'feedback.item_updated',
      orgId: tx.orgId,
      target: { type: 'feedback_item', id: row.id },
      outcome: 'success',
      details: { project_id: row.projectId, number: row.number, fields, status },
      ...personAudit(env, actor),
    },
    tx,
  )
  // FDB-1: what a theme is is worked out again when a report joins or leaves it, or no longer counts
  if ((status === 'declined') !== (row.status === 'declined')) await queueVerdictsOfReport(tx, row.id, [row.themeId, themeId], env.now())
  else if (themeId !== row.themeId) await queueThemeVerdicts(tx, [row.themeId, themeId], env.now())
  env.log?.info('Feedback item triaged', { event: 'feedback.item_updated', project_id: row.projectId, item_id: row.id, fields: fields.join(','), status })
  return next
}

/** A new theme of the project (`THM-<n>`). 422 `invalid_feedback` for a title or description over its limit. */
export async function createTheme(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, projectId: string, input: { title: string; description?: string | null }): Promise<ThemeRow> {
  const problems = checkThemeFields(input)
  if (problems.length > 0) throw invalidFeedback(problems)
  const description = input.description?.trim() ? input.description.trim() : null
  const theme = await insertTheme(tx, { projectId, title: input.title.trim(), description, createdBy: actor.userId, now: new Date(env.now()) })
  await env.audit.record(
    {
      action: 'feedback.theme_created',
      orgId: tx.orgId,
      target: { type: 'feedback_theme', id: theme.id },
      outcome: 'success',
      details: { project_id: projectId, number: theme.number },
      ...personAudit(env, actor),
    },
    tx,
  )
  env.log?.info('Feedback theme created', { event: 'feedback.theme_created', project_id: projectId, theme_id: theme.id })
  return theme
}

/** FB-2: 422 unless `featureId` is a live feature document of the project. */
async function checkThemeFeature(tx: OrgTx, projectId: string, featureId: string): Promise<void> {
  const rows = await tx.named('feedback.theme_feature_check')<{ id: string }>`
    select id from spec_documents
    where org_id = ${tx.orgId} and id = ${featureId}::uuid and project_id = ${projectId} and kind = 'feature' and deleted_at is null and retired_at is null`
  if (!rows[0]) throw invalidRef('body.featureId', 'must be a feature of the same project')
}

/** FB-2: 422 unless `userId` is a member of the project who may triage its feedback (an Editor or above). */
async function checkThemeAssignee(tx: OrgTx, projectId: string, userId: string): Promise<void> {
  if (!(await mayOnFeedback(tx, userId, projectId, 'feedback.triage'))) throw invalidRef('body.assigneeId', 'must be a member of the project who may triage feedback')
}

/** The labels `now` without those of `remove`, then those of `add` it does not have, each in any case. */
function labelsAfter(now: readonly string[], add: readonly string[], remove: readonly string[]): string[] {
  const gone = new Set(remove.map((n) => n.toLowerCase()))
  const kept = now.filter((n) => !gone.has(n.toLowerCase()))
  const have = new Set(kept.map((n) => n.toLowerCase()))
  return [...kept, ...add.filter((n) => !have.has(n.toLowerCase()))]
}

type ThemeField = 'title' | 'description' | 'status' | 'type' | 'priority' | 'feature' | 'assignee' | 'labels' | 'brief'

/**
 * Change a theme's title, description, status and FB-2's type, priority, feature, assignee, labels and brief: only the
 * fields given, and only when they differ. A label name the project does not have yet is added to its labels (as for a
 * work item). `labelsAdd` and `labelsRemove` work on the labels as they are now, so two people who each add one keep both.
 * A brief written on another one than `briefWas` answers 409 `stale`: it has no earlier version to go back to. Answers
 * the theme as stored after the change. The audit row names the fields, never their text.
 */
export async function updateTheme(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, themeId: string, input: UpdateThemeBody): Promise<ThemeRow> {
  const problems = checkThemeFields(input)
  if (problems.length > 0) throw invalidFeedback(problems)
  const row = await readTheme(tx, themeId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  const title = input.title !== undefined ? input.title.trim() : row.title
  const description = input.description === undefined ? row.description : input.description?.trim() ? input.description.trim() : null
  const status: ThemeStatus = input.status ?? row.status
  const type = input.type === undefined ? row.type : input.type
  const priority = input.priority ?? row.priority
  const featureId = input.featureId === undefined ? row.featureId : input.featureId
  const assigneeId = input.assigneeId === undefined ? row.assigneeId : input.assigneeId
  // a brief keeps its own line breaks; spaces around it and a blank brief go
  const brief = input.brief === undefined ? row.brief : input.brief?.trim() ? input.brief.trim() : null
  refuseOverwriting({ title: row.title, description: row.description }, { title, description }, input.was)
  const fields: ThemeField[] = []
  if (title !== row.title) fields.push('title')
  if (description !== row.description) fields.push('description')
  if (status !== row.status) fields.push('status')
  if (type !== row.type) fields.push('type')
  if (priority !== row.priority) fields.push('priority')
  if (featureId !== row.featureId) {
    if (featureId) await checkThemeFeature(tx, row.projectId, featureId)
    fields.push('feature')
  }
  if (assigneeId !== row.assigneeId) {
    if (assigneeId) await checkThemeAssignee(tx, row.projectId, assigneeId)
    fields.push('assignee')
  }
  let labels: string[] | undefined
  if (input.labels !== undefined || input.labelsAdd !== undefined || input.labelsRemove !== undefined) {
    const now = ((await themeExtras(tx, [row])).get(row.id)?.labels ?? []).map((l) => l.name)
    const names = input.labels ?? labelsAfter(now, input.labelsAdd ?? [], input.labelsRemove ?? [])
    if (names.length > FEEDBACK_LIMITS.themeLabels) throw invalidRef('body.labelsAdd', `would give the theme more than ${FEEDBACK_LIMITS.themeLabels} labels`)
    const before = now.map((n) => n.toLowerCase())
    const after = names.map((n) => n.toLowerCase())
    if (before.length !== after.length || before.some((n) => !after.includes(n))) {
      labels = await labelIds(tx, { audit: env.audit, now: env.now }, { userId: actor.userId }, row.projectId, names)
      fields.push('labels')
    }
  }
  if (brief !== row.brief) {
    if (input.briefWas !== undefined && (input.briefWas?.trim() || null) !== row.brief) throw new ApiError('stale', 'The brief was changed since you opened it. Nothing was changed.', { details: { field: 'brief' } })
    fields.push('brief')
  }
  if (fields.length === 0) return row
  if (labels) await setThemeLabels(tx, row.id, labels)
  const next = await writeTheme(tx, row.id, { title, description, status, type, priority, featureId, assigneeId, brief }, new Date(env.now()))
  if (status !== row.status) {
    await markCaseShipped(tx, row.id, status, new Date(env.now()))
    await liveFromStatus(tx, { feedback: env }, actor, row, status)
  }
  await env.audit.record(
    {
      action: 'feedback.theme_updated',
      orgId: tx.orgId,
      target: { type: 'feedback_theme', id: row.id },
      outcome: 'success',
      details: { project_id: row.projectId, number: row.number, fields, status },
      ...personAudit(env, actor),
    },
    tx,
  )
  if (fields.some((f) => f === 'title' || f === 'description' || f === 'feature') || row.status === 'archived') await queueThemeVerdicts(tx, [row.id], env.now())
  env.log?.info('Feedback theme changed', { event: 'feedback.theme_updated', project_id: row.projectId, theme_id: row.id, fields: fields.join(',') })
  return next
}

/**
 * FB-2: a person who may no longer triage the project's feedback (removed from the project, or given a role below
 * Editor) stops being the assignee of its themes, as SPC-10 unassigns their work items. Organisation Owners and Admins
 * keep theirs. Answers how many themes were unassigned.
 */
export async function unassignThemesUnlessTriager(tx: OrgTx, now: Date, projectId: string, userId: string): Promise<number> {
  if (await mayOnFeedback(tx, userId, projectId, 'feedback.triage')) return 0
  const rows = await tx.named('feedback.themes_unassign')<{ id: string }>`
    update feedback_themes set assignee_id = null,
      updated_at = greatest(${now}::timestamptz, date_trunc('milliseconds', updated_at) + interval '1 millisecond')
    where org_id = ${tx.orgId} and project_id = ${projectId} and assignee_id = ${userId}::uuid
    returning id`
  return rows.length
}

/** The audit row of a link added or removed; what the theme is is then worked out again (FDB-1). */
export async function auditLink(
  tx: OrgTx,
  env: FeedbackEnv,
  actor: FeedbackActor,
  action: 'feedback.link_added' | 'feedback.link_removed',
  link: { id: string; projectId: string; fromKind: 'item' | 'theme'; fromId: string; toKind: 'spec' | 'work_item' | 'external'; toId: string | null },
): Promise<void> {
  await env.audit.record(
    {
      action,
      orgId: tx.orgId,
      target: { type: 'feedback_link', id: link.id },
      outcome: 'success',
      details: { project_id: link.projectId, from_kind: link.fromKind, from_id: link.fromId, to_kind: link.toKind, to_id: link.toId },
      ...personAudit(env, actor),
    },
    tx,
  )
  await queueVerdictOfLink(tx, link, env.now())
  env.log?.info(action === 'feedback.link_added' ? 'Feedback link added' : 'Feedback link removed', { event: action, project_id: link.projectId, link_id: link.id })
}

/** The audit row of a quote added or removed: ids and offsets, never the words. The quoted item is, or is no longer, a report of the theme (FDB-1). */
async function auditQuote(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, action: 'feedback.quote_added' | 'feedback.quote_removed', q: QuoteRow): Promise<void> {
  await env.audit.record(
    {
      action,
      orgId: tx.orgId,
      target: { type: 'feedback_quote', id: q.id },
      outcome: 'success',
      details: { project_id: q.projectId, theme_id: q.themeId, item_id: q.itemId, start: q.startOffset, end: q.endOffset },
      ...personAudit(env, actor),
    },
    tx,
  )
  await queueThemeVerdicts(tx, [q.themeId], env.now())
  env.log?.info(action === 'feedback.quote_added' ? 'Feedback quote added' : 'Feedback quote removed', { event: action, project_id: q.projectId, quote_id: q.id })
}

/**
 * Quote words of an item in a theme (FB-1). The theme must be readable to the caller already (the route's check); the
 * item must be of the theme's project (422 naming `body.itemId` otherwise, so another project's item says nothing).
 * Answers the quote and whether it is new.
 */
export async function addQuote(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, theme: ThemeRow, input: CreateThemeQuoteBody): Promise<{ row: QuoteRow; created: boolean }> {
  const shape = checkQuoteFields(input)
  if (shape) throw invalidFeedback([shape])
  const item = await readItem(tx, input.itemId, { forUpdate: true })
  if (!item || item.projectId !== theme.projectId) throw invalidRef('body.itemId', 'must be an item of the theme’s project')
  const problem = checkQuoteFields(input, item.body)
  if (problem) throw invalidFeedback([problem])
  const at = { projectId: theme.projectId, themeId: theme.id, itemId: item.id, text: input.text, startOffset: input.start, endOffset: input.end, createdBy: actor.userId, now: new Date(env.now()) }
  // the item's row is locked: concurrent quotes of one item are counted one at a time
  const count = await itemQuoteCount(tx, item.id)
  if (count >= FEEDBACK_QUOTE_LIMITS.perItem) {
    const existing = await findQuote(tx, at)
    if (!existing) throw new ApiError('limit_reached', `An item may have at most ${FEEDBACK_QUOTE_LIMITS.perItem} quotes.`, { details: { limit: FEEDBACK_QUOTE_LIMITS.perItem } })
    return { row: existing, created: false }
  }
  const made = await insertQuote(tx, at)
  if (made.created) await auditQuote(tx, env, actor, 'feedback.quote_added', made.row)
  return made
}

/** Remove a quote (its audit row names the quote's theme, item and place). */
export async function removeQuote(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, quote: QuoteRow): Promise<void> {
  if (!(await deleteQuote(tx, quote.id))) throw new ApiError('not_found')
  await auditQuote(tx, env, actor, 'feedback.quote_removed', quote)
}

/** Turn the form on or off, allow or refuse anonymous posts, change its intro, let messages go out by themselves (FDB-3). Answers the form as stored. */
export async function updateForm(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, projectId: string, input: UpdateFeedbackFormBody): Promise<FormRow> {
  const problem = checkFormIntro(input.intro)
  if (problem) throw invalidFeedback([problem])
  const now = new Date(env.now())
  const row = await ensureForm(tx, projectId, now)
  const intro = input.intro === undefined ? row.intro : input.intro?.trim() ? input.intro.trim() : null
  refuseOverwriting({ intro: row.intro }, { intro }, input.was)
  const enabled = input.enabled ?? row.enabled
  const allowAnonymous = input.allowAnonymous ?? row.allowAnonymous
  const introChanged = intro !== row.intro
  const tellByItself = input.tellByItself ?? row.tellByItself
  if (tellByItself && !row.tellByItself && !(await toldBefore(tx, projectId))) {
    throw new ApiError('conflict', 'The first message is sent by a person: after that the next ones may go out by themselves.', { details: { reason: 'not_told_before' } })
  }
  if (enabled === row.enabled && allowAnonymous === row.allowAnonymous && tellByItself === row.tellByItself && !introChanged) return row
  const next = await writeForm(tx, projectId, { token: row.token, enabled, allowAnonymous, intro, tellByItself, updatedBy: actor.userId }, now)
  await env.audit.record(
    {
      action: 'feedback.form_changed',
      orgId: tx.orgId,
      target: { type: 'spec_project', id: projectId },
      outcome: 'success',
      details: { project_id: projectId, enabled, allowAnonymous, introChanged, tellByItself },
      ...personAudit(env, actor),
    },
    tx,
  )
  env.log?.info('Feedback form changed', { event: 'feedback.form_changed', project_id: projectId, enabled, allow_anonymous: allowAnonymous })
  return next
}

/** Rotate link: a new link token at once (the old link answers 404 from the next request). */
export async function rotateForm(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, projectId: string): Promise<FormRow> {
  const now = new Date(env.now())
  const row = await ensureForm(tx, projectId, now)
  const next = await writeForm(tx, projectId, { token: newFormToken(), enabled: row.enabled, allowAnonymous: row.allowAnonymous, intro: row.intro, tellByItself: row.tellByItself, updatedBy: actor.userId }, now)
  await env.audit.record(
    { action: 'feedback.form_rotated', orgId: tx.orgId, target: { type: 'spec_project', id: projectId }, outcome: 'success', details: { project_id: projectId }, ...personAudit(env, actor) },
    tx,
  )
  env.log?.info('Feedback form link rotated', { event: 'feedback.form_rotated', project_id: projectId })
  return next
}

/** The Markdown a work item made from a theme starts with: the theme's description, its items' keys and a link back. */
export function themeWorkItemPurpose(input: { description: string | null; themeKey: string; themeUrl: string; itemNumbers: readonly number[]; itemTotal: number }): string {
  const keys = input.itemNumbers.map(feedbackKey)
  const more = input.itemTotal - keys.length
  const items =
    keys.length === 0 ? 'No feedback items yet.' : `Feedback items (${input.itemTotal}): ${keys.join(', ')}${more > 0 ? `, and ${more} more` : ''}.`
  const parts = [input.description?.trim() ?? '', `From feedback theme [${input.themeKey}](${input.themeUrl}).`, items].filter((p) => p.length > 0)
  return parts.join('\n\n')
}
