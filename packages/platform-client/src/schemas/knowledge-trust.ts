/**
 * SRC-16: how much a source and its files count when two of them differ. Apart from `specs-knowledge.ts`, so that the sources
 * of requirements can name a level too. `specs.knowledge.sources.update` sets a source's, `specs.knowledge.trust.set` a file's.
 */
import { z } from 'zod'
import { Timestamp } from './common.ts'

/**
 * From the one that counts most:
 * - `approved`: published by the few people responsible for it. Only the organisation's Owners and Admins say so;
 * - `working`: working material, which many people can edit. What a new source and a file without a source have;
 * - `conversation`: messages, notes of a call: what somebody said.
 */
export const KNOWLEDGE_TRUST_LEVELS = ['approved', 'working', 'conversation'] as const
export type KnowledgeTrustLevel = (typeof KNOWLEDGE_TRUST_LEVELS)[number]
export const KnowledgeTrustLevel = z.enum(KNOWLEDGE_TRUST_LEVELS)

/** Whether `level` counts more than `other`. */
export const countsMore = (level: KnowledgeTrustLevel, other: KnowledgeTrustLevel): boolean => KNOWLEDGE_TRUST_LEVELS.indexOf(level) < KNOWLEDGE_TRUST_LEVELS.indexOf(other)

export const KnowledgeFileTrust = z.strictObject({
  level: KnowledgeTrustLevel,
  /** What it has without a word of a person: its source's level, `working` without a source. */
  sourceLevel: KnowledgeTrustLevel,
  /** What a person said of this file, who and when. Null: nobody did, so it has its source's level. */
  set: z
    .strictObject({
      level: KnowledgeTrustLevel,
      personName: z.string().max(200).nullable(),
      at: Timestamp,
      /** False: they approved an earlier text of the file, which has changed since. It has its source's level until somebody approves it again. */
      holds: z.boolean(),
    })
    .nullable(),
})
export type KnowledgeFileTrust = z.infer<typeof KnowledgeFileTrust>

/** Null takes back what a person said: the file has its source's level again. */
export const KnowledgeTrustBody = z.strictObject({ level: KnowledgeTrustLevel.nullable() })
export type KnowledgeTrustBody = z.infer<typeof KnowledgeTrustBody>
