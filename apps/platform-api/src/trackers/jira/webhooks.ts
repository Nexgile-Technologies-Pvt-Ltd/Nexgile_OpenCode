/**
 * JSY-2.1 (#1090): the webhook of a project in Jira Cloud, made, looked at and taken away through `/rest/webhooks/1.0`
 * (developer.atlassian.com/cloud/jira/platform/webhooks, "Registering a webhook via the Jira REST API"). Only an account
 * that administers Jira may; any other is refused (`not_allowed`). Jira signs each message with the secret.
 *
 * - The webhooks of `/rest/api/3/webhook`, which end after 30 days, are for Connect and OAuth apps only. Nexgile has none
 *   (ADR 0023), so nothing has to be extended; that the webhook is there is looked at every day.
 * - For Data Center no documented call sets the secret, so an administrator makes the webhook by hand there.
 */
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { TrackerError } from '../errors.ts'
import { madeOrThere, NotAllowed, type TrackerWebhooks } from '../webhooks.ts'
import { isObject } from './fields.ts'

/** The changes that Jira tells. */
export const JIRA_EVENTS = ['jira:issue_created', 'jira:issue_updated', 'jira:issue_deleted', 'comment_created', 'comment_updated', 'comment_deleted'] as const
const API = '/rest/webhooks/1.0/webhook'

async function ask(session: ConnectionSession, path: string, init: { method: 'GET' | 'POST' | 'DELETE'; body?: object }): Promise<{ status: number; answer: unknown }> {
  try {
    const res = await session.request(`${API}${path}`, { method: init.method, ...(init.body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.body) } : {}) })
    if (res.status === 403) throw new NotAllowed()
    let answer: unknown = null
    try {
      answer = res.json()
    } catch {
      // taking one away answers nothing
    }
    return { status: res.status, answer }
  } catch (err) {
    // a token whose scopes do not hold it
    if (err instanceof ConnectionProblem && err.code === 'rights_missing') throw new NotAllowed()
    throw err
  }
}

/** A webhook has its number in its own address only. */
const idOf = (hook: unknown): string | null => (isObject(hook) && typeof hook.self === 'string' ? (/\/(\d{1,18})\/?$/.exec(hook.self)?.[1] ?? null) : null)

async function find(session: ConnectionSession, url: string): Promise<string | null> {
  const { answer } = await ask(session, '', { method: 'GET' })
  return Array.isArray(answer) ? idOf(answer.find((hook) => isObject(hook) && hook.url === url)) : null
}

async function make(session: ConnectionSession, hook: Parameters<TrackerWebhooks['make']>[1]): Promise<string> {
  const { status, answer } = await ask(session, '', {
    method: 'POST',
    body: {
      name: 'Nexgile',
      description: 'Tells Nexgile when a ticket changes. Made and looked after by Nexgile.',
      url: hook.url,
      events: JIRA_EVENTS,
      filters: { 'issue-related-events-section': `project = ${hook.project}` },
      excludeBody: false,
      secret: hook.secret,
    },
  })
  if (status === 404) throw new NotAllowed()
  const id = idOf(answer)
  if (status !== 201 || !id) throw new TrackerError('not_understood')
  return id
}

export const jiraWebhooks: TrackerWebhooks = {
  make: (session, hook) => madeOrThere(() => make(session, hook), () => find(session, hook.url)),

  async look(session, id, url) {
    const { status, answer } = await ask(session, `/${encodeURIComponent(id)}`, { method: 'GET' })
    if (status === 404) return 'gone'
    if (status !== 200 || !isObject(answer)) throw new TrackerError('not_understood')
    // another webhook can have the number after Jira was set up again
    if (answer.url !== url) return 'gone'
    return answer.enabled === false ? 'off' : 'there'
  },

  async remove(session, id) {
    const { status } = await ask(session, `/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (status !== 204 && status !== 200 && status !== 404) throw new TrackerError('not_understood')
  },
}
