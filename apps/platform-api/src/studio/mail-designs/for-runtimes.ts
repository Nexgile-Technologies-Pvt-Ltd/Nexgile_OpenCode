/**
 * What a connected Runtime hears of the designs for emails (STP-3): which version of each is in use, with each of its questions, when that is not what it
 * knows; and the signed file of one when it asks for that. What it does with them, the areas decide.
 */
import { digestOfDesigns, type StudioLinkAsk, type StudioLinkNews } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { fileForRuntimes, signedForRuntimes } from './store.ts'

export interface MailDesignsForRuntimes {
  /** Undefined: nothing that the Runtime does not know. */
  news(tx: OrgTx, ask: StudioLinkAsk): Promise<StudioLinkNews['mailDesigns']>
  file(tx: OrgTx, digest: string): Promise<Uint8Array | null>
}

/** `isOn`: while the switch is off nobody hears of a new version, and every Runtime keeps the ones that it has. */
export const mailDesignsForRuntimes = ({ isOn }: { isOn(orgId: string): boolean }): MailDesignsForRuntimes => ({
  async news(tx, { mailDesigns }) {
    // a program that is older than these designs says nothing of them
    if (!mailDesigns || !isOn(tx.orgId)) return undefined
    const all = await signedForRuntimes(tx)
    return (await digestOfDesigns(all)) === mailDesigns.heard ? undefined : all
  },
  file: async (tx, digest) => (isOn(tx.orgId) ? fileForRuntimes(tx, digest) : null),
})
