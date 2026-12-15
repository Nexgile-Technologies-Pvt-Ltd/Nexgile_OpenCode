/**
 * Runner events as the runners send them (OPS-08's L9): `POST /internal/v1/runner/events` on platform-api's internal
 * listener with a runner session token (`Authorization: Bearer nrs_…`), one call per event, as the runner's events
 * outbox sends after each enqueue (apps/cloud-runner/src/events-outbox.ts).
 *
 * **Tokens.** A runner's own session token never leaves its container, so a load run gives each running load
 * workspace's runner instance a session credential of its own:
 * - locally (`mintLocalRunnerTokens`), a `runner_credentials` row written with the stack's administrator URL, exactly
 *   as `insertCredential` (apps/platform-api/src/modules/runners/credentials.ts) writes one: the SHA-256 of a fresh
 *   `nrs_` token, expiring in an hour; revoked at the end of the run (`revokeLocalRunnerTokens`). The token is kept in
 *   memory only and never printed;
 * - in staging the internal listener is not public (PLT-15), so L9's events run from inside the cluster (#580 A).
 *
 * **What they send** (`EVENT_MIX`, per 10 events): three `session.turn_finished` and three `usage.ai_tokens` (what
 * every turn sends), two `thread.turn_finished`, one `thread.finished` and one `thread.needs_you`. The last three
 * notify everyone with `workspace.connect` in the app (PLT-12), and `thread.needs_you` also by email. Each notifying
 * event names a thread of its own (`load-<uuid>`), so its notification can be matched to it.
 */
import { createHash, randomBytes } from 'node:crypto'
import { SQL } from 'bun'
import type { LoadWorkspace } from './local.ts'

export interface LoadRunnerToken {
  workspace: LoadWorkspace
  instanceId: string
  credentialId: string
  /** `nrs_…`: memory only, never logged. */
  token: string
}

export const EVENT_MIX = {
  'session.turn_finished': 3,
  'usage.ai_tokens': 3,
  'thread.turn_finished': 2,
  'thread.finished': 1,
  'thread.needs_you': 1,
} as const

export type LoadEventType = keyof typeof EVENT_MIX

/** The types that notify in the app (PLT-12's `NOTIFICATION_RUNNER_EVENT_TYPES` among the mix). */
export const NOTIFYING: ReadonlySet<LoadEventType> = new Set(['thread.turn_finished', 'thread.finished', 'thread.needs_you'])

/** A session token as the platform makes one (`newRunnerToken('session')`). */
export function newSessionToken(): string {
  return `nrs_${randomBytes(32).toString('base64url')}`
}

const hash = (token: string) => createHash('sha256').update(token, 'utf8').digest()

/** One session credential per running load workspace, written with the local stack's administrator URL. */
export async function mintLocalRunnerTokens(databaseUrl: string, workspaces: readonly LoadWorkspace[], ttlMs = 3_600_000): Promise<LoadRunnerToken[]> {
  const sql = new SQL(databaseUrl, { max: 1 })
  try {
    const out: LoadRunnerToken[] = []
    for (const ws of workspaces) {
      const [instance] = await sql`select id from runner_instances where org_id = ${ws.org.id} and workspace_id = ${ws.id} and stopped_at is null and ready_at is not null`
      if (!instance) throw new Error(`${ws.org.slug}/${ws.name} has no ready runner instance`)
      const token = newSessionToken()
      const id = Bun.randomUUIDv7()
      const now = new Date()
      await sql`
        insert into runner_credentials (id, org_id, workspace_id, runner_instance_id, kind, token_hash, expires_at, created_at)
        values (${id}, ${ws.org.id}, ${ws.id}, ${instance.id}, 'session', ${hash(token)}, ${new Date(now.getTime() + ttlMs)}, ${now})`
      out.push({ workspace: ws, instanceId: instance.id as string, credentialId: id, token })
    }
    return out
  } finally {
    await sql.close()
  }
}

/** Revokes the load credentials at once (their tokens stop working). */
export async function revokeLocalRunnerTokens(databaseUrl: string, tokens: readonly LoadRunnerToken[]): Promise<void> {
  if (tokens.length === 0) return
  const sql = new SQL(databaseUrl, { max: 1 })
  try {
    for (const t of tokens) await sql`update runner_credentials set revoked_at = now() where org_id = ${t.workspace.org.id} and id = ${t.credentialId}`
  } finally {
    await sql.close()
  }
}

/** The local internal listener (`PLATFORM_INTERNAL_PORT`, 4101 by default). */
export function localInternalUrl(env: Record<string, string | undefined>): string {
  return `http://127.0.0.1:${env.PLATFORM_INTERNAL_PORT || env.NEXGILE_DEV_PLATFORM_INTERNAL_PORT || '4101'}`
}

export interface LoadEvent {
  id: string
  type: LoadEventType
  at: string
  sessionId?: string
  threadId?: string
  title?: string
  data: Record<string, unknown>
}

/** The `index`th event of a runner's stream: its type from `EVENT_MIX`, in a fixed order of 10. */
export function eventTypeAt(index: number): LoadEventType {
  const order: LoadEventType[] = []
  const mix = Object.entries(EVENT_MIX) as Array<[LoadEventType, number]>
  for (let round = 0; order.length < 10; round++) for (const [type, n] of mix) if (round < n) order.push(type)
  return order[index % order.length]!
}

/** An event of `type` with valid `data` (`RUNNER_EVENT_TYPES`): counts and codes only, as the runner sends them. */
export function loadEvent(type: LoadEventType, at: Date, session: string): LoadEvent {
  const base = { id: crypto.randomUUID(), type, at: at.toISOString(), sessionId: session }
  switch (type) {
    case 'session.turn_finished':
      return { ...base, data: { model: 'fake-load', toolCalls: 4, durationMs: 5_000 } }
    case 'usage.ai_tokens':
      return { ...base, data: { model: 'fake-load', connectionKind: 'byok', inputTokens: 1_200, outputTokens: 300, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0 } }
    case 'thread.turn_finished':
      return { ...base, threadId: `load-${crypto.randomUUID()}`, title: 'Load test thread', data: { toolCalls: 4, durationMs: 5_000 } }
    case 'thread.finished':
      return { ...base, threadId: `load-${crypto.randomUUID()}`, title: 'Load test thread', data: { messages: 6, toolCalls: 4, durationMs: 30_000 } }
    case 'thread.needs_you':
      return { ...base, threadId: `load-${crypto.randomUUID()}`, title: 'Load test thread', data: { reason: 'question' } }
  }
}

export interface PostOutcome {
  status: number
  ms: number
  accepted: number
  rejected: Array<{ id: string; reason: string }>
  error?: string
}

/** Posts `events` as the runner of `token`; never throws (a failure is the outcome's status 0 and its error). */
export async function postEvents(base: string, token: string, events: readonly LoadEvent[], fetchImpl: typeof fetch = fetch): Promise<PostOutcome> {
  const t0 = performance.now()
  try {
    const res = await fetchImpl(`${base}/internal/v1/runner/events`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ events }),
      signal: AbortSignal.timeout(30_000),
    })
    const text = await res.text()
    const ms = performance.now() - t0
    let body: { accepted?: number; rejected?: Array<{ id: string; reason: string }> } = {}
    try {
      body = JSON.parse(text)
    } catch {
      /* not JSON */
    }
    return { status: res.status, ms, accepted: body.accepted ?? 0, rejected: body.rejected ?? [], ...(res.ok ? {} : { error: text.slice(0, 200) }) }
  } catch (error) {
    return { status: 0, ms: performance.now() - t0, accepted: 0, rejected: [], error: error instanceof Error ? error.message : String(error) }
  }
}
