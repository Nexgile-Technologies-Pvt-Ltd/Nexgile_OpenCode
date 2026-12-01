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
 *   "Start without asking" in Project settings (a new project proposes threads first).
 * - `threadCard(page, title)`, `cardState(page, title)`: a thread's card in the project chat and its state.
 */
import type { Page } from '@playwright/test'
import { isAutoModeReview, lastMessageRole, lastUserText, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'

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
export async function startThreadsWithoutAsking(page: Page, route: string): Promise<void> {
  await page.evaluate(async (projectSlug) => {
    const api = (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { updateProjectSettings(workspaceId: string, slug: string, patch: object): Promise<unknown> } } }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspace!.id, projectSlug, { startPolicy: 'start' })
  }, route.split('/').at(-1)!)
}

export const threadCard = (page: Page, title: string) => page.locator('[data-chat-kind="thread-card"]').filter({ hasText: title })
export const cardState = (page: Page, title: string) => threadCard(page, title).locator('[data-thread-state]').first()
