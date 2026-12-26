/**
 * Personal data in what people and agents store (DSI-6): the kinds the finder looks for
 * (`@nexgile/shared/personal-data`), what an organisation's policy does with each, and what a finding says. A finding
 * holds the kind, how many there are and where, never the data itself.
 */
import { z } from 'zod'

/** The finder's kinds, in the order they are listed to people (a test keeps this list the finder's own). */
export const PERSONAL_DATA_KINDS = ['person_name', 'email', 'phone', 'address', 'birth_date', 'iban', 'card', 'national_id', 'ip_address'] as const
export const PersonalDataKindSchema = z.enum(PERSONAL_DATA_KINDS)
export type PersonalDataKind = z.infer<typeof PersonalDataKindSchema>

/**
 * What happens with a kind that is found:
 * - `ask`: a knowledge file waits, and nobody reads it, until a person decides; where no person is there (a
 *   synchronised source, a coding agent), it is refused;
 * - `mask`: the values are hidden before the file or text is stored, without a question;
 * - `refuse`: the file or text is not stored, whoever asks;
 * - `allow`: the kind is not looked for.
 */
export const PERSONAL_DATA_RULES = ['ask', 'mask', 'refuse', 'allow'] as const
export const PersonalDataRuleSchema = z.enum(PERSONAL_DATA_RULES)
export type PersonalDataRule = z.infer<typeof PersonalDataRuleSchema>

const rulesOf = <T extends z.ZodType>(value: T) =>
  z.strictObject({
    person_name: value,
    email: value,
    phone: value,
    address: value,
    birth_date: value,
    iban: value,
    card: value,
    national_id: value,
    ip_address: value,
  } satisfies Record<PersonalDataKind, T>)

export const PersonalDataPolicy = rulesOf(PersonalDataRuleSchema)
export type PersonalDataPolicy = z.infer<typeof PersonalDataPolicy>

/** The settings of an organisation: `checking` is false while the kill switch `specs.personal_data` is off. */
export const PersonalDataSettings = z.strictObject({ policy: PersonalDataPolicy, checking: z.boolean() })
export type PersonalDataSettings = z.infer<typeof PersonalDataSettings>
export const PersonalDataSettingsBody = z.strictObject({
  policy: PersonalDataPolicy,
  /**
   * The policy the change was made from. When somebody changed it since, nothing changes: 409 `conflict` with
   * `details: { reason: 'settings_changed', current }`. Left out, the new one always replaces it.
   */
  expected: PersonalDataPolicy.optional(),
})
export type PersonalDataSettingsBody = z.infer<typeof PersonalDataSettingsBody>

/** Places one finding names; `count` says how many there are in all. */
export const PERSONAL_DATA_PLACES_MAX = 20
const Label = z.string().max(100)

/** A table's column whose values are of one kind: "Column C: 2,998 of 3,000 look like email addresses". */
export const PersonalDataColumn = z.strictObject({
  table: z.number().int().min(0),
  /** The sheet's name, or the heading above the table. */
  sheet: Label.nullable(),
  /** 0 for the first. */
  column: z.number().int().min(0),
  heading: Label.nullable(),
  matching: z.number().int().min(0),
  filled: z.number().int().min(0),
})
export type PersonalDataColumn = z.infer<typeof PersonalDataColumn>

export const PersonalDataFinding = z.strictObject({
  kind: PersonalDataKindSchema,
  count: z.number().int().min(1),
  columns: z.array(PersonalDataColumn).max(PERSONAL_DATA_PLACES_MAX),
  /** The first lines with one outside those columns, from 1 (texts only). */
  lines: z.array(z.number().int().min(1)).max(PERSONAL_DATA_PLACES_MAX),
})
export type PersonalDataFinding = z.infer<typeof PersonalDataFinding>

/** A kind and how many of it: what a list, an error's `details.found` and the audit log say. */
export const PersonalDataCount = z.strictObject({ kind: PersonalDataKindSchema, count: z.number().int().min(1) })
export type PersonalDataCount = z.infer<typeof PersonalDataCount>

export const PERSONAL_DATA_REASON_MIN_CHARS = 5
export const PERSONAL_DATA_REASON_MAX_CHARS = 200
/** Why a person keeps personal data that was found. It goes into the audit log, so it may hold none itself (422). */
export const PersonalDataReason = z.string().trim().min(PERSONAL_DATA_REASON_MIN_CHARS).max(PERSONAL_DATA_REASON_MAX_CHARS)
