/**
 * Feedback from a customer's own application (BTN-1): a sender is one place the feedback button stands in (a shop, a phone
 * app, a staging copy), with a key that anybody may read in the page's source and that can do nothing but send.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-senders      specs.feedbackSenders.list          feedback.read (the keys only for feedback.triage)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-senders      specs.feedbackSenders.create        feedback.triage
 * PATCH  /api/v1/orgs/:orgId/feedback-senders/:senderId                     specs.feedbackSenders.update        feedback.triage
 * DELETE /api/v1/orgs/:orgId/feedback-senders/:senderId                     specs.feedbackSenders.delete        feedback.triage
 * POST   /api/v1/orgs/:orgId/feedback-senders/:senderId/key                 specs.feedbackSenders.changeKey     feedback.triage
 * POST   /api/v1/orgs/:orgId/feedback-senders/:senderId/secret              specs.feedbackSenders.makeSecret    feedback.triage
 * DELETE /api/v1/orgs/:orgId/feedback-senders/:senderId/secret              specs.feedbackSenders.removeSecret  feedback.triage
 * POST   /api/v1/orgs/:orgId/feedback-senders/:senderId/work-item           specs.feedbackSenders.workItem      feedback.triage (and workItem.write)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-tests        specs.feedbackSenders.tests         feedback.read
 * POST   /api/v1/feedback/:key                                              specs.feedback.send                 public (the sender's key)
 * PUT    /api/v1/feedback/:key/files/:token                                 specs.feedback.sendFile             public (the sender's key and a one-time address)
 *
 * The two public routes answer CORS to the sender's allowed addresses only, read and set no cookie, and store nothing for a
 * wrong key, a sender that is switched off (both 404), another address (403), a message over a limit (413, 422) or too many
 * of them (429). See docs/specs/feedback.md#from-your-own-application.
 *
 * BTN-3: a sender knows how its button looks (`look`), which is what its two lines say, and the work item that was made of it for
 * an agent. A message with `test: true` is no feedback: it stands on the page Connect for a day and nowhere else.
 *
 * A sender also knows which address tried last and is not on its list (`refusedFrom`), so that somebody hears of an application whose people
 * cannot send.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, noBidiControls, Timestamp, BIDI_CONTROLS_MESSAGE, withoutBidiControls } from './common.ts'
import {
  checkFeedbackPerson,
  checkFeedbackText,
  FEEDBACK_ATTACHMENT_LIMITS,
  FEEDBACK_ATTACHMENT_TYPES,
  FEEDBACK_KINDS,
  FEEDBACK_LIMITS,
  FeedbackMetadata,
  type FeedbackFieldProblem,
} from './specs-feedback.ts'

export const FEEDBACK_SENDER_LIMITS = {
  /** Senders one project has. */
  perProject: 20,
  nameChars: 100,
  /** Addresses one sender may send from. */
  addresses: 10,
  addressChars: 300,
  /** Messages one sender takes from one address an hour, and in a UTC day from everybody. */
  perAddressAnHour: 10,
  perDay: 1000,
  /** What the files of one sender's messages may add up to in a UTC day. */
  fileBytesPerDay: 500 * 1024 * 1024,
  /** What the button and its window say, in characters. */
  labelChars: 40,
  headingChars: 80,
  /** The CSS selectors of what a picture must not show. */
  privateChars: 1000,
  /** How long a test message is kept, and how many of the newest a project's page lists. */
  testHours: 24,
  /** How long an address that was refused is still told of. */
  refusedDays: 7,
  testsListed: 10,
} as const

export const SENT_FEEDBACK_LIMITS = {
  textChars: 4000,
  /** Cut to this, not refused: what a script says about the page must never cost a person their words. */
  pageChars: 500,
  versionChars: 100,
  deviceChars: 200,
  languageChars: 35,
  personChars: 100,
  errors: 5,
  errorChars: 500,
  /** One picture, and two other files of the kinds a feedback item takes. */
  pictureBytes: 5 * 1024 * 1024,
  otherFiles: 2,
  otherFileBytes: FEEDBACK_ATTACHMENT_LIMITS.maxBytes,
  /** How long a one-time address for a file is good. */
  uploadMinutes: 60,
  /** The same words from the same sender within this are one item, counted twice. */
  sameWithinSeconds: 60,
  /** The whole message. */
  bodyBytes: 128 * 1024,
  /** How far a signature's time may be from ours. */
  signatureSeconds: 300,
} as const

export const SENT_PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

/** `nfb_`, then the organisation's id (16 bytes) and 24 random bytes in base64url. Not a secret: it stands in a page. */
export const FEEDBACK_KEY_OF_SENDER = /^nfb_[A-Za-z0-9_-]{54}$/
/** The second key, which stays on the customer's server: 32 random bytes. */
export const FEEDBACK_SENDER_SECRET = /^nfs_[A-Za-z0-9_-]{43}$/
/** `t=<Unix seconds>,v1=<HMAC-SHA256 of "<t>.<the body>" with the secret key, in hex>` */
export const FEEDBACK_SIGNATURE_HEADER = 'X-Nexgile-Signature'

// ---- addresses ----

export type SenderAddressProblem = 'empty' | 'not_an_address' | 'not_https' | 'wildcard' | 'credentials' | 'too_long'

const LOCAL = /^(?:localhost|127\.0\.0\.1|\[::1\])$/
/** An address of the developer's own machine, which may be `http`. */
export const isDevelopmentAddress = (address: string): boolean => LOCAL.test(hostOf(address))
const hostOf = (address: string): string => /^https?:\/\/(\[[^\]]*\]|[^:/]*)/i.exec(address)?.[1]?.toLowerCase() ?? ''

/**
 * What a person typed as an allowed address, in the form a browser says it in `Origin`: `https://shop.example`, with a port
 * when it is not the usual one, in small letters, without a path. `shop.example` gets its `https://`; `*.` in front stands
 * for one more level (`https://*.shop.example`: `www.shop.example`, not `shop.example` or `a.b.shop.example`). `http` only
 * for the developer's own machine.
 */
export function senderAddress(typed: string): { ok: true; address: string } | { ok: false; problem: SenderAddressProblem } {
  const no = (problem: SenderAddressProblem) => ({ ok: false as const, problem })
  let text = typed.trim()
  if (!text) return no('empty')
  if (text.length > FEEDBACK_SENDER_LIMITS.addressChars * 4 || /\s/.test(text)) return no('not_an_address')
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(text)?.[1]?.toLowerCase()
  if (!scheme) {
    text = text.replace(/^\/\//, '')
    text = `${/^(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(text) ? 'http' : 'https'}://${text}`
  } else if (scheme !== 'https' && scheme !== 'http') return no('not_https')
  const [, protocol, wild, rest] = /^(https?):\/\/(\*\.)?(.*)$/is.exec(text) as unknown as [string, string, string | undefined, string]
  let url: URL
  try {
    url = new URL(`${protocol}://${rest}`)
  } catch {
    return no('not_an_address')
  }
  // without `https://` it is somebody's email address, not a password in an address
  if (url.username || url.password) return no(scheme ? 'credentials' : 'not_an_address')
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (host.includes('*')) return no('wildcard')
  const local = LOCAL.test(host)
  const ip = host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host)
  if (wild && (local || ip || !host.includes('.'))) return no('wildcard')
  if (!host || host.split('.').some((label) => !label) || (!local && !ip && !host.includes('.'))) return no('not_an_address')
  if (url.protocol !== 'https:' && !local) return no('not_https')
  const address = `${url.protocol}//${wild ? '*.' : ''}${host}${url.port ? `:${url.port}` : ''}`
  return address.length > FEEDBACK_SENDER_LIMITS.addressChars ? no('too_long') : { ok: true, address }
}

/** The allowed address that covers `origin` (a request's `Origin`), or null: for none, `null` and anything that is no web origin. */
export function matchingAddress(addresses: readonly string[], origin: string | null | undefined): string | null {
  if (!origin || !/^https?:\/\/[^/?#@\s\\*]+$/i.test(origin)) return null
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  const port = url.port ? `:${url.port}` : ''
  const parent = host.slice(host.indexOf('.') + 1)
  for (const address of addresses) {
    if (address === `${url.protocol}//${host}${port}`) return address
    if (host.indexOf('.') > 0 && address === `${url.protocol}//*.${parent}${port}`) return address
  }
  return null
}

// ---- senders ----

const SenderName = z.string().trim().min(1).max(FEEDBACK_SENDER_LIMITS.nameChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).refine((v) => !/[\u0000-\u001F\u007F]/.test(v), { message: 'must be one line' })
const ADDRESS_WORDS: Record<SenderAddressProblem, string> = {
  empty: 'must not be empty',
  not_an_address: 'must be the address of a website, such as https://shop.example',
  not_https: 'must start with https:// (http:// only for localhost)',
  wildcard: 'may have *. only in front, for one level: https://*.shop.example',
  credentials: 'must not hold a user name or a password',
  too_long: `must be at most ${FEEDBACK_SENDER_LIMITS.addressChars} characters`,
}
/** Allowed addresses as typed; the answer has them as `senderAddress` writes them, each once. */
const SenderAddresses = z
  .array(z.string().max(FEEDBACK_SENDER_LIMITS.addressChars * 4))
  .max(FEEDBACK_SENDER_LIMITS.addresses)
  .superRefine((list, c) => {
    list.forEach((typed, i) => {
      const read = senderAddress(typed)
      if (!read.ok) c.addIssue({ code: 'custom', path: [i], message: ADDRESS_WORDS[read.problem] })
    })
  })

/** The languages of the button's own words (`LANGUAGES` of packages/feedback-button). */
export const SENDER_LANGUAGES = ['en', 'de', 'es', 'fr', 'hi', 'ar'] as const
export type SenderLanguage = (typeof SENDER_LANGUAGES)[number]
export const SENDER_POSITIONS = ['left', 'right'] as const
export const SENDER_PICTURES = ['drawn', 'off'] as const

const LookWords = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
    .refine((v) => !/[\u0000-\u001F\u007F]/.test(v), { message: 'must be one line' })
    .nullable()

/** What was chosen for the button; null: as the page is, or the button's own words. Each stands in the two lines as an attribute. */
export const SenderLook = z.strictObject({
  language: z.enum(SENDER_LANGUAGES).nullable(),
  color: z.string().regex(/^#[0-9a-f]{6}$/, { message: 'must be a colour such as #0f62fe' }).nullable(),
  position: z.enum(SENDER_POSITIONS).nullable(),
  label: LookWords(FEEDBACK_SENDER_LIMITS.labelChars),
  heading: LookWords(FEEDBACK_SENDER_LIMITS.headingChars),
  /** `drawn`: nobody is asked for a picture of the tab. `off`: no pictures. Null: a picture of the tab, or a drawn one. */
  picture: z.enum(SENDER_PICTURES).nullable(),
  /** CSS selectors of what a picture must not show, besides what the button knows by itself. */
  private: LookWords(FEEDBACK_SENDER_LIMITS.privateChars),
})
export type SenderLook = z.infer<typeof SenderLook>
export const PLAIN_LOOK: SenderLook = Object.freeze({ language: null, color: null, position: null, label: null, heading: null, picture: null, private: null })

/** The work item an agent adds the button with. `open`: nobody finished or canceled it, so a second one is not made. */
export const FeedbackSenderWorkItem = z.strictObject({ id: Id, key: z.string().max(24), title: z.string().max(2000), status: z.string().max(40), open: z.boolean() })
export type FeedbackSenderWorkItem = z.infer<typeof FeedbackSenderWorkItem>

export const FeedbackSender = z.strictObject({
  id: Id,
  projectId: Id,
  name: z.string().max(FEEDBACK_SENDER_LIMITS.nameChars * 4),
  /** Stands in the page's source. Null for people who may not change senders (`feedback.triage`). */
  key: z.string().regex(FEEDBACK_KEY_OF_SENDER).nullable(),
  addresses: z.array(z.string().max(FEEDBACK_SENDER_LIMITS.addressChars)).max(FEEDBACK_SENDER_LIMITS.addresses),
  enabled: z.boolean(),
  /** When its secret key for signed messages was made; null without one. */
  secretMadeAt: Timestamp.nullable(),
  keyMadeAt: Timestamp,
  look: SenderLook,
  /** When the first message came from the application; a test that was sent on the page Connect itself is none. */
  firstHeardAt: Timestamp.nullable(),
  /** When the last message came, and from which address (`signed`: from an application that signs its messages). */
  lastHeardAt: Timestamp.nullable(),
  lastHeardFrom: z.string().max(300).nullable(),
  /** The web address that tried last with this key and is not on the list, within `refusedDays`; null when none did, or once it is allowed. */
  refusedFrom: z.string().max(300).nullable(),
  refusedAt: Timestamp.nullable(),
  workItem: FeedbackSenderWorkItem.nullable(),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type FeedbackSender = z.infer<typeof FeedbackSender>

export const FeedbackSenderList = z.strictObject({ senders: z.array(FeedbackSender).max(FEEDBACK_SENDER_LIMITS.perProject) })
export type FeedbackSenderList = z.infer<typeof FeedbackSenderList>
export const FeedbackSenderAnswer = z.strictObject({ sender: FeedbackSender })
export type FeedbackSenderAnswer = z.infer<typeof FeedbackSenderAnswer>
/** The only time the secret key is shown. */
export const FeedbackSenderSecretAnswer = z.strictObject({ sender: FeedbackSender, secret: z.string().regex(FEEDBACK_SENDER_SECRET) })
export type FeedbackSenderSecretAnswer = z.infer<typeof FeedbackSenderSecretAnswer>

export const CreateFeedbackSenderBody = z.strictObject({ name: SenderName, addresses: SenderAddresses.default([]), look: SenderLook.partial().optional() })
export type CreateFeedbackSenderBody = z.infer<typeof CreateFeedbackSenderBody>
/**
 * `look`: what is given changes, everything else stays. `was`: what the person saw of the name and the addresses. Another name that
 * somebody else gave since is not overwritten: 409 `conflict` with the reason `changed_meanwhile` and the name of `now`. Of the
 * addresses what both did stays.
 */
export const UpdateFeedbackSenderBody = z
  .strictObject({
    name: SenderName.optional(),
    addresses: SenderAddresses.optional(),
    look: SenderLook.partial().optional(),
    enabled: z.boolean().optional(),
    was: z.strictObject({ name: z.string().max(1000).optional(), addresses: z.array(z.string().max(2000)).max(100).optional() }).optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'was'), { message: 'must change something' })
export type UpdateFeedbackSenderBody = z.infer<typeof UpdateFeedbackSenderBody>
/**
 * `key`: the key to end. When the sender has another one by now (somebody else changed it, or the button was pressed twice),
 * nothing changes and the answer has the sender as it is.
 */
export const ChangeFeedbackSenderKeyBody = z.strictObject({ key: z.string().regex(FEEDBACK_KEY_OF_SENDER) })
export type ChangeFeedbackSenderKeyBody = z.infer<typeof ChangeFeedbackSenderKeyBody>
/** `secretMadeAt` as the person saw it: when another secret key was made since, 409 `stale` and nothing changes. */
export const MakeFeedbackSenderSecretBody = z.strictObject({ secretMadeAt: Timestamp.nullable() })
export type MakeFeedbackSenderSecretBody = z.infer<typeof MakeFeedbackSenderSecretBody>
/** `made`: false when there was an open one already, which then has the two lines as they are now. */
export const FeedbackSenderWorkItemAnswer = z.strictObject({ sender: FeedbackSender, workItem: FeedbackSenderWorkItem, made: z.boolean() })
export type FeedbackSenderWorkItemAnswer = z.infer<typeof FeedbackSenderWorkItemAnswer>

// ---- test messages ----

/** A message that was marked as a test, with what it said about the page. No name, address or picture is kept of one. */
export const FeedbackTest = z.strictObject({
  id: Id,
  senderId: Id,
  words: z.string().max(SENT_FEEDBACK_LIMITS.textChars * 4),
  kind: z.enum(FEEDBACK_KINDS).nullable(),
  metadata: FeedbackMetadata,
  errors: z.array(z.strictObject({ message: z.string().max(2000), place: z.string().max(2000).nullable() })).max(SENT_FEEDBACK_LIMITS.errors),
  /** The address it came from, `signed`, or null for one that was sent on the page Connect itself. */
  from: z.string().max(300).nullable(),
  createdAt: Timestamp,
  /** From then on it is nowhere any more. */
  goesAt: Timestamp,
})
export type FeedbackTest = z.infer<typeof FeedbackTest>
export const FeedbackTestList = z.strictObject({ tests: z.array(FeedbackTest).max(FEEDBACK_SENDER_LIMITS.testsListed) })
export type FeedbackTestList = z.infer<typeof FeedbackTestList>

// ---- a message ----

/** Wide, as in specs-feedback.ts: what is over a limit is a 422 naming the field (`checkSentFeedback`), or is cut. */
const Loose = (max: number) => z.string().max(max * 4)

const SentFile = <T extends readonly [string, ...string[]]>(types: T, maxBytes: number) =>
  z.strictObject({
    /** Kept without paths and control characters: a file's own name must never cost a person their words. */
    name: z.string().min(1).max(1000),
    contentType: z.enum(types),
    sizeBytes: z.number().int().min(1).max(maxBytes),
  })

export const SendFeedbackBody = z.strictObject({
  /** The sender's own id of this message: the same id again within a day is the same message, not a second one. */
  id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, { message: 'must be 8 to 64 letters, digits, - or _' }).optional(),
  text: Loose(SENT_FEEDBACK_LIMITS.textChars),
  kind: z.enum(FEEDBACK_KINDS).optional(),
  name: Loose(FEEDBACK_LIMITS.nameChars).optional(),
  email: Loose(FEEDBACK_LIMITS.emailChars).optional(),
  /** The person agreed that the team keeps their name and address to answer them; needed with either. */
  agreed: z.boolean().optional(),
  page: Loose(SENT_FEEDBACK_LIMITS.pageChars * 4).optional(),
  version: Loose(SENT_FEEDBACK_LIMITS.versionChars).optional(),
  language: Loose(SENT_FEEDBACK_LIMITS.languageChars).optional(),
  device: Loose(SENT_FEEDBACK_LIMITS.deviceChars).optional(),
  /** The application's last errors: what they said and where. */
  errors: z
    .array(z.strictObject({ message: Loose(SENT_FEEDBACK_LIMITS.errorChars * 2), place: Loose(SENT_FEEDBACK_LIMITS.errorChars * 2).optional() }))
    .max(SENT_FEEDBACK_LIMITS.errors)
    .optional(),
  /** The customer's own id of the person. The application says so; Nexgile does not check it. */
  person: Loose(SENT_FEEDBACK_LIMITS.personChars).optional(),
  picture: SentFile(SENT_PICTURE_TYPES, SENT_FEEDBACK_LIMITS.pictureBytes).optional(),
  files: z.array(SentFile(FEEDBACK_ATTACHMENT_TYPES, SENT_FEEDBACK_LIMITS.otherFileBytes)).max(SENT_FEEDBACK_LIMITS.otherFiles).optional(),
  /** BTN-3: a try. It is kept for a day beside the feedback, not in it, and its files are not taken. */
  test: z.boolean().optional(),
  /** The hidden honeypot: a filled one answers 201 and stores nothing. */
  website: z.string().max(2000).optional(),
})
export type SendFeedbackBody = z.infer<typeof SendFeedbackBody>

/** Where a file of the message goes: one `PUT` of its bytes with this content type, until then. */
export const SentFileAddress = z.strictObject({
  url: z.string().max(2048),
  method: z.literal('PUT'),
  contentType: z.string().max(100),
  maxBytes: z.number().int().min(1),
  until: Timestamp,
})
export type SentFileAddress = z.infer<typeof SentFileAddress>

/** The same for a stored message and for the honeypot. An address is null for a file that was not announced, or is here already. */
export const SendFeedbackAnswer = z.strictObject({
  received: z.literal(true),
  picture: SentFileAddress.nullable(),
  files: z.array(SentFileAddress.nullable()).max(SENT_FEEDBACK_LIMITS.otherFiles),
})
export type SendFeedbackAnswer = z.infer<typeof SendFeedbackAnswer>
export const SendFeedbackFileAnswer = z.strictObject({ received: z.literal(true) })
export type SendFeedbackFileAnswer = z.infer<typeof SendFeedbackFileAnswer>

/** What a message must keep to besides its shape: 422 `invalid_feedback` naming the field. */
export function checkSentFeedback(body: Pick<SendFeedbackBody, 'text' | 'name' | 'email' | 'agreed'>): FeedbackFieldProblem[] {
  const text =
    checkFeedbackText('body.text', body.text, { max: SENT_FEEDBACK_LIMITS.textChars, singleLine: false, required: true }) ??
    (titleOfWords(body.text) ? null : { field: 'body.text', rule: 'required' as const })
  const problems = [...(text ? [text] : []), ...checkFeedbackPerson(body)]
  for (const name of ['name', 'email'] as const) {
    if (body[name]?.trim() && !body.agreed) {
      problems.push({ field: 'body.agreed', rule: 'agreement' })
      break
    }
  }
  return problems
}

/** Two lines of the list, so that two messages about one thing can be told apart, or put together, without opening them (QAL-1). */
const TITLE_CHARS = 160
/** Something to see: not only spaces, controls and characters without a shape. */
const VISIBLE = /[^\p{Cc}\p{Cf}\p{Z}]/u

/** A title from the words themselves: their first line that shows any, cut after a word. Empty when no line does. */
export function titleOfWords(text: string): string {
  const line = withoutBidiControls(text).split(/[\r\n\u2028\u2029]/).map((l) => l.replace(/[\u0000-\u001F\u007F\s]+/g, ' ').trim()).find((l) => VISIBLE.test(l)) ?? ''
  const chars = [...line]
  if (chars.length <= TITLE_CHARS) return line
  const cut = chars.slice(0, TITLE_CHARS).join('')
  const space = cut.lastIndexOf(' ')
  return `${(space > TITLE_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/**
 * The page a message came from, without what stands behind `?` and `#` (they carry sessions, searches and addresses of people)
 * and without a user name: `https://shop.example/basket`, `/basket`, or the name of a screen. Null when nothing is left.
 */
export function pageOfMessage(page: string | undefined): string | null {
  const text = oneLineOf(page)
  if (!text) return null
  let kept = text.split(/[?#]/)[0]!.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(kept)) {
    try {
      const url = new URL(kept)
      kept = `${url.protocol}//${url.host}${url.pathname}`
    } catch {
      // not an address after all: the words as they are
    }
  }
  return cutTo(kept, SENT_FEEDBACK_LIMITS.pageChars) || null
}

/** One line without control characters, or empty. */
export const oneLineOf = (value: string | undefined): string => withoutBidiControls(value ?? '').replace(/[\u0000-\u001F\u007F]+/g, ' ').trim()

/** At most `max` characters (code points), the last one `…` when something was cut. */
export function cutTo(value: string, max: number): string {
  const chars = [...value]
  return chars.length <= max ? value : `${chars.slice(0, max - 1).join('')}…`
}

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const SenderParams = z.strictObject({ orgId: Id, senderId: Id })
/** Checked against its pattern by the handler (404 for anything else), so a wrong one says nothing. */
const KeyParams = z.strictObject({ key: z.string().min(1).max(256) })
const FileParams = z.strictObject({ key: z.string().min(1).max(256), token: z.string().min(1).max(128) })

export const SPECS_FEEDBACK_SENDER_ROUTES = {
  'specs.feedbackSenders.list': defineRoute({
    id: 'specs.feedbackSenders.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback-senders',
    params: ProjectParams,
    response: FeedbackSenderList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedbackSenders.create': defineRoute({
    id: 'specs.feedbackSenders.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback-senders',
    params: ProjectParams,
    body: CreateFeedbackSenderBody,
    response: FeedbackSenderAnswer,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.feedbackSenders.update': defineRoute({
    id: 'specs.feedbackSenders.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/feedback-senders/:senderId',
    params: SenderParams,
    body: UpdateFeedbackSenderBody,
    response: FeedbackSenderAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedbackSenders.delete': defineRoute({
    id: 'specs.feedbackSenders.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/feedback-senders/:senderId',
    params: SenderParams,
    response: z.strictObject({ deleted: z.literal(true) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedbackSenders.changeKey': defineRoute({
    id: 'specs.feedbackSenders.changeKey',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/feedback-senders/:senderId/key',
    params: SenderParams,
    body: ChangeFeedbackSenderKeyBody,
    response: FeedbackSenderAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedbackSenders.makeSecret': defineRoute({
    id: 'specs.feedbackSenders.makeSecret',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/feedback-senders/:senderId/secret',
    params: SenderParams,
    body: MakeFeedbackSenderSecretBody,
    response: FeedbackSenderSecretAnswer,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: { refuse: 'the answer holds the secret key, which is shown once' },
  }),
  'specs.feedbackSenders.removeSecret': defineRoute({
    id: 'specs.feedbackSenders.removeSecret',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/feedback-senders/:senderId/secret',
    params: SenderParams,
    response: FeedbackSenderAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedbackSenders.workItem': defineRoute({
    id: 'specs.feedbackSenders.workItem',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/feedback-senders/:senderId/work-item',
    params: SenderParams,
    response: FeedbackSenderWorkItemAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedbackSenders.tests': defineRoute({
    id: 'specs.feedbackSenders.tests',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback-tests',
    params: ProjectParams,
    response: FeedbackTestList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.feedback.send': defineRoute({
    id: 'specs.feedback.send',
    method: 'POST',
    path: '/api/v1/feedback/:key',
    params: KeyParams,
    body: SendFeedbackBody,
    keepRawBody: true,
    response: SendFeedbackAnswer,
    status: 201,
    auth: 'public',
    scope: 'none',
    idempotency: { refuse: "a message has its own `id`: the same id again is the same message, and its files' addresses are new each time" },
    maxBodyBytes: SENT_FEEDBACK_LIMITS.bodyBytes,
  }),
  'specs.feedback.sendFile': defineRoute({
    id: 'specs.feedback.sendFile',
    method: 'PUT',
    path: '/api/v1/feedback/:key/files/:token',
    params: FileParams,
    response: SendFeedbackFileAnswer,
    auth: 'public',
    scope: 'none',
    maxBodyBytes: SENT_FEEDBACK_LIMITS.otherFileBytes,
    rawBody: { contentTypes: FEEDBACK_ATTACHMENT_TYPES, timeoutSeconds: 120 },
  }),
} as const
