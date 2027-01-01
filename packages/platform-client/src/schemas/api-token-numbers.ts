/** The numbers of the company map that a token may ask (USE-9 #2473): chosen when it is made (api-tokens.ts), and looked at and chosen anew later (company-map-numbers.ts). */
import { z } from 'zod'

export const API_TOKEN_NUMBER_LIMITS = {
  /** Numbers of one token. */
  ofToken: 50,
  /** Fields by which a token may split one number. */
  splitsOfToken: 20,
  /** By how many things one value is split at once. */
  by: 3,
  /** Fields that one number offers. */
  splits: 300,
  /** Numbers on a page of the list. */
  page: 100,
  /** Lines of a value. A source can give fewer. */
  lines: 10_000,
  titleChars: 300,
} as const
const L = API_TOKEN_NUMBER_LIMITS

export const ASK_NUMBERS_SCOPE = 'company_map:ask'

/** The id of a number, as the map has it. */
export const NumberId = z.string().max(64).regex(/^[a-z0-9][a-z0-9-]*$/, { message: 'is no id of a number, such as turnover' })
/** A field by its table or thing: `customer.region`. */
export const SplitName = z.string().max(140).regex(/^[a-z0-9_]+\.[A-Za-z_][A-Za-z0-9_]*$/, { message: 'is no field with its table in front, such as customer.region' })
/** What a value is split by: `month`, or a field such as `customer.region`. */
export const NumberSplitBy = z.string().max(140).regex(/^(?:day|week|month|quarter|year|[a-z0-9_]+\.[A-Za-z_][A-Za-z0-9_]*)$/, { message: 'is none of day, week, month, quarter and year, and no field with its table in front, such as customer.region' })

export const ApiTokenNumberChoice = z.strictObject({
  id: NumberId,
  /** The fields by which the token may split it, as `companyMapNumbers.list` names them. By days, months and years it always may. */
  by: z.array(SplitName).max(L.splitsOfToken).refine((all) => new Set(all).size === all.length, { message: 'names one of them twice' }).default([]),
})
export type ApiTokenNumberChoice = z.input<typeof ApiTokenNumberChoice>
export const ApiTokenNumberChoices = z.array(ApiTokenNumberChoice).min(1).max(L.ofToken).refine((all) => new Set(all.map(({ id }) => id)).size === all.length, { message: 'names one number twice' })

export const ApiTokenNumbers = z.strictObject({
  numbers: z
    .array(
      z.strictObject({
        id: NumberId,
        /** Null: it is not there for whoever looks. */
        title: z.string().max(L.titleChars).nullable(),
        by: z.array(SplitName).max(L.splitsOfToken),
        /** Why the token gets no value of it at the moment. Null: nothing that is known before its source is asked. */
        why: z.string().max(1_000).nullable(),
      }),
    )
    .max(L.ofToken),
  /** Whose rights count: whoever chose them last. */
  chosenBy: z.strictObject({ userId: z.string(), displayName: z.string().max(200).nullable() }).nullable(),
})
export type ApiTokenNumbers = z.infer<typeof ApiTokenNumbers>
