/**
 * What the rules found (CTL-13). In a workspace: each find that its runner tells (`message_rule.hit`) becomes one line of the record, in the transaction that takes
 * the event, so a runner that sends it again changes nothing. The words around it are encrypted before they are written, and kept only while the organisation
 * wants them. And in what the platform sends to a model by itself (`writeDown`).
 */
import { createHash } from 'node:crypto'
import type { CheckedText } from '@nexgile/agent-runtime/content-checks/messages'
import type { MessageFoundKind, MessageOutcome, MessagePlace } from '@nexgile/platform-client'
import { MessageRuleHitData } from '@nexgile/platform-client/internal'
import type { AppDeps } from '../../http/deps.ts'
import { type EncryptForOrg, packEncrypted } from '../../notifications/email-data.ts'
import { registerRunnerEventSink } from '../runners/event-sinks.ts'
import { insertHits, readForAll } from './store.ts'
import { OUTCOMES } from './there.ts'

export const EXCERPT_LABEL = 'message-rule-excerpt'

export function registerMessageRuleHits({ encryptForOrg }: { encryptForOrg: EncryptForOrg }): () => void {
  return registerRunnerEventSink(['message_rule.hit'], async ({ id, at, userId, data }, { tx, workspaceId }) => {
    const { excerpt, of = id, ...hit } = MessageRuleHitData.parse(data)
    const keeps = excerpt !== undefined && excerpt !== '' && (await readForAll(tx)).excerpts
    await insertHits(tx, [{
      ...hit, id: of, at: new Date(at), userId: userId ?? null, workspaceId, excerpt: keeps ? packEncrypted(await encryptForOrg(tx, { label: EXCERPT_LABEL, id: of }, excerpt)) : null,
    }])
  })
}

/** An id for a find, made of what it is, as a runner makes one (`apps/cloud-runner/src/message-rules/gate.ts`). Whoever makes one of a value uses a digest with a secret. */
export function hitIdOf(...of: readonly string[]): string {
  const bytes = createHash('sha256').update(JSON.stringify(of)).digest().subarray(0, 16)
  // of an own kind (RFC 9562, version 8)
  bytes[6] = (bytes[6]! & 0x0f) | 0x80
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

/** A find, without the values: `id` names it, so that the same one stands there once. `outcome`: what came of it, where that is not what the rule says. */
export type FoundThere = Omit<CheckedText['found'][number], 'keys'> & { id: string; outcome?: MessageOutcome }

/** The lines of the record for what the platform found itself. */
export async function writeDown({ db, keys, now }: Pick<AppDeps, 'db' | 'keys' | 'now'>, orgId: string, found: readonly FoundThere[], { place, userId }: { place: MessagePlace; userId: string | null }): Promise<void> {
  const at = new Date(now())
  await db.withOrg(orgId, async (tx) => {
    const hits = await Promise.all(found.map(async ({ id, rule, name, kind, did, count, excerpt, outcome }) => ({
      id, at, ruleId: rule, ruleName: name, kind: kind as MessageFoundKind, count, outcome: outcome ?? OUTCOMES[did], place, userId, workspaceId: null,
      excerpt: excerpt ? packEncrypted(await keys.encryptForOrg(tx, { label: EXCERPT_LABEL, id }, excerpt)) : null,
    })))
    await insertHits(tx, hits)
  }, { name: 'message_rules.found' })
}
