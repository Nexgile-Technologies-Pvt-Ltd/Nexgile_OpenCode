/**
 * Feedback and themes (SAG-05): one inbox per spec project for what people say after a release, from a public web
 * form, from a team's product through the API (a PLT-14 token with `feedback:write`), from coding agents through MCP
 * (`submit_feedback`), and from members in the app; themes group the items, count how many asked for the same
 * thing, and become work items or specs.
 *
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/feedback                specs.feedback.submit        feedback.submit (a member, or a token with feedback:write)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/feedback                specs.feedback.list          feedback.read
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-around         specs.feedback.around        feedback.read
 * GET    /api/v1/orgs/:orgId/feedback/:itemId                                 specs.feedback.get           feedback.read
 * PATCH  /api/v1/orgs/:orgId/feedback/:itemId                                 specs.feedback.update        feedback.triage
 * DELETE /api/v1/orgs/:orgId/feedback/:itemId/sender                          specs.feedback.forgetSender  feedback.triage
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-form           specs.feedback.form          feedback.triage
 * PATCH  /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-form           specs.feedback.updateForm    feedback.triage
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-form/rotate    specs.feedback.rotateForm    feedback.triage
 * GET    /api/v1/orgs/:orgId/feedback-forms/:token                            specs.feedback.publicForm    public (the form's link)
 * POST   /api/v1/orgs/:orgId/feedback-forms/:token                            specs.feedback.publicSubmit  public (the form's link)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/themes                  specs.themes.list            feedback.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/themes                  specs.themes.create          feedback.triage
 * GET    /api/v1/orgs/:orgId/themes/:themeId                                  specs.themes.get             feedback.read
 * PATCH  /api/v1/orgs/:orgId/themes/:themeId                                  specs.themes.update          feedback.triage
 * POST   /api/v1/orgs/:orgId/themes/:themeId/live                             specs.themes.live            feedback.triage
 * DELETE /api/v1/orgs/:orgId/themes/:themeId/live                             specs.themes.notLive         feedback.triage
 * POST   /api/v1/orgs/:orgId/themes/:themeId/live/message                     specs.themes.tell            feedback.triage
 * DELETE /api/v1/orgs/:orgId/themes/:themeId/live/message                     specs.themes.holdMessage     feedback.triage
 * POST   /api/v1/orgs/:orgId/themes/:themeId/work-items                       specs.themes.createWorkItem  feedback.triage (and specs.workItem.write)
 * POST   /api/v1/orgs/:orgId/themes/:themeId/specs                            specs.themes.createSpec      feedback.triage (and specs.spec.create)
 * POST   /api/v1/orgs/:orgId/feedback-links                                   specs.feedbackLinks.create   feedback.triage
 * DELETE /api/v1/orgs/:orgId/feedback-links/:linkId                           specs.feedbackLinks.delete   feedback.triage
 * GET    /api/v1/orgs/:orgId/themes/:themeId/quotes                           specs.themeQuotes.list       feedback.read
 * POST   /api/v1/orgs/:orgId/themes/:themeId/quotes                           specs.themeQuotes.create     feedback.triage
 * DELETE /api/v1/orgs/:orgId/feedback-quotes/:quoteId                         specs.themeQuotes.delete     feedback.triage
 * POST   /api/v1/orgs/:orgId/feedback/:itemId/attachments                     specs.feedback.addAttachment       the submitter within 1 hour, or feedback.triage
 * POST   /api/v1/orgs/:orgId/feedback/:itemId/attachments/:attachmentId/complete
 *                                                                             specs.feedback.completeAttachment  the attachment's uploader (after the PUT)
 * GET    /api/v1/orgs/:orgId/feedback/:itemId/attachments/:attachmentId       specs.feedback.readAttachment      feedback.read (302 to the file)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/feedback/suggest-themes specs.feedback.suggestThemes  feedback.triage (202, a `group_feedback` agent job)
 * GET    /api/v1/orgs/:orgId/agent-jobs/:jobId/theme-proposals                specs.themeProposals.list     feedback.read
 * POST   /api/v1/orgs/:orgId/theme-proposals/:proposalId/accept               specs.themeProposals.accept   feedback.triage
 * POST   /api/v1/orgs/:orgId/theme-proposals/:proposalId/reject               specs.themeProposals.reject   feedback.triage
 * POST   /api/v1/orgs/:orgId/agent-jobs/:jobId/theme-proposals/accept-all     specs.themeProposals.acceptAll feedback.triage
 *
 * Items are numbered `FB-<n>` and themes `THM-<n>` per project, in the order they arrive. The public form is the one
 * write without a sign-in: it is found by an unguessable token that must belong to `:orgId` (404 otherwise), checks
 * `Origin`, needs the session's CSRF token when anonymous posts are off, has a hidden honeypot field (`website`) and
 * its own rate limits, and stops at once when the link is rotated or `specs.feedback_form` is off
 * (docs/specs/feedback.md). Field limits answer 422 `invalid_feedback` naming the field. Who sent an item (an
 * outsider's name and email) is shown only to people who may triage, and never to a model.
 *
 * Suggest themes (M3) asks the project's agent to group the New items without a theme (SAG-01's pipeline, kind
 * `group_feedback`): each item it places becomes a theme proposal (an existing theme, or a new one it names), and
 * nothing changes until someone who may triage accepts. A proposal whose item was triaged meanwhile is `stale` (409).
 *
 * Quotes (FB-1): someone who may triage selects the words that matter in an item's text and quotes them in a theme
 * (`specs.themeQuotes.create`, the exact text and where it is in the body). A theme's page lists its quotes with links
 * back to their items, an item's answer lists its quotes with their themes, and the themes list sorts by how many
 * quotes back each theme (`sort=quotes`) or by its items (`sort=items`). An item may have quotes in several themes.
 *
 * FB-2: a theme ready to plan from. Besides its title, description and status it has a type (`THEME_TYPES`, null until
 * set), a priority (the work item priorities, `none` until set), a feature (a live feature document of its project,
 * DOC-1), an assignee (a project member who may triage feedback), labels (the project's work item labels, by name: a
 * name the project does not have yet is added to it, as for work items and test cases) and a brief (Markdown, at most
 * {@link FEEDBACK_LIMITS.themeBriefBytes} bytes of UTF-8, in the theme's answer; the list says only whether there is
 * one). The themes list filters by each (`type`, `priority`, `feature`, `assignee`, `label`) and sorts by each
 * (`sort=priority|type|feature|assignee|labels`); its answer also names the labels its themes use, for the filter. A
 * feature document's Connected tab lists the themes set to it (`via: 'feature'`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ExternalLinkTitle, ExternalUrl, Id, noBidiControls, Page, Timestamp, withoutBidiControls } from './common.ts'
import { Sha256Hex } from './file-transfers.ts'
import { FEEDBACK_KEY_PATTERN, THEME_KEY_PATTERN } from './names-in-addresses.ts'
import { SpecTypeSchema } from './specs.ts'
import { LabelName, WORK_ITEM_LIMITS, WORK_ITEM_PRIORITIES, WorkItemLabel } from './specs-work-items.ts'
import { ATTACHMENT_REFUSALS, ATTACHMENT_STATUSES, AttachmentMediaType, AttachmentName, NewAttachmentName } from './specs-attachments.ts'
import { AgentJobAnswer } from './specs-agent-jobs.ts'
import { ALARM_TOOLS, FeedbackAlarm, FeedbackAlarmSummary } from './specs-feedback-alarms.ts'
import { THEME_CASE_STATES, ThemeCaseDetail } from './specs-theme-cases.ts'
import { ThemeAnswered, ThemeCover, ThemeNext } from './specs-theme-answers.ts'
import { MarkThemeLiveBody, TellThemeLiveBody, ThemeLiveState } from './specs-theme-live.ts'
import { THEME_VERDICTS, ThemeVerdictState } from './specs-theme-verdicts.ts'
import { THEME_STATUSES } from './limits-and-names.ts'

export { THEME_STATUSES } from './limits-and-names.ts'

/** `application`: a customer's own application, with a sender's key (BTN-1). `alarm`: a monitoring tool, through the project's address for alarms (BTN-4). `email`: a member forwarded it to the project's address for feedback (BTN-3). */
export const FEEDBACK_SOURCES = ['web_form', 'api', 'mcp', 'member', 'application', 'alarm', 'email'] as const
export type FeedbackSource = (typeof FEEDBACK_SOURCES)[number]
/** BTN-1: what the person said it is, where they were asked. */
export const FEEDBACK_KINDS = ['problem', 'wish', 'praise'] as const
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number]
export const FEEDBACK_STATUSES = ['new', 'triaged', 'planned', 'done', 'declined', 'duplicate'] as const
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number]
export type ThemeStatus = (typeof THEME_STATUSES)[number]
/** FB-2: what kind of ask a theme is (null until someone sets it). */
export const THEME_TYPES = ['bug', 'feature_request', 'enhancement', 'other'] as const
export type ThemeType = (typeof THEME_TYPES)[number]
export const FEEDBACK_LINK_FROM_KINDS = ['item', 'theme'] as const
export type FeedbackLinkFromKind = (typeof FEEDBACK_LINK_FROM_KINDS)[number]
/** WI-7 adds `external`: an `https` address outside Nexgile with an optional title, never fetched by the server. */
export const FEEDBACK_LINK_TO_KINDS = ['spec', 'work_item', 'external'] as const
export type FeedbackLinkToKind = (typeof FEEDBACK_LINK_TO_KINDS)[number]

/** SAG-05 step 2 (characters are Unicode code points, as PostgreSQL's `char_length` counts them). */
export const FEEDBACK_LIMITS = {
  titleChars: 200,
  bodyChars: 10_000,
  /** The metadata as JSON, in UTF-8 bytes: a flat object of string, number and boolean values. */
  metadataBytes: 4096,
  metadataKeyChars: 64,
  nameChars: 100,
  emailChars: 254,
  themeTitleChars: 200,
  themeDescriptionChars: 1000,
  formIntroChars: 2000,
  /** Items one list page holds. */
  pageItems: 100,
  /** Before and after an item, in one answer (EAS-3). */
  aroundItems: 20,
  /** What a search matches against (title and body), at most. */
  queryChars: 200,
  /** The longest time the inbox's `days` filter looks back. */
  queryDays: 366,
  /** WI-7: the `external` links of one item or one theme. */
  externalLinks: 20,
  /** FB-2: a theme's brief, in UTF-8 bytes (8 KB). */
  themeBriefBytes: 8192,
  /** FB-2: a theme's labels (as many as a work item's). */
  themeLabels: WORK_ITEM_LIMITS.labelsPerItem,
  /** FDB-1: what one message asks for besides its first wish: each is quoted in a theme of its own. */
  furtherWishes: 3,
  /** NXT-1: the answers to one item that its page shows. */
  replies: 50,
  replyChars: 20_000,
} as const

/**
 * Quotes (FB-1): words of an item quoted in a theme. `start` and `end` are where the text is in the item's body, in
 * UTF-16 code units (what JavaScript's `String.prototype.slice` and the browser's selection count).
 */
export const FEEDBACK_QUOTE_LIMITS = {
  /** The quoted text, in characters (Unicode code points). */
  textChars: 1000,
  /** Quotes one item may have, across its themes (a 101st answers 422 `limit_reached`). */
  perItem: 100,
  /** Quotes a theme's list answers, newest first (`total` says how many it has). */
  themePage: 500,
  /** The newest quotes of each theme in the answer of MCP's `list_feedback_themes`. */
  perThemeInTools: 3,
  /** The largest offset: a body of 10,000 code points is at most 20,000 UTF-16 code units. */
  maxOffset: FEEDBACK_LIMITS.bodyChars * 2,
} as const

/**
 * How the themes list is ordered: by number (oldest first), by quotes or by items (most first), and FB-2's fields: by
 * priority (Urgent first), by type (in `THEME_TYPES` order), by feature, assignee or first label (by name, A first);
 * themes without the field come last, and ties go by number.
 */
export const THEME_SORTS = ['number', 'quotes', 'items', 'priority', 'type', 'feature', 'assignee', 'labels'] as const
export type ThemeSort = (typeof THEME_SORTS)[number]

export const feedbackKey = (number: number): string => `FB-${number}`
export const themeKey = (number: number): string => `THM-${number}`

/** The form's link token: 32 random bytes, base64url without padding. */
export const FEEDBACK_FORM_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

/**
 * Files of a feedback item (screenshots, logs, PDFs): PLT-17 objects of the class `feedback_attachment`. Not on the
 * public form (the one write without a sign-in stays small).
 */
export const FEEDBACK_ATTACHMENT_LIMITS = {
  /** Attachments (not refused) per item; a sixth answers 422 `limit_reached`. */
  perItem: 5,
  /** 10 MB a file (413 `payload_too_large` beyond). */
  maxBytes: 10 * 1024 * 1024,
  /** The person or token that sent the item may attach files this long after sending it; triagers at any time. */
  submitterWindowHours: 1,
  /** Uploads one person (or one token's owner) may start in an hour (429 `rate_limited` beyond). */
  uploadsPerHour: 60,
} as const

export const FEEDBACK_ATTACHMENT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
/** Images, PDF, plain text (a `.log` file is sent as `text/plain`) and JSON; anything else is 415 `unsupported_media_type`. */
export const FEEDBACK_ATTACHMENT_TYPES = [...FEEDBACK_ATTACHMENT_IMAGE_TYPES, 'application/pdf', 'text/plain', 'application/json'] as const
export type FeedbackAttachmentType = (typeof FEEDBACK_ATTACHMENT_TYPES)[number]

/** The URL of a feedback attachment: 302 to its file once it is ready. */
export function feedbackAttachmentUrl(orgId: string, itemId: string, attachmentId: string): string {
  return `/api/v1/orgs/${orgId}/feedback/${itemId}/attachments/${attachmentId}`
}

/** An email address's shape: something, `@`, a domain with a dot; no spaces (international domains allowed). */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/

/** Control characters other than line breaks and tabs. */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
const LINE_BREAK = /[\r\n]/

const codePoints = (s: string): number => {
  let n = 0
  for (const _ of s) n++
  return n
}
const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length

/** What `checkFeedbackFields` finds wrong with one field: its path (`body.title`) and the rule it breaks. */
export interface FeedbackFieldProblem {
  field: string
  rule: 'required' | 'max_chars' | 'max_bytes' | 'control_characters' | 'single_line' | 'email' | 'metadata_size' | 'metadata_value' | 'metadata_key' | 'not_in_item' | 'agreement'
  max?: number
}

export interface FeedbackFields {
  title: string
  body: string
  metadata?: Record<string, unknown>
  name?: string | null
  email?: string | null
}

/**
 * The step 2 limits on what a person or a program sends: title 1 to 200 characters on one line, body 1 to 10,000,
 * metadata at most 4 KB of JSON with string, number and boolean values, name at most 100 characters and email at most
 * 254 in the shape of an address. The first problem of each field, in the order of the fields (empty when it is fine).
 * Bidirectional controls (SEC-013) in a title or a name are no problem: a phone puts them around a number it copies, and
 * the server stores the words without them.
 */
export function checkFeedbackFields(input: FeedbackFields, prefix = 'body'): FeedbackFieldProblem[] {
  const problems: FeedbackFieldProblem[] = []
  const text = (name: 'title' | 'body', value: string, max: number, singleLine: boolean) => {
    const problem = checkFeedbackText(`${prefix}.${name}`, value, { max, singleLine, required: true })
    if (problem) problems.push(problem)
  }
  text('title', withoutBidiControls(input.title), FEEDBACK_LIMITS.titleChars, true)
  text('body', input.body, FEEDBACK_LIMITS.bodyChars, false)
  if (input.metadata !== undefined) {
    const field = `${prefix}.metadata`
    const entries = Object.entries(input.metadata)
    const badKey = entries.find(([k]) => k.length === 0 || codePoints(k) > FEEDBACK_LIMITS.metadataKeyChars || CONTROL.test(k))
    const badValue = entries.find(([, v]) => !(typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))))
    if (badKey) problems.push({ field, rule: 'metadata_key', max: FEEDBACK_LIMITS.metadataKeyChars })
    else if (badValue) problems.push({ field, rule: 'metadata_value' })
    else if (utf8Bytes(JSON.stringify(input.metadata)) > FEEDBACK_LIMITS.metadataBytes) problems.push({ field, rule: 'metadata_size', max: FEEDBACK_LIMITS.metadataBytes })
  }
  return [...problems, ...checkFeedbackPerson(input, prefix)]
}

/** The limits of the name and the email address a person may give with their feedback. */
export function checkFeedbackPerson(input: Pick<FeedbackFields, 'name' | 'email'>, prefix = 'body'): FeedbackFieldProblem[] {
  const problems: FeedbackFieldProblem[] = []
  if (input.name !== undefined && input.name !== null && input.name !== '') {
    const field = `${prefix}.name`
    if (codePoints(input.name) > FEEDBACK_LIMITS.nameChars) problems.push({ field, rule: 'max_chars', max: FEEDBACK_LIMITS.nameChars })
    else if (CONTROL.test(input.name) || LINE_BREAK.test(input.name)) problems.push({ field, rule: 'single_line' })
  }
  if (input.email !== undefined && input.email !== null && input.email !== '') {
    const field = `${prefix}.email`
    if (codePoints(input.email) > FEEDBACK_LIMITS.emailChars) problems.push({ field, rule: 'max_chars', max: FEEDBACK_LIMITS.emailChars })
    else if (!EMAIL_SHAPE.test(input.email)) problems.push({ field, rule: 'email' })
  }
  return problems
}

/**
 * One text field's problem, or null: `required` (blank), more than `max` characters (code points), control characters
 * other than line breaks and tabs, or a line break in a one-line field.
 */
export function checkFeedbackText(field: string, value: string, opts: { max: number; singleLine: boolean; required: boolean }): FeedbackFieldProblem | null {
  if (value.trim().length === 0) return opts.required ? { field, rule: 'required' } : null
  if (codePoints(value) > opts.max) return { field, rule: 'max_chars', max: opts.max }
  if (CONTROL.test(value)) return { field, rule: 'control_characters' }
  if (opts.singleLine && LINE_BREAK.test(value)) return { field, rule: 'single_line' }
  return null
}

/**
 * A theme's title (one line, 1 to 200 characters), description (at most 1,000) and brief (FB-2: Markdown, at most 8 KB
 * of UTF-8, no control characters but line breaks and tabs), as far as they are given. A title takes no bidirectional
 * controls either (SEC-013).
 */
export function checkThemeFields(input: { title?: string; description?: string | null; brief?: string | null }, prefix = 'body'): FeedbackFieldProblem[] {
  const out: FeedbackFieldProblem[] = []
  if (input.title !== undefined) {
    const p = checkFeedbackText(`${prefix}.title`, input.title, { max: FEEDBACK_LIMITS.themeTitleChars, singleLine: true, required: true })
    if (p) out.push(p)
    else if (!noBidiControls(input.title)) out.push({ field: `${prefix}.title`, rule: 'control_characters' })
  }
  if (input.description !== undefined && input.description !== null) {
    const p = checkFeedbackText(`${prefix}.description`, input.description, { max: FEEDBACK_LIMITS.themeDescriptionChars, singleLine: false, required: false })
    if (p) out.push(p)
  }
  if (input.brief !== undefined && input.brief !== null) {
    const field = `${prefix}.brief`
    if (utf8Bytes(input.brief) > FEEDBACK_LIMITS.themeBriefBytes) out.push({ field, rule: 'max_bytes', max: FEEDBACK_LIMITS.themeBriefBytes })
    else if (CONTROL.test(input.brief)) out.push({ field, rule: 'control_characters' })
  }
  return out
}

/** Half of a character written with two UTF-16 code units (an emoji): offsets that split one are not the item's text. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

/**
 * A quote's problem, or null: the text is blank or longer than 1,000 characters, or (given the item's body) it is not
 * what the body holds between `start` and `end` (`not_in_item`, also for offsets that split an emoji in half). Leading
 * and trailing spaces count: send them trimmed, with the offsets moved to match (`trimQuote`).
 */
export function checkQuoteFields(input: { text: string; start: number; end: number }, body?: string, prefix = 'body'): FeedbackFieldProblem | null {
  const field = `${prefix}.text`
  if (input.text.trim().length === 0) return { field, rule: 'required' }
  if (codePoints(input.text) > FEEDBACK_QUOTE_LIMITS.textChars) return { field, rule: 'max_chars', max: FEEDBACK_QUOTE_LIMITS.textChars }
  if (input.text.trim() !== input.text || LONE_SURROGATE.test(input.text)) return { field, rule: 'not_in_item' }
  const shapeOk = Number.isInteger(input.start) && Number.isInteger(input.end) && input.start >= 0 && input.end > input.start && input.end - input.start === input.text.length
  if (!shapeOk) return { field, rule: 'not_in_item' }
  if (body !== undefined && body.slice(input.start, input.end) !== input.text) return { field, rule: 'not_in_item' }
  return null
}

/** The part of `body` between `start` and `end` without its leading and trailing white space, with its offsets (null when blank). */
export function trimQuote(body: string, start: number, end: number): { text: string; start: number; end: number } | null {
  let s = Math.max(0, Math.min(start, end))
  let e = Math.min(body.length, Math.max(start, end))
  while (s < e && /\s/.test(body[s] as string)) s++
  while (e > s && /\s/.test(body[e - 1] as string)) e--
  if (e <= s) return null
  // never split a surrogate pair at either end
  if (s > 0 && /[\uDC00-\uDFFF]/.test(body[s] as string) && /[\uD800-\uDBFF]/.test(body[s - 1] as string)) s--
  if (e < body.length && /[\uDC00-\uDFFF]/.test(body[e] as string) && /[\uD800-\uDBFF]/.test(body[e - 1] as string)) e++
  return { text: body.slice(s, e), start: s, end: e }
}

/** The public form's intro text (at most 2,000 characters, no control characters). */
export function checkFormIntro(intro: string | null | undefined, field = 'body.intro'): FeedbackFieldProblem | null {
  if (intro === undefined || intro === null) return null
  return checkFeedbackText(field, intro, { max: FEEDBACK_LIMITS.formIntroChars, singleLine: false, required: false })
}

// ---- what the routes take ----

/**
 * The binder's own checks are wide (each string at most four times its limit): the handler applies the step 2
 * limits with `checkFeedbackFields`, so a field over its limit answers 422 `invalid_feedback` naming the field.
 */
const Loose = (max: number) => z.string().max(max * 4)
const MetadataValue = z.union([z.string().max(FEEDBACK_LIMITS.metadataBytes), z.number(), z.boolean()])
export const FeedbackMetadata = z.record(z.string().max(FEEDBACK_LIMITS.metadataKeyChars * 4), MetadataValue)
export type FeedbackMetadata = z.infer<typeof FeedbackMetadata>

/** A member's or a program's feedback (the API, the member form). */
export const SubmitFeedbackBody = z.strictObject({
  title: Loose(FEEDBACK_LIMITS.titleChars),
  body: Loose(FEEDBACK_LIMITS.bodyChars),
  /** Whatever the sending product knows: app version, page, plan. Shown to the team as a table. */
  metadata: FeedbackMetadata.optional(),
})
export type SubmitFeedbackBody = z.infer<typeof SubmitFeedbackBody>

/** The public form's post. `website` is the hidden honeypot: a filled one answers 201 and stores nothing. */
export const PublicFeedbackBody = z.strictObject({
  title: Loose(FEEDBACK_LIMITS.titleChars),
  body: Loose(FEEDBACK_LIMITS.bodyChars),
  name: Loose(FEEDBACK_LIMITS.nameChars).optional(),
  email: Loose(FEEDBACK_LIMITS.emailChars).optional(),
  /** FDB-3: the form said beside the field what the address is used for, and they left it: the team may write back. */
  agreed: z.boolean().optional(),
  website: z.string().max(2000).optional(),
})
export type PublicFeedbackBody = z.infer<typeof PublicFeedbackBody>

/**
 * The public form's answer, the same whether the item was stored or the honeypot was filled (nothing stored), so a
 * program filling every field learns nothing; the page thanks the person.
 */
export const PublicFeedbackReceived = z.strictObject({ received: z.literal(true) })
export type PublicFeedbackReceived = z.infer<typeof PublicFeedbackReceived>

export const SubmittedFeedback = z.strictObject({
  item: z.strictObject({ id: Id, key: z.string().regex(FEEDBACK_KEY_PATTERN) }),
})
export type SubmittedFeedback = z.infer<typeof SubmittedFeedback>

/** The inbox's filters: status, theme (an id, or `none`), source, what came in the last `days` days (SHL-2), and a search of title and body. */
const InboxFilterFields = {
  status: z.enum(FEEDBACK_STATUSES).optional(),
  theme: z.union([Id, z.literal('none')]).optional(),
  source: z.enum(FEEDBACK_SOURCES).optional(),
  days: z.coerce.number().int().min(1).max(FEEDBACK_LIMITS.queryDays).optional(),
  query: z.string().trim().min(1).max(FEEDBACK_LIMITS.queryChars).optional(),
}
export const FeedbackListQuery = z.strictObject({
  ...InboxFilterFields,
  limit: z.coerce.number().int().min(1).max(FEEDBACK_LIMITS.pageItems).default(50),
  cursor: z.string().min(1).max(512).optional(),
})
export type FeedbackListQuery = z.infer<typeof FeedbackListQuery>

/**
 * EAS-3: what stands before and after the item `at`, at most `each` of them on each side: in the inbox with these filters, or, with `saidIn`, in what
 * people said in that theme (`specs.themes.reports`), which has no filters.
 */
export const FeedbackAroundQuery = z
  .strictObject({
    ...InboxFilterFields,
    saidIn: Id.optional(),
    at: z.string().regex(FEEDBACK_KEY_PATTERN),
    each: z.coerce.number().int().min(1).max(FEEDBACK_LIMITS.aroundItems).default(10),
  })
  .refine((q) => q.saidIn === undefined || Object.keys(InboxFilterFields).every((filter) => q[filter as keyof typeof InboxFilterFields] === undefined), { path: ['saidIn'], message: 'stands without the filters of the inbox' })
export type FeedbackAroundQuery = z.infer<typeof FeedbackAroundQuery>

/**
 * A triage change. `updatedAt` is the item's `updatedAt` as the person saw it: when someone changed the item since,
 * nothing changes and the answer is 409 `version_conflict` with the item as it is now (`details.current`).
 * `duplicateOf` sets the status `duplicate`; a status other than `duplicate` clears it.
 */
export const UpdateFeedbackBody = z
  .strictObject({
    status: z.enum(FEEDBACK_STATUSES).optional(),
    themeId: Id.nullable().optional(),
    duplicateOf: Id.nullable().optional(),
    updatedAt: Timestamp,
  })
  .refine((b) => b.status !== undefined || b.themeId !== undefined || b.duplicateOf !== undefined, { message: 'must change the status, the theme or the duplicate' })
export type UpdateFeedbackBody = z.infer<typeof UpdateFeedbackBody>

// ---- what the routes answer ----

/**
 * Who sent an item. An outsider's `name` and `email` are in the answer only for people who may triage
 * (`feedback.triage`), and so is `personId`, the id a customer's own application says the person has there (BTN-1): it is
 * the application's word, never a member's id. A member who was deleted shows as `deleted: true` with no name. `monitoring`: no
 * person at all, the tool whose alarm it is (BTN-4).
 */
export const FeedbackSubmitter = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('member'), userId: Id.nullable(), displayName: z.string().max(200).nullable(), deleted: z.boolean() }),
  z.strictObject({ kind: z.literal('external'), name: z.string().max(FEEDBACK_LIMITS.nameChars * 4).nullable().optional(), email: z.string().max(FEEDBACK_LIMITS.emailChars * 4).nullable().optional(), personId: z.string().max(400).nullable().optional(), /** FDB-3: they said that the team may write back. */ agreed: z.boolean().optional() }),
  z.strictObject({ kind: z.literal('api_token'), tokenId: Id, userId: Id.nullable(), displayName: z.string().max(200).nullable() }),
  z.strictObject({ kind: z.literal('mcp_client'), clientName: z.string().max(200), userId: Id.nullable(), displayName: z.string().max(200).nullable() }),
  z.strictObject({ kind: z.literal('monitoring'), tool: z.enum(ALARM_TOOLS) }),
])
export type FeedbackSubmitter = z.infer<typeof FeedbackSubmitter>

export const ThemeRef = z.strictObject({ id: Id, key: z.string().regex(THEME_KEY_PATTERN), title: z.string().max(FEEDBACK_LIMITS.themeTitleChars * 4) })
export type ThemeRef = z.infer<typeof ThemeRef>
export const FeedbackRef = z.strictObject({ id: Id, key: z.string().regex(FEEDBACK_KEY_PATTERN), title: z.string().max(FEEDBACK_LIMITS.titleChars * 4) })
export type FeedbackRef = z.infer<typeof FeedbackRef>

/**
 * A link of an item or a theme to a spec or a work item; `title` and `key` are null when the target was deleted. An
 * `external` link (WI-7) has no `toId` and no `key`: its `url`, and the title the person gave it (or null).
 */
export const FeedbackLink = z.strictObject({
  id: Id,
  fromKind: z.enum(FEEDBACK_LINK_FROM_KINDS),
  fromId: Id,
  toKind: z.enum(FEEDBACK_LINK_TO_KINDS),
  toId: Id.nullable(),
  /** The work item's key (`NEX-12`) or the spec's slug. */
  key: z.string().max(200).nullable(),
  title: z.string().max(2000).nullable(),
  /** WI-7: the address of an `external` link; null for the other kinds. */
  url: z.string().max(2048).nullable(),
  createdAt: Timestamp,
})
export type FeedbackLink = z.infer<typeof FeedbackLink>

/** One line of the inbox. */
export const FeedbackSummary = z.strictObject({
  id: Id,
  key: z.string().regex(FEEDBACK_KEY_PATTERN),
  number: z.number().int().min(1),
  projectId: Id,
  title: z.string().max(FEEDBACK_LIMITS.titleChars * 4),
  source: z.enum(FEEDBACK_SOURCES),
  status: z.enum(FEEDBACK_STATUSES),
  theme: ThemeRef.nullable(),
  /** BTN-1: what the person said it is; null where they were not asked. */
  kind: z.enum(FEEDBACK_KINDS).nullable(),
  /** BTN-1: how often the same came, and when it came last. */
  times: z.number().int().min(1),
  lastAt: Timestamp,
  /** BTN-4: for the source `alarm`; null for the others. */
  alarm: FeedbackAlarmSummary.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type FeedbackSummary = z.infer<typeof FeedbackSummary>

/**
 * A file of an item. `uploading` until its bytes were checked (PLT-17's size, type and SHA-256, then this issue's look
 * at the bytes: the declared type, an image's size, no credential in a text file), `ready`, or `refused` with the reason
 * (its file deleted). An item's answer lists the ready ones, and the caller's own that are not ready yet.
 */
export const FeedbackAttachment = z.strictObject({
  id: Id,
  itemId: Id,
  name: AttachmentName,
  contentType: z.string().max(100),
  sizeBytes: z.number().int().min(1),
  status: z.enum(ATTACHMENT_STATUSES),
  refuseReason: z.enum(ATTACHMENT_REFUSALS).nullable(),
  /** From an image's header; null for other files and until the attachment is ready. */
  width: z.number().int().min(1).nullable(),
  height: z.number().int().min(1).nullable(),
  /** `feedbackAttachmentUrl(orgId, itemId, id)`. */
  url: z.string().max(200),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
})
export type FeedbackAttachment = z.infer<typeof FeedbackAttachment>

/** An answer of the team to the person who wrote an item (NXT-1). Nobody outside gets one. */
export const FeedbackReply = z.strictObject({ id: Id, text: z.string().max(FEEDBACK_LIMITS.replyChars), byName: z.string().max(200).nullable(), at: Timestamp })
export type FeedbackReply = z.infer<typeof FeedbackReply>

/** Words of an item quoted in a theme (FB-1): the exact text and where it is in the item's body. */
export const FeedbackQuote = z.strictObject({
  id: Id,
  projectId: Id,
  theme: ThemeRef,
  item: FeedbackRef,
  text: z.string().max(FEEDBACK_QUOTE_LIMITS.textChars * 4),
  /** Where the text starts and ends in the item's body, in UTF-16 code units. */
  start: z.number().int().min(0),
  end: z.number().int().min(1),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
})
export type FeedbackQuote = z.infer<typeof FeedbackQuote>

/**
 * BTN-1: what a message from a customer's own application brought along besides the page, the version, the language and the
 * device (these are in `metadata`): the sender (null once it was deleted), the application's last errors, and the files
 * that were announced and are not here: `not_arrived`, or refused and why.
 */
export const FeedbackFromApplication = z.strictObject({
  sender: z.strictObject({ id: Id, name: z.string().max(400) }).nullable(),
  errors: z.array(z.strictObject({ message: z.string().max(2000), place: z.string().max(2000).nullable() })).max(5),
  missingFiles: z.array(z.strictObject({ name: AttachmentName, contentType: z.string().max(100), reason: z.enum(['not_arrived', ...ATTACHMENT_REFUSALS]) })).max(20),
})
export type FeedbackFromApplication = z.infer<typeof FeedbackFromApplication>

export const FeedbackItem = FeedbackSummary.extend({
  body: z.string().max(FEEDBACK_LIMITS.bodyChars * 4),
  submitter: FeedbackSubmitter,
  metadata: FeedbackMetadata,
  duplicateOf: FeedbackRef.nullable(),
  links: z.array(FeedbackLink).max(200),
  attachments: z.array(FeedbackAttachment).max(FEEDBACK_ATTACHMENT_LIMITS.perItem * 4),
  /** The item's quotes in every theme, in the order they appear in the body (FB-1). */
  quotes: z.array(FeedbackQuote).max(FEEDBACK_QUOTE_LIMITS.perItem),
  /** BTN-1: for the source `application`; null for the others. */
  application: FeedbackFromApplication.nullable(),
  /** BTN-4: for the source `alarm`; null for the others. */
  alarm: FeedbackAlarm.nullable(),
  /** NXT-1: what the team answered to who wrote it, the oldest first; absent without any. */
  replies: z.array(FeedbackReply).max(FEEDBACK_LIMITS.replies).optional(),
})
export type FeedbackItem = z.infer<typeof FeedbackItem>

export const FeedbackPage = Page(FeedbackSummary)
export type FeedbackPage = z.infer<typeof FeedbackPage>
/**
 * EAS-3: the place of an item in the inbox with some filters, or in what people said in a theme, in the order of that list. `ahead` items stand
 * before its place, also when the item itself is not in the list (any more): then `isIn` is false. `previous` and `next` begin with the nearest one.
 */
export const FeedbackAround = z.strictObject({
  total: z.number().int().min(0),
  ahead: z.number().int().min(0),
  isIn: z.boolean(),
  previous: z.array(FeedbackRef).max(FEEDBACK_LIMITS.aroundItems),
  next: z.array(FeedbackRef).max(FEEDBACK_LIMITS.aroundItems),
})
export type FeedbackAround = z.infer<typeof FeedbackAround>
export const FeedbackAnswer = z.strictObject({ item: FeedbackItem })
export type FeedbackAnswer = z.infer<typeof FeedbackAnswer>
/** FDB-3: the item without its sender, and on how many items of the project the same address stood. */
export const ForgottenSender = z.strictObject({ item: FeedbackItem, items: z.number().int().min(0) })
export type ForgottenSender = z.infer<typeof ForgottenSender>

// ---- themes ----

export const ThemeCounts = z.strictObject({
  total: z.number().int().min(0),
  ...(Object.fromEntries(FEEDBACK_STATUSES.map((s) => [s, z.number().int().min(0)])) as Record<FeedbackStatus, z.ZodNumber>),
})
export type ThemeCounts = z.infer<typeof ThemeCounts>

/** FB-2: the feature document a theme concerns (a live feature of its project; null when none, or it is in the trash). */
export const ThemeFeature = z.strictObject({ id: Id, name: z.string().max(400), title: z.string().max(1000) })
export type ThemeFeature = z.infer<typeof ThemeFeature>
/** FB-2: who owns a theme: their name (null when they have none), and whether they left the organisation since. */
export const ThemeAssignee = z.strictObject({ userId: Id, name: z.string().max(200).nullable(), former: z.boolean() })
export type ThemeAssignee = z.infer<typeof ThemeAssignee>

export const Theme = z.strictObject({
  id: Id,
  key: z.string().regex(THEME_KEY_PATTERN),
  number: z.number().int().min(1),
  projectId: Id,
  title: z.string().max(FEEDBACK_LIMITS.themeTitleChars * 4),
  description: z.string().max(FEEDBACK_LIMITS.themeDescriptionChars * 4).nullable(),
  status: z.enum(THEME_STATUSES),
  /** FB-2: what kind of ask it is (null: not set). */
  type: z.enum(THEME_TYPES).nullable(),
  /** FB-2: how important it is (the work item priorities; `none` until set). */
  priority: z.enum(WORK_ITEM_PRIORITIES),
  feature: ThemeFeature.nullable(),
  assignee: ThemeAssignee.nullable(),
  /** FB-2: the theme's labels, by name. */
  labels: z.array(WorkItemLabel).max(FEEDBACK_LIMITS.themeLabels),
  /** FB-2: the theme has a brief (its text is in the theme's own answer). */
  hasBrief: z.boolean(),
  /** SCP-8: how far its business case is; null for a theme without one. */
  caseState: z.enum(THEME_CASE_STATES).nullable(),
  /** FDB-1: what the agent says it is (known, new, a bug, back again, not clear); null until it looked. */
  verdict: z.enum(THEME_VERDICTS).nullable(),
  /** FDB-2: the people behind it (`ThemeOften`), and those who wrote in the last seven days. */
  people: z.number().int().min(0),
  peopleThisWeek: z.number().int().min(0),
  /** BTN-4: how often the alarms among its feedback came together, and when last; null without one. */
  alarms: z.strictObject({ times: z.number().int().min(1), lastAt: Timestamp }).nullable(),
  /** FDB-2: what asks for it already; null when nothing does. */
  cover: ThemeCover.nullable(),
  /** FDB-2: what somebody decided should happen with it; null while the question is open. */
  answered: ThemeAnswered.nullable(),
  /** FDB-3: since when it is live; null when it is not (any more). */
  liveSince: Timestamp.nullable(),
  /** FDB-3: it was live and is reported again, and is not live since. */
  cameBack: z.boolean(),
  /** The theme's items by status. */
  counts: ThemeCounts,
  /** How many quotes back the theme (FB-1). */
  quoteCount: z.number().int().min(0),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type Theme = z.infer<typeof Theme>

export const ThemeDetail = Theme.extend({
  /** FB-2: the brief of the evidence, Markdown (null: none yet). */
  brief: z.string().max(FEEDBACK_LIMITS.themeBriefBytes).nullable(),
  links: z.array(FeedbackLink).max(200),
  /** SCP-8: its business case, with every decision about it (null: none yet). */
  case: ThemeCaseDetail.nullable(),
  /** SCP-8: cases are on for the caller (`specs.theme_cases`): one can be started, written and decided. */
  casesOn: z.boolean(),
  /** FDB-1: the whole verdict, whether the agent is looking into it now, and why the last look ended without one. */
  look: ThemeVerdictState,
  /** FDB-2: what should happen with it: the answer that counts, what may be answered, and how often people wrote. */
  next: ThemeNext,
  /** FDB-3: whether it is live, whether it came back, and who was told and who can be. */
  live: ThemeLiveState,
})
export type ThemeDetail = z.infer<typeof ThemeDetail>

/**
 * The themes list's filters (FB-2 adds all but `status`): `type` and `feature` take `none` (not set), `assignee` takes
 * `none` (unassigned) or `me`, `label` a label's name (any case). `key`: the one theme with this key.
 */
export const ThemesQuery = z.strictObject({
  key: z.string().max(20).regex(THEME_KEY_PATTERN).optional(),
  status: z.enum(THEME_STATUSES).optional(),
  sort: z.enum(THEME_SORTS).optional(),
  type: z.union([z.enum(THEME_TYPES), z.literal('none')]).optional(),
  priority: z.enum(WORK_ITEM_PRIORITIES).optional(),
  feature: z.union([Id, z.literal('none')]).optional(),
  assignee: z.union([Id, z.literal('none'), z.literal('me')]).optional(),
  label: LabelName.optional(),
})
export type ThemesQuery = z.infer<typeof ThemesQuery>
/** Themes of one answer. */
export const THEMES_LISTED_MAX = 1_000
export const ThemeList = z.strictObject({
  items: z.array(Theme).max(THEMES_LISTED_MAX),
  /** So many more match: shipped and archived ones are left out first, then the oldest. */
  more: z.number().int().min(1).optional(),
  /** FB-2: every label the project's themes have (whatever the filters), by name: the choices of the Label filter. */
  labels: z.array(WorkItemLabel).max(WORK_ITEM_LIMITS.labelsPerProject),
})
export type ThemeList = z.infer<typeof ThemeList>
export const ThemeAnswer = z.strictObject({ theme: ThemeDetail })
export type ThemeAnswer = z.infer<typeof ThemeAnswer>

/** Checked by the handler with `checkThemeFields` (422 `invalid_feedback` naming the field). */
const ThemeTitle = Loose(FEEDBACK_LIMITS.themeTitleChars)
const ThemeDescription = Loose(FEEDBACK_LIMITS.themeDescriptionChars)
const ThemeBrief = z.string().max(FEEDBACK_LIMITS.themeBriefBytes * 2)
/** FB-2: a theme's labels by name (the same name twice, in any case, is refused). */
const ThemeLabelNames = z
  .array(LabelName)
  .max(FEEDBACK_LIMITS.themeLabels)
  .refine((names) => new Set(names.map((n) => n.toLowerCase())).size === names.length, { message: 'must not repeat a label' })

export const CreateThemeBody = z.strictObject({ title: ThemeTitle, description: ThemeDescription.nullable().optional() })
export type CreateThemeBody = z.infer<typeof CreateThemeBody>
/**
 * A theme's change: only the fields given change. FB-2's fields: `type` and `featureId` and `assigneeId` take null
 * (clear it), `labels` replaces the theme's labels (empty: none), while `labelsAdd` and `labelsRemove` change only the
 * labels they name and leave a colleague's alone; `brief` null or blank clears it. `briefWas` is the brief the writer
 * started from: when it is another by now the answer is 409 `stale` and nothing changes. A feature must be a
 * live feature document of the theme's project and an assignee a member of it who may triage feedback (422
 * `validation_failed` naming the field otherwise); the brief over 8 KB answers 422 `invalid_feedback`.
 */
export const UpdateThemeBody = z
  .strictObject({
    title: ThemeTitle.optional(),
    description: ThemeDescription.nullable().optional(),
    status: z.enum(THEME_STATUSES).optional(),
    type: z.enum(THEME_TYPES).nullable().optional(),
    priority: z.enum(WORK_ITEM_PRIORITIES).optional(),
    featureId: Id.nullable().optional(),
    assigneeId: Id.nullable().optional(),
    labels: ThemeLabelNames.optional(),
    labelsAdd: ThemeLabelNames.optional(),
    labelsRemove: ThemeLabelNames.optional(),
    brief: ThemeBrief.nullable().optional(),
    briefWas: ThemeBrief.nullable().optional(),
    /** What the person saw of the title and the description: when somebody else wrote something else since, nothing changes, 409 `conflict` with the reason `changed_meanwhile` and what stands there `now`. */
    was: z.strictObject({ title: z.string().max(10_000).optional(), description: z.string().max(100_000).nullable().optional() }).optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'briefWas' && k !== 'was'), { message: 'must change something' })
  .refine((b) => b.labels === undefined || (b.labelsAdd === undefined && b.labelsRemove === undefined), { message: 'must not both replace the labels and add or remove some', path: ['labels'] })
export type UpdateThemeBody = z.infer<typeof UpdateThemeBody>

/** The work item made from a theme: its key and id (the theme now links to it). */
export const ThemeWorkItemAnswer = z.strictObject({ workItem: z.strictObject({ id: Id, key: z.string().max(16) }), link: FeedbackLink })
/**
 * The ids of the theme's links that the person saw beside the button. Has the theme got another one to a work item (a
 * spec) since, nothing is made: 409 `conflict`, `details.reason: "made_meanwhile"`.
 */
const SeenLinks = z.array(Id).max(200)
export const CreateThemeWorkItemBody = z.strictObject({ seen: SeenLinks.optional() })
export const CreateThemeSpecBody = z.strictObject({ type: SpecTypeSchema.default('feature'), seen: SeenLinks.optional() })
export const ThemeSpecAnswer = z.strictObject({ spec: z.strictObject({ id: Id, slug: z.string().max(200) }), link: FeedbackLink })

export const CreateFeedbackLinkBody = z.discriminatedUnion('toKind', [
  z.strictObject({
    fromKind: z.enum(FEEDBACK_LINK_FROM_KINDS),
    fromId: Id,
    toKind: z.enum(['spec', 'work_item']),
    toId: Id,
  }),
  z.strictObject({
    fromKind: z.enum(FEEDBACK_LINK_FROM_KINDS),
    fromId: Id,
    toKind: z.literal('external'),
    /** WI-7: an `https` address with a host (no user name or password); `http:` and `javascript:` are refused. */
    url: ExternalUrl,
    title: ExternalLinkTitle.optional(),
  }),
])
export type CreateFeedbackLinkBody = z.infer<typeof CreateFeedbackLinkBody>
export const FeedbackLinkAnswer = z.strictObject({ link: FeedbackLink })

/** A quote to add: the item, the exact words and where they are in its body (checked by the handler with `checkQuoteFields`). */
export const CreateThemeQuoteBody = z.strictObject({
  itemId: Id,
  text: Loose(FEEDBACK_QUOTE_LIMITS.textChars),
  start: z.number().int().min(0).max(FEEDBACK_QUOTE_LIMITS.maxOffset),
  end: z.number().int().min(1).max(FEEDBACK_QUOTE_LIMITS.maxOffset),
})
export type CreateThemeQuoteBody = z.infer<typeof CreateThemeQuoteBody>
export const FeedbackQuoteAnswer = z.strictObject({ quote: FeedbackQuote })
export type FeedbackQuoteAnswer = z.infer<typeof FeedbackQuoteAnswer>
/** A theme's quotes, newest first (at most `FEEDBACK_QUOTE_LIMITS.themePage`), and how many it has. */
export const ThemeQuoteList = z.strictObject({ quotes: z.array(FeedbackQuote).max(FEEDBACK_QUOTE_LIMITS.themePage), total: z.number().int().min(0) })
export type ThemeQuoteList = z.infer<typeof ThemeQuoteList>

// ---- the form ----

/** The form's settings, for people who may triage (its link is `/f/<orgId>/<token>` on the web app). */
export const FeedbackFormSettings = z.strictObject({
  enabled: z.boolean(),
  allowAnonymous: z.boolean(),
  intro: z.string().max(FEEDBACK_LIMITS.formIntroChars * 4).nullable(),
  token: z.string().regex(FEEDBACK_FORM_TOKEN_PATTERN),
  /** FDB-3: when what somebody told us is live, they are told without a person who presses Send. */
  tellByItself: z.boolean(),
  /** FDB-3: somebody sent such a message in this project before: only then may the next ones go out by themselves. */
  toldBefore: z.boolean(),
  updatedAt: Timestamp.nullable(),
})
export type FeedbackFormSettings = z.infer<typeof FeedbackFormSettings>

export const UpdateFeedbackFormBody = z
  .strictObject({
    enabled: z.boolean().optional(),
    allowAnonymous: z.boolean().optional(),
    /** Checked by the handler with `checkFormIntro`. */
    intro: Loose(FEEDBACK_LIMITS.formIntroChars).nullable().optional(),
    /** FDB-3: true needs a message that a person sent in this project before (409 `conflict` otherwise). */
    tellByItself: z.boolean().optional(),
    /** What the person saw of what they change. When somebody else has written something else there since, nothing happens: 409 `changed_meanwhile`, with what stands there `now`. */
    was: z.strictObject({ intro: Loose(FEEDBACK_LIMITS.formIntroChars).nullable().optional() }).optional(),
  })
  .refine((b) => Object.keys(b).some((key) => key !== 'was'), { message: 'must change something' })
export type UpdateFeedbackFormBody = z.infer<typeof UpdateFeedbackFormBody>

/** What the signed-out page shows: the project's name, the intro text, and whether it needs a sign-in. */
export const PublicFeedbackForm = z.strictObject({
  projectName: z.string().max(200),
  intro: z.string().max(FEEDBACK_LIMITS.formIntroChars * 4).nullable(),
  allowAnonymous: z.boolean(),
})
export type PublicFeedbackForm = z.infer<typeof PublicFeedbackForm>

// ---- Suggest themes (M3) ----

export const THEME_PROPOSAL_STATES = ['open', 'accepted', 'rejected', 'stale'] as const
export type ThemeProposalState = (typeof THEME_PROPOSAL_STATES)[number]
/** The most proposals one Suggest themes job makes (it reads at most 200 items, one proposal each). */
export const THEME_PROPOSALS_MAX = 200

/** What the agent proposed for one New item: an existing theme (`theme`), or a new one it named (`newTheme`). */
export const ThemeProposal = z.strictObject({
  id: Id,
  jobId: Id,
  projectId: Id,
  /** The item as it is now. */
  item: FeedbackRef.extend({ status: z.enum(FEEDBACK_STATUSES) }),
  /** The existing theme proposed, or the theme an accept made from `newTheme`; null for a new theme not yet made. */
  theme: ThemeRef.nullable(),
  /** A new theme the agent named (`new:1`), plain text; the first accept that needs it creates it. */
  newTheme: z
    .strictObject({
      ref: z.string().regex(/^new:[1-9][0-9]{0,2}$/),
      title: z.string().max(FEEDBACK_LIMITS.themeTitleChars * 4),
      description: z.string().max(FEEDBACK_LIMITS.themeDescriptionChars * 4),
    })
    .nullable(),
  /** `stale` also when the proposal is open and its item was triaged since the job started. */
  state: z.enum(THEME_PROPOSAL_STATES),
  decidedBy: Id.nullable(),
  decidedAt: Timestamp.nullable(),
  createdAt: Timestamp,
})
export type ThemeProposal = z.infer<typeof ThemeProposal>

export const ThemeProposalList = z.strictObject({ proposals: z.array(ThemeProposal).max(THEME_PROPOSALS_MAX) })
export type ThemeProposalList = z.infer<typeof ThemeProposalList>
export const ThemeProposalAnswer = z.strictObject({ proposal: ThemeProposal })
export type ThemeProposalAnswer = z.infer<typeof ThemeProposalAnswer>
export const AcceptAllThemeProposalsAnswer = z.strictObject({
  /** How many this call accepted (stale and decided ones are left as they are). */
  accepted: z.number().int().min(0),
  proposals: z.array(ThemeProposal).max(THEME_PROPOSALS_MAX),
})
export type AcceptAllThemeProposalsAnswer = z.infer<typeof AcceptAllThemeProposalsAnswer>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ItemParams = z.strictObject({ orgId: Id, itemId: Id })
/** One file to attach: what the upload will carry (PLT-17 checks the bytes against it). */
export const CreateFeedbackAttachmentBody = z.strictObject({
  name: NewAttachmentName,
  contentType: AttachmentMediaType,
  /** At most `FEEDBACK_ATTACHMENT_LIMITS.maxBytes`; a larger size is 413 `payload_too_large`. */
  sizeBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sha256: Sha256Hex,
})
export type CreateFeedbackAttachmentBody = z.infer<typeof CreateFeedbackAttachmentBody>

/**
 * The attachment (`uploading`) and PLT-17's signed `PUT` (15 minutes, bound to the size and type). After the PUT, the
 * uploader calls `specs.feedback.completeAttachment` (or PLT-17's `objects.complete` from the web app).
 */
export const FeedbackAttachmentUpload = z.strictObject({
  attachment: FeedbackAttachment,
  upload: z.strictObject({
    url: z.string().max(8192),
    method: z.literal('PUT'),
    headers: z.record(z.string().max(64), z.string().max(1024)),
    expiresAt: Timestamp,
  }),
  objectId: Id,
})
export type FeedbackAttachmentUpload = z.infer<typeof FeedbackAttachmentUpload>

export const FeedbackAttachmentAnswer = z.strictObject({ attachment: FeedbackAttachment })
export type FeedbackAttachmentAnswer = z.infer<typeof FeedbackAttachmentAnswer>

const ThemeParams = z.strictObject({ orgId: Id, themeId: Id })
const AttachmentParams = z.strictObject({ orgId: Id, itemId: Id, attachmentId: Id })
/** The token is checked against its pattern in the handler (404 for anything else), so a wrong one says nothing. */
const FormParams = z.strictObject({ orgId: Id, token: z.string().min(1).max(128) })
const JobParams = z.strictObject({ orgId: Id, jobId: Id })
const ProposalParams = z.strictObject({ orgId: Id, proposalId: Id })

export const SPECS_FEEDBACK_ROUTES = {
  'specs.feedback.submit': defineRoute({
    id: 'specs.feedback.submit',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback',
    params: ProjectParams,
    body: SubmitFeedbackBody,
    response: SubmittedFeedback,
    status: 201,
    auth: 'session_or_token',
    scopes: ['feedback:write'],
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 256 * 1024,
  }),
  'specs.feedback.list': defineRoute({
    id: 'specs.feedback.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback',
    params: ProjectParams,
    query: FeedbackListQuery,
    response: FeedbackPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedback.around': defineRoute({
    id: 'specs.feedback.around',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback-around',
    params: ProjectParams,
    query: FeedbackAroundQuery,
    response: FeedbackAround,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedback.get': defineRoute({
    id: 'specs.feedback.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/feedback/:itemId',
    params: ItemParams,
    response: FeedbackAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedback.update': defineRoute({
    id: 'specs.feedback.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/feedback/:itemId',
    params: ItemParams,
    body: UpdateFeedbackBody,
    response: FeedbackAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedback.forgetSender': defineRoute({
    id: 'specs.feedback.forgetSender',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/feedback/:itemId/sender',
    params: ItemParams,
    response: ForgottenSender,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedback.form': defineRoute({
    id: 'specs.feedback.form',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback-form',
    params: ProjectParams,
    response: FeedbackFormSettings,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedback.updateForm': defineRoute({
    id: 'specs.feedback.updateForm',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback-form',
    params: ProjectParams,
    body: UpdateFeedbackFormBody,
    response: FeedbackFormSettings,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedback.rotateForm': defineRoute({
    id: 'specs.feedback.rotateForm',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback-form/rotate',
    params: ProjectParams,
    response: FeedbackFormSettings,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedback.publicForm': defineRoute({
    id: 'specs.feedback.publicForm',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/feedback-forms/:token',
    params: FormParams,
    response: PublicFeedbackForm,
    auth: 'public',
    scope: 'org',
  }),
  'specs.feedback.publicSubmit': defineRoute({
    id: 'specs.feedback.publicSubmit',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/feedback-forms/:token',
    params: FormParams,
    body: PublicFeedbackBody,
    response: PublicFeedbackReceived,
    status: 201,
    auth: 'public',
    scope: 'org',
    idempotency: { refuse: 'a public form post is sent once by a browser; a retry is a new item, which the per-address limit bounds' },
    maxBodyBytes: 128 * 1024,
  }),
  'specs.themes.list': defineRoute({
    id: 'specs.themes.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/themes',
    params: ProjectParams,
    query: ThemesQuery,
    response: ThemeList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themes.create': defineRoute({
    id: 'specs.themes.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/themes',
    params: ProjectParams,
    body: CreateThemeBody,
    response: ThemeAnswer,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.themes.get': defineRoute({
    id: 'specs.themes.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/themes/:themeId',
    params: ThemeParams,
    response: ThemeAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themes.update': defineRoute({
    id: 'specs.themes.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/themes/:themeId',
    params: ThemeParams,
    body: UpdateThemeBody,
    response: ThemeAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themes.live': defineRoute({
    id: 'specs.themes.live',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/themes/:themeId/live',
    params: ThemeParams,
    body: MarkThemeLiveBody,
    response: ThemeAnswer,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.themes.notLive': defineRoute({
    id: 'specs.themes.notLive',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/themes/:themeId/live',
    params: ThemeParams,
    response: ThemeAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themes.tell': defineRoute({
    id: 'specs.themes.tell',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/themes/:themeId/live/message',
    params: ThemeParams,
    body: TellThemeLiveBody,
    response: ThemeAnswer,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.themes.holdMessage': defineRoute({
    id: 'specs.themes.holdMessage',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/themes/:themeId/live/message',
    params: ThemeParams,
    response: ThemeAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themes.createWorkItem': defineRoute({
    id: 'specs.themes.createWorkItem',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/themes/:themeId/work-items',
    params: ThemeParams,
    body: CreateThemeWorkItemBody.optional(),
    response: ThemeWorkItemAnswer,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.themes.createSpec': defineRoute({
    id: 'specs.themes.createSpec',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/themes/:themeId/specs',
    params: ThemeParams,
    body: CreateThemeSpecBody,
    response: ThemeSpecAnswer,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.feedbackLinks.create': defineRoute({
    id: 'specs.feedbackLinks.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/feedback-links',
    params: z.strictObject({ orgId: Id }),
    body: CreateFeedbackLinkBody,
    response: FeedbackLinkAnswer,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.feedbackLinks.delete': defineRoute({
    id: 'specs.feedbackLinks.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/feedback-links/:linkId',
    params: z.strictObject({ orgId: Id, linkId: Id }),
    response: z.strictObject({ deleted: z.literal(true) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.themeQuotes.list': defineRoute({
    id: 'specs.themeQuotes.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/themes/:themeId/quotes',
    params: ThemeParams,
    response: ThemeQuoteList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themeQuotes.create': defineRoute({
    id: 'specs.themeQuotes.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/themes/:themeId/quotes',
    params: ThemeParams,
    body: CreateThemeQuoteBody,
    response: FeedbackQuoteAnswer,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.themeQuotes.delete': defineRoute({
    id: 'specs.themeQuotes.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/feedback-quotes/:quoteId',
    params: z.strictObject({ orgId: Id, quoteId: Id }),
    response: z.strictObject({ deleted: z.literal(true) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedback.addAttachment': defineRoute({
    id: 'specs.feedback.addAttachment',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/feedback/:itemId/attachments',
    params: ItemParams,
    body: CreateFeedbackAttachmentBody,
    response: FeedbackAttachmentUpload,
    status: 201,
    auth: 'session_or_token',
    scopes: ['feedback:write'],
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.feedback.completeAttachment': defineRoute({
    id: 'specs.feedback.completeAttachment',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/feedback/:itemId/attachments/:attachmentId/complete',
    params: AttachmentParams,
    response: FeedbackAttachmentAnswer,
    auth: 'session_or_token',
    scopes: ['feedback:write'],
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.feedback.readAttachment': defineRoute({
    id: 'specs.feedback.readAttachment',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/feedback/:itemId/attachments/:attachmentId',
    params: AttachmentParams,
    response: { kind: 'redirect' },
    status: 302,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedback.suggestThemes': defineRoute({
    id: 'specs.feedback.suggestThemes',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback/suggest-themes',
    params: ProjectParams,
    response: AgentJobAnswer,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.themeProposals.list': defineRoute({
    id: 'specs.themeProposals.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-jobs/:jobId/theme-proposals',
    params: JobParams,
    response: ThemeProposalList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themeProposals.accept': defineRoute({
    id: 'specs.themeProposals.accept',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/theme-proposals/:proposalId/accept',
    params: ProposalParams,
    response: ThemeProposalAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themeProposals.reject': defineRoute({
    id: 'specs.themeProposals.reject',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/theme-proposals/:proposalId/reject',
    params: ProposalParams,
    response: ThemeProposalAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.themeProposals.acceptAll': defineRoute({
    id: 'specs.themeProposals.acceptAll',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-jobs/:jobId/theme-proposals/accept-all',
    params: JobParams,
    response: AcceptAllThemeProposalsAnswer,
    auth: 'session',
    scope: 'org',
  }),
} as const
