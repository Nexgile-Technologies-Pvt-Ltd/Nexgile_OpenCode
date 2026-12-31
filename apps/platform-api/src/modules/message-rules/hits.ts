/**
 * What the rules found in a workspace (CTL-13): each find that its runner tells (`message_rule.hit`) becomes one line of the record, in the transaction that takes
 * the event, so a runner that sends it again changes nothing. The words around it are encrypted before they are written, and kept only while the organisation
 * wants them.
 */
import { MessageRuleHitData } from '@nexgile/platform-client/internal'
import { type EncryptForOrg, packEncrypted } from '../../notifications/email-data.ts'
import { registerRunnerEventSink } from '../runners/event-sinks.ts'
import { insertHits, readForAll } from './store.ts'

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
