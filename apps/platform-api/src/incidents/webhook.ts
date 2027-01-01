/**
 * Brings a message of an incident to the address of a webhook (AUT-6), in the form that the other side takes:
 *
 * - Slack, an incoming webhook: JSON with `text`, where a link is `<address|words>` and `&`, `<` and `>` are written as entities. It answers 200 `ok`; an
 *   address that was taken back answers 403, 404 or 410 (https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/).
 * - Microsoft Teams, a workflow with a webhook: a message with one Adaptive Card, at most 28 KB
 *   (https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook).
 * - Every other one: JSON with `text`, as many programs take it, and the facts beside it.
 *
 * The address is a secret: it stands in no log, no error and no answer. Only HTTPS to the open internet, and no redirect (`safeFetch`).
 */
import type { IncidentMessageKind, IncidentProblem } from '@nexgile/platform-client'
import { safeFetch, SafeFetchError, type SafeFetchOptions } from '../http/safe-fetch.ts'
import { retryAfterSecondsOf } from '../modules/git/host-pace.ts'
import type { Told } from './store.ts'

export type WebhookKind = 'slack' | 'teams' | 'other'
const SLACK = /^hooks\.slack(?:-gov)?\.com$/
/** Where Power Automate, which runs the workflows of Teams, takes them. */
const TEAMS = /(?:^|\.)(?:logic\.azure\.com|api\.powerplatform\.com|webhook\.office\.com)$/
export const webhookKind = (host: string): WebhookKind => (SLACK.test(host) ? 'slack' : TEAMS.test(host) ? 'teams' : 'other')

/** The address as it may be kept, or null: HTTPS, with a host that has a name, and without a user. */
export function webhookAddress(address: string): URL | null {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  return url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.') ? url : null
}

export interface Facts {
  kind: IncidentMessageKind | 'test'
  number: number | null
  title: string
  state: string
  page: string
}

const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
/** In a card a text is Markdown: what an alarm wrote is only words there. */
const plain = (text: string): string => text.replace(/[\\`*_[\]()#~>|]/g, (sign) => `\\${sign}`)

export function payloadOf(kind: WebhookKind, told: Told, facts: Facts): Record<string, unknown> {
  if (kind === 'slack') return { text: [escaped(told.text), told.links.map(({ label, url }) => `<${url.replace(/[<>|]/g, encodeURIComponent)}|${escaped(label)}>`).join(' · ')].filter(Boolean).join('\n') }
  if (kind === 'teams') {
    const [first, ...rest] = told.text.split('\n')
    return {
      type: 'message',
      attachments: [{
        contentType: 'application/vnd.microsoft.card.adaptive',
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4', msteams: { width: 'Full' },
          body: [{ type: 'TextBlock', text: plain(first!), wrap: true }, ...rest.map((text) => ({ type: 'TextBlock', text: plain(text), wrap: true, spacing: 'Small' }))],
          ...(told.links.length > 0 ? { actions: told.links.map(({ label, url }) => ({ type: 'Action.OpenUrl', title: label, url })) } : {}),
        },
      }],
    }
  }
  return { text: [told.text, ...told.links.map(({ label, url }) => `${label}: ${url}`)].join('\n'), kind: facts.kind, incident: { number: facts.number, title: facts.title, state: facts.state, url: facts.page }, links: told.links }
}

export type Sent = { ok: true } | { ok: false; problem: IncidentProblem; /** When it may be tried again; null: that is of no use. */ againInMs: number | null }

const TIMEOUT_MS = 15_000
export async function post(rules: Omit<SafeFetchOptions, 'headers' | 'method' | 'body' | 'out'>, address: URL, payload: Record<string, unknown>, now: number): Promise<Sent> {
  let status: number
  let headers: Headers
  try {
    ;({ status, headers } = await safeFetch(address, {
      out: 'chat',
      timeoutMs: TIMEOUT_MS, maxBytes: 64 * 1024, ...rules, method: 'POST', headers: { 'content-type': 'application/json', accept: '*/*', 'user-agent': 'nexgile-platform' }, body: JSON.stringify(payload),
    }))
  } catch (error) {
    if (!(error instanceof SafeFetchError)) throw error
    if (error.reason === 'timeout' || error.reason === 'network' || error.reason === 'dns_failed') return { ok: false, problem: 'address_away', againInMs: 0 }
    // more words than we read, after it took the message
    if (error.reason === 'too_large') return { ok: true }
    return { ok: false, problem: 'address_refused', againInMs: null }
  }
  if (status >= 200 && status < 300) return { ok: true }
  if (status === 429 || status === 503) return { ok: false, problem: 'address_away', againInMs: Math.min(3_600_000, (retryAfterSecondsOf(headers.get('retry-after'), now) ?? 0) * 1_000) }
  if (status >= 500 || status === 408) return { ok: false, problem: 'address_away', againInMs: 0 }
  return { ok: false, problem: status === 401 || status === 403 || status === 404 || status === 410 ? 'address_gone' : 'address_refused', againInMs: null }
}
