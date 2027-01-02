/**
 * FDB-3: a theme that is live, and one that came back (docs/specs/feedback.md#when-it-is-live).
 *
 * **Live** is a fact of the work, or the word of a person. `settleLive` looks each time something changed that the theme
 * hangs on (in `lookAtTheme`, ten seconds after the change): every work item it is linked to is Done, and each is in a
 * release that is out. A merged pull request alone says that the code is there, not that people have it. A person says it
 * for a project without releases (`markLive`), or by giving the theme the status Live.
 *
 * It ends when somebody reports it again on a version that has it (`came_back`: the question what should happen is open
 * again, and the person who looks after the theme is told once, with both versions), when a person says that it is not live
 * (`taken_back`), or when the work says so (`undone`: an item was opened again, a release was deleted). A report from an
 * older version than the fix is not back again: an update solves it.
 *
 * The theme's status follows (`shipped` while it is live), and nothing here touches one that is archived. All of it happens
 * under the theme's row lock, and the same facts looked at twice change nothing.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { type MarkThemeLiveBody, THEME_LIVE_LIMITS, themeKey, type ThemeLiveSource, type ThemeLiveState, type ThemeStatus, feedbackKey } from '@nexgile/platform-client'
import { cameBack, type CameBack } from '@nexgile/spec-model/feedback-verdict'
import { memberMay } from '../authz/own-roles.ts'
import { ApiError } from '../http/errors.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { recordSpecsEvent } from '../specs/activity.ts'
import { findLiveProject, isReadOnly, runsProjectRow } from '../specs/authz.ts'
import { dayOf, markCaseShipped } from './cases.ts'
import type { FeedbackActor } from './service.ts'
import { readTheme, type ThemeRow } from './store.ts'
import { countsFrom, livesOf, type LifeEnd, type LifeRow } from './lives.ts'
import { audienceOf, checkMessage, draftOf, tellPeople, tellState, toldState, type TellEnv } from './tell.ts'
import { laterReports, type LaterReport, type LinkedWorkItem, type ThemeFacts } from './verdict-facts.ts'
import { queueThemeVerdicts } from './verdict-queue.ts'

const L = THEME_LIVE_LIMITS
const DAY_MS = 86_400_000
/** Nobody is told of something that became live, or came back, longer ago than this: it is history that we only find now. */
const NEWS_DAYS = 7
/** A person says that it is live since a day of the last year. */
const MARK_DAYS = 366
/** The service does not know where the person is: a day begins on the first islands 14 hours before it does in UTC. */
const FIRST_ISLANDS_MS = 14 * 3_600_000
/** Times one theme was live. */
const LIVES = 200
export const TOLD_FLAG = 'specs.feedback_told'
export const TELL_JOB = 'feedback.tell_by_itself'

export interface LiveEnv extends TellEnv {
  flagEnabled: (key: typeof TOLD_FLAG, ctx: { orgId: string; userId?: string }) => boolean
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('messages that go out by themselves are queued in the transaction of the change only')
    },
  }),
)

const ms = (d: Date): number => new Date(d).getTime()
const event = (env: LiveEnv) => ({ audit: env.feedback.audit, ...(env.feedback.onActivityJob ? { onActivityJob: env.feedback.onActivityJob } : {}) })

interface Released {
  at: number
  release: { id: string; name: string }
}

/** Since when all of the theme's work is in a release that has it; a date that is still to come is later than now. Null: something is not, or there is none. */
export function releasedSince(workItems: readonly LinkedWorkItem[]): Released | null {
  const items = workItems.filter((w) => w.status !== 'canceled')
  if (items.length === 0 || !items.every((w) => w.status === 'done' && w.release !== null && w.liveAt !== null)) return null
  const last = items.reduce((a, b) => (b.liveAt! >= a.liveAt! ? b : a))
  return { at: Math.max(...items.map((w) => Math.max(w.liveAt!, w.doneAt ?? 0))), release: last.release! }
}

/** What says that it is there again, for a life of the theme: a report from after it, on a version that has the fix. */
async function backOf(tx: OrgTx, themeId: string, life: Pick<LifeRow, 'liveAt' | 'version' | 'source' | 'madeAt'>): Promise<CameBack | null> {
  const mark = { at: countsFrom(life), version: life.version, ...(life.source === 'person' ? { saidAt: ms(life.madeAt) } : {}) }
  return cameBack({ workItems: [], reports: await laterReports(tx, themeId, new Date(mark.at)), mark })
}

// ---- following the work ----

/** Brings the theme's life in line with what is known now, and says whether it is live. The caller holds the theme's row lock. */
export async function settleLive(tx: OrgTx, env: LiveEnv, theme: ThemeRow, facts: ThemeFacts): Promise<boolean> {
  const now = env.feedback.now()
  const out = releasedSince(facts.workItems)
  // a release with a day to come: it is looked at again then
  if (out && out.at > now) await queueThemeVerdicts(tx, [theme.id], now, out.at - now + 1_000, `live:${out.at}`)
  const released = out && out.at <= now ? out : null
  let [newest] = await livesOf(tx, theme.id)

  if (newest && newest.endedAt === null) {
    if (newest.source === 'release' && !released) {
      await endLife(tx, env, theme, newest, 'undone', null)
      ;[newest] = await livesOf(tx, theme.id)
    } else if (released && newest.source === 'release' ? ms(newest.liveAt) !== released.at || newest.version !== released.release.name.slice(0, 400) : released && newest.version === null) {
      // the release got another name or day, or one says now what a person said before
      await tx.named('feedback.life_update')`
        update feedback_theme_lives set release_id = ${released!.release.id}, version = ${released!.release.name.slice(0, 400)}, live_at = ${newest.source === 'release' ? new Date(released!.at) : newest.liveAt}
        where org_id = ${tx.orgId} and id = ${newest.id}`
      ;[newest] = await livesOf(tx, theme.id)
    }
  }

  if (newest && newest.endedAt === null) {
    const back = await backOf(tx, theme.id, newest)
    if (back) await comeBack(tx, env, theme, newest, back)
    return !back
  }

  const same = newest !== undefined && released !== null && ms(newest.liveAt) === released.at
  if (newest?.ended === 'came_back' && (same || !released)) {
    // the reports that said so were declined, or belong to another theme: it is live as before
    if (newest.source === 'merge' || (await backOf(tx, theme.id, newest))) return false
    await reopenLife(tx, env, theme, newest)
    return true
  }
  if (released) {
    // a person said that it is not live: the same release does not say otherwise
    if (same && newest!.ended === 'taken_back') return false
    if (same && newest!.ended === 'undone') await reopenLife(tx, env, theme, newest!)
    else await startLife(tx, env, theme, { source: 'release', at: new Date(released.at), releaseId: released.release.id, version: released.release.name.slice(0, 400), actor: null })
    const [made] = await livesOf(tx, theme.id)
    const back = made && (await backOf(tx, theme.id, made))
    if (made && back) await comeBack(tx, env, theme, made, back)
    else if (made) await announce(tx, env, theme, made, null)
    return !back
  }
  // merged and reported again: nobody was told that it is live, and it came back all the same
  const back = out ? null : cameBack({ workItems: facts.workItems, reports: facts.later, mark: facts.mark })
  if (!back || (newest && ms(newest.liveAt) === back.since)) return false
  await startLife(tx, env, theme, { source: 'merge', at: new Date(back.since), releaseId: back.release?.id ?? null, version: back.fixedIn?.slice(0, 400) ?? null, actor: null })
  const [made] = await livesOf(tx, theme.id)
  if (made) await comeBack(tx, env, theme, made, back)
  return false
}

interface NewLife {
  source: ThemeLiveSource
  at: Date
  releaseId: string | null
  version: string | null
  actor: string | null
}

async function startLife(tx: OrgTx, env: LiveEnv, theme: ThemeRow, v: NewLife): Promise<void> {
  const now = new Date(env.feedback.now())
  await tx.named('feedback.life_insert')`
    insert into feedback_theme_lives (id, org_id, project_id, theme_id, live_at, source, release_id, version, marked_by, made_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${theme.projectId}, ${theme.id}, ${v.at}, ${v.source}, ${v.releaseId}, ${v.version}, ${v.actor},
      greatest(${now}::timestamptz, (select max(made_at) + interval '1 millisecond' from feedback_theme_lives where org_id = ${tx.orgId} and theme_id = ${theme.id})))`
  // a merge alone says that it came back, never that it is live
  if (v.source === 'merge') return
  await followStatus(tx, theme, 'shipped', now)
  await recordLive(tx, env, theme, v.source, v.actor)
}

async function recordLive(tx: OrgTx, env: LiveEnv, theme: ThemeRow, source: ThemeLiveSource, actor: string | null): Promise<void> {
  await recordSpecsEvent(tx, event(env), {
    projectId: theme.projectId,
    verb: 'specs.feedback.theme_live',
    objectType: 'feedback_theme',
    objectId: theme.id,
    source: actor ? 'person' : 'system',
    actorUserId: actor,
    data: { projectId: theme.projectId, themeId: theme.id, number: theme.number, by: source },
  })
  env.feedback.log?.info('A feedback theme is live', { event: 'feedback.theme_live', project_id: theme.projectId, theme_id: theme.id, by: source })
}

async function reopenLife(tx: OrgTx, env: LiveEnv, theme: ThemeRow, life: LifeRow): Promise<void> {
  await tx.named('feedback.life_reopen')`
    update feedback_theme_lives set ended_at = null, ended = null, back_item_id = null, back_at = null, back_version = null where org_id = ${tx.orgId} and id = ${life.id}`
  await followStatus(tx, theme, 'shipped', new Date(env.feedback.now()))
  await recordLive(tx, env, theme, life.source, null)
}

/** The theme's status says the same; one that somebody archived stays so. */
async function followStatus(tx: OrgTx, theme: ThemeRow, to: ThemeStatus, now: Date): Promise<void> {
  const from = to === 'shipped' ? ['open', 'planned'] : ['shipped']
  const rows = await tx.named('feedback.life_status')<{ id: string }>`
    update feedback_themes set status = ${to}, updated_at = greatest(${now}::timestamptz, date_trunc('milliseconds', updated_at) + interval '1 millisecond')
    where org_id = ${tx.orgId} and id = ${theme.id} and status in (${from[0]!}, ${from[1] ?? from[0]!}) returning id`
  if (rows.length > 0) await markCaseShipped(tx, theme.id, to, now)
}

/** What had not gone out yet does not go out: those people were told nothing. */
async function untellWaiting(tx: OrgTx, lifeId: string): Promise<void> {
  await tx.named('feedback.told_take_back')`delete from feedback_told where org_id = ${tx.orgId} and live_id = ${lifeId} and state = 'waiting'`
}

async function endLife(tx: OrgTx, env: LiveEnv, theme: ThemeRow, life: LifeRow, how: Exclude<LifeEnd, 'came_back'>, actor: string | null, opts: { status?: boolean } = {}): Promise<void> {
  const now = new Date(env.feedback.now())
  await tx.named('feedback.life_end')`update feedback_theme_lives set ended_at = ${now}, ended = ${how}, goes_out_at = null where org_id = ${tx.orgId} and id = ${life.id}`
  await untellWaiting(tx, life.id)
  if (opts.status !== false) await followStatus(tx, theme, 'open', now)
  await recordSpecsEvent(tx, event(env), {
    projectId: theme.projectId,
    verb: 'specs.feedback.theme_not_live',
    objectType: 'feedback_theme',
    objectId: theme.id,
    source: actor ? 'person' : 'system',
    actorUserId: actor,
    data: { projectId: theme.projectId, themeId: theme.id, number: theme.number, how },
  })
}

async function comeBack(tx: OrgTx, env: LiveEnv, theme: ThemeRow, life: LifeRow, back: CameBack): Promise<void> {
  const nowMs = env.feedback.now()
  const now = new Date(nowMs)
  const first = back.reports[0] as LaterReport
  const at = new Date(first.at)
  await tx.named('feedback.life_back')`
    update feedback_theme_lives set ended_at = ${now}, ended = 'came_back', goes_out_at = null, back_item_id = ${first.id}, back_at = ${at}, back_version = ${back.version?.slice(0, 400) ?? null}
    where org_id = ${tx.orgId} and id = ${life.id}`
  await untellWaiting(tx, life.id)
  // what somebody decided before that was about the time before: the question is open again
  await tx.named('feedback.life_answer')`
    update feedback_theme_answers set ended_at = ${now}, returned = true where org_id = ${tx.orgId} and theme_id = ${theme.id} and ended_at is null and decided_at < ${at}`
  await followStatus(tx, theme, 'open', now)
  await recordSpecsEvent(tx, event(env), {
    projectId: theme.projectId,
    verb: 'specs.feedback.theme_back',
    objectType: 'feedback_theme',
    objectId: theme.id,
    source: 'system',
    data: { projectId: theme.projectId, themeId: theme.id, number: theme.number, itemId: first.id, reports: back.reports.length },
  })
  env.feedback.log?.info('A feedback theme that was live is reported again', { event: 'feedback.theme_back', project_id: theme.projectId, theme_id: theme.id, item_id: first.id })
  if (nowMs - first.at > NEWS_DAYS * DAY_MS) return
  const recipients = await whoLooksAfter(tx, theme)
  if (recipients.length === 0) return
  await env.notifier.notify(tx, {
    type: 'specs.theme_live.back',
    orgId: tx.orgId,
    recipients,
    payload: { projectId: theme.projectId, projectKey: await projectKeyOf(tx, theme.projectId), themeKey: themeKey(theme.number), version: back.version?.slice(0, 200) ?? null, fixedIn: life.version?.slice(0, 200) ?? null },
    dedupeKey: `theme-live:${life.id}:back:${first.id}`,
  })
}

/** Tells the person who looks after the theme that a message waits for them, or that it goes out by itself. `by`: who said that it is live. */
async function announce(tx: OrgTx, env: LiveEnv, theme: ThemeRow, life: LifeRow, by: string | null): Promise<void> {
  const now = env.feedback.now()
  if (life.toldAt !== null || !env.flagEnabled(TOLD_FLAG, { orgId: tx.orgId }) || now - ms(life.liveAt) > NEWS_DAYS * DAY_MS) return
  const to = await audienceOf(tx, theme, life, null)
  const people = to.emails.length + to.members.length
  if (people + to.tickets.length === 0) return
  let byItself = false
  if (by === null && people > 0) {
    const [form] = await tx.named('feedback.tell_by_itself')<{ on: boolean }>`select tell_by_itself as "on" from feedback_forms where org_id = ${tx.orgId} and project_id = ${theme.projectId}`
    if (form?.on) {
      byItself = true
      const at = new Date(now + L.byItselfMinutes * 60_000)
      await tx.named('feedback.life_goes_out')`update feedback_theme_lives set goes_out_at = ${at} where org_id = ${tx.orgId} and id = ${life.id}`
      await IN_TX.enqueue({ kind: TELL_JOB, payload: { themeId: theme.id, liveId: life.id }, runAt: at, maxAttempts: 5 }, tx)
    }
  }
  const recipients = await whoLooksAfter(tx, theme)
  if (recipients.length === 0) return
  await env.notifier.notify(tx, {
    type: 'specs.theme_live.ready',
    orgId: tx.orgId,
    recipients,
    payload: { projectId: theme.projectId, projectKey: await projectKeyOf(tx, theme.projectId), themeKey: themeKey(theme.number), people, byItself },
    actorId: by,
    dedupeKey: `theme-live:${life.id}:ready`,
  })
}

async function projectKeyOf(tx: OrgTx, projectId: string): Promise<string> {
  const [row] = await tx.named('feedback.life_project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  if (!row) throw new Error('feedback: the theme has no project')
  return row.key
}

/** People who are told at once. */
const TOLD_AT_MOST = 10

/**
 * Who looks after a theme: its assignee; else who decided last what should happen with it, or said that it is live; else the
 * project's Owners and Admins, else the organisation's. Those of the first kind that has somebody.
 */
async function whoLooksAfter(tx: OrgTx, theme: Pick<ThemeRow, 'id' | 'projectId' | 'assigneeId'>): Promise<string[]> {
  const rows = await tx.named('feedback.life_people')<{ userId: string; rank: number }>`
    select m.user_id as "userId", case
        when m.user_id = ${theme.assigneeId}::uuid then 0
        when m.user_id = (select a.decided_by from feedback_theme_answers a where a.org_id = ${tx.orgId} and a.theme_id = ${theme.id} order by a.decided_at desc, a.id desc limit 1) then 1
        when m.user_id = (select coalesce(l.told_by, l.marked_by) from feedback_theme_lives l where l.org_id = ${tx.orgId} and l.theme_id = ${theme.id} order by l.made_at desc, l.id desc limit 1) then 2
        when ${runsProjectRow(tx, tx.fragment`p`)} then 3
        when ${memberMay(tx, 'specs.manage')} then 4
        -- somebody else is asked only when the theme is theirs in some way
        else 5 end as rank
    from memberships m left join spec_project_members p on p.org_id = m.org_id and p.project_id = ${theme.projectId} and p.user_id = m.user_id
    where m.org_id = ${tx.orgId}
    order by rank, m.user_id limit 100`
  const first = rows[0]
  return first && first.rank < 5 ? rows.filter((r) => r.rank === first.rank).slice(0, TOLD_AT_MOST).map((r) => r.userId) : []
}

// ---- what people do ----

const invalid = (path: string, message: string, reason: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message, reason }] })

/** "It is live now", by a person. A theme that is live already stays as it is. The caller holds the theme's row lock. */
export async function markLive(tx: OrgTx, env: LiveEnv, actor: FeedbackActor, theme: ThemeRow, body: MarkThemeLiveBody): Promise<void> {
  if (theme.status === 'archived') throw new ApiError('conflict', 'This theme is archived: open it again first.', { details: { reason: 'theme_archived' } })
  const now = env.feedback.now()
  const today = dayOf(now)
  if (body.on !== undefined && body.on > dayOf(now + FIRST_ISLANDS_MS)) throw invalid('on', 'must not be after today', 'future')
  if (body.on !== undefined && Date.parse(`${body.on}T00:00:00Z`) < now - MARK_DAYS * DAY_MS) throw invalid('on', 'must be within the last year', 'far')
  const lives = await livesOf(tx, theme.id, LIVES)
  if (lives[0] && lives[0].endedAt === null) return
  if (lives.length >= LIVES) throw new ApiError('limit_reached', `The limit lives_per_theme (${LIVES}) is reached.`, { details: { limit: 'lives_per_theme', max: LIVES } })
  // the day that the person named is the day that the page and the message say: one that has not come in UTC is its first moment, hours from now
  const at = body.on === undefined || body.on === today ? now : Date.parse(`${body.on}T00:00:00Z`) + (body.on < today ? DAY_MS - 1 : 0)
  await startLife(tx, env, theme, { source: 'person', at: new Date(at), releaseId: null, version: body.version, actor: actor.userId })
  const [life] = await livesOf(tx, theme.id)
  if (life) await announce(tx, env, theme, life, actor.userId)
  await queueThemeVerdicts(tx, [theme.id], now)
}

/** "It is not live": nobody else is told. The caller holds the theme's row lock. */
export async function takeBackLive(tx: OrgTx, env: LiveEnv, actor: FeedbackActor, theme: ThemeRow): Promise<void> {
  const [life] = await livesOf(tx, theme.id)
  if (!life || life.endedAt !== null) return
  await endLife(tx, env, theme, life, 'taken_back', actor.userId)
  await queueThemeVerdicts(tx, [theme.id], env.feedback.now())
}

/**
 * The status that a person gave the theme says the same as "It is live now" and "It is not live". Called with the theme as
 * it was, after the change (service.ts, `updateTheme`).
 */
export async function liveFromStatus(tx: OrgTx, env: Pick<LiveEnv, 'feedback'>, actor: FeedbackActor, theme: ThemeRow, status: ThemeStatus): Promise<void> {
  if (status === 'archived' || status === theme.status) return
  const [life] = await livesOf(tx, theme.id)
  const current = life && life.endedAt === null ? life : null
  // nobody is notified of what a status says: the person who set it is on the page
  const quiet: LiveEnv = { ...env, notifier: { notify: async () => ({ created: 0, queuedEmails: 0 }) }, flagEnabled: () => false }
  if (status === 'shipped' && !current) await startLife(tx, quiet, theme, { source: 'person', at: new Date(env.feedback.now()), releaseId: null, version: null, actor: actor.userId })
  else if (status !== 'shipped' && current) await endLife(tx, quiet, theme, current, 'taken_back', actor.userId, { status: false })
  else return
  await queueThemeVerdicts(tx, [theme.id], env.feedback.now())
}

/** Send (the route's kill switch is `specs.feedback_told`). The caller holds the theme's row lock. */
export async function tellFromPage(tx: OrgTx, env: LiveEnv, actor: FeedbackActor, theme: ThemeRow, body: { live: string; toldAt: string | null; subject: string; words: string }): Promise<void> {
  const [life] = await livesOf(tx, theme.id)
  if (!life || life.id !== body.live || life.endedAt !== null) {
    throw new ApiError('conflict', 'This is not live any more, so nobody was told. Look at the theme again.', { details: { reason: 'not_live' } })
  }
  if ((life.toldAt ? new Date(life.toldAt).toISOString() : null) !== body.toldAt) {
    // the same person pressed twice: what the first press did is the answer
    if (life.toldBy === actor.userId) return
    throw new ApiError('conflict', 'Somebody sent the message while you were reading. Nobody was told twice.', { details: { reason: 'told_already' } })
  }
  const message = { subject: body.subject, words: body.words.replace(/\r\n?/g, '\n') }
  checkMessage(message)
  const told = await tellPeople(tx, env, theme, life, await projectKeyOf(tx, theme.projectId), actor.userId, message)
  if (told.emails + told.members === 0) throw new ApiError('conflict', 'Nobody is left who can be told.', { details: { reason: 'nobody' } })
}

/** The message does not go out by itself: it waits for a person. */
export async function holdMessage(tx: OrgTx, themeId: string): Promise<void> {
  await tx.named('feedback.life_hold')`update feedback_theme_lives set goes_out_at = null where org_id = ${tx.orgId} and theme_id = ${themeId} and ended_at is null`
}

/** Whether a person sent such a message in the project before: only then may the next ones go out by themselves. */
export async function toldBefore(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('feedback.told_before')`select 1 from feedback_theme_lives where org_id = ${tx.orgId} and project_id = ${projectId} and told_at is not null and not by_itself limit 1`
  return rows.length > 0
}

// ---- what a page shows ----

/** `ThemeDetail.live`. `viewer`: the signed-in person, when they may send the message. */
export async function liveState(tx: OrgTx, theme: ThemeRow, opts: { viewer: string | null; mayTell: boolean; now: number }): Promise<ThemeLiveState> {
  const [life] = await livesOf(tx, theme.id)
  if (!life || (life.ended !== null && life.ended !== 'came_back')) return { now: null, back: null, told: null, tell: null }
  if (life.ended === 'came_back') {
    return {
      now: null,
      back: {
        since: new Date(life.liveAt).toISOString(),
        fixedIn: life.version,
        at: new Date(life.backAt!).toISOString(),
        version: life.backVersion,
        item: life.backItemId && life.backItemNumber !== null ? { id: life.backItemId, key: feedbackKey(life.backItemNumber) } : null,
      },
      told: null,
      tell: null,
    }
  }
  return {
    now: {
      id: life.id,
      since: new Date(life.liveAt).toISOString(),
      source: life.source,
      version: life.version,
      by: life.source === 'person' && life.markedBy ? { userId: life.markedBy, name: life.markedByName ? life.markedByName.slice(0, 200) : null } : null,
    },
    back: null,
    told: await toldState(tx, life, opts.viewer !== null),
    tell: opts.viewer !== null && opts.mayTell && theme.status !== 'archived' ? await tellState(tx, theme, life, opts.viewer, opts.now) : null,
  }
}

// ---- the message that goes out by itself ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Sends it, unless somebody sent or stopped it meanwhile, or the theme is not live any more. */
export async function tellByItself(tx: OrgTx, env: LiveEnv, themeId: string, liveId: string): Promise<'sent' | 'nobody' | 'left'> {
  const theme = await readTheme(tx, themeId, { forUpdate: true })
  if (!theme || theme.status === 'archived' || !(await findLiveProject(tx, theme.projectId)) || (await isReadOnly(tx, theme.projectId))) return 'left'
  const [life] = await livesOf(tx, theme.id)
  const now = env.feedback.now()
  if (!life || life.id !== liveId || life.endedAt !== null || life.toldAt !== null || life.goesOutAt === null || ms(life.goesOutAt) > now) return 'left'
  const [form] = await tx.named('feedback.tell_by_itself')<{ on: boolean }>`select tell_by_itself as "on" from feedback_forms where org_id = ${tx.orgId} and project_id = ${theme.projectId}`
  // the project, or we, stopped it since: the message waits for a person
  if (!form?.on || !env.flagEnabled(TOLD_FLAG, { orgId: tx.orgId })) {
    await holdMessage(tx, theme.id)
    return 'left'
  }
  const told = await tellPeople(tx, env, theme, life, await projectKeyOf(tx, theme.projectId), null, await draftOf(tx, theme, life, now, true))
  if (told.emails + told.members > 0) return 'sent'
  await holdMessage(tx, theme.id)
  return 'nobody'
}

/** main.ts: the job of the worker role. */
export function registerTellByItselfJob(registry: JobRegistry, env: () => LiveEnv): void {
  if (registry.has(TELL_JOB)) return
  registry.register(TELL_JOB, {
    samplePayload: { themeId: '01a2273d-97a2-7000-9e62-918f72541c97', liveId: '01a2273d-97a2-7000-9e62-918f72541c98' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const [themeId, liveId] = [payload.themeId, payload.liveId].map((v) => (typeof v === 'string' && UUID.test(v) ? v : null))
      if (!ctx.orgId || !themeId || !liveId) throw new Error(`${TELL_JOB} needs the job's organisation, payload.themeId and payload.liveId`)
      const outcome = await ctx.db.withOrg(ctx.orgId, (tx) => tellByItself(tx, env(), themeId, liveId), { name: 'feedback.tell_by_itself' })
      ctx.log.info('A message about a theme that is live was due', { event: 'feedback.tell_by_itself', theme_id: themeId, outcome })
    },
  })
}
