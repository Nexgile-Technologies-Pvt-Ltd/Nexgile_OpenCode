/** Notifications and a scripted platform client for WEB-15's notification tests. */
import type { InboxItem } from '../inbox-store'
import type { CenterEvent, CenterListener } from '../stream'

export const ORG_A = '00000000-0000-4000-8000-0000000000a1'
export const ORG_B = '00000000-0000-4000-8000-0000000000b2'
export const WS = '00000000-0000-4000-8000-0000000002a1'

let next = 1

export function itemId(n: number): string {
  return `00000000-0000-4000-8000-${(0x9000 + n).toString(16).padStart(12, '0')}`
}

/** A `thread.needs_you` item; `n` orders them (a higher n is newer). */
export function item(n: number, overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    id: itemId(n),
    orgId: ORG_A,
    type: 'thread.needs_you',
    createdAt: new Date(Date.UTC(2026, 11, 1, 10, 0, n)).toISOString(),
    readAt: null,
    actor: null,
    resource: { type: 'workspace', id: WS },
    payload: { workspaceId: WS, projectSlug: 'web', threadId: `thread-${n}`, title: `Thread ${n}` },
    ...overrides,
  }
}

export function freshId(): number {
  return next++
}

export interface Call {
  id: string
  input: Record<string, unknown>
}

/** A client whose answers the test sets per route id; every call is recorded. */
export function scriptedClient(answers: Record<string, (input: any, n: number) => unknown>) {
  const calls: Call[] = []
  const client = {
    calls,
    async call(id: string, input: any = {}) {
      calls.push({ id, input })
      const answer = answers[id]
      if (!answer) throw Object.assign(new Error(`no answer for ${id}`), { status: 500, code: 'internal' })
      return answer(input, calls.filter(c => c.id === id).length - 1)
    },
  }
  return client as typeof client & { call: any }
}

/** A center that records what stores publish and lets the test send events. */
export function fakeCenter() {
  const listeners = new Set<CenterListener>()
  const published: CenterEvent[] = []
  return {
    published,
    subscribe(listener: CenterListener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    publish(event: Extract<CenterEvent, { kind: 'read' | 'archived' }>) {
      published.push(event)
      for (const listener of [...listeners]) listener(event)
    },
    send(event: CenterEvent) {
      for (const listener of [...listeners]) listener(event)
    },
    get listeners() {
      return listeners.size
    },
  }
}

export function refused(status: number, code: string) {
  return Object.assign(new Error(code), { status, code })
}

/** Lets pending promise callbacks run. */
export async function settle(times = 5): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve()
}
