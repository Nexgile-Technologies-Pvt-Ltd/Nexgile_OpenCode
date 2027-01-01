/**
 * The webhook of a team in Linear (https://linear.app/developers/webhooks, read on 31 December 2026).
 *
 * - **An administrator's own key** makes it, looks at it and takes it away. An app that signs in by itself may not: the scope
 *   `admin` is for people only. Then an administrator makes it by hand in Linear, which thinks of the secret itself, and a person
 *   brings that secret here (sync/hooks.ts).
 * - **A message** has the HMAC of its raw body in `Linear-Signature` and the time in the body. Linear wants a 200 within five
 *   seconds, sends again after a minute, an hour and six hours, and may turn off a webhook that never answers so.
 */
import { randomUUID } from 'node:crypto'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { TrackerError } from '../errors.ts'
import { askGraphql } from '../graphql.ts'
import { idOf, isObject, lineOf, numberIdOf } from '../jira/fields.ts'
import { madeOrThere, NotAllowed, type TrackerWebhooks } from '../webhooks.ts'
import { doneOf, isMissing, mayNot } from './refused.ts'

export const LINEAR_SIGNATURE = 'Linear-Signature'
/** What a webhook tells of. */
export const LINEAR_EVENTS = ['Issue', 'Comment'] as const
/** "Verify that the timestamp is within a minute": a message that somebody wrote down and sends again is none. */
const OLD_AFTER_MS = 60_000

const MAKE = 'mutation Hook($input: WebhookCreateInput!) { webhookCreate(input: $input) { success webhook { id } } }'
const LOOK = 'query Hook($id: String!) { webhook(id: $id) { id url enabled } }'
const REMOVE = 'mutation Unhook($id: String!) { webhookDelete(id: $id) { success } }'

async function make(session: ConnectionSession, id: string, hook: Parameters<TrackerWebhooks['make']>[1]): Promise<string> {
  const answer = await askGraphql(session, MAKE, { input: { id, url: hook.url, secret: hook.secret, teamId: hook.project, resourceTypes: LINEAR_EVENTS, label: 'Nexgile', enabled: true } })
  const made = doneOf(answer, 'webhookCreate')
  if (!made) throw answer.errors.some(mayNot) ? new NotAllowed() : new TrackerError('not_understood')
  const its = isObject(made.webhook) ? idOf(made.webhook.id) : null
  if (!its) throw new TrackerError('not_understood')
  return its
}

export const linearWebhooks: TrackerWebhooks = {
  makesSecret: true,
  notByApps: true,

  make(session: ConnectionSession, hook) {
    // it has the id that we give it, so one whose answer got lost is found by that
    const id = randomUUID()
    return madeOrThere(() => make(session, id, hook), async () => ((await linearWebhooks.look(session, id, hook.url)) === 'there' ? id : null))
  },

  async look(session, id, url) {
    const { data, errors } = await askGraphql(session, LOOK, { id })
    if (!isObject(data.webhook)) {
      if (errors.some(mayNot)) throw new NotAllowed()
      if (errors.some((e) => isMissing(e, 'webhook'))) return 'gone'
      throw new TrackerError('not_understood')
    }
    if (data.webhook.url !== url) return 'gone'
    return data.webhook.enabled === false ? 'off' : 'there'
  },

  async remove(session, id) {
    const answer = await askGraphql(session, REMOVE, { id })
    if (!doneOf(answer, 'webhookDelete') && !answer.errors.some((e) => isMissing(e, 'webhook'))) throw new TrackerError('not_understood')
  },
}

/** The moment at which Linear sent the message, which its signature holds too. */
export const isOld = (body: unknown, now: number): boolean => !isObject(body) || typeof body.webhookTimestamp !== 'number' || Math.abs(now - body.webhookTimestamp) > OLD_AFTER_MS

const KEY = /^(.+)-(\d{1,9})$/
const numberIn = (key: unknown, team: string): string | null => {
  const [, of, number] = typeof key === 'string' ? (KEY.exec(key) ?? []) : []
  return of !== undefined && number !== undefined && of.toLowerCase() === team.toLowerCase() ? number : null
}

/** The number of the issue in this team that a message is about: also of one that has just gone to another team. A webhook for all teams tells of others too. */
export function linearIssueOf(body: unknown, project: { externalId: string; key: string }): string | null {
  if (!isObject(body) || !isObject(body.data)) return null
  const { type, data, updatedFrom } = body
  if (type === 'Comment') return isObject(data.issue) && lineOf(data.issue.teamId) === project.externalId ? numberIn(data.issue.identifier, String(isObject(data.issue.team) ? data.issue.team.key : project.key)) : null
  if (type !== 'Issue') return null
  if (data.teamId === project.externalId) return numberIdOf(data.number)
  if (!isObject(updatedFrom) || updatedFrom.teamId !== project.externalId) return null
  const former = Array.isArray(data.previousIdentifiers) ? data.previousIdentifiers : []
  return former.map((key: unknown) => numberIn(key, project.key)).findLast((n) => n !== null) ?? null
}
