/**
 * The designs of an organisation for the emails that people outside get, over the link (STP-3, docs/agents/mail-designs.md). Studio says which version of each is
 * in use, and the Runtime asks for the signed file of what it does not have (`GET /mail-designs/:digest`). It takes only one with the signature of a key that it
 * trusts, and which one an area uses, an administrator there decides.
 */
import { z } from 'zod'
import { bytesOf, sha256 } from '../release/bytes.ts'
import { ID_PATTERN } from '../schema/text.ts'
import { known } from './known.ts'

/** Designs of one organisation. */
export const MAIL_DESIGNS_MOST = 100
const Digest = z.string().regex(/^[0-9a-f]{64}$/)

export const StudioLinkMailDesign = z.object({
  /** By which a package names it: `design: suppliers`. */
  id: z.string().max(100).regex(ID_PATTERN),
  title: z.string().min(1).max(200),
  number: z.int().min(1).max(1_000_000_000),
  /** Of what was signed. */
  digest: Digest,
})
export type StudioLinkMailDesign = z.infer<typeof StudioLinkMailDesign>
export const StudioLinkMailDesigns = known(StudioLinkMailDesign, MAIL_DESIGNS_MOST)

/** `heard`: `digestOfDesigns` of the list that the Runtime has. Null: none yet. */
export const StudioLinkMailDesignsHeard = z.object({ heard: Digest.nullable() })

/** Of a whole list, whatever its order. */
export const digestOfDesigns = (list: ReadonlyArray<StudioLinkMailDesign>): Promise<string> =>
  sha256(bytesOf(JSON.stringify(list.map(({ id, title, number, digest }) => [id, title, number, digest]).toSorted(([one], [other]) => (one! < other! ? -1 : 1)))))
