/**
 * Whether a file of evidence (LNK-4, `specs-connections.ts`) is as it was made here. The guest of one project asks it too
 * (`guests.ts`), whose routes every page of the web app loads: it stands apart, so that they do not bring the schemas of
 * everything that a requirement can be connected with.
 */
import { z } from 'zod'
import { Timestamp } from './common.ts'

/** A file that was made here, as its bytes name it. */
export const EvidenceMade = z.strictObject({
  /** The number at the end of the file: `7F3A 91C2 …`. */
  number: z.string().max(64),
  madeAt: Timestamp,
  /** Null once the person's account is gone. */
  madeBy: z.string().max(200).nullable(),
  /** How many requirements it is about. */
  parts: z.number().int().min(0),
})
export type EvidenceMade = z.infer<typeof EvidenceMade>

export const EvidenceCheckQuery = z.strictObject({
  /** The SHA-256 of the file's bytes, in hex. The file itself is not sent. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
})
export const EvidenceCheck = z.strictObject({
  /** Null: no file with these bytes was made in this project, or something in it was changed since. */
  made: EvidenceMade.nullable(),
})
export type EvidenceCheck = z.infer<typeof EvidenceCheck>
