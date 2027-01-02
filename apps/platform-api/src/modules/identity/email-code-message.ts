/**
 * The email of a sign-in code (ADR 0013): the code, how long it is good, and a button that opens the sign-in page
 * with the code filled in. The code goes after `#` in that link, so it reaches no server and no access log; like the
 * typed code it works only in the browser that asked for it (the binding cookie).
 *
 * It uses the one layout of every email (notifications/email/templates/layout.ts) without a settings or unsubscribe
 * link: the person asked for this email, and it is the way in.
 */
import { EMAIL_SIGN_IN_CODE_MINUTES, type AppLanguageCode } from '@nexgile/platform-client'
import type { EmailMessage } from '../../notifications/email/provider.ts'
import { inLanguage, renderBody } from '../../notifications/email/templates/layout.ts'

/** The value of `X-Nexgile-Notification` for this email (no notification type: it is no notification). */
export const SIGN_IN_CODE_TEMPLATE = 'auth.sign_in_code'

/** `12345678` as `1234 5678`: easier to read and to type (the page drops the space again). */
export function spacedCode(code: string): string {
  return code.replace(/^(\d{4})(\d{4})$/, '$1 $2')
}

/** The sign-in page with the code after `#` (apps/web SignInPage reads it and takes it out of the address bar). */
export function signInCodePath(code: string): string {
  return `/sign-in#code=${code}`
}

export function signInCodeMessage(input: { to: string; code: string; language?: AppLanguageCode | undefined; from: string; replyTo: string | null; publicUrl: string; idempotencyKey: string }): EmailMessage {
  const code = spacedCode(input.code)
  const rendered = renderBody(
    {
      subject: { key: 'web.signIn.codeEmail.subject', params: { code } },
      heading: { key: 'web.signIn.codeEmail.heading' },
      paragraphs: [
        { key: 'web.signIn.codeEmail.body', params: { code } },
        { key: 'web.signIn.codeEmail.expires', params: { minutes: EMAIL_SIGN_IN_CODE_MINUTES } },
      ],
      action: { label: { key: 'web.signIn.codeEmail.action' }, href: signInCodePath(input.code) },
      reason: { key: 'web.signIn.codeEmail.reason' },
    },
    { ...inLanguage(input.language ?? 'en'), publicUrl: input.publicUrl, orgName: '', orgSlug: '', personal: false, detail: 'full', replyTo: input.replyTo, preferencesPath: null, unsubscribeUrl: null, unsubscribeAllUrl: null },
  )
  return {
    to: input.to,
    from: input.from,
    ...(input.replyTo ? { replyTo: input.replyTo } : {}),
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
    headers: { 'X-Nexgile-Notification': SIGN_IN_CODE_TEMPLATE },
    idempotencyKey: input.idempotencyKey,
  }
}
