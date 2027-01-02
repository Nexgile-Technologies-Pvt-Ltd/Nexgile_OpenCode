/**
 * Schemas every area shares. Field names are camelCase; timestamps are RFC 3339 strings in UTC; amounts of money are
 * integer minor units with a currency code.
 */
import { z } from 'zod'

/** A UUID from the server (UUIDv7, so ids sort by creation time). */
/**
 * SEC-013: the bidirectional embedding, override and isolate controls (U+202A to U+202E, U+2066 to U+2069). In a name
 * they make it read differently than it is (`invoice_\u202Egnp.exe` shows as "invoice_exe.png"), in a list and in a
 * confirmation alike, so the names people and files go by refuse them (`noBidiControls`). Right-to-left text needs none
 * of them: the browser lays out Arabic or Hebrew by itself.
 */
export const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/
export const BIDI_CONTROLS_MESSAGE = 'must not contain bidirectional control characters'
/** True when `value` holds none of `BIDI_CONTROLS`. */
export const noBidiControls = (value: string): boolean => !BIDI_CONTROLS.test(value)

const WITHOUT_JOINERS = String.raw`[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]`
const PICTURE = String.raw`[\p{Extended_Pictographic}\u{1f3fb}-\u{1f3ff}\ufe0f]`
/** The two joiners are written in the names of many people in Persian, Hindi and others, and hold the parts of a picture together. */
const UNSEEN = new RegExp(String.raw`(?![\u200c\u200d])\p{Cf}|(?<!(?!${WITHOUT_JOINERS})[\p{L}\p{M}]|${PICTURE})[\u200c\u200d]|[\u200c\u200d](?!(?!${WITHOUT_JOINERS})\p{L}|${PICTURE})`, 'u')
/** True when `value` holds no sign that nobody can see, such as a zero-width space that came along with a copy. */
export const noUnseenSigns = (value: string): boolean => !UNSEEN.test(value)

/**
 * Levels of a value that is taken as somebody sends it, such as the content of an entry of a map. Whatever goes through it calls itself once for each level: 100,000 of them, which are 600 KB, kept a server busy
 * for more than a second and ended in an error.
 */
export const MOST_LEVELS = 100
export const TOO_DEEP_MESSAGE = `must not have more than ${MOST_LEVELS} levels`
/** Goes through the value level by level, so that the deepest one is no harder than a flat one. */
export function isFlatEnough(value: unknown): boolean {
  let level: unknown[] = [value]
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > MOST_LEVELS) return false
    level = level.flatMap((one) => (typeof one === 'object' && one !== null ? Object.values(one).filter((inner) => typeof inner === 'object' && inner !== null) : []))
  }
  return true
}
/** A name without them, for one that nobody typed: a file's own, a cell of an import, a customer's words. */
export const withoutBidiControls = (value: string): string => value.replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
/** For names: a line break or an escape sign in one breaks lists, mails and files that hold it. */
export const isOneLine = (value: string): boolean => !/\p{Cc}/u.test(value)
export const ONE_LINE_MESSAGE = 'must be one line, without control characters'

export const Id = z.uuid()

/** RFC 3339 date and time in UTC with `Z`, for example `2026-11-29T08:34:00.000Z`. */
export const Timestamp = z.iso.datetime({ offset: false })

/** Lower-case letters, digits and inner dashes, 3 to 40 characters: organisation and project slugs. */
export const Slug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/)

/** An email address as people type it (at most 254 characters, and 64 before the @, RFC 5321). No mail goes to a longer one. */
export const Email = z.email().max(254).regex(/^.{1,64}@/, 'has at most 64 characters before the @')

/** A BCP 47 language tag such as `en`, `en-GB` or `zh-Hant-TW`. */
export const Locale = z.string().regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/).max(35)

/**
 * What stands between the cells of a table that is saved for a spreadsheet. Excel takes the character that the region of the
 * computer has for lists: a semicolon in most of Europe and South America, where a number is written 1,5. `semicolon_point` is
 * for Switzerland: semicolons, and numbers with a point.
 */
export const SpreadsheetQuery = z.strictObject({ separator: z.enum(['comma', 'semicolon', 'semicolon_point']).default('comma') })
export type SpreadsheetSeparator = z.infer<typeof SpreadsheetQuery>['separator']
/** For a file that programs read as well: left out, it is written for them, with commas and without the mark by which Excel knows UTF-8. */
export const ForSpreadsheet = SpreadsheetQuery.shape.separator.unwrap().optional()

/** What a table is sent as that a person or a script brings: a CSV file in the characters its program writes, or an Excel workbook. */
export const TABLE_FILE_CONTENT_TYPES = ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] as const
/**
 * Why such a file is not read at all: it is no table, a workbook of Excel 2003 or older, one with a password, or one whose sheets
 * hold more than is read.
 */
export const TABLE_FILE_FAULTS = ['unreadable', 'old_excel', 'locked', 'too_large'] as const
export type TableFileReason = (typeof TABLE_FILE_FAULTS)[number]

/**
 * The longest `nextCursor` of a list that is ordered by a name or a path: it holds the last one of the page. A name of 255 signs takes 1,100
 * characters there in Japanese, and more with numbers, which are ordered by their value; a path has up to 4,096.
 */
export const NAME_CURSOR_CHARS = 8_192

/** `?limit=&cursor=` of every list route: 1 to 100 items (25 by default) and the `nextCursor` of the previous page. */
export const PageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional(),
})

/** One page of a list: `nextCursor` is null on the last page. */
export const Page = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    items: z.array(item).max(100),
    nextCursor: z.string().min(1).max(NAME_CURSOR_CHARS).nullable(),
  })

export type Id = z.infer<typeof Id>
export type Timestamp = z.infer<typeof Timestamp>

/**
 * When what a form was opened with was last changed; null: there was nothing yet. Somebody else changed it since: 409
 * `version_conflict`, and nothing is written. Left out, it is written over what is there.
 */
export const OpenedAt = Timestamp.nullable().optional()
export type Slug = z.infer<typeof Slug>
export type Email = z.infer<typeof Email>
export type Locale = z.infer<typeof Locale>
export type PageQuery = z.input<typeof PageQuery>

/**
 * WI-7: an address outside Nexgile that a person links an item to (a ticket, a support case, a design file): `https`
 * only, with a host and without a user name or password, no spaces or control characters, at most 2048 characters as it is stored
 * (`normalizeExternalUrl`), where a sign outside of ASCII takes up to nine.
 * The server stores it and never fetches it. `http:`, `javascript:` and every other scheme are refused.
 */
export function isExternalUrl(value: string): boolean {
  if (value.length > EXTERNAL_URL_MAX || /[\s\p{Cc}]/u.test(value)) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return url.protocol === 'https:' && url.hostname !== '' && url.username === '' && url.password === '' && url.href.length <= EXTERNAL_URL_MAX
}

/** The form an external address is stored in (`new URL(...).href`: the host in lower case, the default port dropped), or null when it is not one. */
export function normalizeExternalUrl(value: string): string | null {
  return isExternalUrl(value) ? new URL(value).href : null
}

/** The host an external link is shown with (`example.atlassian.net`), or null for an address that is not one. */
export function externalUrlHost(value: string): string | null {
  return isExternalUrl(value) ? new URL(value).host : null
}

/** The most characters of an external link's address. */
export const EXTERNAL_URL_MAX = 2048

/** An external link's address in a request body (see `isExternalUrl`). */
export const ExternalUrl = z.string().max(EXTERNAL_URL_MAX).refine(isExternalUrl, { message: 'must be an https address with a host' })

/** An external link's optional title: one line, 1 to 200 characters after trimming. */
export const ExternalLinkTitle = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}]*$/u, { message: 'must not contain control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
