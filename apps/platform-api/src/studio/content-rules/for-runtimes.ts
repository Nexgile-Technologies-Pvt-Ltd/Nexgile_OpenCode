/**
 * What a connected Runtime hears of the organisation's content rules (SAF-1): the number and the digest of the newest signed version, with each of
 * its questions, and the signed file when it asks for that. Whether it takes it, the Runtime decides: Studio sends nothing by itself.
 */
import type { StudioLinkAsk, StudioLinkNews } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import type { DecryptForOrg } from '../../notifications/email-data.ts'
import { RULES_FILE_LABEL, unseal } from './env.ts'
import { newestForRuntimes, sealedFile } from './store.ts'

export interface ContentRulesForRuntimes {
  /** Undefined: nothing that the Runtime does not know. Null: there is no version (any more). */
  news(tx: OrgTx, ask: StudioLinkAsk): Promise<StudioLinkNews['contentRules']>
  file(tx: OrgTx, digest: string): Promise<Uint8Array | null>
}

/** `isOn`: while the switch is off nobody hears of a new version, and every Runtime keeps the one that it has. */
export const contentRulesForRuntimes = ({ decryptForOrg, isOn }: { decryptForOrg: DecryptForOrg; isOn(orgId: string): boolean }): ContentRulesForRuntimes => ({
  async news(tx, { contentRules }) {
    // a program that is older than these rules says nothing of them
    if (!contentRules || !isOn(tx.orgId)) return undefined
    const newest = await newestForRuntimes(tx)
    return (newest?.digest ?? null) === contentRules.heard ? undefined : newest
  },
  async file(tx, digest) {
    const found = isOn(tx.orgId) ? await sealedFile(tx, { digest }) : null
    return found && unseal({ decryptForOrg }, tx, RULES_FILE_LABEL, found.id, found.file)
  },
})
