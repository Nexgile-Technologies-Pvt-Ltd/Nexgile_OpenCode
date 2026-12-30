/**
 * FB-3: the project agent's changes to a project's feedback, as the tools `triage_feedback`, `update_feedback_theme`
 * and `merge_feedback_themes` name them (`AgentChatFeedbackChange`), made as a person: the person who applies an Ask the
 * agent chat's proposal, or an automation's run-as person once a call is approved (or allowed). Both go through here, so
 * a change is the same whichever way it comes, and through SAG-05's and FB-1's services (`triageItem`, `createTheme`,
 * `addQuote`, `updateTheme`, the links) with their audit rows; a merge is `mergeThemes`.
 *
 * `stale`: a chat's proposal is applied later, on what the agent saw. An item someone triaged since (its status or theme
 * changed), a theme archived since, a theme whose field somebody changed since, or a merge whose themes changed project
 * answers 409 `stale` and changes nothing. An automation's call is resolved again when it runs (the tool reads everything
 * as it is then), so it passes `false`.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { checkThemeFields, type AgentChatFeedbackChange, type UpdateThemeBody } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { applyCaseDraft } from './cases.ts'
import { addQuote, auditLink, createTheme, triageItem, updateTheme, type FeedbackActor, type FeedbackEnv } from './service.ts'
import { insertLink, moveThemeContents, projectOfTarget, readItem, readTheme, type ThemeRow } from './store.ts'
import { queueThemeVerdicts } from './verdict-queue.ts'

const themeKeyOf = (n: number) => `THM-${n}`
const itemKeyOf = (n: number) => `FB-${n}`

/** What a change did: the theme it put the item in or changed (a merge's `into`), and what else it made. */
export interface FeedbackChangeDone {
  theme: { id: string; number: number; title: string }
  themeCreated: boolean
  quoted: boolean
  linked: boolean
  /** FDB-1: the themes that quote the item for its further wishes, in the order the change names them. */
  also: Array<{ id: string; number: number; title: string; created: boolean }>
  /** The fields an update changed (empty when nothing changed). */
  fields: string[]
  /** A merge: what moved into `into`. */
  moved: { items: number; quotes: number }
}

/** Makes `change` in the project as `actor`. The caller checked that `actor` may triage feedback in the project. */
export async function applyFeedbackChange(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, projectId: string, change: AgentChatFeedbackChange, opts: { stale: boolean }): Promise<FeedbackChangeDone> {
  if (change.tool === 'triage_feedback') return triage(tx, env, actor, projectId, change, opts)
  if (change.tool === 'update_feedback_theme') return update(tx, env, actor, projectId, change, opts)
  const done = await mergeThemes(
    tx,
    env,
    actor,
    projectId,
    change.into.id,
    change.themes.map((t) => t.id),
    opts,
  )
  return { theme: done.into, themeCreated: false, quoted: false, linked: false, also: [], fields: [], moved: done.moved }
}

const stale = (message: string) => new ApiError('stale', message)

type ThemeChange = Extract<AgentChatFeedbackChange, { tool: 'update_feedback_theme' }>

/** A digest of what the theme's fields that `change` changes hold now (a case has a version of its own); undefined: it changes none. */
export function seenOfTheme(theme: Pick<ThemeRow, 'brief' | 'featureId' | 'type' | 'priority' | 'status'>, change: Pick<ThemeChange, 'brief' | 'feature' | 'type' | 'priority' | 'status'>): string | undefined {
  const values = (['brief', 'feature', 'type', 'priority', 'status'] as const).flatMap((f) => (change[f] === undefined ? [] : [[f, theme[f === 'feature' ? 'featureId' : f]]]))
  return values.length === 0 ? undefined : createHash('sha256').update(JSON.stringify(values)).digest('hex')
}

async function liveTheme(tx: OrgTx, projectId: string, id: string, label: string, opts: { forUpdate?: boolean } = {}): Promise<ThemeRow> {
  const theme = await readTheme(tx, id, opts)
  if (!theme || theme.projectId !== projectId) throw new ApiError('not_found', `${label} was deleted.`)
  return theme
}

type TriageChange = Extract<AgentChatFeedbackChange, { tool: 'triage_feedback' }>

/** The theme a triage names, or the new one it makes. */
async function themeFor(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, projectId: string, wish: Pick<TriageChange, 'theme' | 'newTheme'>, opts: { stale: boolean }): Promise<{ theme: ThemeRow; created: boolean }> {
  if (wish.theme) {
    const theme = await liveTheme(tx, projectId, wish.theme.id, themeKeyOf(wish.theme.number))
    if (theme.status === 'archived') {
      const message = `${themeKeyOf(theme.number)} is archived: put the item in a theme that is not.`
      throw opts.stale ? stale(`${themeKeyOf(theme.number)} was archived since this was proposed.`) : new ApiError('validation_failed', message, { details: [{ path: 'input.theme', message }] })
    }
    return { theme, created: false }
  }
  const fresh = wish.newTheme!
  const problems = checkThemeFields({ title: fresh.title, ...(fresh.description ? { description: fresh.description } : {}) })
  if (problems.length > 0) throw new ApiError('validation_failed', 'The new theme’s title or description is too long.', { details: problems.map((p) => ({ path: p.field, message: p.rule })) })
  const theme = await createTheme(tx, env, actor, projectId, { title: fresh.title, description: fresh.description })
  // FB-2's feature of the new theme (a feature deleted since answers 422 and nothing is made)
  return { theme: fresh.feature ? await updateTheme(tx, env, actor, theme.id, { featureId: fresh.feature.id }) : theme, created: true }
}

async function triage(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, projectId: string, change: TriageChange, opts: { stale: boolean }): Promise<FeedbackChangeDone> {
  const item = await readItem(tx, change.item.id, { forUpdate: true })
  const itemKey = itemKeyOf(change.item.number)
  if (!item || item.projectId !== projectId) throw new ApiError('not_found', `${itemKey} was deleted.`)
  if (opts.stale && (item.status !== change.item.status || item.themeId !== change.item.themeId)) {
    throw stale(`${itemKey} was triaged since this was proposed: open it to see what changed.`)
  }
  const { theme, created: themeCreated } = await themeFor(tx, env, actor, projectId, change, opts)
  if (item.themeId !== theme.id) await triageItem(tx, env, actor, item.id, { themeId: theme.id, updatedAt: new Date(item.updatedAt).toISOString() })
  let quoted = false
  if (change.quote) {
    const made = await addQuote(tx, env, actor, theme, { itemId: item.id, text: change.quote.text, start: change.quote.start, end: change.quote.end })
    quoted = made.created
  }
  // FDB-1: a message with more than one wish stands in one theme, and is quoted in the theme of each further one
  const also: FeedbackChangeDone['also'] = []
  for (const wish of change.also ?? []) {
    const further = await themeFor(tx, env, actor, projectId, wish, opts)
    await addQuote(tx, env, actor, further.theme, { itemId: item.id, text: wish.quote.text, start: wish.quote.start, end: wish.quote.end })
    also.push({ id: further.theme.id, number: further.theme.number, title: further.theme.title, created: further.created })
  }
  let linked = false
  if (change.coveredBy) {
    if ((await projectOfTarget(tx, 'work_item', change.coveredBy.id)) !== projectId) throw new ApiError('not_found', `${change.coveredBy.key} was deleted.`)
    const added = await insertLink(tx, { projectId, fromKind: 'item', fromId: item.id, toKind: 'work_item', toId: change.coveredBy.id, createdBy: actor.userId, now: new Date(env.now()) })
    if (added.created) await auditLink(tx, env, actor, 'feedback.link_added', added.row)
    linked = added.created
  }
  return { theme: { id: theme.id, number: theme.number, title: theme.title }, themeCreated, quoted, linked, also, fields: [], moved: { items: 0, quotes: 0 } }
}

async function update(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, projectId: string, change: ThemeChange, opts: { stale: boolean }): Promise<FeedbackChangeDone> {
  const before = await liveTheme(tx, projectId, change.theme.id, themeKeyOf(change.theme.number), { forUpdate: true })
  // a brief that a person wrote meanwhile has no earlier version to go back to; proposals from before `seen` have none
  if (opts.stale && change.seen !== undefined && change.seen !== seenOfTheme(before, change)) throw stale(`${themeKeyOf(before.number)} was changed since this was proposed: open it to see what changed.`)
  const body: UpdateThemeBody = {
    ...(change.brief !== undefined ? { brief: change.brief } : {}),
    ...(change.feature !== undefined ? { featureId: change.feature?.id ?? null } : {}),
    ...(change.type !== undefined ? { type: change.type } : {}),
    ...(change.priority !== undefined ? { priority: change.priority } : {}),
    ...(change.status !== undefined ? { status: change.status } : {}),
  }
  const after = await updateTheme(tx, env, actor, before.id, body)
  const fields: string[] = []
  if (change.case !== undefined) {
    await applyCaseDraft(tx, env, actor, after, change.case, opts.stale ? (change.caseSeen ?? null) : undefined)
    fields.push('case')
  }
  if (after.brief !== before.brief) fields.push('brief')
  if (after.featureId !== before.featureId) fields.push('feature')
  if (after.type !== before.type) fields.push('type')
  if (after.priority !== before.priority) fields.push('priority')
  if (after.status !== before.status) fields.push('status')
  return { theme: { id: after.id, number: after.number, title: after.title }, themeCreated: false, quoted: false, linked: false, also: [], fields, moved: { items: 0, quotes: 0 } }
}

/**
 * Merges `themeIds` into `intoId` (all of the project): their feedback items, quotes and links to specs and work items
 * move to it, and each is archived; one `feedback.theme_merged` audit row a theme names `into` and what moved (never a
 * title or the words). The themes are locked in id order. `into` archived, or a theme archived already, refuses with
 * 409 `stale` when `opts.stale` (a chat's proposal) and 422 otherwise.
 */
export async function mergeThemes(
  tx: OrgTx,
  env: FeedbackEnv,
  actor: FeedbackActor,
  projectId: string,
  intoId: string,
  themeIds: readonly string[],
  opts: { stale: boolean },
): Promise<{ into: { id: string; number: number; title: string }; moved: { items: number; quotes: number } }> {
  const ids = [...new Set([intoId, ...themeIds])].sort()
  const rows = new Map<string, ThemeRow>()
  for (const id of ids) rows.set(id, await liveTheme(tx, projectId, id, 'A theme of this merge', { forUpdate: true }))
  const into = rows.get(intoId)!
  const refuse = (message: string) => (opts.stale ? stale(message) : new ApiError('validation_failed', message, { details: [{ path: 'input.into', message }] }))
  if (into.status === 'archived') throw refuse(`${themeKeyOf(into.number)} is archived: merge into a theme that is not.`)
  const now = new Date(env.now())
  const moved = { items: 0, quotes: 0 }
  for (const id of themeIds) {
    const from = rows.get(id)!
    if (from.status === 'archived') throw refuse(`${themeKeyOf(from.number)} is archived already.`)
    const done = await moveThemeContents(tx, from.id, into.id, now)
    moved.items += done.items
    moved.quotes += done.quotes
    await updateTheme(tx, env, actor, from.id, { status: 'archived' })
    await env.audit.record(
      {
        action: 'feedback.theme_merged',
        orgId: tx.orgId,
        target: { type: 'feedback_theme', id: from.id },
        outcome: 'success',
        details: { project_id: projectId, number: from.number, into_id: into.id, into_number: into.number, items: done.items, quotes: done.quotes },
        actor: { type: 'user', id: actor.userId },
        ip: null,
        userAgent: actor.userAgent ?? null,
        requestId: env.requestId ?? null,
        ...(actor.by ? { feed: actor.by } : {}),
      },
      tx,
    )
    env.log?.info('Feedback theme merged', { event: 'feedback.theme_merged', project_id: projectId, theme_id: from.id, into_id: into.id, items: done.items, quotes: done.quotes })
  }
  await queueThemeVerdicts(tx, [into.id], env.now())
  return { into: { id: into.id, number: into.number, title: into.title }, moved }
}
