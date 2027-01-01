/**
 * SAG-05 step 5: the `group_feedback` agent job ("Suggest themes"), on SAG-01's pipeline (`registerAgentJobKind`).
 *
 * - The request (`POST …/feedback/suggest-themes`, `feedback.triage` on the project; the route calls
 *   `createAgentJob` with no target and `source: 'person'`): 422 `invalid_target` (`no_new_items`) when the project has
 *   no item with status New and no theme. SAG-01's kill switch, per-person rate, cost caps and daily quota apply. The
 *   job has no document and reads no file (`noFiles`: no working folder, even when the project has repositories): it
 *   runs in the project's agent workspace beside any other job. Its report starts with `counts.items` (what the
 *   prompt will hold) and `counts.more` (New items left for another run).
 * - The prompt (`buildGroupFeedbackPrompt`, packages/shared): the oldest 200 items with status New and no theme (key,
 *   title, the first 500 characters of the body) and the project's open themes (key, title, description), as
 *   untrusted data. Never the submitter (name, email, token, client), the metadata or a file. Items triaged since the
 *   request are left out; none left ends the job `target_gone`.
 * - The answer (`parseGroupFeedbackReply`): only the item and theme keys the prompt gave, and new themes with a short
 *   plain-text title and description. Each kept assignment is one `theme_proposals` row (`theme_id`, or `new_theme`
 *   `{ ref, title, description }`); nothing else changes until a person accepts (proposals.ts). No JSON answer ends
 *   the job `no_verdict`. Once per job: an answer handled again finds the proposals of the first and adds none. The
 *   job's report keeps the counts only (`proposals`, `newThemes`, `skipped`).
 */
import type { OrgTx } from '@nexgile/db'
import { feedbackKey, isFinalAgentJobStatus, themeKey } from '@nexgile/platform-client'
import { buildGroupFeedbackPrompt, FEEDBACK_GROUPING_DESCRIPTION_CHARS, FEEDBACK_GROUPING_EXCERPT_CHARS, FEEDBACK_GROUPING_MAX_ITEMS, FEEDBACK_GROUPING_MAX_THEMES, parseGroupFeedbackReply } from '@nexgile/shared/specs/feedback-grouping'
import { ApiError } from '../http/errors.ts'
import { AgentJobTargetGone, invalidTarget } from '../specs/agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../specs/agent-jobs/kinds/report.ts'
import { registerAgentJobKind, type AgentJobKind } from '../specs/agent-jobs/service.ts'
import { alarmFactsOf } from './alarms/view.ts'
import { feedbackActionsOn } from './authz.ts'
import { wordStems } from './verdict-candidates.ts'

export const GROUP_FEEDBACK_KIND = 'group_feedback'

/** What `onResult` needs from the time the prompt was built: item key → id, theme key → id. */
interface GroupContext {
  items: Record<string, string>
  themes: Record<string, string>
}

/** How many items of the project are New without a theme. */
async function countNewItems(tx: OrgTx, projectId: string): Promise<number> {
  const rows = await tx.named('feedback.group.count')<{ n: number }>`
    select count(*)::int as n from feedback_items where org_id = ${tx.orgId} and project_id = ${projectId} and status = 'new' and theme_id is null`
  return rows[0]?.n ?? 0
}

/** The New items without a theme, oldest first. */
async function newItemsOf(tx: OrgTx, projectId: string, limit: number): Promise<Array<{ id: string; number: number; title: string; excerpt: string }>> {
  return tx.named('feedback.group.items')<{ id: string; number: number; title: string; excerpt: string }>`
    select id, number, title, left(body, ${FEEDBACK_GROUPING_EXCERPT_CHARS}) as excerpt from feedback_items
    where org_id = ${tx.orgId} and project_id = ${projectId} and status = 'new' and theme_id is null
    order by number limit ${limit}`
}

interface OpenTheme { id: string; number: number; title: string; description: string | null }
/** The themes whose title and description have most of the words of the items, of those that have as many the first. All of them while there are no more than an answer takes. */
export function themesNear<T extends Pick<OpenTheme, 'title' | 'description'>>(themes: readonly T[], items: readonly { title: string; excerpt: string }[], limit: number): T[] {
  if (themes.length <= limit) return [...themes]
  const asked = wordStems(items.map((i) => `${i.title}\n${i.excerpt}`).join('\n'))
  const all = themes.map((theme, i) => ({ theme, i, stems: [...wordStems(`${theme.title}\n${theme.description ?? ''}`)].filter((s) => asked.has(s)) }))
  const having = new Map<string, number>()
  for (const { stems } of all) for (const s of stems) having.set(s, (having.get(s) ?? 0) + 1)
  const score = (stems: readonly string[]) => stems.reduce((n, s) => n + Math.log(1 + themes.length / having.get(s)!), 0)
  return all.map((t) => ({ ...t, score: score(t.stems) })).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, limit).map(({ theme }) => theme)
}

/** The project's open themes, the most recently changed first. */
async function openThemesOf(tx: OrgTx, projectId: string): Promise<OpenTheme[]> {
  return tx.named('feedback.group.themes')<OpenTheme>`
    select id, number, title, left(description, ${FEEDBACK_GROUPING_DESCRIPTION_CHARS + 1}) as description from feedback_themes
    where org_id = ${tx.orgId} and project_id = ${projectId} and status = 'open'
    order by updated_at desc, number desc`
}

export const groupFeedbackKind: AgentJobKind = {
  kind: GROUP_FEEDBACK_KIND,

  async authorize(tx, actor, input) {
    refuseOtherFields(input, ['target', 'specId', 'documentId', 'instruction', 'selection', 'workItemIds'])
    const actions = await feedbackActionsOn(tx, actor.userId, input.projectId)
    if (!actions) throw new ApiError('not_found')
    if (!actions.has('feedback.triage')) throw new ApiError('forbidden', 'Only people who may triage feedback can ask for themes.')
    const waiting = await countNewItems(tx, input.projectId)
    if (waiting === 0) throw invalidTarget('no_new_items', 'There is no new feedback without a theme to group.')
    // `items`: what the prompt will hold; `more`: the New items left for another run
    const items = Math.min(waiting, FEEDBACK_GROUPING_MAX_ITEMS)
    return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: GROUP_FEEDBACK_KIND, counts: { items, more: waiting - items } } }
  },

  async buildRequest(tx, job) {
    const items = await newItemsOf(tx, job.projectId, FEEDBACK_GROUPING_MAX_ITEMS)
    if (items.length === 0) throw new AgentJobTargetGone('no_new_items')
    const open = await openThemesOf(tx, job.projectId)
    const themes = themesNear(open, items, FEEDBACK_GROUPING_MAX_THEMES)
    const alarms = await alarmFactsOf(tx, job.projectId, items.map((i) => i.id))
    const prompt = buildGroupFeedbackPrompt({
      items: items.map((i) => ({ key: feedbackKey(i.number), title: i.title, excerpt: i.excerpt, alarm: alarms.get(i.id) })),
      themes: themes.map((t) => ({ key: themeKey(t.number), title: t.title, description: t.description })),
      ...(open.length > themes.length ? { otherThemes: open.length - themes.length } : {}),
    })
    const context: GroupContext = {
      items: Object.fromEntries(items.map((i) => [feedbackKey(i.number), i.id])),
      themes: Object.fromEntries(themes.map((t) => [themeKey(t.number), t.id])),
    }
    // everything the agent needs is in the prompt: no working folder, even when the project has repositories
    return { prompt, context, noFiles: true }
  },

  async onResult(env, job, result, raw) {
    const context = raw as GroupContext
    const reply = parseGroupFeedbackReply(result.reply, { items: new Set(Object.keys(context.items)), themes: new Set(Object.keys(context.themes)) })
    if (!reply) return { error: 'no_verdict', detail: 'no_grouping_block' }
    const newThemes = new Map(reply.newThemes.map((t) => [t.ref, t]))
    // Once per job: the job's row is locked first, so an answer handled twice finds the proposals of the first and
    // proposes nothing again (each item is named once per answer: `parseGroupFeedbackReply` drops a second naming).
    const made = await env.db.withOrg(
      job.orgId,
      async (tx): Promise<{ count: number; again: boolean }> => {
        const current = await tx.named('feedback.group.job_lock')<{ status: string }>`select status from agent_jobs where id = ${job.id} and org_id = ${tx.orgId} for update`
        if (!current[0] || isFinalAgentJobStatus(current[0].status)) return { count: 0, again: true }
        const before = await tx.named('feedback.group.proposals_made')<{ n: number }>`
          select count(*)::int as n from theme_proposals where org_id = ${tx.orgId} and job_id = ${job.id}`
        if ((before[0]?.n ?? 0) > 0) return { count: before[0]!.n, again: true }
        const at = new Date(env.now())
        let n = 0
        for (const a of reply.assignments) {
          const itemId = context.items[a.item]!
          const themeId = context.themes[a.theme] ?? null
          const fresh = newThemes.get(a.theme)
          // an item deleted since, or a theme deleted or moved since: no proposal
          const rows = await tx.named('feedback.group.proposal_insert')<{ id: string }>`
            insert into theme_proposals (id, org_id, job_id, item_id, theme_id, new_theme, state, created_at)
            select ${Bun.randomUUIDv7()}, ${tx.orgId}, ${job.id}, i.id, ${themeId}, ${(fresh ?? null) as Record<string, unknown> | null}::jsonb, 'open', ${at}
            from feedback_items i
            where i.org_id = ${tx.orgId} and i.id = ${itemId} and i.project_id = ${job.projectId}
              and (${themeId}::uuid is null or exists (select 1 from feedback_themes t where t.org_id = ${tx.orgId} and t.id = ${themeId}::uuid and t.project_id = ${job.projectId}))
            returning id`
          n += rows.length
        }
        return { count: n, again: false }
      },
      { name: 'feedback.group.proposals' },
    )
    if (made.again) return { suggestionCount: made.count, skippedCount: reply.skipped }
    await saveReport(env, job, (report) => ({
      ...report,
      counts: { ...((report.counts as Record<string, unknown> | undefined) ?? {}), proposals: made.count, newThemes: reply.newThemes.length, skipped: reply.skipped },
    }))
    return { suggestionCount: made.count, skippedCount: reply.skipped }
  },
}

let registered = false
/** Registers `group_feedback` (once per process: the API creates jobs, the worker builds their requests). */
export function registerGroupFeedbackKind(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(groupFeedbackKind)
}
