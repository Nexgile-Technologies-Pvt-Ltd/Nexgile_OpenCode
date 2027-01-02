/**
 * The email with an Owner's way back (CTL-4): a link that is good once and for 15 minutes. As with a sign-in code (identity/email-code-message.ts) its secret
 * goes after `#`, so it reaches no server and no access log until its Owner presses the button of the page, and nothing that looks at links in emails
 * uses it up. It goes out with the request, not through the outbox: the link stands nowhere but in the email.
 */
import { ADDRESS_LIST_LIMITS, type AppLanguageCode } from '@nexgile/platform-client'
import type { EmailMessage } from '../../notifications/email/provider.ts'
import { inLanguage, renderBody } from '../../notifications/email/templates/layout.ts'

/** The value of `X-Nexgile-Notification` for this email (no notification type: nobody can turn it off). */
export const WAY_BACK_TEMPLATE = 'address_list.way_back'

export const wayBackPath = (token: string): string => `/way-back#token=${token}`

export function wayBackMessage(input: { to: string; token: string; language: AppLanguageCode; organisation: string; isPersonal: boolean; address: string | null; from: string; replyTo: string | null; publicUrl: string; idempotencyKey: string }): EmailMessage {
  const params = { organisation: input.organisation, minutes: ADDRESS_LIST_LIMITS.wayBackMinutes, hours: ADDRESS_LIST_LIMITS.letInMinutes / 60 }
  const rendered = renderBody(
    {
      subject: { key: 'web.wayBack.email.subject', params },
      heading: { key: 'web.wayBack.email.heading', params },
      paragraphs: [
        input.address === null ? { key: 'web.wayBack.email.bodyUnknown', params } : { key: 'web.wayBack.email.body', params: { ...params, address: input.address } },
        { key: 'web.wayBack.email.good', params },
      ],
      action: { label: { key: 'web.wayBack.email.action' }, href: wayBackPath(input.token) },
      reason: { key: 'web.wayBack.email.reason', params },
    },
    { ...inLanguage(input.language), publicUrl: input.publicUrl, orgName: input.organisation, orgSlug: '', personal: input.isPersonal, detail: 'full', replyTo: input.replyTo, preferencesPath: null, unsubscribeUrl: null, unsubscribeAllUrl: null },
  )
  return {
    to: input.to,
    from: input.from,
    ...(input.replyTo ? { replyTo: input.replyTo } : {}),
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
    headers: { 'X-Nexgile-Notification': WAY_BACK_TEMPLATE },
    idempotencyKey: input.idempotencyKey,
  }
}
