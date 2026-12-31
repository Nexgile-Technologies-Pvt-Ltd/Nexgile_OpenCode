/**
 * What should happen with a feedback theme (FDB-2): the four answers a person gives, one record for each
 * (`feedback_theme_answers`), and what each of them does. The contract is specs-theme-answers.ts of the platform client, the
 * guide docs/specs/feedback.md#what-should-happen.
 *
 * - **raise**: the work item becomes urgent, the reason is a comment on it, and the person who has it is told.
 * - **fix**: the open work item that covers the theme, or a new one. Nothing is started here: the page shows what it costs
 *   and starts Cowork then, and for a person who may not, somebody who may is asked.
 * - **write**: a spec is made from the theme (the caller's `makeSpec`, the same as Create spec).
 * - **not_now**: a reason, and the day on which the question is open again (`settleAnswer`, answer-reminders.ts).
 *
 * An answer changes no status of the theme and never the agent's verdict; what it changes (a priority, a link) the agent
 * reads as anybody's change. Everything is written in one transaction under the theme's row lock, so two people who decide
 * at once are one after the other, and the second is refused with what the first decided.
 */
import type { OrgTx } from '@nexgile/db'
import { workItemTryLines } from '@nexgile/shared/threads/work-items'
import {
  THEME_ANSWER_LIMITS,
  themeKey,
  workItemKey,
  type GiveThemeAnswerBody,
  type GivenThemeAnswer,
  type ThemeAnswered,
  type ThemeAnswerGiven,
  type ThemeFixWay,
  type ThemeNext,
  type ThemeVerdictAnswerKind,
} from '@nexgile/platform-client'
import { memberMay } from '../authz/own-roles.ts'
import { ApiError } from '../http/errors.ts'
import type { SpecsNotifier } from '../notifications/producers.ts'
import { recordSpecsEvent } from '../specs/activity.ts'
import { projectRowMay, runsProjectRow } from '../specs/authz.ts'
import type { SpecsChangeActor } from '../specs/store.ts'
import { readItem } from '../specs/work-items/records.ts'
import { addComment, createWorkItem, setByTicket, updateWorkItem, type WorkItemsContext } from '../specs/work-items/service.ts'
import { dayOf } from './cases.ts'
import { coverageOf, isOpenStatus, oftenOf, peopleBehind, type CoveringItem } from './evidence.ts'
import { auditLink, themeWorkItemPurpose, type FeedbackActor, type FeedbackEnv } from './service.ts'
import { insertLink, themeItemNumbers, uuidArray, type ThemeRow } from './store.ts'
import { verdictRows } from './verdicts.ts'

const L = THEME_ANSWER_LIMITS
const DAY_MS = 86_400_000

// ---- rows ----

interface AnswerRow {
  id: string
  answer: ThemeVerdictAnswerKind
  reason: string | null
  lookAgainOn: string | null
  itemId: string | null
  itemNumber: number | null
  itemTitle: string | null
  itemStatus: string | null
  itemPriority: string | null
  projectKey: string
  specId: string | null
  specSlug: string | null
  specTitle: string | null
  asked: boolean
  suggested: ThemeVerdictAnswerKind | null
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date
  endedAt: Date | null
  returned: boolean
}

async function answerRows(tx: OrgTx, themeId: string, which: { current?: boolean; id?: string; limit: number }): Promise<AnswerRow[]> {
  return tx.named('feedback.answers')<AnswerRow>`
    select a.id, a.answer, a.reason, to_char(a.look_again_on, 'YYYY-MM-DD') as "lookAgainOn",
      w.id as "itemId", w.number as "itemNumber", w.title as "itemTitle", w.status as "itemStatus", w.priority as "itemPriority", p.key as "projectKey",
      s.id as "specId", s.slug as "specSlug", s.title as "specTitle", a.asked, a.suggested, a.decided_by as "decidedBy", u.display_name as "decidedByName",
      a.decided_at as "decidedAt", a.ended_at as "endedAt", a.returned
    from feedback_theme_answers a
    join spec_projects p on p.org_id = a.org_id and p.id = a.project_id
    left join work_items w on w.org_id = a.org_id and w.id = a.work_item_id
    left join specs s on s.org_id = a.org_id and s.id = a.spec_id and s.deleted_at is null
    left join users u on u.id = a.decided_by
    where a.org_id = ${tx.orgId} and a.theme_id = ${themeId}
      and (not ${which.current === true}::boolean or a.ended_at is null)
      and (${which.id ?? null}::uuid is null or a.id = ${which.id ?? null}::uuid)
    order by a.decided_at desc, a.id desc
    limit ${which.limit}`
}

/** On its day a `not_now` is over, also before the worker said so (`settleAnswer`). */
const isOver = (row: Pick<AnswerRow, 'answer' | 'lookAgainOn' | 'endedAt'>, today: string): boolean => row.endedAt !== null || (row.answer === 'not_now' && row.lookAgainOn !== null && row.lookAgainOn <= today)

const answerJson = (r: AnswerRow): ThemeAnswerGiven => ({
  id: r.id,
  answer: r.answer,
  reason: r.reason,
  lookAgainOn: r.lookAgainOn,
  workItem: r.itemId ? { id: r.itemId, key: workItemKey(r.projectKey, r.itemNumber!), title: r.itemTitle!, status: r.itemStatus!, priority: r.itemPriority! } : null,
  spec: r.specId ? { id: r.specId, slug: r.specSlug!, title: r.specTitle! } : null,
  asked: r.asked,
  suggested: r.suggested,
  decidedBy: r.decidedBy ? { userId: r.decidedBy, name: r.decidedByName } : null,
  decidedAt: new Date(r.decidedAt).toISOString(),
  endedAt: r.endedAt ? new Date(r.endedAt).toISOString() : null,
  returned: r.returned,
})

/** The answer that counts now; null while the question is open. */
async function currentAnswer(tx: OrgTx, themeId: string, now: number): Promise<ThemeAnswerGiven | null> {
  const [row] = await answerRows(tx, themeId, { current: true, limit: 1 })
  return row && !isOver(row, dayOf(now)) ? answerJson(row) : null
}

/** Every answer of the theme, the newest first. */
export async function answersOfTheme(tx: OrgTx, themeId: string): Promise<ThemeAnswerGiven[]> {
  return (await answerRows(tx, themeId, { limit: L.history })).map(answerJson)
}

/** What counts for each theme of a list. */
export async function answeredOf(tx: OrgTx, themeIds: readonly string[], now: number): Promise<Map<string, ThemeAnswered>> {
  if (themeIds.length === 0) return new Map()
  const rows = await tx.named('feedback.answers_current')<Pick<AnswerRow, 'answer' | 'lookAgainOn' | 'decidedAt' | 'endedAt'> & { themeId: string }>`
    select theme_id as "themeId", answer, to_char(look_again_on, 'YYYY-MM-DD') as "lookAgainOn", decided_at as "decidedAt", ended_at as "endedAt" from feedback_theme_answers
    where org_id = ${tx.orgId} and theme_id = any(${uuidArray(themeIds)}::uuid[]) and ended_at is null`
  const today = dayOf(now)
  return new Map(rows.filter((r) => !isOver(r, today)).map((r) => [r.themeId, { answer: r.answer, lookAgainOn: r.lookAgainOn, decidedAt: new Date(r.decidedAt).toISOString() }]))
}

/** What a theme's page asks and shows (`ThemeDetail.next`). */
export async function themeNext(tx: OrgTx, theme: Pick<ThemeRow, 'id' | 'projectId'>, now: number, fix: ThemeFixWay, covering: CoveringItem | null): Promise<ThemeNext> {
  return {
    current: await currentAnswer(tx, theme.id, now),
    workItem: covering && isOpenStatus(covering.status) ? covering : null,
    fix,
    often: await oftenOf(tx, theme.id, now),
  }
}

// ---- an answer ----

export interface GiveAnswerEnv {
  feedback: FeedbackEnv
  /** `workItemsContext(deps, ctx)`: its audit, limits and notifier. */
  workItems: WorkItemsContext
  notifier: SpecsNotifier
  /** 403 without the project's `specs.workItem.write`. */
  mayWriteWorkItems: () => Promise<void>
  /** Whether the person starts Cowork themselves, and for whom runs in the cloud are on. */
  fix: ThemeFixWay
  runsOn: (userId: string) => boolean
  /** Makes the spec, and links it to the theme (403 without the project's `specs.spec.create`). */
  makeSpec: (type: 'feature' | 'bugfix') => Promise<string>
  /** The project's key, and the theme's page. */
  projectKey: string
  themeUrl: string
}

const invalid = (path: string, message: string, reason: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message, reason }] })

/** A month after today, on the month's last day when it has no such day (31 January: 28 February). */
export function inAMonth(now: number): string {
  const d = new Date(now)
  const day = d.getUTCDate()
  const month = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
  const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate()
  month.setUTCDate(Math.min(day, last))
  return dayOf(month.getTime())
}

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en')} ${n === 1 ? one : many}`

/** What the person who has the item reads on it. */
export function raisedComment(input: { themeKey: string; themeTitle: string; themeUrl: string; people: number; thisWeek: number; reason: string | null }): string {
  // a title is somebody's words: no Markdown of its own
  const title = input.themeTitle.replace(/([\\`*_[\]<>#|~!])/g, '\\$1')
  const wrote = input.people === 0 ? '' : ` ${plural(input.people, 'person', 'people')} wrote about it${input.thisWeek > 0 ? `, ${input.thisWeek.toLocaleString('en')} of them this week` : ''}.`
  return [`This is urgent now, because of feedback: [${input.themeKey}](${input.themeUrl}) ${title}.${wrote}`, input.reason ?? ''].filter(Boolean).join('\n\n')
}

/** The caller holds the theme's row lock. */
export async function giveAnswer(tx: OrgTx, env: GiveAnswerEnv, actor: SpecsChangeActor & FeedbackActor, theme: ThemeRow, body: GiveThemeAnswerBody): Promise<GivenThemeAnswer> {
  const nowMs = env.feedback.now()
  const now = new Date(nowMs)
  await settleAnswer(tx, env.feedback, theme)
  const [before] = await answerRows(tx, theme.id, { current: true, limit: 1 })
  if (before && before.id !== body.seen) {
    throw new ApiError('version_conflict', 'Somebody decided this while you were reading. Nothing was changed.', { details: { current: answerJson(before) } })
  }
  if (theme.status === 'archived') throw new ApiError('conflict', 'This theme is archived: open it again to decide what should happen.', { details: { reason: 'theme_archived' } })
  const [counted] = await tx.named('feedback.answer_count')<{ n: number }>`select count(*)::int as n from feedback_theme_answers where org_id = ${tx.orgId} and theme_id = ${theme.id}`
  if ((counted?.n ?? 0) >= L.history) throw new ApiError('limit_reached', `The limit answers_per_theme (${L.history}) is reached.`, { details: { limit: 'answers_per_theme', max: L.history } })

  const [verdict] = await verdictRows(tx, theme.id, 1)
  const isBug = theme.type === 'bug' || (theme.type === null && (verdict?.verdict === 'bug' || verdict?.verdict === 'back_again'))
  let workItemId: string | null = null
  let specId: string | null = null
  let lookAgainOn: string | null = null
  let made = false
  let asked = false
  switch (body.answer) {
    case 'raise':
      workItemId = await raise(tx, env, actor, theme, body.workItemId, body.reason)
      break
    case 'fix': {
      const covering = (await coverageOf(tx, theme.projectId, [theme.id])).get(theme.id)?.item ?? null
      const open = covering && isOpenStatus(covering.status) ? covering : null
      await env.mayWriteWorkItems()
      // nobody said yet what it is: what has to be fixed is a fault
      workItemId = open?.id ?? (await itemFromTheme(tx, env, actor, theme, isBug || (theme.type === null && !verdict) ? 'bug' : 'feature', body.reason))
      made = !open
      await link(tx, env, actor, theme, workItemId)
      asked = env.fix === 'ask'
      if (env.fix === 'off') await makeReady(tx, env, actor, workItemId)
      break
    }
    case 'write':
      specId = await env.makeSpec(isBug ? 'bugfix' : 'feature')
      break
    case 'not_now': {
      lookAgainOn = body.lookAgainOn ?? inAMonth(nowMs)
      if (lookAgainOn <= dayOf(nowMs)) throw invalid('lookAgainOn', 'must be after today', 'past')
      if (Date.parse(`${lookAgainOn}T00:00:00Z`) > nowMs + L.lookAgainDays * DAY_MS) throw invalid('lookAgainOn', 'must be within a year', 'far')
      break
    }
  }

  if (before) await tx.named('feedback.answer_end')`update feedback_theme_answers set ended_at = ${now} where org_id = ${tx.orgId} and id = ${before.id}`
  const id = Bun.randomUUIDv7()
  await tx.named('feedback.answer_insert')`
    insert into feedback_theme_answers (id, org_id, project_id, theme_id, answer, reason, look_again_on, work_item_id, spec_id, asked, suggested, decided_by, decided_at)
    values (${id}, ${tx.orgId}, ${theme.projectId}, ${theme.id}, ${body.answer}, ${body.reason}, ${lookAgainOn}::date, ${workItemId}, ${specId}, ${asked}, ${verdict?.answer ?? null}, ${actor.userId}, ${now})`
  const [row] = await answerRows(tx, theme.id, { id, limit: 1 })
  if (!row) throw new Error('feedback: the new answer was not found')
  const given = answerJson(row)
  await recordSpecsEvent(tx, { audit: env.feedback.audit, ...(env.feedback.onActivityJob ? { onActivityJob: env.feedback.onActivityJob } : {}) }, {
    projectId: theme.projectId,
    verb: 'specs.feedback.theme_answered',
    objectType: 'feedback_theme',
    objectId: theme.id,
    source: 'person',
    actorUserId: actor.userId,
    data: { projectId: theme.projectId, themeId: theme.id, number: theme.number, answer: body.answer, before: before?.answer ?? null, itemId: workItemId, specId, asked },
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
  if (asked) await askToStart(tx, env, actor, theme, given)
  env.feedback.log?.info('Somebody decided what should happen with a feedback theme', { event: 'feedback.theme_answered', project_id: theme.projectId, theme_id: theme.id, answer: body.answer })
  return { given, made }
}

/** The theme and the item belong together from now on. */
async function link(tx: OrgTx, env: GiveAnswerEnv, actor: FeedbackActor, theme: ThemeRow, itemId: string): Promise<void> {
  const { row, created } = await insertLink(tx, { projectId: theme.projectId, fromKind: 'theme', fromId: theme.id, toKind: 'work_item', toId: itemId, createdBy: actor.userId, now: new Date(env.feedback.now()) })
  if (created) await auditLink(tx, env.feedback, actor, 'feedback.link_added', row)
}

async function raise(tx: OrgTx, env: GiveAnswerEnv, actor: SpecsChangeActor & FeedbackActor, theme: ThemeRow, itemId: string, reason: string | null): Promise<string> {
  await env.mayWriteWorkItems()
  const [item] = await tx.named('feedback.answer_item')<{ id: string; number: number; status: string; priority: string; assigneeId: string | null }>`
    select w.id, w.number, w.status, w.priority, w.assignee_user_id as "assigneeId" from work_items w left join specs s on s.org_id = w.org_id and s.id = w.spec_id
    where w.org_id = ${tx.orgId} and w.id = ${itemId} and w.project_id = ${theme.projectId} and s.deleted_at is null for update of w`
  if (!item) throw new ApiError('not_found', 'There is no such work item in this project.')
  const itemKey = workItemKey(env.projectKey, item.number)
  if (!isOpenStatus(item.status)) throw new ApiError('item_closed', `${itemKey} is ${item.status === 'done' ? 'done' : 'canceled'}: there is nothing to raise.`, { details: { status: item.status } })
  if (item.priority !== 'urgent') await updateWorkItem(tx, env.workItems, actor, item.id, { priority: 'urgent' })
  const behind = (await peopleBehind(tx, [theme.id], env.feedback.now())).get(theme.id)!
  await addComment(tx, env.workItems, actor, item.id, { body: raisedComment({ themeKey: themeKey(theme.number), themeTitle: theme.title, themeUrl: env.themeUrl, people: behind.people, thisWeek: behind.thisWeek, reason }) })
  await link(tx, env, actor, theme, item.id)
  if (item.assigneeId) {
    // (a person who has it themselves is not told: the notifier leaves the actor out)
    await env.notifier.notify(tx, {
      type: 'specs.work_item.raised',
      orgId: tx.orgId,
      recipients: [item.assigneeId],
      payload: { projectId: theme.projectId, projectKey: env.projectKey, itemKey, actorName: await nameOf(tx, actor.userId), themeKey: themeKey(theme.number), reason },
      actorId: actor.userId,
      dedupeKey: `theme-answer:${theme.id}:raised:${item.id}:${env.feedback.now()}`,
    })
  }
  return item.id
}

/** Nobody can let Cowork build it: out of the backlog it is one of the items that a person takes next, unless its ticket says where it stands. */
async function makeReady(tx: OrgTx, env: GiveAnswerEnv, actor: SpecsChangeActor, itemId: string): Promise<void> {
  const item = await readItem(tx, itemId)
  if (item?.status === 'backlog' && !setByTicket(item).has('status')) await updateWorkItem(tx, env.workItems, actor, itemId, { status: 'ready' })
}

/** The keys a work item made from a theme lists, at most (then "and N more"). */
export const THEME_WORK_ITEM_KEYS = 200

async function itemFromTheme(tx: OrgTx, env: GiveAnswerEnv, actor: SpecsChangeActor, theme: ThemeRow, type: 'bug' | 'feature', reason: string | null): Promise<string> {
  const items = await themeItemNumbers(tx, theme.id, THEME_WORK_ITEM_KEYS)
  const from = themeWorkItemPurpose({ description: theme.description, themeKey: themeKey(theme.number), themeUrl: env.themeUrl, itemNumbers: items.numbers, itemTotal: items.total })
  const made = await createWorkItem(tx, env.workItems, actor, theme.projectId, {
    title: theme.title, type,
    description: {
      purpose: reason ? `${from}\n\n${reason}` : from,
      // a fault is repaired when it does not happen any more: the item says so, as the run that tries it does. What a wish needs, nobody knows yet
      ...(type === 'bug' ? { acceptance: [...workItemTryLines({ title: theme.title, isBug: true }, [])] } : {}),
    },
  })
  return made.id
}

async function nameOf(tx: OrgTx, userId: string): Promise<string | null> {
  const [row] = await tx.named('feedback.answer_actor')<{ name: string | null }>`select display_name as name from users where id = ${userId}`
  return row?.name ? row.name.slice(0, 200) : null
}

/** People who are asked at once. */
const ASKED_AT_MOST = 10

/**
 * Who may start Cowork in the project besides `not`: those who may start a workspace of the organisation and write the project's work items, and for whom runs in the cloud are on. Rank 0: who has the theme or the item;
 * 1: the project's Owners and Admins; 2: the organisation's; 3: the other Editors of the project.
 */
export async function whoMayStart(tx: OrgTx, about: { projectId: string; not: string; themeAssigneeId: string | null; itemId: string | null }, runsOn: (userId: string) => boolean): Promise<Array<{ userId: string; rank: number }>> {
  const rows = await tx.named('feedback.answer_starters')<{ userId: string; rank: number }>`
    select m.user_id as "userId", case
        when m.user_id = ${about.themeAssigneeId}::uuid or m.user_id = (select w.assignee_user_id from work_items w where w.org_id = ${tx.orgId} and w.id = ${about.itemId}::uuid) then 0
        when ${runsProjectRow(tx, tx.fragment`p`)} then 1
        when ${memberMay(tx, 'specs.manage')} then 2
        else 3 end as rank
    from memberships m left join spec_project_members p on p.org_id = m.org_id and p.project_id = ${about.projectId} and p.user_id = m.user_id
    where m.org_id = ${tx.orgId} and m.user_id <> ${about.not} and ${memberMay(tx, 'workspace.create')} and ${memberMay(tx, 'specs.work')} and (${memberMay(tx, 'specs.manage')} or ${projectRowMay(tx, 'workItem.write', tx.fragment`p`)})
    order by rank, m.user_id limit 1000`
  return rows.filter((r) => runsOn(r.userId))
}

/** Asks those of the first rank that has somebody. */
async function askToStart(tx: OrgTx, env: GiveAnswerEnv, actor: FeedbackActor, theme: ThemeRow, given: ThemeAnswerGiven): Promise<void> {
  const may = await whoMayStart(tx, { projectId: theme.projectId, not: actor.userId, themeAssigneeId: theme.assigneeId, itemId: given.workItem!.id }, env.runsOn)
  const recipients = may.filter((r) => r.rank === may[0]!.rank).slice(0, ASKED_AT_MOST).map((r) => r.userId)
  if (recipients.length === 0) return
  await env.notifier.notify(tx, {
    type: 'specs.theme_answer.asked',
    orgId: tx.orgId,
    recipients,
    payload: { projectId: theme.projectId, projectKey: env.projectKey, themeKey: themeKey(theme.number), itemKey: given.workItem!.key, actorName: await nameOf(tx, actor.userId) },
    actorId: actor.userId,
    dedupeKey: `theme-answer:${given.id}:asked`,
  })
}

/** Ends a `not_now` whose day came: the question is open again. Answers whether it did. The caller holds the theme's row lock. */
export async function settleAnswer(tx: OrgTx, env: FeedbackEnv, theme: Pick<ThemeRow, 'id' | 'projectId' | 'number'>): Promise<{ id: string; decidedBy: string | null; lookAgainOn: string } | null> {
  const now = new Date(env.now())
  const [row] = await tx.named('feedback.answer_return')<{ id: string; decidedBy: string | null; lookAgainOn: string }>`
    update feedback_theme_answers set ended_at = ${now}, returned = true
    where org_id = ${tx.orgId} and theme_id = ${theme.id} and ended_at is null and answer = 'not_now' and look_again_on <= ${dayOf(now.getTime())}::date
    returning id, decided_by as "decidedBy", to_char(look_again_on, 'YYYY-MM-DD') as "lookAgainOn"`
  if (!row) return null
  await recordSpecsEvent(tx, { audit: env.audit, ...(env.onActivityJob ? { onActivityJob: env.onActivityJob } : {}) }, {
    projectId: theme.projectId,
    verb: 'specs.feedback.theme_answer_returned',
    objectType: 'feedback_theme',
    objectId: theme.id,
    source: 'system',
    data: { projectId: theme.projectId, themeId: theme.id, number: theme.number },
  })
  return row
}
