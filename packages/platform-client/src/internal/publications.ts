/**
 * How platform-api gets the page of a creation that a person publishes (SHW-3, docs/cloud/published-creations.md) from the workspace's runner:
 *
 * - `publications:make`: the runner draws the page of the creation's newest version, looks for keys and personal data in it, and keeps the files for
 *   `PUBLICATION_MADE_KEPT_MS`. Asked for the page with a certain hash it gives the one that is kept, so what a person looked at is what goes out;
 * - `publications:piece`: a piece of a file that was made.
 *
 * The platform asks, and the platform writes: a runner, or an agent in it, can publish nothing by itself.
 */
import { z } from 'zod'
import { CreationId, PUBLICATION_LIMITS, PUBLICATION_NEEDS, PublicationKeyFinding, PublicationPersonalFinding } from '../schemas/publications.ts'

export const PUBLICATION_PIECE_BYTES = 2 * 1024 * 1024
export const PUBLICATION_MADE_KEPT_MS = 15 * 60_000

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)

export const PublicationsMakeArgs = z.strictObject({ creationId: CreationId, /** The page that is wanted, if it is still there. */ sha256: Sha256.optional() })
export type PublicationsMakeArgs = z.infer<typeof PublicationsMakeArgs>

/** Why there is no page: `not_built`: the app was never built. `too_large`: more than `PUBLICATION_LIMITS.pageBytes`. `not_allowed`: the organisation's rules keep web pages from being exported. */
export const PUBLICATION_MAKE_PROBLEMS = ['not_found', 'not_built', 'unreadable', 'too_large', 'disk_full', 'not_allowed'] as const
export type PublicationMakeProblem = (typeof PUBLICATION_MAKE_PROBLEMS)[number]

export const PublicationMade = z.object({
  state: z.literal('made'),
  makeId: z.uuid(),
  creationId: CreationId,
  name: z.string().min(1).max(200),
  type: z.string().min(1).max(40),
  version: z.number().int().min(1),
  pageBytes: z.number().int().min(1).max(PUBLICATION_LIMITS.pageBytes),
  /** `PublicationsRows` as JSON; 0: the creation keeps nothing. */
  rowsBytes: z.number().int().min(0).max(PUBLICATION_LIMITS.rowsBytes * 2),
  /** Of the page and of the rows. */
  sha256: Sha256,
  keys: z.array(PublicationKeyFinding).max(50),
  personal: z.array(PublicationPersonalFinding).max(50),
  declares: z.array(z.string().max(32)).max(16),
  needs: z.array(z.enum(PUBLICATION_NEEDS)),
})
export type PublicationMade = z.infer<typeof PublicationMade>
export const PublicationsMakeResult = z.discriminatedUnion('state', [PublicationMade, z.object({ state: z.literal('none'), problem: z.enum(PUBLICATION_MAKE_PROBLEMS) })])
export type PublicationsMakeResult = z.infer<typeof PublicationsMakeResult>

export const PublicationsPieceArgs = z.strictObject({ makeId: z.uuid(), file: z.enum(['page', 'rows']), offset: z.number().int().min(0).max(PUBLICATION_LIMITS.pageBytes) })
export type PublicationsPieceArgs = z.infer<typeof PublicationsPieceArgs>
/** Null: it is not kept any more. */
export const PublicationsPieceResult = z.object({ base64: z.string().max(Math.ceil(PUBLICATION_PIECE_BYTES / 3) * 4).nullable() })
export type PublicationsPieceResult = z.infer<typeof PublicationsPieceResult>

/** What the creation keeps when it is published. */
export const PublicationsRows = z.array(z.object({
  name: z.string().min(1).max(64),
  rows: z.array(z.object({ id: z.string().min(1).max(64), data: z.json(), updatedAt: z.string().max(40), by: z.enum(['agent', 'user']) })),
})).max(PUBLICATION_LIMITS.collections)
export type PublicationsRows = z.infer<typeof PublicationsRows>
