/**
 * A theme that is live, and the message to the people who wrote about it (FDB-3, docs/specs/feedback.md#when-it-is-live).
 *
 * A theme is **live** when every work item it is linked to is Done and part of a release that is out, or when a person says
 * so (a project without releases). It is live until somebody reports it again on a version that has it (`back`), or until a
 * person or the work itself says that it is not live after all.
 *
 * POST   /api/v1/orgs/:orgId/themes/:themeId/live          specs.themes.live         feedback.triage
 * DELETE /api/v1/orgs/:orgId/themes/:themeId/live          specs.themes.notLive      feedback.triage
 * POST   /api/v1/orgs/:orgId/themes/:themeId/live/message  specs.themes.tell         feedback.triage
 * DELETE /api/v1/orgs/:orgId/themes/:themeId/live/message  specs.themes.holdMessage  feedback.triage
 *
 * (The routes are in specs-feedback.ts: each answers the theme.) What a page shows is `ThemeDetail.live`. Nothing in it says
 * who wrote or what their address is; somebody who may not send the message reads numbers only, and not its words.
 *
 * Each person is told once for a theme, however often they wrote: outsiders by one email, when they gave an address and
 * said that the team may write back; members in Nexgile. Somebody whose message came through a ticket is answered there
 * (`tickets`), by a person.
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'
import { ThemeAnswerPerson } from './specs-theme-answers.ts'

export const THEME_LIVE_LIMITS = {
  subjectChars: 120,
  wordsChars: 2_000,
  versionChars: 60,
  /** People one press tells; with more behind the theme the page says how many are left. */
  peopleAtOnce: 1_000,
  /** Tickets a page lists. */
  tickets: 50,
  /** People a page names before the message goes out. */
  people: 50,
  /** Where the project allows it, the message goes out by itself this many minutes after the theme became live. */
  byItselfMinutes: 10,
} as const

const L = THEME_LIVE_LIMITS
const Count = z.number().int().min(0)

/** What says that it is live: a release, a merged pull request (only for a theme that came back), or a person. */
export const THEME_LIVE_SOURCES = ['release', 'merge', 'person'] as const
export type ThemeLiveSource = (typeof THEME_LIVE_SOURCES)[number]

export const ThemeLiveNow = z.strictObject({
  id: Id,
  since: Timestamp,
  source: z.enum(THEME_LIVE_SOURCES),
  /** The name of the release that brought it, or the version somebody named; null when nobody said. */
  version: z.string().max(400).nullable(),
  /** Who said so, for `person` (null: their account was deleted). */
  by: ThemeAnswerPerson.nullable(),
})
export type ThemeLiveNow = z.infer<typeof ThemeLiveNow>

/** A theme that was live and is reported again: both versions side by side. */
export const ThemeCameBack = z.strictObject({
  /** Since when it was live, and with which version. */
  since: Timestamp,
  fixedIn: z.string().max(400).nullable(),
  /** The first report after that, and the newest version that the reports named. */
  at: Timestamp,
  version: z.string().max(400).nullable(),
  item: z.strictObject({ id: Id, key: z.string().max(24) }).nullable(),
})
export type ThemeCameBack = z.infer<typeof ThemeCameBack>

/** Who was told that it is live, in numbers; the emails are sent one by one after the press. */
export const ThemeTold = z.strictObject({
  /** The last time somebody pressed Send, and who (null: it went out by itself, or their account was deleted). */
  at: Timestamp,
  by: ThemeAnswerPerson.nullable(),
  byItself: z.boolean(),
  /** The people it was sent to: by email, and in Nexgile. */
  emails: Count,
  members: Count,
  /** Emails still on their way; of those, `retrying` were refused by the mail server once and are tried again. */
  waiting: Count,
  retrying: Count,
  /** Emails that could not be delivered; `again` of them may be sent once more (the others bounced). */
  failed: Count,
  again: Count,
  /** What was sent; null for somebody who may not send it. */
  message: z.strictObject({ subject: z.string().max(L.subjectChars * 4), words: z.string().max(L.wordsChars * 4) }).nullable(),
})
export type ThemeTold = z.infer<typeof ThemeTold>

export const ThemeTicket = z.strictObject({ item: z.strictObject({ id: Id, key: z.string().max(24) }), url: z.string().max(2048), title: z.string().max(1000).nullable() })
export type ThemeTicket = z.infer<typeof ThemeTicket>

/** Somebody who is told, for whoever sends the message: they read the reports, and so who wrote them. */
export const ThemeTellPerson = z.strictObject({
  via: z.enum(['email', 'app']),
  /** Null: whoever wrote gave none. */
  name: z.string().max(200).nullable(),
  /** The address that the email goes to; null for a member, who is told in Nexgile. */
  email: z.string().max(320).nullable(),
  /** The newest of their reports that the message answers: the email names its day. */
  wroteAt: Timestamp,
  item: z.strictObject({ id: Id, key: z.string().max(24) }),
})
export type ThemeTellPerson = z.infer<typeof ThemeTellPerson>

/** Who can be told now, for somebody who may send it. */
export const ThemeTell = z.strictObject({
  emails: Count,
  members: Count,
  /** Those that the next press tells, by email first: the first `THEME_LIVE_LIMITS.people` of them. */
  people: z.array(ThemeTellPerson).max(L.people),
  /** People beyond `THEME_LIVE_LIMITS.peopleAtOnce`: the next press tells them. */
  more: Count,
  /** People who wrote and are not told: they left no address, or did not say that the team may write back. */
  silent: Count,
  /** Reports that came through a ticket and whose sender can be told nowhere else. */
  tickets: z.array(ThemeTicket).max(L.tickets),
  /** What the message starts with. */
  draft: z.strictObject({ subject: z.string().max(L.subjectChars * 4), words: z.string().max(L.wordsChars * 4) }),
  /** The message goes out by itself then, unless somebody stops it; null: it waits for a person. */
  goesOutAt: Timestamp.nullable(),
})
export type ThemeTell = z.infer<typeof ThemeTell>

export const ThemeLiveState = z.strictObject({
  /** Null: it is not live. */
  now: ThemeLiveNow.nullable(),
  /** Set while the theme that came back is not live again. */
  back: ThemeCameBack.nullable(),
  told: ThemeTold.nullable(),
  /** Null when it is not live, for somebody who may not send, and while sending is switched off. */
  tell: ThemeTell.nullable(),
})
export type ThemeLiveState = z.infer<typeof ThemeLiveState>

const VISIBLE = /[^\p{Z}\p{C}\u115f\u1160\u2800\u3164\uffa0]/u
/** Characters that turn the direction of a text or are not seen: in a message to somebody outside they only mislead. */
const HIDDEN = /[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/u
const seen = (s: string): boolean => VISIBLE.test(s)
const open = (s: string): boolean => !HIDDEN.test(s)
const chars = (max: number) => (s: string) => [...s].length <= max

const Subject = z
  .string()
  .max(L.subjectChars * 4)
  .trim()
  .refine(chars(L.subjectChars), { message: `must be at most ${L.subjectChars} characters` })
  .refine(seen, { message: 'must not be empty' })
  .refine((s) => !/\p{Cc}/u.test(s), { message: 'must be one line' })
  .refine(open, { message: 'must not contain hidden characters' })
const Words = z
  .string()
  .max(L.wordsChars * 4)
  .trim()
  .refine(chars(L.wordsChars), { message: `must be at most ${L.wordsChars} characters` })
  .refine(seen, { message: 'must not be empty' })
  .refine((s) => /^(?:[^\p{Cc}]|[\t\n\r])*$/u.test(s), { message: 'must not contain control characters other than line breaks and tabs' })
  .refine(open, { message: 'must not contain hidden characters' })
/** `4.12`: a version, not a sentence. An empty one is none. */
const Version = z
  .string()
  .max(L.versionChars)
  .trim()
  .refine((s) => s === '' || (/\d/.test(s) && /^[\p{L}\p{N} ._()+/:#-]+$/u.test(s)), { message: 'must be a version, such as 4.12' })

/** `on`: the day since which it is live, as the person names it where they are: not one that has begun nowhere yet; today (UTC) without one. */
export const MarkThemeLiveBody = z.strictObject({ on: z.iso.date().optional(), version: Version.nullish().transform((v) => v || null) })
export type MarkThemeLiveBody = z.infer<typeof MarkThemeLiveBody>
export type MarkThemeLiveInput = z.input<typeof MarkThemeLiveBody>

/**
 * `live`: the `ThemeLiveNow.id` the page showed, and `toldAt` its `ThemeTold.at` (null: nobody was told yet). When the theme
 * is not live any more, or somebody else told people meanwhile, nothing is sent (409).
 */
export const TellThemeLiveBody = z.strictObject({ live: Id, toldAt: Timestamp.nullable(), subject: Subject, words: Words })
export type TellThemeLiveBody = z.infer<typeof TellThemeLiveBody>
