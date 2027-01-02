/**
 * JSY-4 (#1093): the service hooks of a project in Azure DevOps, which tell Nexgile that a work item changed. Azure DevOps
 * has a subscription for each kind of event, so the "webhook" of a project is five of them, kept by their ids together.
 *
 * - **Little of a work item is sent**: a message has its id and no text, and the work item is then read with our own token. Only
 *   the message of a change has details, because they say that a tag was put on (CWK-6); who did it is then asked of the work
 *   item's history (sync/labeled.ts), and nothing else of the message is used or kept.
 * - Azure DevOps signs no message. It sends the secret in a header, which whoever may see the subscriptions of the project
 *   there can read. All that it opens is that Nexgile reads a work item of this project again.
 * - It turns a subscription off by itself after many failures; that one is made again, one that a person turned off is not.
 *
 * Sources (read on 23 December 2026): https://learn.microsoft.com/en-us/rest/api/azure/devops/hooks/subscriptions,
 * https://learn.microsoft.com/en-us/azure/devops/service-hooks/events, …/services/webhooks.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { TrackerError } from '../errors.ts'
import { isObject, numberIdOf } from '../jira/fields.ts'
import { NotAllowed, type TrackerWebhooks } from '../webhooks.ts'
import { answerOf } from './client.ts'

export const AZURE_EVENTS = ['workitem.created', 'workitem.updated', 'workitem.deleted', 'workitem.restored', 'workitem.commented'] as const
export const SECRET_HEADER = 'X-Nexgile-Secret'
const API = '/_apis/hooks/subscriptions'
const VERSION = 'api-version=7.1'
const GUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

async function ask(session: ConnectionSession, path: string, init: { method: 'GET' | 'POST' | 'DELETE'; body?: object }, query = ''): Promise<SafeResponse> {
  try {
    const res = await session.request(`${API}${path}?${VERSION}${query}`, { method: init.method, ...(init.body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.body) } : {}) })
    if (res.status === 403) throw new NotAllowed()
    return res
  } catch (err) {
    // a token whose scopes do not hold it
    if (err instanceof ConnectionProblem && (err.code === 'rights_missing' || (err.code === 'credential_refused' && init.method === 'POST'))) throw new NotAllowed()
    throw err
  }
}

async function remove(session: ConnectionSession, ids: string): Promise<void> {
  for (const id of ids.split(',')) {
    const { status } = await ask(session, `/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (status !== 200 && status !== 204 && status !== 404) throw new TrackerError('not_understood')
  }
}

/** The ids of all subscriptions that tell this address something. */
async function idsAt(session: ConnectionSession, url: string): Promise<string[]> {
  const res = await ask(session, '', { method: 'GET' }, '&publisherId=tfs&consumerId=webHooks&consumerActionId=httpRequest')
  const { value } = res.status === 200 ? answerOf(res) : {}
  if (!Array.isArray(value)) throw new TrackerError('not_understood')
  return value.flatMap((one) => (isObject(one) && isObject(one.consumerInputs) && one.consumerInputs.url === url && typeof one.id === 'string' && GUID.test(one.id) ? [one.id.toLowerCase()] : []))
}

export const azureWebhooks: TrackerWebhooks = {
  async make(session, hook) {
    const made: string[] = []
    try {
      for (const eventType of AZURE_EVENTS) {
        const res = await ask(session, '', {
          method: 'POST',
          body: {
            publisherId: 'tfs',
            eventType,
            resourceVersion: '1.0',
            consumerId: 'webHooks',
            consumerActionId: 'httpRequest',
            publisherInputs: { projectId: hook.project },
            consumerInputs: { url: hook.url, httpHeaders: `${SECRET_HEADER}:${hook.secret}`, resourceDetailsToSend: eventType === 'workitem.updated' ? 'all' : 'minimal', messagesToSend: 'none', detailedMessagesToSend: 'none' },
          },
        })
        const { id } = res.status === 200 ? answerOf(res) : {}
        if (typeof id !== 'string' || !GUID.test(id)) throw new TrackerError('not_understood')
        made.push(id.toLowerCase())
      }
      return made.join(',')
    } catch (err) {
      // one whose answer got lost is there too, and only its address tells which one it is
      const there = err instanceof NotAllowed ? made : await idsAt(session, hook.url).catch(() => made)
      if (there.length > 0) await remove(session, there.join(',')).catch(() => undefined)
      throw err
    }
  },

  async look(session, ids, url) {
    let off = false
    for (const id of ids.split(',')) {
      const res = await ask(session, `/${encodeURIComponent(id)}`, { method: 'GET' })
      if (res.status !== 404 && res.status !== 200) throw new TrackerError('not_understood')
      const found = res.status === 200 ? answerOf(res) : null
      const there = isObject(found?.consumerInputs) && found.consumerInputs.url === url
      if (there && found?.status === 'disabledByUser') off = true
      else if (!there || (found?.status !== 'enabled' && found?.status !== 'onProbation')) {
        // the ones that are left are made again with the others
        await remove(session, ids)
        return 'gone'
      }
    }
    return off ? 'off' : 'there'
  },

  remove,
}

const digest = (text: string) => createHash('sha256').update(text).digest()
/** Whether a message has the secret, in a time that says nothing about it. */
export const holdsSecret = (header: string | null, secret: string): 'valid' | 'missing' | 'invalid' => (header === null || header === '' ? 'missing' : timingSafeEqual(digest(header.trim()), digest(secret)) ? 'valid' : 'invalid')

/** The work item that a message is about. An update has its own id, and names the work item besides. */
export function workItemOf(body: unknown): string | null {
  if (!isObject(body) || !(AZURE_EVENTS as readonly unknown[]).includes(body.eventType) || !isObject(body.resource)) return null
  const { resource } = body
  if (body.eventType === 'workitem.updated') return numberIdOf(resource.workItemId) ?? (isObject(resource.revision) ? numberIdOf(resource.revision.id) : null) ?? linked(resource.url)
  return numberIdOf(resource.id) ?? linked(resource.url)
}
const linked = (url: unknown): string | null => (typeof url === 'string' ? (/\/workItems\/(\d{1,15})(?:\/|$)/i.exec(url)?.[1] ?? null) : null)
