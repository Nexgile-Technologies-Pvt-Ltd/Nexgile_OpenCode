/** What a chat or an address of an organisation's own is sent about findings (EVA-8): the words of the email of the same kind, so that the two never say something else. */
import { templateFor } from '../../../notifications/email/templates/index.ts'
import { emailTranslator, type EmailBody, type EmailDetail, type RenderContext } from '../../../notifications/email/templates/layout.ts'
import type { NotificationPayload } from '../../../notifications/catalogue.ts'
import type { StudioFindingChatKind } from '@nexgile/platform-client'

export type ChatMessage =
  | ({ what: 'critical' } & NotificationPayload<'studio.finding.critical'>)
  | ({ what: 'back' } & NotificationPayload<'studio.finding.back'>)
  | ({ what: 'digest' } & NotificationPayload<'studio.findings.digest'>)
  | { what: 'test' }
export interface ChatPlace {
  publicUrl: string
  orgSlug: string
  orgName: string
  detail: EmailDetail
}

const TYPES = { critical: 'studio.finding.critical', back: 'studio.finding.back', digest: 'studio.findings.digest', test: 'studio.findings.test' } as const

function bodyOf(message: ChatMessage, ctx: RenderContext): EmailBody {
  if (message.what === 'test') {
    const subject = { key: 'studio.findings.chatTest.subject' }
    return { subject, heading: subject, paragraphs: [{ key: 'studio.findings.chatTest.body' }], action: { label: { key: 'web.notifications.email.studio.findings.digest.action' }, href: `/o/${encodeURIComponent(ctx.orgSlug)}/studio/findings` }, reason: subject }
  }
  const { what, ...payload } = message
  return templateFor(TYPES[what])(payload as never, ctx)
}

const cut = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, '')}…`)

interface Said {
  title: string
  lines: string[]
  facts: string[]
  button: string
  link: string
}
function sayOf(message: ChatMessage, { publicUrl, orgSlug, orgName, detail }: ChatPlace): Said {
  const ctx: RenderContext = { t: emailTranslator(), publicUrl, orgName, orgSlug, personal: false, detail, replyTo: null, preferencesPath: null, unsubscribeUrl: null, unsubscribeAllUrl: null }
  const { subject, paragraphs, items = [], action } = bodyOf(message, ctx)
  const say = ({ key, params }: { key: string; params?: Record<string, unknown> | undefined }): string => String(ctx.t(key, params ?? {}))
  return { title: say(subject), lines: paragraphs.map(say), facts: items.map(say), button: say(action!.label), link: `${publicUrl.replace(/\/+$/, '')}${action!.href}` }
}

/**
 * An Adaptive Card in a message, as the workflow "Send webhook alerts to a channel" of Microsoft Teams takes it
 * (https://learn.microsoft.com/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook). A `TextRun` shows its text as it is,
 * and a `TextBlock` would read marks in it: a name could hold a link then.
 */
function teamsBody({ title, lines, facts, button, link }: Said, isTest: boolean): object {
  const block = (text: string, more: object = {}) => ({ type: 'RichTextBlock', inlines: [{ type: 'TextRun', text, ...more }] })
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null,
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4', fallbackText: title,
        body: [block(title, { weight: 'bolder', size: 'medium', color: isTest ? 'default' : 'attention' }), ...lines.map((line) => block(line)), ...facts.map((fact) => block(fact, { isSubtle: true }))],
        actions: [{ type: 'Action.OpenUrl', title: button, url: link }],
        msteams: { width: 'Full' },
      },
    }],
  }
}

const slackText = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
/** As an incoming webhook of Slack takes it (https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks). `plain_text` shows names as they are. */
function slackBody({ title, lines, facts, button, link }: Said): object {
  const plain = (text: string) => ({ type: 'plain_text', text: cut(text, 3000), emoji: false })
  return {
    text: slackText(title),
    blocks: [
      ...[title, ...lines].map((line) => ({ type: 'section', text: plain(line) })),
      ...(facts.length > 0 ? [{ type: 'context', elements: [plain(facts.join('\n'))] }] : []),
      { type: 'section', text: { type: 'mrkdwn', text: `<${slackText(link)}|${slackText(button)}>` } },
    ],
  }
}

/** The body of the call. An address of the organisation's own gets the numbers and names for a program, in the form of the Standard Webhooks (https://www.standardwebhooks.com). */
export function bodyFor(kind: StudioFindingChatKind, message: ChatMessage, place: ChatPlace, madeAt: Date): string {
  const said = sayOf(message, place)
  if (kind === 'teams') return JSON.stringify(teamsBody(said, message.what === 'test'))
  if (kind === 'slack') return JSON.stringify(slackBody(said))
  const { what, ...data } = message
  return JSON.stringify({ type: TYPES[what], timestamp: madeAt.toISOString(), data: { ...data, title: said.title, link: said.link } })
}
