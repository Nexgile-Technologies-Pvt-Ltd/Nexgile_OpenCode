/**
 * What a Runtime tells for the rules of a ready set that no text and no person can answer (GRD-1, docs/agents/rules-for-laws.md): how a setting, the
 * people and the keys of an area stand now, and what its record held on each day. Numbers, days and times. Only one thing here is about a person: who
 * changed a setting last, and that comes with the setting `tellsWhoChanged` of the area alone, which an administrator switches on with a reason.
 *
 * Only a Runtime tells it that holds a version of the content rules with such a set, and `studio.keepsBack: [proofs]` keeps all of it back.
 */
import { z } from 'zod'
import { REQUEST_ANSWERS, TOLD_REQUESTS_OF_A_DAY } from '../content-rules/sets/requests.ts'

const Count = z.int().min(0).max(1_000_000_000)
const Time = z.iso.datetime({ offset: true })
const AreaId = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/)
/** `record_days`. A newer Runtime can tell of one that this side does not know, and nothing asks for it then. */
const FactWord = z.string().regex(/^[a-z][a-z_]{0,39}$/)
/** `texts`, as in `PROOFS`. */
const ProofWord = z.string().regex(/^[a-z][a-z_]{0,39}$/)
const Amount = z.number().min(0).max(1_000_000_000)

/**
 * Where a setting was changed: on a page of the Console, in the settings file, by a role that somebody got or lost, or by an access key that was made or
 * ended. A word that this side does not know counts as `other`.
 */
export const FACT_CHANGES = ['page', 'file', 'roles', 'keys', 'other'] as const
export type FactChange = (typeof FACT_CHANGES)[number]

/**
 * A number beside those that a rule asks for: which version of the organisation's rules holds in the area. With it a day proves the rules for texts too,
 * because whoever has the version knows what it says.
 */
export const RULES_VERSION = 'rules_version'

export const StudioLinkFact = z.object({
  fact: FactWord,
  /** Null: without end, such as a record that stays for ever. */
  value: Amount.nullable(),
  /** The last change of what the number is about. Null: there was none since the record of the area began, or time alone changes it, such as the age of a key. */
  changed: z.object({
    at: Time,
    how: z.enum(FACT_CHANGES).catch('other'),
    /** Of the event in the record of the area, where the Console shows it with the name and the reason. */
    event: z.int().min(1),
    /** The name of the person. Null: the area does not let Studio know it, or it was no person. */
    by: z.string().min(1).max(200).nullable(),
  }).nullable(),
})
export type StudioLinkFact = z.infer<typeof StudioLinkFact>
/** Of one area. */
export const StudioLinkFacts = z.array(StudioLinkFact).max(100)

/** What a person has asked about their own data, without who it was: a number, a kind, its laws and its days (docs/agents/requests-of-people.md). */
export const StudioLinkRequest = z.object({
  number: z.int().min(1).max(1_000_000_000),
  /** `delete`, as in `REQUEST_KINDS`. A newer Runtime can tell of one that this side does not know. */
  what: FactWord,
  /** The ready sets of rules by which it is answered. */
  laws: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)).max(20),
  came: z.iso.date(),
  due: z.iso.date(),
  /** When the person got an answer. Null: not yet. */
  answered: z.iso.date().nullable(),
  answer: z.enum(REQUEST_ANSWERS).nullable(),
  /** When nothing of it was open any more. */
  done: z.iso.date().nullable(),
})
export type StudioLinkRequest = z.infer<typeof StudioLinkRequest>

export const StudioLinkProofDay = z.object({
  /** In the time zone of the area. */
  day: z.iso.date(),
  area: AreaId,
  /** How many events of each kind of proof the record holds of this day, and how many of them were an exception. Null in it: none can be one. Null: not counted yet. */
  counts: z.record(ProofWord, z.tuple([Count, Count.nullable()])).nullable(),
  /** The least and the most that each number was on this day. Null in it: without end. Null: no program looked on this day, so nobody can say how it stood. */
  facts: z.record(FactWord, z.tuple([Amount.nullable(), Amount.nullable()])).nullable(),
  /** The requests that somebody noted, answered or ended on this day, as they stood then. `left`: so many more there were. Left out or null: there was none. */
  requests: z.object({ list: z.array(StudioLinkRequest).max(TOLD_REQUESTS_OF_A_DAY), left: Count }).nullable().optional(),
  /** Counted after the day was over. */
  whole: z.boolean(),
})
export type StudioLinkProofDay = z.infer<typeof StudioLinkProofDay>
/** So many days of areas go in one request, and a Runtime that has more sends several. */
export const STUDIO_LINK_PROOF_DAYS = 500
/** They replace what was sent for the day before, so that a request that comes twice changes nothing. */
export const StudioLinkProofDays = z.object({ days: z.array(StudioLinkProofDay).min(1).max(STUDIO_LINK_PROOF_DAYS) })
export type StudioLinkProofDays = z.infer<typeof StudioLinkProofDays>
