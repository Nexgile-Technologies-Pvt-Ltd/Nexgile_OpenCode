/** Chats and threads in the list of all work (CLI-8) that only the database knows, as the runners of their workspaces would have told them. */
import type { Page } from '@playwright/test'
import { AllWorkEntry, AllWorkList, type AllWorkAnswerRequest } from '@nexgile/platform-client'
import { literal, systemSql } from '../specs/support/chat-turns.ts'

export const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString()

/** A finished chat of a minute ago; `more` makes something else of it. */
export const entry = (id: string, title: string, more: Partial<AllWorkEntry> = {}): AllWorkEntry => AllWorkEntry.parse({
  kind: 'chat', id, project: null, title, state: 'finished', isWaiting: false, isInTurn: false, ask: null, doing: null, result: null, repository: null, folder: null, branch: null,
  costUsd: 0, pullRequest: null, isClosed: false, startedAt: ago(60), changedAt: ago(1), ...more,
})

/** One that asks in words when its turn is over, so it also waits while its workspace sleeps. */
export const asking = (id: string, title: string, text: string, choices: string[] = [], more: Partial<AllWorkEntry> = {}): AllWorkEntry =>
  entry(id, title, { state: 'waits', isWaiting: true, ask: { id: `words:${id}`, kind: 'question', text, choices }, ...more })

/** Says what a workspace has now. What it told before and is not in `entries` stays. */
export async function tellWork(org: { id: string }, workspaceId: string, entries: readonly AllWorkEntry[]): Promise<void> {
  const rows = entries.map(one => `('${org.id}', '${workspaceId}', '${one.kind}', ${literal(one.id)}, l, ${literal(JSON.stringify(one))}::jsonb, ${literal(`${one.title} ${one.result ?? ''} ${one.project?.name ?? ''}`.toLowerCase())}, ${one.isWaiting}, ${one.state === 'works'}, ${one.isInTurn}, '${one.changedAt}', now())`)
  const columns = 'org_id, workspace_id, kind, id, list, entry, words, is_waiting, is_running, is_in_turn, changed_at, told_at'
  await systemSql([
    `insert into work_lists (org_id, workspace_id, runner_instance_id, list, n, is_complete, told_at) values ('${org.id}', '${workspaceId}', gen_random_uuid(), gen_random_uuid(), 1, true, now()) on conflict (workspace_id) do update set n = work_lists.n + 1, told_at = now()`,
    ...Array.from({ length: Math.ceil(rows.length / 200) }, (_, i) => `do $$ declare l uuid := (select list from work_lists where workspace_id = '${workspaceId}'); begin insert into work_entries (${columns}) values ${rows.slice(i * 200, (i + 1) * 200).join(', ')}
      on conflict (workspace_id, kind, id) do update set entry = excluded.entry, words = excluded.words, is_waiting = excluded.is_waiting, is_running = excluded.is_running, is_in_turn = excluded.is_in_turn, changed_at = excluded.changed_at, told_at = now(), gone_at = null; end $$`),
  ])
}

const saysSomething = new WeakMap<Page, Set<string>>()

/**
 * The page is of all organisations of a person, and the test people are in those of other tests too. Only these say something here, and one
 * more with each call. To be called before the page opens and before other routes of the test.
 */
export async function onlyOf(page: Page, org: { id: string }): Promise<void> {
  const before = saysSomething.get(page)
  if (before) return void before.add(org.id)
  const orgs = new Set([org.id])
  saysSomething.set(page, orgs)
  await page.route(/\/api\/v1\/orgs\/[^/]+\/work(\/waiting)?(\?|$)/, async route => {
    const url = new URL(route.request().url())
    if (orgs.has(url.pathname.split('/')[4]!)) return route.fallback()
    await route.fulfill({ json: url.pathname.endsWith('/waiting') ? { waiting: 0 } : { cursor: 'of-another-test', isWhole: true, hasMore: false, workspaces: [], entries: [], gone: [] } })
  })
}

/** These workspaces have no runner. For the page they are awake, so that a chat of them can be in the middle of a turn. */
export async function allAwake(page: Page, org: { id: string }): Promise<void> {
  await page.route(new RegExp(`/api/v1/orgs/${org.id}/work(\\?|$)`), async route => {
    const answer = await route.fetch()
    if (!answer.ok()) return route.fulfill({ response: answer })
    const list = AllWorkList.parse(await answer.json())
    await route.fulfill({ response: answer, json: { ...list, workspaces: list.workspaces.map(one => ({ ...one, isAwake: true })) } })
  })
}

/** What a workspace says to an answer, one after the other; the last one stays. */
export type Said = 'taken' | 'over' | { status: number; code: string; reason?: string } | 'cut'

/** Stands where the workspaces would take answers, and keeps what came. */
export async function takesAnswers(page: Page, says: Said[] = ['taken'], onTaken?: (answer: AllWorkAnswerRequest, workspaceId: string) => Promise<void> | void, takesMs = 0): Promise<AllWorkAnswerRequest[]> {
  const came: AllWorkAnswerRequest[] = []
  let n = 0
  await page.route(/\/workspaces\/[^/]+\/work\/answer$/, async route => {
    const said = says[Math.min(n++, says.length - 1)]!
    const answer = route.request().postDataJSON() as AllWorkAnswerRequest
    came.push(answer)
    await new Promise(resolve => setTimeout(resolve, takesMs))
    if (said === 'cut') return route.abort('connectionreset')
    if (typeof said === 'object') return route.fulfill({ status: said.status, json: { error: { code: said.code, message: said.code, requestId: 'e2e', ...(said.reason ? { details: { reason: said.reason } } : {}) } } })
    if (said === 'taken') await onTaken?.(answer, route.request().url().split('/').at(-3)!)
    return route.fulfill({ json: { result: said } })
  })
  return came
}
