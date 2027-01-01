/**
 * Helpers for tests that play the model with `scriptedModel` on a workspace (WEB-05's `reconnect.e2e.ts` and
 * `tasks.e2e.ts`): telling a request's agent apart, holding a reply open, and the project chat's thread cards.
 *
 * - `gate()`: a promise the test settles when it chooses (a `FakeTurn`'s `holdUntil`).
 * - `askedBy(body)`: who sent a request, by the tools it is offered: Auto mode's reviewer, the project's coordinator
 *   (`start_thread`), a thread (`report_to_project`) or a chat.
 * - `hasTools(body)`: an agent's turn (offered tools), not a title or a suggestion request.
 * - `personSaid(body)`: the person's newest words in a coordinator request.
 * - `lastToolCallName(body)`: the tool the model called last in a request's history (its answer to that call is
 *   the request's last message).
 * - `startThreadsWithoutAsking(page, route)`: the project's `startPolicy` set to `start`, as a person who chose
 *   "Start without asking" in Project settings (a new project proposes threads first), with `more` of the project's settings.
 * - `threadCard(page, title)`, `cardState(page, title)`: a thread's card in the project chat and its state.
 * - `SHOW_BRANCH`, `threadBranchIn(texts)`, `landingPush(body)` (#811): a scripted thread commits in one shell call that
 *   ends with `git branch --show-current`, and pushes in the next with `git push -u origin <its own branch>` alone,
 *   the only push Auto mode passes on to its reviewer (HND-07). A push chained after the commit, or to `HEAD`, is
 *   left with the person, and the thread waits at "Needs you".
 */
import type { Page } from '@playwright/test'
import { isAutoModeReview, lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'

/** A promise the test settles when it chooses: a scripted reply holds its stream open until then. */
export function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

/** Who a scripted request is from, told apart by the tools it is offered, as golden-journey.e2e.ts does. */
export function askedBy(body: unknown): 'reviewer' | 'coordinator' | 'thread' | 'chat' {
  if (isAutoModeReview(body)) return 'reviewer'
  if (offeredToolName(body, /report_to_project$/)) return 'thread'
  if (offeredToolName(body, /start_thread$/)) return 'coordinator'
  return 'chat'
}

/** Whether a request offers the model tools (an agent's turn, not a title or a suggestion). */
export const hasTools = (body: unknown): boolean => ((body as { tools?: unknown[] })?.tools?.length ?? 0) > 0

/** The person's newest words in a coordinator request (its user turn carries `<event source="person" …>`), or ''. */
export function personSaid(body: unknown): string {
  if (lastMessageRole(body) !== 'user') return ''
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  return at >= 0 ? text.slice(at) : ''
}

/** The name of the tool the model called last in the request's history, or undefined when it called none. */
export function lastToolCallName(body: unknown): string | undefined {
  const messages = (body as { messages?: Array<{ role?: string; tool_calls?: Array<{ function?: { name?: string } }> }> })?.messages ?? []
  for (let i = messages.length - 1; i >= 0; i--) {
    const calls = messages[i]?.role === 'assistant' ? messages[i]?.tool_calls : undefined
    if (calls?.length) return calls.at(-1)?.function?.name
  }
  return undefined
}

/** The project set to start threads without asking (a new project proposes them first), as golden-journey.e2e.ts does. */
export async function startThreadsWithoutAsking(page: Page, route: string, more: { prPollMinutes?: number; threadsAtOnce?: number; worksOn?: { own: boolean; size?: 'small' | 'medium' } } = {}): Promise<void> {
  await page.evaluate(async ({ projectSlug, patch }) => {
    const api = (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { updateProjectSettings(workspaceId: string, slug: string, patch: object): Promise<unknown> } } }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspace!.id, projectSlug, patch)
  }, { projectSlug: route.split('/').at(-1)!, patch: { startPolicy: 'start', ...more } })
}

export const threadCard = (page: Page, title: string) => page.locator('[data-chat-kind="thread-card"]').filter({ hasText: title })
export const cardState = (page: Page, title: string) => threadCard(page, title).locator('[data-thread-state]').first()

/**
 * #811: what a scripted thread's commit call ends with, so that its result names the thread's own branch. Auto mode
 * passes a thread's push on to its reviewer only as its landing push alone (`isOwnBranchPush` in
 * `packages/shared/src/agent/core/guarded-mode.ts`): `git push [-u] origin <its own branch>`, nothing chained before
 * it, and never `HEAD`. Any other push is left with the person.
 */
export const SHOW_BRANCH = 'git branch --show-current'

/** A thread's own branch: `nexgile/thread-<project8>/<slug>` (`threadBranch` in `packages/shared/src/threads/worktrees.ts`). */
const THREAD_BRANCH = /nexgile\/thread-[0-9a-z]{8}\/[0-9a-z-]+/g

/** The thread's own branch that its newest shell result names (the last name in it), or undefined when none does. */
export function threadBranchIn(texts: readonly string[]): string | undefined {
  for (let i = texts.length - 1; i >= 0; i--) {
    const names = texts[i]!.match(THREAD_BRANCH)
    if (names?.length) return names.at(-1)
  }
  return undefined
}

/** The thread's landing push, `git push -u origin <its own branch>`, for the branch its shell results name; throws when none does. */
export function landingPush(body: unknown): string {
  const texts = toolResultTexts(body)
  const branch = threadBranchIn(texts)
  if (!branch) throw new Error(`no shell result of the thread names its own branch (end the commit call with \`${SHOW_BRANCH}\`); the last: ${JSON.stringify((texts.at(-1) ?? '').slice(0, 300))}`)
  return `git push -u origin ${branch}`
}
