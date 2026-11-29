/**
 * Schemas every area shares. Field names are camelCase; timestamps are RFC 3339 strings in UTC; amounts of money are
 * integer minor units with a currency code.
 */
import { z } from 'zod'

/** A UUID from the server (UUIDv7, so ids sort by creation time). */
export const Id = z.uuid()

/** RFC 3339 date and time in UTC with `Z`, for example `2026-11-29T08:34:00.000Z`. */
export const Timestamp = z.iso.datetime({ offset: false })

/** Lower-case letters, digits and inner dashes, 3 to 40 characters: organisation and project slugs. */
export const Slug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/)

/** An email address as people type it (at most 254 characters, RFC 5321). */
export const Email = z.email().max(254)

/** A BCP 47 language tag such as `en`, `en-GB` or `zh-Hant-TW`. */
export const Locale = z.string().regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/).max(35)

/** `?limit=&cursor=` of every list route: 1 to 100 items (25 by default) and the `nextCursor` of the previous page. */
export const PageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(512).optional(),
})

/** One page of a list: `nextCursor` is null on the last page. */
export const Page = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    items: z.array(item).max(100),
    nextCursor: z.string().min(1).max(512).nullable(),
  })

export type Id = z.infer<typeof Id>
export type Timestamp = z.infer<typeof Timestamp>
export type Slug = z.infer<typeof Slug>
export type Email = z.infer<typeof Email>
export type Locale = z.infer<typeof Locale>
export type PageQuery = z.input<typeof PageQuery>
