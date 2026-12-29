/**
 * What the fake GitHub sent as webhooks, as `GET /app/hook/deliveries` lists it, and the bodies to send one again
 * (`POST /app/hook/deliveries/:id/attempts`): each attempt is an entry of its own, with the same `guid`. GitHub sends nothing again by itself.
 * It keeps the newest `KEPT`; GitHub keeps those of three days.
 */
export interface SentWebhook {
  /** The attempt. */
  id: number
  /** `X-GitHub-Delivery`: the same for each attempt. */
  guid: string
  event: string
  action: string | null
  installationId: number | null
  repositoryId: number | null
  deliveredAt: string
  redelivery: boolean
  /** The answer, or what GitHub writes when there was none. */
  status: string
  statusCode: number
  durationSeconds: number
  headers: Record<string, string>
  body: string
}

const KEPT = 1_000
type Answer = { status: number } | { error: string }

const idOf = (v: unknown): number | null => (typeof (v as { id?: unknown } | null | undefined)?.id === 'number' ? (v as { id: number }).id : null)

export class SentWebhooks {
  private readonly sent: SentWebhook[] = []
  private nextId = 9_000_001

  add(o: { headers: Record<string, string>; body: string; at: string; durationSeconds: number; answer: Answer }): SentWebhook {
    const payload = JSON.parse(o.body) as { action?: unknown; installation?: unknown; repository?: unknown } | null
    const guid = o.headers['x-github-delivery']!
    const status = 'error' in o.answer ? 'failed to connect to host' : o.answer.status >= 200 && o.answer.status < 400 ? 'OK' : `Invalid HTTP Response: ${o.answer.status}`
    const entry: SentWebhook = {
      id: this.nextId++, guid, event: o.headers['x-github-event']!, action: typeof payload?.action === 'string' ? payload.action : null,
      installationId: idOf(payload?.installation), repositoryId: idOf(payload?.repository), deliveredAt: o.at, redelivery: this.sent.some(d => d.guid === guid),
      status, statusCode: 'error' in o.answer ? 502 : o.answer.status, durationSeconds: o.durationSeconds, headers: o.headers, body: o.body,
    }
    this.sent.push(entry)
    if (this.sent.length > KEPT) this.sent.shift()
    return entry
  }

  get(id: number): SentWebhook | undefined {
    return this.sent.find(d => d.id === id)
  }

  /** Newest first. `cursor` is the last id of the page before. */
  page(o: { status: string | null; perPage: number; cursor: string | null }): { items: SentWebhook[]; next: string | null } {
    const wanted = this.sent.filter(d => (o.status === null || (d.statusCode < 400) === (o.status === 'success')) && (o.cursor === null || d.id < Number(o.cursor))).reverse()
    const items = wanted.slice(0, o.perPage)
    return { items, next: wanted.length > items.length ? String(items.at(-1)!.id) : null }
  }
}

/** An entry of the list, as GitHub answers it. */
export const deliveryJson = (d: SentWebhook) => ({
  id: d.id, guid: d.guid, delivered_at: d.deliveredAt, redelivery: d.redelivery, duration: d.durationSeconds, status: d.status, status_code: d.statusCode,
  event: d.event, action: d.action, installation_id: d.installationId, repository_id: d.repositoryId, throttled_at: null,
})
