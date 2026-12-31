/**
 * What the service of a cloud finds beside our own check, in a text that is made up (GRD-7, docs/agents/cloud-checks.md#azure-ai-language). It goes from a
 * Runtime to its Console, and to Studio.
 *
 * The words of kinds are strings here, because a Runtime can be newer than Studio and know more of them.
 */
import { z } from 'zod'
import { CONTENT_RULES, type ContentShape } from './words.ts'

/** In which languages there is a made-up text. */
export const COMPARED_LANGUAGES = ['en', 'de'] as const
export type ComparedLanguage = (typeof COMPARED_LANGUAGES)[number]
/** So many services of one Runtime are asked at once. */
export const COMPARED_MOST = 20

const Word = z.string().max(60).regex(/^[a-z][a-z0-9_-]*$/)
const Share = z.number().min(0).max(1)

export const ComparedSchema = z.object({
  /** As the settings file calls the service, and what it is, such as `azure-ai-language`. */
  name: z.string().max(300),
  service: Word,
  /** Where it is, as the settings file says it. */
  region: z.string().max(100).nullable(),
  /** The Runtime signs in as itself, and no key is kept for it. */
  hasNoKey: z.boolean(),
  /** From which sureness on a find of the service counts. Null: it does not say how sure it is. */
  least: Share.nullable(),
  text: z.string().max(2_000),
  /** In the order in which the values stand in the text. */
  rows: z.array(z.object({
    /** `own`: a kind that we do not have. */
    kind: Word,
    /** As the service calls it. Null: it did not find it. */
    as: z.string().max(100).nullable(),
    words: z.string().max(200),
    /** How sure our own check is. What has a shape, such as an address in the network, is 1. Null: not found. */
    ours: Share.nullable(),
    /** The same of the service. `sure` is null where it does not say it, and `counts` is false below `least`. */
    theirs: z.object({ sure: Share.nullable(), counts: z.boolean() }).nullable(),
    /** What the area does with it, by the stricter of the two. */
    then: z.enum(CONTENT_RULES),
  })).max(200),
  tookMs: z.number().min(0),
})
export type Compared = z.infer<typeof ComparedSchema>

/** `why`: for whoever repairs it. Never a key, and never what the service wrote. */
export const ComparisonSchema = z.discriminatedUnion('isAnswered', [z.object({ isAnswered: z.literal(true), compared: ComparedSchema }), z.object({ isAnswered: z.literal(false), name: z.string().max(300), service: Word, why: z.string().max(2_000) })])
export type Comparison = z.infer<typeof ComparisonSchema>

/**
 * Which of our kinds the personal data can have that these services find, as their documents say it. What one of them really looks for is chosen where it is
 * set up. The other services find none.
 */
export const FOUND_BY_CLOUDS = {
  'azure-ai-language': ['card', 'iban', 'us_ssn', 'email', 'phone', 'secret', 'name', 'address', 'birth_date', 'tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'bank_code', 'ip_address', 'location', 'link', 'date', 'age', 'town', 'country', 'region', 'organisation'],
  'bedrock-guardrail': ['card', 'iban', 'us_ssn', 'email', 'phone', 'secret', 'name', 'address', 'user_name', 'tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'bank_code', 'ip_address', 'mac_address', 'link', 'age'],
  'model-armor': ['card', 'iban', 'us_ssn', 'email', 'phone', 'secret', 'name', 'address', 'birth_date', 'user_name', 'tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'bank_code', 'ip_address', 'mac_address', 'location', 'link', 'date', 'time', 'age', 'device_number', 'town', 'country', 'region', 'organisation', 'job'],
} as const satisfies Readonly<Record<string, readonly ContentShape[]>>
export type CloudWithFinds = keyof typeof FOUND_BY_CLOUDS
export const findsPersonalData = (service: string): service is CloudWithFinds => Object.hasOwn(FOUND_BY_CLOUDS, service)
