/** TIM-4: the line for a free workspace as the platform answers it, for the unit tests. */
import { PlatformApiError, type BusyWorkspace, type WaitingWork, type WorkspaceLine, type WorkspaceWork } from '@nexgile/platform-client'
import { flagsStore } from '../../../shell/flags'
import type { LineClient } from '../line-store'

export const ORG = '00000000-0000-4000-8000-0000000000a1'
export const PROJECT = '00000000-0000-4000-8000-000000000501'
export const AT = '2026-12-30T10:00:00.000Z'

let next = 0
export const lineId = (): string => `00000000-0000-4000-8000-${(++next).toString(16).padStart(12, 'f0')}`

export const waiting = (over: Partial<WaitingWork> = {}): WaitingWork => ({
  id: lineId(), kind: 'chat', project: { id: PROJECT, key: 'SHOP', name: 'Shop' }, title: 'How long does an order wait?', place: 2, aboutSeconds: 360, askedAt: AT, reason: 'plan',
  work: { type: 'chat', projectId: PROJECT, chatId: lineId(), messageId: lineId() }, ...over,
})
export const working = (over: Partial<WorkspaceWork> = {}): WorkspaceWork => ({ id: lineId(), kind: 'draft', project: { id: PROJECT, key: 'SHOP', name: 'Shop' }, title: 'Failed payment retry', since: AT, mine: false, person: null, work: null, ...over })
export const busy = (over: Partial<BusyWorkspace> = {}): BusyWorkspace => ({ workspaceId: lineId(), of: 'agent', state: 'works', since: AT, name: null, owner: null, project: null, mine: false, work: [working()], canAsk: false, ...over })
export const lineOf = (over: Partial<WorkspaceLine> = {}): WorkspaceLine => ({ running: 3, max: 3, waiting: 2, mine: [], mineMore: 0, busy: [], busyMore: 0, ...over })

export const refusal = (status: number, code: string, details?: Record<string, unknown>): PlatformApiError => new PlatformApiError({ status, code: code as never, message: code, ...(details ? { details } : {}) } as never)

type Answer = unknown | Error | (() => unknown)
/** Answers each route from the test's queue; the last answer repeats. */
export function lineClient(answers: Record<string, Answer[]>): { client: LineClient; calls: Array<{ route: string; input: unknown }>; routes(): string[] } {
  const calls: Array<{ route: string; input: unknown }> = []
  const used: Record<string, number> = {}
  const call = async (route: string, input: unknown) => {
    calls.push({ route, input })
    const queue = answers[route]
    if (!queue) throw new Error(`no answer for ${route}`)
    const at = used[route] ?? 0
    used[route] = at + 1
    const answer = queue[Math.min(at, queue.length - 1)]
    const value = typeof answer === 'function' ? await (answer as () => unknown)() : answer
    if (value instanceof Error) throw value
    return value
  }
  return { client: { call } as unknown as LineClient, calls, routes: () => calls.map((c) => c.route) }
}

/** `specs.full_depth` in the organisation of these tests; null: nobody is signed in any more. */
export function switchTo(isOn: boolean | null): void {
  flagsStore.setSession(null)
  if (isOn !== null) flagsStore.setSession({ session: { id: 'made-up' }, memberships: [{ orgId: ORG, suspended: false }], productFlags: { [ORG]: { 'specs.enabled': true, 'specs.full_depth': isOn } } } as never)
}
