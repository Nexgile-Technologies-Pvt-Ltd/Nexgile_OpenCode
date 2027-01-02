/**
 * The one layout of every email (PLT-12 step 7): a heading, paragraphs, an optional list (digests), one button to
 * the page the email is about, and a footer that says why it was sent with a link to the notification settings and,
 * for a type that is not mandatory, an unsubscribe link (M3). Strings come from en.json under
 * `web.notifications.email.*`, or from the file of the reader's language (EVR-5); the HTML part translates with `tHtml` (every value escaped) and the text part with
 * `t`. No remote images, no tracking pixel, no rewritten links: every link goes through `link()`, which keeps it on
 * `PLATFORM_PUBLIC_URL`. A mail program makes a link of everything that looks like an address, so a name with one in it
 * ("Claim at shop.example") is written so that it makes none (`asRead`). Outlook on Windows draws with Word, so a table holds the width and the white ground,
 * and the button is a cell. A list of emails shows the subject and the first words beside it: those are what the email says (`FIRST`), and not the subject again.
 *
 * An email about a person's personal space (ADR 0014) does not call it an organisation or show its stored name: a
 * sentence that names the space has a second wording in en.json, `<key>_personalSpace`, which `inSpaceWording` asks
 * for on every lookup. The same way an email of an organisation that uses no AI (docs/cloud/organisation-ai.md) offers
 * nobody an agent: there a sentence reads its `<key>_noAi` where it has one.
 */
import { inMailWidth, MAIL_FONT, mailButton, withoutLinks } from '@nexgile/agent-spec/mails'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import { sayableName } from '@nexgile/spec-model/feedback-live'
import type { AppLanguageCode } from '@nexgile/platform-client'
import { NO_AI_CONTEXT, PERSONAL_SPACE_CONTEXT } from '@nexgile/shared/i18n/contexts'
import { tHtml, type TranslateFn } from '@nexgile/shared/i18n/html'
import { heldValues, ourLine } from '../../../languages/in-place.ts'
import { translatorFor } from '../../../languages/texts.ts'
import { html, link, safe, subjectLine, textLine, type SafeHtml } from './html.ts'

/** A string of en.json and its values. */
export interface Msg {
  key: string
  params?: Record<string, unknown>
}

export type EmailDetail = 'full' | 'minimal'

export interface RenderContext {
  t: TranslateFn
  /** EVR-5: the language of `t`, for dates and numbers. English when it is left out. */
  language?: AppLanguageCode
  /** PLATFORM_PUBLIC_URL. */
  publicUrl: string
  orgName: string
  orgSlug: string
  /** CTL-10: the company runs the installation itself (`PLATFORM_SINGLE_ORG`): who suspends and who is asked is somebody of theirs. */
  isSingleOrg?: boolean
  /** The organisation is a person's personal space (`organizations.personal`): its emails say so (`inSpaceWording`). */
  personal: boolean
  /** The person works for more than one organisation (`several-places.ts`): the sender's name says which one writes. */
  hasSeveralPlaces?: boolean
  /** False where the organisation uses no AI (`org_ai_policies.uses_ai`): its emails offer no agent (`inSpaceWording`). */
  usesAi?: boolean
  /** The name that emails come from (`PLATFORM_EMAIL_FROM`). */
  product?: string
  /** The organisation's `notifications.emailDetail`: `minimal` leaves thread titles out. */
  detail: EmailDetail
  /** The person is a guest of the organisation (SGN-2): the links are those of their own page. */
  guest?: boolean
  /** The type's email has no switch, so its footer does not say that a setting brought it (`renderEmail` sets it). */
  mandatory?: boolean
  /** The organisation has fixed that it is sent (EVA-8). */
  fixed?: boolean
  /** PLATFORM_EMAIL_REPLY_TO. Null: nobody reads what somebody answers by email, and the email says so. */
  replyTo: string | null
  /** The notification settings page; null for an address that is not a person's account (an invitation). */
  preferencesPath: string | null
  /** WEB-15's unsubscribe page for this email's type (or a digest's types), with its token; null for mandatory types. */
  unsubscribeUrl: string | null
  /** The same page with a token for every email; null for mandatory types. */
  unsubscribeAllUrl: string | null
}

export interface EmailBody {
  subject: Msg
  heading: Msg
  paragraphs: Msg[]
  /** A list of emails and a locked phone show the first paragraph and nothing that follows it: a number stands there. */
  isFirstAlone?: boolean
  /** What it is about, for a digest's line, where the subject alone does not say it. */
  about?: Msg | null
  /** A digest's lines, each with the page it is about. */
  items?: Array<Msg & { href?: string | null }>
  /** "and N more" under the items. */
  more?: Msg | null
  action: { label: Msg; href: string } | null
  /** Why this email was sent (the footer's first line). */
  reason: Msg
  /** What the footer's stop link says, where it does something else than turn a kind of email off. */
  stop?: Msg
  /** Who writes, where the reader knows an organisation and not this product: the sender's name, and the line at the top. */
  from?: Msg
}

export interface RenderedEmail {
  subject: string
  text: string
  html: string
  /** Another name before the sender's address. */
  from?: string
}

const PREFERENCES: Msg = { key: 'web.notifications.email.layout.preferences' }
const UNSUBSCRIBE: Msg = { key: 'web.notifications.email.layout.unsubscribe' }
const UNSUBSCRIBE_ALL: Msg = { key: 'web.notifications.email.layout.unsubscribe_all' }
const BRAND: Msg = { key: 'web.notifications.email.layout.brand' }
/** "Acme via Nexgile", as the sender's name. Null for a name that none can be (`sayableName`), and for a personal space. */
export function fromOrg(ctx: Pick<RenderContext, 'orgName' | 'product' | 'personal'>): Msg | null {
  const orgName = ctx.personal ? null : sayableName(ctx.orgName)
  return orgName ? { key: 'web.notifications.email.feedback.live.from', params: { orgName, product: ctx.product || 'Nexgile' } } : null
}
/** Whoever reads that a colleague has asked them something presses Reply. The colleague never hears of it. */
const replyOf = ({ replyTo }: Pick<RenderContext, 'replyTo'>): Msg =>
  replyTo === null ? { key: 'web.notifications.email.layout.reply.nobody' } : { key: 'web.notifications.email.layout.reply.to', params: { mailbox: /<([^<>]+)>$/.exec(replyTo)?.[1] ?? replyTo } }

/** The texts of emails and of messages on phones in a language, English where one is missing (`languages/texts.ts`). */
export const emailTranslator = (language: AppLanguageCode = 'en'): TranslateFn => translatorFor(language)
/** What a context takes to be in a language. */
export const inLanguage = (language: AppLanguageCode): Pick<RenderContext, 't' | 'language'> => ({ t: emailTranslator(language), language })

/**
 * `ctx` with the wording of its space. In a personal space every sentence is asked for with the `personalSpace`
 * context, so one that has a second wording (`<key>_personalSpace`, plural forms after it) reads it, and every other
 * sentence reads as it does in an organisation. Where the space uses no AI, a sentence that has a `noAi` wording reads
 * that one first, as on the pages (`SpaceWording` in apps/web/src/shell/space-wording.tsx). `renderEmail` and `renderDigest` call this once, so a template and
 * the layout use `ctx.t` and never choose between the two.
 */
export function inSpaceWording(ctx: RenderContext): RenderContext {
  if (!ctx.personal && ctx.usesAi !== false) return ctx
  const own: TranslateFn = ctx.personal ? (key, options) => ctx.t(key, { ...options, context: PERSONAL_SPACE_CONTEXT }) : ctx.t
  if (ctx.usesAi !== false) return { ...ctx, t: own }
  const t: TranslateFn = (key, options) => {
    // A key without the wording answers with its own sentence, and then the space's wording is the one to read
    const noAi = ctx.t(key, { ...options, context: NO_AI_CONTEXT })
    return noAi === ctx.t(key, options) ? own(key, options) : noAi
  }
  return { ...ctx, t }
}

/** Values that are an address, and that somebody may want to copy out of the email. */
const ADDRESSES: ReadonlySet<string> = new Set(['domain', 'host', 'mailbox'])

/**
 * The values of a sentence, as they are read: everybody can give an organisation or themselves a name and invite a stranger, and the
 * stranger trusts an email of ours. So a name leads nowhere, and holds no sign that turns the direction of the text.
 */
function asRead(params: Record<string, unknown> = {}, isLine = false): Record<string, unknown> {
  return Object.fromEntries(Object.entries(params).map(([name, value]) => {
    if (typeof value !== 'string') return [name, value]
    const plain = withoutStrange(value)
    return [name, isLine || ADDRESSES.has(name) ? plain : withoutLinks(plain)]
  }))
}

/** A sentence as one line, in which a name in Arabic or Hebrew keeps its place (`languages/in-place.ts`). */
export const sentence = (ctx: Pick<RenderContext, 't'>, m: Msg): string => ourLine(String(ctx.t(m.key, heldValues(m.params ?? {}))))

function htmlOf(ctx: RenderContext, m: Msg): SafeHtml {
  return safe(tHtml(ctx.t, m.key, heldValues(asRead(m.params))))
}

function textOf(ctx: RenderContext, m: Msg): string {
  return textLine(sentence(ctx, { key: m.key, params: asRead(m.params) }))
}

/** For the head of the email: no mail program makes a link there. */
const lineOf = (ctx: RenderContext, m: Msg): string => sentence(ctx, { key: m.key, params: asRead(m.params, true) })

const STYLE = {
  body: 'margin:0;padding:0;background-color:#f4f4f5;',
  page: `background-color:#f4f4f5;font-family:${MAIL_FONT};color:#18181b;`,
  card: 'background-color:#ffffff;border-radius:8px;padding:32px;overflow-wrap:anywhere;',
  brand: 'font-size:14px;font-weight:600;color:#52525b;margin:0 0 24px;',
  heading: 'font-size:20px;line-height:28px;font-weight:600;margin:0 0 16px;',
  p: 'font-size:15px;line-height:22px;margin:0 0 12px;',
  li: 'font-size:15px;line-height:22px;margin:0 0 6px;',
  itemLink: 'color:#18181b;',
  footer: 'padding:24px 32px 0;font-size:12px;line-height:18px;color:#52525b;overflow-wrap:anywhere;',
  footerLink: 'color:#52525b;',
}

/** Seen in the list of emails and nowhere else: neither on the page, nor by whoever listens to it. */
const FIRST = 'display:none;max-height:0;overflow:hidden;mso-hide:all;'
/** A program that lists emails reads on behind the first words until its line is full: so many signs that nobody sees fill it. */
const FILLS_THE_LINE = safe('&#847;&zwnj;&nbsp;'.repeat(150))

/** The subject, the text part and the HTML part of `body`. */
export function renderBody(body: EmailBody, ctx: RenderContext): RenderedEmail {
  const action = body.action ? { label: body.action.label, href: link(ctx.publicUrl, body.action.href) } : null
  const preferences = ctx.preferencesPath === null ? null : link(ctx.publicUrl, ctx.preferencesPath)
  const unsubscribe = ctx.unsubscribeUrl === null ? null : link(ctx.publicUrl, ctx.unsubscribeUrl)
  const unsubscribeAll = ctx.unsubscribeAllUrl === null ? null : link(ctx.publicUrl, ctx.unsubscribeAllUrl)
  const subject = subjectLine(lineOf(ctx, body.subject))
  const stop = body.stop ?? UNSUBSCRIBE
  const from = body.from ?? (ctx.hasSeveralPlaces ? fromOrg(ctx) : null)

  const footerLinks = [
    preferences ? html`<a href="${preferences}" style="${STYLE.footerLink}">${htmlOf(ctx, PREFERENCES)}</a>` : null,
    unsubscribe ? html`<a href="${unsubscribe}" style="${STYLE.footerLink}">${htmlOf(ctx, stop)}</a>` : null,
    unsubscribeAll ? html`<a href="${unsubscribeAll}" style="${STYLE.footerLink}">${htmlOf(ctx, UNSUBSCRIBE_ALL)}</a>` : null,
  ].filter((x): x is SafeHtml => x !== null)

  // `dir`: a mail program in Arabic or Hebrew puts every email into a page that runs from the right
  // Never more than the email itself says: its first sentence once more, for the line beside the subject
  const first = body.paragraphs[0] ? htmlOf(ctx, body.paragraphs[0]) : null
  const page = html`<!doctype html>
<html lang="${ctx.language ?? 'en'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${subject}</title></head>
<body style="${STYLE.body}">
${first === null ? '' : html`<div style="${FIRST}">${first}${body.isFirstAlone ? FILLS_THE_LINE : ''}</div>\n`}<table role="presentation" dir="ltr" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f4f5" style="${STYLE.page}"><tr><td align="center" style="padding:24px 0;">
${safe(inMailWidth(560, html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
<tr><td bgcolor="#ffffff" style="${STYLE.card}">
<p style="${STYLE.brand}">${htmlOf(ctx, from ?? BRAND)}</p>
<h1 style="${STYLE.heading}">${htmlOf(ctx, body.heading)}</h1>
${body.paragraphs.map((p) => html`<p style="${STYLE.p}">${htmlOf(ctx, p)}</p>\n`)}${
    body.items && body.items.length > 0 ? html`<ul style="padding-left:20px;margin:0 0 12px;">${body.items.map((i) => html`<li style="${STYLE.li}">${i.href ? html`<a href="${link(ctx.publicUrl, i.href)}" style="${STYLE.itemLink}">${htmlOf(ctx, i)}</a>` : htmlOf(ctx, i)}</li>`)}</ul>\n` : ''
  }${body.more ? html`<p style="${STYLE.p}">${htmlOf(ctx, body.more)}</p>\n` : ''}${
    action ? html`${safe(mailButton({ link: html`${action.href}`.value, words: htmlOf(ctx, action.label).value, ground: '#18181b', letters: '#ffffff', margin: '24px 0 0' }))}\n` : ''
  }</td></tr>
<tr><td style="${STYLE.footer}">
<p style="margin:0 0 6px;">${htmlOf(ctx, replyOf(ctx))}</p>
<p style="margin:0 0 6px;">${htmlOf(ctx, body.reason)}</p>
${footerLinks.length > 0 ? html`<p style="margin:0;">${footerLinks.flatMap((l, i) => (i === 0 ? [l] : [safe(' · '), l]))}</p>\n` : ''}</td></tr>
</table>`.value))}
</td></tr></table>
</body>
</html>
`

  const text = [
    textOf(ctx, body.heading),
    '',
    ...body.paragraphs.flatMap((p, i) => (i === 0 ? [textOf(ctx, p)] : ['', textOf(ctx, p)])),
    ...(body.items && body.items.length > 0 ? ['', ...body.items.map((i) => `- ${textOf(ctx, i)}${i.href ? `\n  ${link(ctx.publicUrl, i.href)}` : ''}`)] : []),
    ...(body.more ? [textOf(ctx, body.more)] : []),
    ...(action ? ['', `${textOf(ctx, action.label)}: ${action.href}`] : []),
    '',
    '-- ',
    textOf(ctx, replyOf(ctx)),
    textOf(ctx, body.reason),
    ...(preferences ? [`${textOf(ctx, PREFERENCES)}: ${preferences}`] : []),
    ...(unsubscribe ? [`${textOf(ctx, stop)}: ${unsubscribe}`] : []),
    ...(unsubscribeAll ? [`${textOf(ctx, UNSUBSCRIBE_ALL)}: ${unsubscribeAll}`] : []),
    '',
  ].join('\n')

  return { subject, text, html: page.value, ...(from ? { from: textLine(String(ctx.t(from.key, asRead(from.params, true)))) } : {}) }
}
