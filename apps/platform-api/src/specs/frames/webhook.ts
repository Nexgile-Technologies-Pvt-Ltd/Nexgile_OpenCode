/**
 * DSI-5 (#1099): the webhook by which Figma says itself that a file changed (`FILE_UPDATE`, sent once nobody has edited it
 * for half an hour), so that it is read within a minute in place of the next day.
 *
 * - **Made by Nexgile** at the first reading of a file, where the token has the right `webhooks:write` and the account may
 *   edit the file; tried again once a week where it may not. One for each file and organisation. Without it nothing is
 *   lost: the file is asked for once a day.
 * - **`POST /api/v1/webhooks/figma/:hookId`**: the id is a random one of ours, and each message carries the passcode that
 *   was given to Figma, which is stored encrypted and compared in constant time (401 for a wrong one, and for an id that
 *   is not there). **What a message says is not used, only that the file changed**: it is then asked for as at any other
 *   time, so a message that comes twice, late, or from somebody who found the address changes nothing.
 */
import type { Db } from '@nexgile/db'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { JobContext } from '../../jobs/registry.ts'
import type { ConnectionDeps } from '../../knowledge/connections/service.ts'
import { openConnection } from '../../knowledge/connections/service.ts'
import { problemOf, type ConnectionSession } from '../../knowledge/connections/session.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg } from '../../notifications/email-data.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import { FigmaError, makeWebhook, removeWebhook } from './figma.ts'
import { askSoon, uuidArray } from './store.ts'

/** What encrypts the passcode of a webhook; its id is the other half. */
const PASSCODE_LABEL = 'figma-webhook-passcode'
const TRY_AGAIN_MS = 7 * 24 * 3_600_000
const CALL_TIMEOUT_MS = 25_000
/** Messages of one webhook in a second; Figma sends one for a while of editing. */
export const FIGMA_WEBHOOKS_PER_SECOND = 10

export interface HookDeps {
  db: Db
  connections: ConnectionDeps
  publicUrl: string
}

export const hookUrl = (publicUrl: string, hookId: string): string => new URL(`/api/v1/webhooks/figma/${hookId}`, publicUrl).href

/** Figma calls public addresses over HTTPS only. */
function canBeCalled(publicUrl: string): boolean {
  const { protocol, hostname } = new URL(publicUrl)
  return protocol === 'https:' && hostname.includes('.') && !/^[\d.]+$/.test(hostname) && !/\.(?:local|localhost|internal|test)$/.test(hostname)
}

/** Makes the webhook of a file when there is none and Figma lets the account; what goes wrong is tried again later. */
export async function ensureWebhook(deps: HookDeps, session: ConnectionSession, of: { orgId: string; key: string; fileIds: readonly string[] }, ctx: Pick<JobContext, 'now' | 'log'>): Promise<void> {
  if (!session.config.makesWebhooks || !canBeCalled(deps.publicUrl)) return
  const { orgId, key, fileIds } = of
  const now = ctx.now()
  const fileId = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const [there] = await tx.named('specs.figma.hook_there')`select 1 from figma_files where org_id = ${orgId} and file_key = ${key} and hook_id is not null limit 1`
      if (there) return null
      const [row] = await tx.named('specs.figma.hook_try')<{ id: string }>`
        update figma_files set hook_tried_at = ${now} where org_id = ${orgId} and id = (
          select id from figma_files where org_id = ${orgId} and id = any(${uuidArray(fileIds)}::uuid[]) and (hook_tried_at is null or hook_tried_at < ${new Date(now.getTime() - TRY_AGAIN_MS)}) order by id limit 1)
        returning id`
      return row?.id ?? null
    },
    { name: 'specs.figma.hook_try' },
  )
  if (!fileId) return
  const hook = { id: randomUUID(), passcode: randomBytes(32).toString('base64url') }
  let externalId: string | null
  try {
    externalId = await makeWebhook(session, key, { url: hookUrl(deps.publicUrl, hook.id), passcode: hook.passcode })
  } catch (err) {
    ctx.log.info('Figma made no webhook', { event: 'specs.figma_webhook', org_id: orgId, file_id: fileId, result: 'failed', code: err instanceof FigmaError ? err.code : problemOf(err).code })
    return
  }
  ctx.log.info(externalId ? 'Figma made a webhook' : 'Figma lets the account make no webhook', { event: 'specs.figma_webhook', org_id: orgId, file_id: fileId, result: externalId ? 'made' : 'not_allowed' })
  if (!externalId) return
  const kept = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const secret = packEncrypted(await deps.connections.encryptForOrg(tx, { label: PASSCODE_LABEL, id: hook.id }, hook.passcode))
      return tx.named('specs.figma.hook_store')`
        update figma_files set hook_id = ${hook.id}, hook_secret = ${secret}, hook_external_id = ${externalId} where org_id = ${orgId} and id = ${fileId} and hook_id is null and connection_id is not null returning 1`
    },
    { name: 'specs.figma.hook_store' },
  )
  // the file was taken off the project meanwhile
  if (kept.length === 0) await removeWebhook(session, externalId).catch(() => undefined)
}

/** Takes a webhook out of Figma that is not needed any more; what Figma still sends for one that stays is refused. */
export async function takeWebhookAway(connections: ConnectionDeps, orgId: string, connectionId: string, externalId: string): Promise<void> {
  try {
    await removeWebhook(await openConnection(connections, orgId, connectionId, AbortSignal.timeout(CALL_TIMEOUT_MS)), externalId)
  } catch (err) {
    connections.logger.info('A webhook could not be taken out of Figma', { event: 'specs.figma_webhook', org_id: orgId, connection_id: connectionId, result: 'left', error: err instanceof Error ? err.name : 'unknown' })
  }
}

export interface MessageDeps {
  db: Db
  decryptForOrg: DecryptForOrg
  now(): number
  enabled(orgId: string): boolean
  /** `figma_webhooks_total{result}` */
  webhooks?: Counter
}

export interface FigmaMessage {
  hookId: string
  body: Uint8Array
  log: Logger
  /** Counts one more message of the webhook; true when it is over the limit. */
  overLimit(hookId: string): Promise<boolean>
}

/** `heard`: the file is asked for soon; `ignored`: there is nothing to read. */
export type MessageResult = 'heard' | 'ignored' | 'dropped' | 'refused' | 'not_json'

const digest = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest()

export async function receiveFigmaMessage(deps: MessageDeps, message: FigmaMessage): Promise<MessageResult> {
  const answer = (result: MessageResult, fields: Record<string, unknown> = {}): MessageResult => {
    deps.webhooks?.inc({ result })
    message.log[result === 'refused' || result === 'not_json' || result === 'dropped' ? 'warn' : 'debug']('Message of a webhook in Figma', { event: 'specs.figma_message', result, ...fields })
    return result
  }
  let body: { event_type?: unknown; passcode?: unknown; file_key?: unknown }
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(message.body))
    if (typeof body !== 'object' || body === null) return answer('not_json')
  } catch {
    return answer('not_json')
  }
  // Figma sends one while it makes the webhook, before we know its id there
  if (body.event_type === 'PING') return answer('ignored', { reason: 'ping' })
  const [hook] = await deps.db.system(
    'webhook.route',
    (tx) => tx.named('specs.figma.hook_find')<{ orgId: string; fileId: string; key: string; secret: Uint8Array }>`
      select m.org_id as "orgId", m.id as "fileId", m.file_key as key, m.hook_secret as secret from figma_files m join organizations o on o.id = m.org_id
      where m.hook_id = ${message.hookId} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null`,
    { name: 'specs.figma.hook_find' },
  )
  if (!hook) return answer('refused', { reason: 'unknown' })
  const { orgId, fileId } = hook
  const passcode = new TextDecoder().decode(await deps.db.withOrg(orgId, (tx) => deps.decryptForOrg(tx, { label: PASSCODE_LABEL, id: message.hookId }, unpackEncrypted(new Uint8Array(hook.secret))), { name: 'specs.figma.hook_secret' }))
  if (typeof body.passcode !== 'string' || !timingSafeEqual(digest(body.passcode), digest(passcode))) return answer('refused', { reason: 'passcode', org_id: orgId, file_id: fileId })
  if (await message.overLimit(message.hookId)) return answer('dropped', { org_id: orgId, file_id: fileId })
  if (body.event_type !== 'FILE_UPDATE' || body.file_key !== hook.key || !deps.enabled(orgId)) return answer('ignored', { org_id: orgId, file_id: fileId })
  const now = new Date(deps.now())
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      const files = await tx.named('specs.figma.hook_heard')<{ id: string }>`update figma_files set hook_heard_at = ${now} where org_id = ${orgId} and file_key = ${hook.key} returning id`
      await askSoon(tx, files.map((f) => f.id), now)
    },
    { name: 'specs.figma.hook_heard' },
  )
  return answer('heard', { org_id: orgId, file_id: fileId })
}
