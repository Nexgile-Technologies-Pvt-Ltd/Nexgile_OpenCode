/**
 * The email of each notification type and the digest (PLT-12 steps 7 and 9). Each template turns the type's payload
 * into an `EmailBody` (strings of en.json under `web.notifications.email.<type>.*`), which `layout.ts` renders.
 * Each email's main link is the path WEB-15's link registry gives the same type (#419 step 6), built from ids in the
 * payload and the organisation's slug, never a URL from the payload (the invitation's `acceptUrl` is PLT-04's and is
 * checked to be on `PLATFORM_PUBLIC_URL` like every link).
 */
import { ARRIVING_MEETING_LIMITS, WORKSPACE_FAILURE_REASONS, type ChangeRequestOutcome, type RecoveryPause, type SetupHandoverStepName } from '@nexgile/platform-client'
import { changeOf, exactInWords, heldInWords, mapChangesInWords, numberInWords, olderInWords, unitBeside } from '@nexgile/shared/databases/answer-words'
import { noteInWords } from '@nexgile/shared/databases/answer-notes'
import { restsInWords } from '@nexgile/shared/databases/missing'
import { sayableName } from '@nexgile/spec-model/feedback-live'
import { NOTIFICATION_TYPES, notificationTypeSpec, type NotificationPayload, type NotificationType } from '../../catalogue.ts'
import { inSpaceWording, renderBody, sentence, type EmailBody, type Msg, type RenderContext, type RenderedEmail } from './layout.ts'
import { asReadBy, readerLocale } from './reader.ts'

const P = 'web.notifications.email'
/** `12 March 2027`, for a date without a time. */
const plainDate = (date: string): string => new Intl.DateTimeFormat(readerLocale('en-GB'), { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${date.slice(0, 10)}T00:00:00Z`))
/** The digest lists this many items, then "and N more". */
export const DIGEST_MAX_ITEMS = 20

export type EmailTemplate<T extends NotificationType> = (data: NotificationPayload<T>, ctx: RenderContext) => EmailBody

type ThreadType = Extract<NotificationType, `thread.${string}`>

/** SRC-9: the systems that a connection leads to, in the words of the page about connections. */
const CONNECTED_SYSTEM: Readonly<Record<NotificationPayload<'knowledge.connection_ending'>['system'], string>> = {
  sharepoint: 'web.settings.connections.kind.sharepoint',
  google_drive: 'web.settings.connections.kind.googleDrive',
  confluence_cloud: 'web.settings.connections.kind.confluenceCloud',
  confluence_datacenter: 'web.settings.connections.kind.confluenceDataCenter',
  notion: 'web.settings.connections.kind.notion',
  relay: 'web.settings.connections.kind.relay',
  jira_cloud: 'web.settings.connections.kind.jiraCloud',
  jira_datacenter: 'web.settings.connections.kind.jiraDataCenter',
  azure_devops: 'web.settings.connections.kind.azureDevOps',
  github_issues: 'web.settings.connections.kind.githubIssues',
  gitlab_issues: 'web.settings.connections.kind.gitlabIssues',
  linear: 'web.settings.connections.kind.linear',
  figma: 'web.settings.connections.kind.figma',
  slack: 'web.settings.connections.kind.slack',
  teams: 'web.settings.connections.kind.teams',
  mcp: 'web.settings.connections.kind.mcp',
  teams_meetings: 'web.settings.connections.kind.teamsMeetings',
  zoom_meetings: 'web.settings.connections.kind.zoomMeetings',
  google_meet: 'web.settings.connections.kind.googleMeet',
}

const enc = encodeURIComponent
/** What the address of a page takes: the organisation's short name, and whether the reader is a guest of it. */
type PathContext = Pick<RenderContext, 'orgSlug' | 'guest'>
const orgPath = (ctx: PathContext) => `/o/${enc(ctx.orgSlug)}`
/** The guests of a project, for those who invite them. */
const guestsOf = (ctx: RenderContext, projectKey: string) => `${orgPath(ctx)}/specs/${enc(projectKey)}/settings/guests`
const reason = (ctx: RenderContext): Msg => ({
  key: ctx.mandatory ? `${P}.layout.reason_mandatory` : ctx.fixed ? `${P}.layout.reason_fixed` : ctx.guest ? `${P}.layout.reason_guest` : `${P}.layout.reason`,
  params: { orgName: ctx.orgName },
})
/** A guest's page of the organisation, or one of their documents there (SGN-2). */
const guestPath = (ctx: PathContext, documentId?: string) => `/shared/${enc(ctx.orgSlug)}${documentId ? `/${enc(documentId)}` : ''}`

/**
 * `/o/<slug>/agents/w/<workspace>?route=projects%2Fproject%2F<project>&thread=<thread>`: the project's chat with the thread open beside
 * it. The workspace page without a project.
 */
export function threadPath(ctx: PathContext, workspaceId: string, projectSlug: string | null, threadId: string | null = null): string {
  const page = `${orgPath(ctx)}/agents/w/${enc(workspaceId)}`
  return projectSlug ? `${page}?route=${enc(`projects/project/${projectSlug}`)}${threadId ? `&thread=${enc(threadId)}` : ''}` : page
}

/** The page of a scheduled task in its workspace (AUT-5). */
export function taskPath(ctx: PathContext, data: { workspaceId: string; taskId: string }): string {
  return `${orgPath(ctx)}/agents/w/${enc(data.workspaceId)}?route=${enc(`automations/automation/${data.taskId}`)}`
}

/**
 * A spec document's page, `/o/<slug>/specs/<KEY>/s/<spec>/<kind>` (WEB-15's link for `specs.*` types, SPC-16 step 9);
 * an API contract's page, `/o/<slug>/specs/<KEY>/s/<spec>/contract/<documentId>` (DSI-1); a knowledge note's page,
 * `/o/<slug>/specs/knowledge/<documentId>` (KB-3); a document of the project itself by its name, such as
 * `/o/<slug>/specs/<KEY>/features/<name>`, or the project's page without one. For a guest (SGN-2), the document on their own page.
 */
type DocumentPlace = { projectKey: string; specSlug: string | null; documentKind: string; documentId?: string; docName?: string | undefined }
/** The pages of a project's own documents; every other kind is on the Product page. */
const OWN_DOC_PAGES: Readonly<Record<string, string>> = { system_design: 'design', feature: 'features', skill: 'skills' }
export function specsDocumentPath(ctx: PathContext, data: DocumentPlace): string {
  if (ctx.guest) return guestPath(ctx, data.documentId)
  if (data.documentKind === 'knowledge' && data.documentId) return `${orgPath(ctx)}/specs/knowledge/${enc(data.documentId)}`
  const project = `${orgPath(ctx)}/specs/${enc(data.projectKey)}`
  if (data.documentKind === 'contract' && data.specSlug && data.documentId) return `${project}/s/${enc(data.specSlug)}/contract/${enc(data.documentId)}`
  if (data.specSlug) return `${project}/s/${enc(data.specSlug)}/${enc(data.documentKind)}`
  return data.docName ? `${project}/${OWN_DOC_PAGES[data.documentKind] ?? 'product'}/${enc(data.docName)}` : project
}

/** Whether a document's link can open one comment thread or suggestion: that of a document with a page of its own, or a knowledge note (KB-3). */
const hasItsOwnPage = (data: DocumentPlace) => data.specSlug !== null || data.docName !== undefined || (data.documentKind === 'knowledge' && Boolean(data.documentId))

/** The subject of a thread type: with the thread's title, or without it (no title, or `minimal` detail). */
function threadSubject(type: ThreadType, data: NotificationPayload<ThreadType>, ctx: RenderContext): Msg {
  const title = ctx.detail === 'full' ? data.title : null
  return title ? { key: `${P}.${type}.subject`, params: { title } } : { key: `${P}.${type}.subject_untitled`, params: { orgName: ctx.orgName } }
}

const thread =
  (type: ThreadType): EmailTemplate<ThreadType> =>
  (data, ctx) => {
    const subject = threadSubject(type, data, ctx)
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.${type}.body` }],
      action: { label: { key: `${P}.thread.action` }, href: threadPath(ctx, data.workspaceId, data.projectSlug, data.threadId) },
      reason: reason(ctx),
    }
  }

function longDate(iso: string): string {
  return `${new Intl.DateTimeFormat(readerLocale('en-GB'), { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(iso))} (UTC)`
}

/** WIS-5: the page of a kept answer. */
/** CMP-8: the sources of the company map, at the box of this one. */
const mapSourcesPath = (ctx: PathContext, source: string | null) => `${orgPath(ctx)}/map/sources${source === null ? '' : `/${enc(source)}`}`
const dataPagePath = (ctx: PathContext, pageId: string) => `${orgPath(ctx)}/agents/data/${enc(pageId)}`
/** WIS-5: the number first, as the card of the page has it, and whether two ways of counting say the same. */
function dataAnswer(data: NotificationPayload<'data.answer'>, ctx: RenderContext): EmailBody {
  const base = `${P}.data.answer`
  const { title, unit, value } = data
  if (ctx.detail === 'minimal') return { subject: { key: `${base}.minimal.subject` }, heading: { key: `${base}.minimal.subject` }, paragraphs: [{ key: `${base}.minimal.body` }], action: { label: { key: `${base}.action` }, href: dataPagePath(ctx, data.pageId) }, reason: reason(ctx) }
  const say = (key: string, values: Record<string, unknown>) => String(ctx.t(key, values))
  const amount = (number: string) => [numberInWords(number, unit, readerLocale()), unitBeside(unit, readerLocale())].filter(Boolean).join(' ')
  const change = changeOf(data, readerLocale())
  const time = `${new Intl.DateTimeFormat(readerLocale('en-GB'), { dateStyle: 'long', timeStyle: 'short', timeZone: data.timeZone }).format(new Date(data.askedAt))} (${data.timeZone})`
  const line = (text: string): Msg => ({ key: `${base}.line`, params: { text } })
  const moment = (iso: string) => new Intl.DateTimeFormat(readerLocale('en-GB'), { dateStyle: 'medium', timeStyle: 'short', timeZone: data.timeZone }).format(new Date(iso))
  const { beside, below, from } = restsInWords(data, readerLocale(), say)
  const older = data.older && olderInWords(data.older, readerLocale('en-GB'), data.timeZone)
  const second = data.checkedIn?.length ? new Intl.ListFormat(readerLocale()).format(data.checkedIn) : null
  const checked: Msg = data.check === 'differs' && data.second !== null
    ? { key: second === null ? `${base}.check.differsBy` : `${base}.check.differsIn`, params: { value: amount(data.second), sources: second ?? '' } }
    : data.check === 'same' && second !== null ? { key: `${base}.check.sameIn`, params: { sources: second } } : { key: `${base}.check.${data.isChecked ? 'ofMap' : data.check}` }
  const asked: Msg = { key: data.period === null ? `${base}.asked` : `${base}.askedFor`, params: { time, connection: data.connection, period: data.period ?? '' } }
  return {
    // a subject stands on a locked telephone and in the list of a mailbox: no number over the systems of the company (PRV-3)
    subject: value === null || data.ofMap ? { key: `${base}.subjectRows`, params: { title } } : { key: `${base}.subject`, params: { title, value: amount(value) } },
    heading: { key: `${base}.heading`, params: { title } },
    isFirstAlone: data.ofMap,
    paragraphs: [
      // the first words stand there too
      ...(data.ofMap ? [asked] : []),
      ...(value === null ? [] : [line([amount(value), change && say(change.key, change.values)].filter(Boolean).join(', '))]),
      ...beside.map(line),
      ...data.rows.map((row) => line(`${row.label}: ${row.value === null ? say(`${base}.nothing`, {}) : amount(row.value)}`)),
      ...(data.moreRows > 0 ? [{ key: `${base}.more`, params: { count: data.moreRows } }] : []),
      ...(data.ofMap ? [] : [asked]),
      ...(older ? [{ key: older.key, params: older.values }] : []),
      ...(from.length > 0 ? [{ key: 'dataAnswer.from.title' }] : []),
      ...from.map(({ source, at, says }) => line(`${source}, ${moment(at)}: ${says}`)),
      ...below.map(line),
      ...(data.ownRows ? [{ key: `${base}.ownRows` }] : []),
      checked,
      ...mapChangesInWords({ ...data, after: data.change || data.rows.length > 0 ? 'anew' : 'differs' }, say, readerLocale('en-GB'), data.timeZone).map(line),
    ],
    action: { label: { key: `${base}.action` }, href: dataPagePath(ctx, data.pageId) },
    reason: reason(ctx),
  }
}

/** MCH-10: what is wrong with one of the organisation's machines, or with several. */
function aboutMachines(ctx: RenderContext, type: 'machine.away' | 'machine.disk_full' | 'machine.outdated', params: Record<string, string | number>, more = 0) {
  const base = `${P}.${type}`
  const subject: Msg = more > 0 ? { key: `${base}.subjectMany`, params: { ...params, count: more } } : { key: `${base}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${base}.body`, params }, { key: `${base}.what` }],
    action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}/settings/machines` },
    reason: reason(ctx),
  }
}

/** The person's own page about what they used, in this organisation; whoever looks after a group's budget answers there too. */
const ownUsagePath = (ctx: RenderContext): string => `/account/usage?${new URLSearchParams({ space: ctx.orgSlug })}`
const inDollars = (amount: number): string => new Intl.NumberFormat(readerLocale(), { maximumFractionDigits: 2 }).format(amount)
/** A moment as the clock of the organisation shows it. */
const clockDate = (iso: string, timeZone: string): string => `${new Intl.DateTimeFormat(readerLocale('en-GB'), { dateStyle: 'long', timeStyle: 'short', timeZone }).format(new Date(iso))} (${timeZone})`

/** CTL-2: which budget somebody asks about: "for today", of one kind of work, of a group or of the organisation. The name of a group only where an email may name things. */
function askedParams(data: NotificationPayload<'budget.request' | 'budget.request_answered'>, ctx: RenderContext): Record<string, string> {
  const group = ctx.detail === 'full' ? data.group : null
  return {
    orgName: ctx.orgName,
    period: String(ctx.t(`${P}.budget.periods.${data.period}`)),
    work: String(ctx.t(`web.budgets.work.${data.work}`)),
    date: clockDate(data.until, data.timeZone),
    whose: String(group ? ctx.t(`${P}.budget.whose.groupNamed`, { group }) : ctx.t(`${P}.budget.whose.${data.scope}`)),
  }
}

/** CTL-1: a budget of the organisation, or of the person who reads this. The new one begins at midnight where the organisation is. */
const budget =
  (whose: 'organization' | 'person'): EmailTemplate<'budget.organization' | 'budget.person'> =>
  (data, ctx) => {
    const key = `${P}.budget.${whose}`
    const params = {
      orgName: ctx.orgName,
      percent: data.percent,
      amount: inDollars(data.amountUsd),
      period: String(ctx.t(`${P}.budget.periods.${data.period}`)),
      work: String(ctx.t(`web.budgets.work.${data.work}`)),
      date: clockDate(data.resetsAt, data.timeZone),
    }
    const subject: Msg = { key: `${key}.subject_${data.mark}`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.budget.used`, params }, { key: `${key}.body_${data.mark}`, params }],
      action: { label: { key: `${key}.action` }, href: whose === 'organization' ? `${orgPath(ctx)}/settings/usage` : ownUsagePath(ctx) },
      reason: reason(ctx),
    }
  }

const usd = (amount: number) => new Intl.NumberFormat(readerLocale(), { style: 'currency', currency: 'USD' }).format(amount)

/** A reason of PLT-07's `WORKSPACE_FAILURE_REASONS`, or `other` for a code added since. */
const failureReason = (code: string): string => ((WORKSPACE_FAILURE_REASONS as readonly string[]).includes(code) ? code : 'other')

function longTime(iso: string): string {
  return `${new Intl.DateTimeFormat(readerLocale('en-GB'), { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(iso))} (UTC)`
}

/** The settings page of each step of the setup that can be handed over (apps/web/src/setup-step/steps.ts). */
const STEP_PAGES = { sign_in: 'sso', git: 'git', limits: 'ai' } as const satisfies Record<SetupHandoverStepName, string>

/** What became of a step, with the colleague's name where it is known. */
const ofStep = (type: 'setup.handover_finished' | 'setup.handover_ending', data: { step: SetupHandoverStepName; personName: string | null }, params: Record<string, string>): Msg =>
  data.personName ? { key: `${P}.${type}.subject_${data.step}`, params: { ...params, name: data.personName } } : { key: `${P}.${type}.subject_${data.step}_anonymous`, params }

const roleMsg = (role: 'admin' | 'editor' | 'viewer'): string => `${P}.roles.${role}`

export const EMAIL_TEMPLATES: { [T in NotificationType]: EmailTemplate<T> } = {
  'invitation.received': (data, ctx) => {
    const subject: Msg = data.inviterName
      ? { key: `${P}.invitation.received.subject`, params: { inviterName: data.inviterName, orgName: data.orgName } }
      : { key: `${P}.invitation.received.subject_anonymous`, params: { orgName: data.orgName } }
    return {
      subject,
      heading: subject,
      paragraphs: [
        // whoever may only look is not told of work
        data.role === 'viewer' ? { key: `${P}.invitation.received.body_viewer`, params: { orgName: data.orgName } } : { key: `${P}.invitation.received.body`, params: { orgName: data.orgName, role: String(ctx.t(roleMsg(data.role))) } },
        { key: `${P}.invitation.received.expires`, params: { date: longDate(data.expiresAt) } },
      ],
      action: { label: { key: `${P}.invitation.received.action` }, href: data.acceptUrl },
      reason: { key: `${P}.invitation.received.reason` },
    }
  },
  'setup.step_received': (data) => {
    const subject: Msg = data.askedBy
      ? { key: `${P}.setup.step_received.subject_${data.step}`, params: { name: data.askedBy, orgName: data.orgName } }
      : { key: `${P}.setup.step_received.subject_${data.step}_anonymous`, params: { orgName: data.orgName } }
    return {
      subject,
      heading: subject,
      paragraphs: [
        { key: `${P}.setup.step_received.body_${data.step}`, params: { orgName: data.orgName } },
        { key: `${P}.setup.step_received.only`, params: { date: longDate(data.expiresAt) } },
      ],
      action: { label: { key: `${P}.setup.step_received.action` }, href: data.url },
      reason: { key: `${P}.setup.step_received.reason` },
    }
  },
  'setup.step_ending': (data, ctx) => {
    const subject: Msg = { key: `${P}.setup.step_ending.subject_${data.step}`, params: { orgName: data.orgName, date: longDate(data.expiresAt) } }
    return {
      subject,
      heading: subject,
      paragraphs: [
        data.opened ? { key: `${P}.setup.step_ending.body_opened` } : { key: `${P}.setup.step_ending.body_unopened`, params: { date: longDate(data.sentOn) } },
        { key: `${P}.setup.step_ending.after` },
      ],
      action: data.opened ? { label: { key: `${P}.setup.step_received.action` }, href: `${orgPath(ctx)}/settings/${STEP_PAGES[data.step]}` } : null,
      reason: { key: `${P}.setup.step_received.reason` },
    }
  },
  'setup.handover_finished': (data, ctx) => {
    const subject = ofStep('setup.handover_finished', data, { orgName: ctx.orgName })
    return {
      subject,
      heading: subject,
      paragraphs: [
        { key: `${P}.setup.handover_finished.body_${data.step}` },
        ...(data.hasNote ? [{ key: `${P}.setup.handover_finished.note` }] : []),
        { key: `${P}.setup.handover_finished.over` },
      ],
      action: { label: { key: `${P}.setup.handover_finished.action` }, href: `${orgPath(ctx)}/settings/setup` },
      reason: reason(ctx),
    }
  },
  'setup.handover_ending': (data, ctx) => {
    const subject = ofStep('setup.handover_ending', data, { orgName: ctx.orgName, date: longDate(data.expiresAt) })
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.setup.handover_ending.body_${data.opened ? 'opened' : 'unopened'}` }, { key: `${P}.setup.handover_ending.more` }],
      action: { label: { key: `${P}.setup.handover_finished.action` }, href: `${orgPath(ctx)}/settings/setup` },
      reason: reason(ctx),
    }
  },
  'member.joined': (data, ctx) => {
    const subject: Msg = data.memberName
      ? { key: `${P}.member.joined.subject`, params: { memberName: data.memberName, orgName: ctx.orgName } }
      : { key: `${P}.member.joined.subject_anonymous`, params: { orgName: ctx.orgName } }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.member.joined.body`, params: { role: String(ctx.t(roleMsg(data.role))) } }],
      action: { label: { key: `${P}.member.joined.action` }, href: `${orgPath(ctx)}/settings/members` },
      reason: reason(ctx),
    }
  },
  'join_request.made': (data, ctx) => {
    const subject: Msg = data.personName
      ? { key: `${P}.join_request.made.subject`, params: { personName: data.personName, orgName: ctx.orgName } }
      : { key: `${P}.join_request.made.subject_anonymous`, params: { domain: data.domain, orgName: ctx.orgName } }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.join_request.made.body`, params: { domain: data.domain } }],
      action: { label: { key: `${P}.join_request.made.action` }, href: `${orgPath(ctx)}/settings/members` },
      reason: reason(ctx),
    }
  },
  'join_request.accepted': (data, ctx) => {
    const subject: Msg = { key: `${P}.join_request.accepted.subject`, params: { orgName: ctx.orgName } }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.join_request.accepted.body`, params: { orgName: ctx.orgName, role: String(ctx.t(roleMsg(data.role))) } }],
      action: { label: { key: `${P}.join_request.accepted.action`, params: { orgName: ctx.orgName } }, href: `${orgPath(ctx)}/home` },
      reason: reason(ctx),
    }
  },
  'role_request.made': (data, ctx) => {
    const subject: Msg = data.personName
      ? { key: `${P}.role_request.made.subject`, params: { personName: data.personName, orgName: ctx.orgName } }
      : { key: `${P}.role_request.made.subject_anonymous`, params: { orgName: ctx.orgName } }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.role_request.made.body` }],
      action: { label: { key: `${P}.role_request.made.action` }, href: `${orgPath(ctx)}/settings/members` },
      reason: reason(ctx),
    }
  },
  'role_request.accepted': (data, ctx) => {
    const subject: Msg = { key: `${P}.role_request.accepted.subject`, params: { orgName: ctx.orgName, role: String(ctx.t(roleMsg(data.role))) } }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.role_request.accepted.body` }],
      action: { label: { key: `${P}.role_request.accepted.action`, params: { orgName: ctx.orgName } }, href: `${orgPath(ctx)}/home` },
      reason: reason(ctx),
    }
  },
  // SGN-2: the address may belong to somebody else, so nothing here says what the document is about
  'guest.invitation_received': (data, ctx) => {
    // SGN-10, SGN-7: a role on a whole project, and a part of one, are no single document
    const what = data.wholeProject ? '_project' : data.withArea ? '_part' : ''
    const subject: Msg = data.inviterName
      ? { key: `${P}.guest.invitation_received.subject${what}`, params: { inviterName: data.inviterName } }
      : { key: `${P}.guest.invitation_received.subject${what}_anonymous`, params: { orgName: data.orgName } }
    // SCP-6: they are asked questions, and see no document
    if (data.questions) {
      const params = { count: data.questions, orgName: data.orgName, date: plainDate(data.endsOn) }
      const asked: Msg = data.inviterName ? { key: `${P}.guest.questions.sent.subject`, params: { ...params, actorName: data.inviterName } } : { key: `${P}.guest.questions.sent.subject_anonymous`, params }
      return {
        subject: asked,
        heading: asked,
        paragraphs: [
          { key: `${P}.guest.questions.body`, params },
          { key: `${P}.guest.invitation_received.sign_in` },
          { key: `${P}.guest.invitation_received.expires`, params: { date: longDate(data.expiresAt) } },
        ],
        action: { label: { key: `${P}.guest.questions.action` }, href: data.acceptUrl },
        reason: { key: `${P}.guest.questions.invited_reason` },
      }
    }
    return {
      subject,
      heading: subject,
      paragraphs: [
        { key: `${P}.guest.invitation_received.body${what}_${data.role}`, params: { orgName: data.orgName, date: plainDate(data.endsOn) } },
        { key: `${P}.guest.invitation_received.sign_in` },
        { key: `${P}.guest.invitation_received.expires`, params: { date: longDate(data.expiresAt) } },
      ],
      action: { label: { key: `${P}.guest.invitation_received.action${what}` }, href: data.acceptUrl },
      reason: { key: `${P}.guest.invitation_received.reason${what}` },
    }
  },
  'guest.questions': (data) => {
    const params = { count: data.count, orgName: data.orgName, date: plainDate(data.dueOn) }
    const subject: Msg = data.actorName && data.kind === 'sent' ? { key: `${P}.guest.questions.sent.subject`, params: { ...params, actorName: data.actorName } } : { key: `${P}.guest.questions.${data.kind}.subject_anonymous`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.guest.questions.body`, params }],
      action: { label: { key: `${P}.guest.questions.action` }, href: data.openUrl },
      reason: { key: `${P}.guest.questions.reason`, params },
    }
  },
  'guest.document_added': (data, ctx) => {
    const params = { count: data.documents, orgName: ctx.orgName }
    const subject: Msg = data.inviterName
      ? { key: `${P}.guest.document_added.subject`, params: { ...params, inviterName: data.inviterName } }
      : { key: `${P}.guest.document_added.subject_anonymous`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.guest.document_added.body_${data.role}`, params }],
      action: { label: { key: `${P}.guest.document_added.action`, params }, href: guestPath(ctx, data.documentId) },
      reason: reason(ctx),
    }
  },
  // SGN-10: a guest of a whole project works in it as its people do, so the links are theirs
  'guest.project_added': (data, ctx) => {
    const params = { projectName: data.projectName, orgName: ctx.orgName }
    const subject: Msg = data.inviterName
      ? { key: `${P}.guest.project_added.subject`, params: { ...params, inviterName: data.inviterName } }
      : { key: `${P}.guest.project_added.subject_anonymous`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.guest.project_added.body_${data.role}`, params: { ...params, date: plainDate(data.endsOn) } }],
      action: { label: { key: `${P}.guest.project_added.action`, params: { projectName: data.projectName } }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}` },
      reason: reason(ctx),
    }
  },
  'guest.access_ending': (data, ctx) => {
    const params = { name: data.guestName ?? data.domain, projectKey: data.projectKey, date: plainDate(data.endsOn) }
    const subject: Msg = { key: `${P}.guest.access_ending.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.guest.access_ending.body`, params: { ...params, domain: data.domain } }, { key: `${P}.guest.access_ending.nothing` }],
      action: { label: { key: `${P}.guest.access_ending.action` }, href: guestsOf(ctx, data.projectKey) },
      reason: reason(ctx),
    }
  },
  'guest.review_due': (data, ctx) => {
    const params = { count: data.guests, projectKey: data.projectKey, date: plainDate(data.confirmBy) }
    const subject: Msg = { key: `${P}.guest.review_due.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.guest.review_due.body`, params }],
      action: { label: { key: `${P}.guest.review_due.action` }, href: guestsOf(ctx, data.projectKey) },
      reason: reason(ctx),
    }
  },
  'guest.access_paused': (data, ctx) => {
    const params = { count: data.guests, projectKey: data.projectKey }
    const subject: Msg = { key: `${P}.guest.access_paused.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.guest.access_paused.body`, params }],
      action: { label: { key: `${P}.guest.access_paused.action` }, href: guestsOf(ctx, data.projectKey) },
      reason: reason(ctx),
    }
  },
  'member.access_ending': (data, ctx) => {
    const params = { orgName: ctx.orgName, date: plainDate(data.endsOn) }
    const subject: Msg = data.memberName ? { key: `${P}.member.access_ending.subject`, params: { ...params, name: data.memberName } } : { key: `${P}.member.access_ending.subject_anonymous`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.member.access_ending.body`, params }],
      action: { label: { key: `${P}.member.access_ending.action` }, href: `${orgPath(ctx)}/settings/members` },
      reason: reason(ctx),
    }
  },
  'guest.invitation_accepted': (data, ctx) => {
    const subject: Msg = data.guestName ? { key: `${P}.guest.invitation_accepted.subject`, params: { guestName: data.guestName } } : { key: `${P}.guest.invitation_accepted.subject_anonymous` }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.guest.invitation_accepted.body`, params: { domain: data.domain, projectKey: data.projectKey } }],
      action: { label: { key: `${P}.guest.invitation_accepted.action` }, href: guestsOf(ctx, data.projectKey) },
      reason: reason(ctx),
    }
  },
  'thread.needs_you': thread('thread.needs_you'),
  'thread.failed': thread('thread.failed'),
  'thread.finished': thread('thread.finished'),
  'thread.turn_finished': thread('thread.turn_finished'),
  'thread.coordinator_posted': thread('thread.coordinator_posted'),
  'thread.reminder': thread('thread.reminder'),
  'quota.warning': (data, ctx) => {
    const limit = String(ctx.t(`${P}.quota.warning.limits.${data.limitKey}`))
    const subject: Msg = { key: `${P}.quota.warning.subject_${data.threshold}`, params: { orgName: ctx.orgName, percent: data.percent, limit } }
    const resets = longDate(data.resetsAt)
    const body: Msg =
      data.threshold === 'grace'
        ? { key: `${P}.quota.warning.body_grace`, params: { limit, stopsAt: data.stopsAt ? longTime(data.stopsAt) : '' } }
        : { key: `${P}.quota.warning.body_${data.threshold}`, params: { limit, percent: data.percent, date: resets } }
    return {
      subject,
      heading: subject,
      paragraphs: [body],
      action: { label: { key: `${P}.quota.warning.action` }, href: `${orgPath(ctx)}/settings/usage` },
      reason: reason(ctx),
    }
  },
  'budget.organization': budget('organization'),
  'budget.person': budget('person'),
  'budget.group': (data, ctx) => {
    const key = `${P}.budget.group`
    const group = ctx.detail === 'full' ? data.name : null
    const params = {
      orgName: ctx.orgName,
      ...(group ? { group } : {}),
      percent: data.percent,
      amount: inDollars(data.amountUsd),
      period: String(ctx.t(`${P}.budget.periods.${data.period}`)),
      work: String(ctx.t(`web.budgets.work.${data.work}`)),
      date: clockDate(data.resetsAt, data.timeZone),
    }
    const subject: Msg = { key: `${key}.subject_${data.mark}${group ? '' : '_noName'}`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.budget.used`, params }, { key: `${key}.body_${data.mark}`, params }],
      action: { label: { key: `${key}.action` }, href: data.isOwn ? ownUsagePath(ctx) : `${orgPath(ctx)}/settings/usage` },
      reason: reason(ctx),
    }
  },
  'budget.request': (data, ctx) => {
    const key = `${P}.budget.request`
    const params = { ...askedParams(data, ctx), name: data.name, amount: inDollars(data.amountUsd) }
    const subject: Msg = { key: `${key}.subject${data.name.trim() ? '' : '_noName'}`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${key}.what`, params }, ...(data.work === 'all' ? [] : [{ key: `${P}.budget.onlyFor`, params }]), { key: data.isLate ? `${key}.late` : `${key}.body` }],
      action: { label: { key: `${key}.action` }, href: ownUsagePath(ctx) },
      reason: reason(ctx),
    }
  },
  'budget.request_answered': (data, ctx) => {
    const key = `${P}.budget.answered`
    const params = { ...askedParams(data, ctx), asked: inDollars(data.askedUsd), amount: inDollars(data.grantedUsd ?? 0) }
    const subject: Msg = { key: `${key}.subject_${data.answer}`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${key}.body_${data.answer}`, params }, ...(data.work === 'all' ? [] : [{ key: `${P}.budget.onlyFor`, params }])],
      action: { label: { key: `${P}.budget.person.action` }, href: ownUsagePath(ctx) },
      reason: reason(ctx),
    }
  },
  'api_token.expiring': (data, ctx) => {
    const params = { name: data.name, orgName: ctx.orgName, date: longDate(data.expiresAt) }
    if (data.directory) {
      const subject: Msg = { key: `${P}.api_token.expiring.subject_directory`, params }
      return {
        subject,
        heading: subject,
        paragraphs: [{ key: `${P}.api_token.expiring.body_directory`, params }],
        action: { label: { key: `${P}.api_token.expiring.action_directory` }, href: `${orgPath(ctx)}/settings/sso` },
        reason: reason(ctx),
      }
    }
    const personal = data.kind === 'personal'
    const subject: Msg = { key: personal ? `${P}.api_token.expiring.subject_personal` : `${P}.api_token.expiring.subject_service`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.api_token.expiring.body`, params }],
      action: personal
        ? { label: { key: `${P}.api_token.expiring.action_personal` }, href: '/account/api-tokens' }
        : { label: { key: `${P}.api_token.expiring.action_service` }, href: `${orgPath(ctx)}/settings/api-tokens` },
      reason: reason(ctx),
    }
  },
  'customer_key.locked': (data, ctx) => {
    const params = { orgName: ctx.orgName, time: longTime(data.since) }
    const subject: Msg = { key: `${P}.customer_key.locked.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [
        { key: data.reason === 'refused' ? `${P}.customer_key.locked.refused` : `${P}.customer_key.locked.no_answer`, params },
        { key: `${P}.customer_key.locked.what` },
        { key: `${P}.customer_key.locked.again` },
      ],
      action: { label: { key: `${P}.customer_key.locked.action` }, href: `${orgPath(ctx)}/settings/sign-in-data` },
      reason: reason(ctx),
    }
  },
  'org.suspended': (data, ctx) => {
    const subject: Msg = { key: `${P}.org.suspended.subject`, params: { orgName: ctx.orgName } }
    return {
      subject,
      heading: subject,
      paragraphs: [
        { key: ctx.isSingleOrg ? `${P}.org.suspended.ownBody` : `${P}.org.suspended.body`, params: { orgName: ctx.orgName, date: longDate(data.suspendedAt) } },
        { key: ctx.isSingleOrg ? `${P}.org.suspended.ownSupport` : `${P}.org.suspended.support` },
      ],
      action: { label: { key: `${P}.org.suspended.action` }, href: orgPath(ctx) },
      reason: reason(ctx),
    }
  },
  'billing.payment_failed': (data, ctx) => {
    const params = { orgName: ctx.orgName, planName: data.planName, date: longDate(data.graceEndsAt) }
    const subject: Msg = { key: data.reminder ? `${P}.billing.payment_failed.subject_reminder` : `${P}.billing.payment_failed.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.billing.payment_failed.body`, params }],
      action: { label: { key: `${P}.billing.payment_failed.action` }, href: `${orgPath(ctx)}/settings/billing` },
      reason: reason(ctx),
    }
  },
  'git.token_expiring': (data, ctx) => {
    const params = { orgName: ctx.orgName, label: data.label, host: data.host, date: longDate(data.expiresAt) }
    const subject: Msg = { key: `${P}.git.token_expiring.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.git.token_expiring.body`, params }],
      action: { label: { key: `${P}.git.token_expiring.action` }, href: `${orgPath(ctx)}/settings/git` },
      reason: reason(ctx),
    }
  },
  'git.token_invalid': (data, ctx) => {
    const params = { orgName: ctx.orgName, label: data.label, host: data.host }
    const subject: Msg = { key: `${P}.git.token_invalid.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.git.token_invalid.${data.relay ? 'relay' : 'body'}`, params }],
      action: { label: { key: `${P}.git.token_invalid.action` }, href: `${orgPath(ctx)}/settings/git` },
      reason: reason(ctx),
    }
  },
  // PRQ-6: for the person whose name stands on commits; CTL-5: or who sees what they may read at the Git server
  'git.account_needed': (data, ctx) => {
    const params = { orgName: ctx.orgName, host: data.host }
    const what = `${data.rights ? 'rights.' : ''}${data.why === 'asked' && data.several ? 'several' : data.why}`
    const subject: Msg = { key: `${P}.git.account_needed.${what}.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.git.account_needed.${what}.body`, params }],
      action: { label: { key: `${P}.git.account_needed.action` }, href: '/account/git-accounts' },
      reason: reason(ctx),
    }
  },
  // QAL: what the provider said, and what stands still until somebody repairs it
  'ai.connection_failing': (data, ctx) => {
    const base = `${P}.ai.connection_failing`
    const params = { orgName: ctx.orgName, name: data.name }
    const subject: Msg = { key: `${base}.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${base}.${data.stop}`, params }, { key: `${base}.until`, params }],
      action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}/settings/ai` },
      reason: reason(ctx),
    }
  },
  // SHW-9: which environment, and why a person is needed
  'browser.sign_in_stopped': (data, ctx) => {
    const base = `${P}.browser.sign_in_stopped`
    const params = { environment: data.environment, host: data.name }
    const subject: Msg = { key: `${base}.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${base}.${data.why}`, params }, { key: `${base}.until`, params }],
      action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}/settings/browser-sign-ins` },
      reason: reason(ctx),
    }
  },
  // SCN-1: that there is something to look at, and in which repository; never what it is or where
  'security.findings.new': (data, ctx) => {
    const base = `${P}.security.findings.new`
    const isFull = ctx.detail === 'full'
    const params = { orgName: ctx.orgName, count: data.count, ...(isFull ? { repository: data.repository } : {}) }
    const subject: Msg = { key: `${base}.subject${isFull ? '' : 'Minimal'}`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${base}.${data.why === 'taken' ? 'taken' : 'over'}`, params: { count: data.count } }, { key: `${base}.where` }],
      action: { label: { key: `${base}.action`, params: { count: data.count } }, href: `${orgPath(ctx)}/agents/security${data.findingId ? `/${enc(data.findingId)}` : `?repository=${enc(data.repositoryId)}`}` },
      reason: reason(ctx),
    }
  },
  'security.packages.hit': (data, ctx) => {
    const base = `${P}.security.packages.hit`
    const subject: Msg = { key: `${base}.subject`, params: { count: data.repositories, orgName: ctx.orgName } }
    return {
      subject, heading: subject, paragraphs: [{ key: `${base}.body`, params: { count: data.weaknesses } }, { key: `${base}.where` }], action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}/agents/security/packages` }, reason: reason(ctx),
    }
  },
  'security.finding.assigned': (data, ctx) => {
    const base = `${P}.security.finding.assigned`
    const isFull = ctx.detail === 'full'
    const subject: Msg = { key: `${base}.subject${isFull ? '' : 'Minimal'}`, params: isFull ? { repository: data.repository } : { orgName: ctx.orgName } }
    return { subject, heading: subject, paragraphs: [{ key: `${base}.body` }], action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}/agents/security/${enc(data.findingId)}` }, reason: reason(ctx) }
  },
  // SRC-9: which connection, since or until when, and what becomes of its files
  'knowledge.connection_ending': (data, ctx) => {
    const base = `${P}.knowledge.connection_ending`
    const params = { name: data.name, system: String(ctx.t(CONNECTED_SYSTEM[data.system])), date: longDate(data.on), closes: data.closesOn ? longDate(data.closesOn) : '' }
    // SRC-10: what a relay signs in with is on it, and has no end that we know of
    const about = data.system === 'relay' ? 'relay' : data.kind
    const subject: Msg = { key: `${base}.${about}.subject`, params }
    return {
      subject,
      heading: subject,
      // Nothing of a system behind an MCP server is copied: the agent asks it each time
      paragraphs: [{ key: data.system === 'mcp' ? `${base}.${data.kind}.mcp` : data.relay ? `${base}.ended.relay` : `${base}.${about}.body`, params }, ...(data.closesOn ? [{ key: `${base}.${about}.files`, params }] : [])],
      action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}/settings/connections` },
      reason: reason(ctx),
    }
  },
  // END-5: what ends, until when it works, what stands still then, and where the next one is entered
  'ending.near': (data, ctx) => {
    const base = `${P}.ending.near.${data.kind}`
    const params = { name: data.name, date: plainDate(data.lastDay) }
    const subject: Msg = { key: `${base}.${data.over ? 'over' : 'ends'}`, params }
    const href: Record<typeof data.kind, string> = {
      sign_in: `${orgPath(ctx)}/settings/sso`,
      secret: `${orgPath(ctx)}/settings/${data.workspaceId ? 'workspaces' : 'secrets'}`,
      own_secret: '/account/secrets',
      publishing: `${orgPath(ctx)}/settings/connections`,
      tracker: data.sends ? `${orgPath(ctx)}/specs/${enc(data.sends.projectKey)}/settings/tickets?sync=${enc(data.sends.trackerId)}` : `${orgPath(ctx)}/settings/connections`,
      outside_agent: `${orgPath(ctx)}/studio/agents/outside/${enc(data.id)}`,
    }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${base}.${data.over ? 'now' : 'then'}`, params }, { key: `${base}.${data.workspaceId ? 'do_workspace' : 'do'}`, params }],
      action: { label: { key: `${base}.action` }, href: href[data.kind] },
      reason: reason(ctx),
    }
  },
  // SRC-10: since when nothing was heard of the relay, and what stands still until it is back
  'knowledge.relay_away': (data, ctx) => {
    const base = `${P}.knowledge.relay_away`
    const params = { name: data.name, date: longDate(data.since), time: `${data.since.slice(11, 16)} UTC` }
    const subject: Msg = { key: `${base}.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${base}.body`, params }, { key: `${base}.what`, params }],
      action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}/settings/connections` },
      reason: reason(ctx),
    }
  },
  // WIS-5: an answer that is asked by the clock, and why there is none
  'data.answer': dataAnswer,
  'data.answer_missing': (data, ctx) => {
    const isShort = ctx.detail === 'minimal'
    // a reason can name a table
    const subject: Msg = isShort ? { key: `${P}.data.answer_missing.minimal.subject` } : { key: `${P}.data.answer_missing.${data.why}.subject`, params: { title: data.title } }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: isShort && data.why === 'failed' ? `${P}.data.answer_missing.minimal.failed` : `${P}.data.answer_missing.${data.why}.body${data.source !== undefined && !isShort && (data.why === 'later' || data.why === 'left_out') ? 'Of' : ''}`, ...(data.source !== undefined && { params: { source: data.source } }) }, ...(data.message && data.why === 'failed' && !isShort ? [{ key: `${P}.data.answer.line`, params: { text: data.message } }] : [])],
      action: { label: { key: `${P}.data.answer.action` }, href: dataPagePath(ctx, data.pageId) },
      reason: reason(ctx),
    }
  },
  // CMP-7: what changed, where the reader uses it, and the page that shows both texts
  'company_map.changed': mapChangedEmail,
  // CMP-8: the name of a source, of an entry and of a column are left out of a short email
  'company_map.source_changed': (data, ctx) => {
    const isShort = ctx.detail === 'minimal'
    const base = `${P}.company_map.source_changed`
    const params = { source: data.name ?? '', title: data.title, count: data.more }
    // a document that the reader may not open stands there without its name
    const subject: Msg = isShort ? { key: `${base}.minimal.subject` } : { key: `${base}.${data.what}.${data.name === null ? 'paper' : 'subject'}`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [
        ...(isShort ? [] : [{ key: `${base}.${data.more > 0 ? 'several' : 'one'}`, params }, ...(data.reason === '' || data.what === 'back' ? [] : [{ key: `${P}.data.answer.line`, params: { text: data.reason } }])]),
        { key: `${base}.${data.what}.body` },
      ],
      action: { label: { key: `${base}.action` }, href: mapSourcesPath(ctx, data.source) },
      reason: reason(ctx),
    }
  },
  'company_map.source_repaired': (data, ctx) => {
    const isShort = ctx.detail === 'minimal'
    const base = `${P}.company_map.source_repaired`
    const params = { source: data.name ?? '', title: data.title, count: data.more, name: data.actorName ?? '' }
    const subject: Msg = isShort ? { key: `${base}.minimal.subject` } : { key: `${base}.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: isShort ? [{ key: `${base}.minimal.body` }] : [{ key: `${base}.${data.name === null ? 'paper.' : ''}${data.more > 0 ? 'several' : 'one'}`, params }, ...(data.actorName === null ? [] : [{ key: `${base}.by`, params }])],
      action: { label: { key: `${P}.company_map.source_changed.action` }, href: mapSourcesPath(ctx, data.source) },
      reason: reason(ctx),
    }
  },
  'company_map.note_asked': mapNoteAskedEmail,
  'company_map.note_decided': mapNoteDecidedEmail,
  'company_map.worse': mapWorseEmail,
  'company_map.wrong_found': mapWrongFoundEmail,
  'company_map.wrong_answered': mapWrongAnsweredEmail,
  'company_map.number_told': numberToldEmail,
  'company_map.watch_stopped': watchStoppedEmail,
  // MCH-10: which machine it is about and, of several, how many more
  'machine.away': (data, ctx) => aboutMachines(ctx, 'machine.away', { name: data.name, date: longDate(data.since), time: `${data.since.slice(11, 16)} UTC` }, data.more),
  'machine.disk_full': (data, ctx) => aboutMachines(ctx, 'machine.disk_full', { name: data.name, percent: data.percent }, data.more),
  'machine.outdated': (data, ctx) => aboutMachines(ctx, 'machine.outdated', { name: data.name, version: data.version }, data.more),
  'environment.proposal_ended': (data, ctx) => {
    const { name, pullRequest: number } = data
    const base = `${P}.environment.proposal_ended`
    const subject: Msg = number === null ? { key: `${base}.failed.subject`, params: { name } } : { key: `${base}.subject`, params: { name } }
    return {
      subject,
      heading: subject,
      paragraphs: [number === null ? { key: `${base}.failed.body` } : { key: `${base}.body`, params: { number } }],
      action: { label: number === null ? { key: `${P}.environment.builds_failing.action` } : { key: `${base}.action` }, href: `${orgPath(ctx)}/settings/environments?proposal=${data.proposalId}` },
      reason: reason(ctx),
    }
  },
  'environment.builds_failing': (data, ctx) => {
    const base = `${P}.environment.builds_failing`
    const subject: Msg = { key: `${base}.subject`, params: { name: data.name } }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${base}.body`, params: { name: data.name, number: data.number } }, data.used === null ? { key: `${base}.none` } : { key: `${base}.stays`, params: { number: data.used } }],
      action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}/settings/environments?environment=${data.environmentId}&version=${data.number}` },
      reason: reason(ctx),
    }
  },
  'sso.domain_lapsed': (data, ctx) => {
    const params = { orgName: ctx.orgName, domain: data.domain }
    const subject: Msg = { key: `${P}.sso.domain_lapsed.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.sso.domain_lapsed.body`, params }],
      action: { label: { key: `${P}.sso.domain_lapsed.action` }, href: `${orgPath(ctx)}/settings/sso` },
      reason: reason(ctx),
    }
  },
  'sso.certificate_expiring': (data, ctx) => {
    const params = { orgName: ctx.orgName, providerName: data.providerName, days: data.days, notAfter: longDate(data.notAfter), fingerprint: data.fingerprint }
    const subject: Msg = { key: `${P}.sso.certificate_expiring.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.sso.certificate_expiring.body`, params }],
      action: { label: { key: `${P}.sso.certificate_expiring.action` }, href: `${orgPath(ctx)}/settings/sso` },
      reason: reason(ctx),
    }
  },
  'sso.break_glass_used': (data, ctx) => {
    const params = { orgName: ctx.orgName, ownerName: data.ownerName, providerName: data.providerName }
    const subject: Msg = { key: `${P}.sso.break_glass_used.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.sso.break_glass_used.body`, params }],
      action: { label: { key: `${P}.sso.break_glass_used.action` }, href: `${orgPath(ctx)}/settings/audit` },
      reason: reason(ctx),
    }
  },
  'workspace.failed': (data, ctx) => {
    const subject: Msg = { key: `${P}.workspace.failed.subject`, params: { workspaceName: data.workspaceName } }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.workspace.failed.reasons.${failureReason(data.reason)}` }, { key: `${P}.workspace.failed.body` }],
      action: { label: { key: `${P}.workspace.failed.action` }, href: `${orgPath(ctx)}/agents/w/${enc(data.workspaceId)}` },
      reason: reason(ctx),
    }
  },
  'workspace.transferred': (data, ctx) => {
    const subject: Msg = { key: `${P}.workspace.transferred.subject`, params: { workspaceName: data.workspaceName } }
    return {
      subject,
      heading: subject,
      paragraphs: [
        data.byName ? { key: `${P}.workspace.transferred.body`, params: { name: data.byName } } : { key: `${P}.workspace.transferred.bodyNoName` },
        { key: `${P}.workspace.transferred.yours` },
      ],
      action: { label: { key: `${P}.workspace.transferred.action` }, href: `${orgPath(ctx)}/agents/w/${enc(data.workspaceId)}` },
      reason: reason(ctx),
    }
  },
  'workspace.machine_ending': (data, ctx) => {
    const subject: Msg = { key: `${P}.workspace.machine_ending.subject`, params: { workspaceName: data.workspaceName } }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.workspace.machine_ending.body`, params: { when: longTime(data.endsAt) } }, { key: `${P}.workspace.machine_ending.after` }],
      action: { label: { key: `${P}.workspace.machine_ending.action` }, href: `${orgPath(ctx)}/agents/w/${enc(data.workspaceId)}` },
      reason: reason(ctx),
    }
  },
  'workspace.task_full': (data, ctx) => {
    const key = `${P}.workspace.task_full`
    const params = { workspaceName: data.workspaceName, count: data.count }
    const subject: Msg = ctx.detail === 'full' && data.title ? { key: `${key}.subject`, params: { title: data.title } } : { key: `${key}.subject_untitled`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [
        { key: `${key}.limits.${data.by}` },
        { key: `${key}.skipped`, params },
        data.until ? { key: `${key}.until`, params: { when: longTime(data.until) } } : { key: `${key}.withoutEnd` },
      ],
      action: { label: { key: `${P}.workspace.task_action` }, href: taskPath(ctx, data) },
      reason: reason(ctx),
    }
  },
  'workspace.task_off': (data, ctx) => {
    const key = `${P}.workspace.task_off`
    const params = { workspaceName: data.workspaceName, count: data.count }
    const subject: Msg = ctx.detail === 'full' && data.title ? { key: `${key}.subject`, params: { title: data.title } } : { key: `${key}.subject_untitled`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${key}.${data.why}`, params }, { key: `${key}.on` }],
      action: { label: { key: `${P}.workspace.task_action` }, href: taskPath(ctx, data) },
      reason: reason(ctx),
    }
  },
  'workspace.task_asks': (data, ctx) => {
    const key = `${P}.workspace.task_asks`
    const params = { workspaceName: data.workspaceName, count: data.count }
    const subject: Msg = ctx.detail === 'full' && data.title ? { key: `${key}.subject`, params: { title: data.title } } : { key: `${key}.subject_untitled`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [data.problem ? { key: `${P}.workspace.task_check.problems.${data.problem}` } : { key: `${key}.unsure`, params }, { key: `${key}.waits`, params }],
      action: { label: { key: `${P}.workspace.task_action` }, href: taskPath(ctx, data) },
      reason: reason(ctx),
    }
  },
  'workspace.task_check_failed': (data, ctx) => {
    const key = `${P}.workspace.task_check`
    const params = { workspaceName: data.workspaceName, count: data.count }
    const subject: Msg = ctx.detail === 'full' && data.title ? { key: `${key}.subject`, params: { title: data.title } } : { key: `${key}.subject_untitled`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${key}.problems.${data.problem}` }, { key: `${key}.skipped`, params }, { key: `${key}.page` }],
      action: { label: { key: `${P}.workspace.task_action` }, href: taskPath(ctx, data) },
      reason: reason(ctx),
    }
  },
  'workspace.asked_for': (data, ctx) => {
    const who = data.byName ? { key: `${P}.workspace.asked_for.subject`, params: { name: data.byName } } : { key: `${P}.workspace.asked_for.subjectNoName` }
    const where = data.name ? { key: `${P}.workspace.asked_for.body`, params: { place: data.name } } : { key: `${P}.workspace.asked_for.bodyNoPlace` }
    return {
      subject: who,
      heading: who,
      paragraphs: [where, { key: `${P}.workspace.asked_for.stop` }],
      action: { label: { key: `${P}.workspace.asked_for.action` }, href: `${orgPath(ctx)}/agents?busy` },
      reason: reason(ctx),
    }
  },
  'benefit.people_shown': (data, ctx) => {
    const key = `${P}.benefit.people_shown`
    const who: Msg = data.byName ? { key: `${key}.subject`, params: { name: data.byName, orgName: ctx.orgName } } : { key: `${key}.subjectNoName`, params: { orgName: ctx.orgName } }
    return {
      subject: who,
      heading: who,
      paragraphs: [{ key: `${key}.body` }],
      action: { label: { key: `${key}.action` }, href: `${orgPath(ctx)}/settings/usage` },
      reason: reason(ctx),
    }
  },
  'chat.shared': (data, ctx) => {
    const key = `${P}.chat.shared`
    const who = data.actorName ? '' : 'NoName'
    const params = { name: data.actorName ?? '', title: data.title }
    const subject: Msg = ctx.detail === 'full' && data.title ? { key: `${key}.subject${who}`, params } : { key: `${key}.minimal${who}`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${key}.${data.can}` }, { key: `${key}.nothingElse` }],
      action: { label: { key: `${key}.action` }, href: `${orgPath(ctx)}/agents/shared/${enc(data.sharedChatId)}` },
      reason: reason(ctx),
    }
  },
  'workspace.retention_warning': (data, ctx) => {
    const params = { workspaceName: data.workspaceName, days: data.days, date: longDate(data.deleteAfter) }
    const subject: Msg = { key: `${P}.workspace.retention_warning.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.workspace.retention_warning.body`, params }, { key: `${P}.workspace.retention_warning.repository` }],
      action: { label: { key: `${P}.workspace.retention_warning.action` }, href: `${orgPath(ctx)}/agents/w/${enc(data.workspaceId)}` },
      reason: reason(ctx),
    }
  },
  'org.deletion_scheduled': (data, ctx) => {
    const params = { orgName: ctx.orgName, date: longDate(data.hardDeleteAfter) }
    const subject: Msg = { key: `${P}.org.deletion_scheduled.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.org.deletion_scheduled.body`, params }, { key: `${P}.org.deletion_scheduled.restore`, params }],
      action: { label: { key: `${P}.org.deletion_scheduled.action` }, href: `${orgPath(ctx)}/settings/data#restore=${enc(data.orgId)}` },
      reason: reason(ctx),
    }
  },
  'privacy.breach_notice': (data, ctx) => {
    const subject: Msg = { key: `${P}.privacy.breach_notice.subject`, params: { orgName: ctx.orgName } }
    return {
      subject,
      heading: subject,
      paragraphs: [
        { key: ctx.isSingleOrg ? `${P}.privacy.breach_notice.ownBody` : `${P}.privacy.breach_notice.body`, params: { orgName: ctx.orgName, date: longDate(data.detectedAt), incident: data.incident } },
        ...data.data.map((kind): Msg => ({ key: `${P}.privacy.breach_notice.data.${kind}` })),
        { key: ctx.isSingleOrg ? `${P}.privacy.breach_notice.ownNext` : `${P}.privacy.breach_notice.next`, params: { incident: data.incident } },
      ],
      action: { label: { key: `${P}.privacy.breach_notice.action` }, href: orgPath(ctx) },
      reason: reason(ctx),
    }
  },
  'specs.suggestion.decided': (data, ctx) => {
    const params = { count: data.count, deciderName: data.deciderName ?? String(ctx.t(`${P}.specs.suggestion.someone`)) }
    const subject: Msg = data.hasReason ? { key: `${P}.specs.suggestion.decided.withReason`, params: { deciderName: params.deciderName } } : { key: `${P}.specs.suggestion.decided.${data.decision}`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [...whichDocument(data, ctx), data.hasReason ? { key: `${P}.specs.suggestion.decided.bodyReason` } : { key: `${P}.specs.suggestion.decided.body`, params: { count: data.count } }],
      about: documentPlace(data, ctx),
      action: { label: { key: `${P}.specs.suggestion.action` }, href: hasItsOwnPage(data) ? `${specsDocumentPath(ctx, data)}?suggestion=${enc(data.suggestionId)}` : specsDocumentPath(ctx, data) },
      reason: reason(ctx),
    }
  },
  'specs.suggestion.proposed': (data, ctx) => {
    const source = String(ctx.t(`${P}.specs.suggestion.sources.${data.source}`))
    const subject: Msg = { key: `${P}.specs.suggestion.proposed.${data.reason}.subject`, params: { source } }
    return {
      subject,
      heading: subject,
      paragraphs: [...whichDocument(data, ctx), { key: `${P}.specs.suggestion.proposed.${data.reason}.body` }],
      about: documentPlace(data, ctx),
      action: { label: { key: `${P}.specs.suggestion.action` }, href: specsDocumentPath(ctx, data) },
      reason: reason(ctx),
    }
  },
  'specs.comment.mentioned': (data, ctx) => commentEmail('mentioned', data, ctx),
  'specs.comment.replied': (data, ctx) => commentEmail('replied', data, ctx),
  'specs.comment.resolved': (data, ctx) => commentEmail('resolved', data, ctx),
  'specs.review.requested': (data, ctx) => phaseEmail('review.requested', data, ctx),
  'specs.phase.approved': (data, ctx) => phaseEmail('phase.approved', data, ctx),
  'specs.phase.reopened': (data, ctx) => phaseEmail('phase.reopened', data, ctx),
  'specs.phase.step_opened': (data, ctx) => phaseEmail('phase.step_opened', data, ctx),
  'specs.phase.step_reminder': (data, ctx) => phaseEmail('phase.step_reminder', data, ctx),
  'specs.phase.done_for_you': (data, ctx) => phaseEmail(`phase.done_for_you.${data.act}`, data, ctx),
  'specs.phase.sent_back': (data, ctx) => phaseEmail('phase.sent_back', data, ctx),
  'specs.phase.approval_outdated': (data, ctx) => phaseEmail('phase.approval_outdated', data, ctx),
  'specs.alert.told': alertToldEmail,
  'specs.source.changed': sourceChangedEmail,
  'specs.parity.asked': parityAskedEmail,
  'specs.recovery_run.areas_ready': recoveryReadyEmail,
  'specs.recovery_run.budget_low': (data, ctx) => recoveryEmail('budget_low', data, ctx, { spent: usd(data.spentUsd), budget: usd(data.budgetUsd) }),
  'specs.recovery_run.paused': (data, ctx) => recoveryEmail(`paused.${data.reason}`, data, ctx, {}),
  'specs.recovery_run.ended': recoveryEndedEmail,
  'specs.agent_work.ended': agentWorkEndedEmail,
  'specs.closing.due': closingDueEmail,
  'specs.feature_retirement.changed': featureRetirementEmail,
  'specs.open_point.assigned': (data, ctx) => openPointEmail('assigned', data, ctx, { actorName: data.actorName }),
  'specs.open_point.unassigned': (data, ctx) => openPointEmail(noLongerYours(data), data, ctx, { actorName: data.actorName, toName: data.toName }),
  'specs.open_point.due': (data, ctx) => openPointEmail('due', data, ctx, { dueOn: data.dueOn }),
  'specs.open_point.overdue': (data, ctx) => openPointEmail(data.ownerName ? 'overdue' : 'overdue_nobody', data, ctx, { dueOn: data.dueOn, ownerName: data.ownerName }),
  'specs.open_point.look_again': (data, ctx) => openPointEmail(data.why, data, ctx, data.dueOn ? { dueOn: data.dueOn } : {}),
  'specs.open_point.decided': (data, ctx) => openPointEmail(data.outcome, data, ctx, { actorName: data.actorName }),
  'specs.pages.sent': pagesSentEmail,
  'specs.rule_checks.sent': (data, ctx) => ruleChecksEmail('sent', data, ctx, { actorName: data.actorName ?? String(ctx.t(`${P}.specs.rule_checks.someone`)) }),
  'specs.rule_checks.reminder': (data, ctx) => ruleChecksEmail('reminder', data, ctx, {}),
  'specs.rule_samples.asked': ruleSamplesEmail,
  'specs.expert_interview.sent': (data, ctx) => expertInterviewEmail('sent', data, ctx, 'checks'),
  'specs.expert_interview.done': (data, ctx) => expertInterviewEmail('done', data, ctx, `checks/interviews/${enc(data.interviewId)}`),
  'specs.skill_proposal.for_you': (data, ctx) => skillProposalEmail(data, ctx),
  'specs.question_set.sent': (data, ctx) => questionSetEmail('sent', data, ctx),
  'specs.question_set.reminder': (data, ctx) => questionSetEmail('reminder', data, ctx),
  'specs.question_set.done': (data, ctx) => {
    const params = { projectKey: data.projectKey, count: data.missing }
    const subject: Msg = { key: `${P}.specs.question_set.done.subject_${data.reason}`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.specs.question_set.done.body` }, ...(data.missing > 0 ? [{ key: `${P}.specs.question_set.done.missing`, params }] : [])],
      action: { label: { key: `${P}.specs.question_set.done.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/question-sets/answers?set=${enc(data.setId)}` },
      reason: reason(ctx),
    }
  },
  'specs.source_questions.reminder': sourceQuestionsEmail,
  'specs.controls.went_back': controlsWentBackEmail,
  'specs.change_request.waiting': (data, ctx) => changeRequestEmail('waiting', data, ctx),
  'specs.change_request.decided': (data, ctx) => changeRequestEmail(data.decision, data, ctx),
  'specs.change_request.done_for_you': (data, ctx) => changeRequestEmail(`done_for_you.${data.decision}`, data, ctx),
  'specs.theme_case.returned': (data, ctx) => themeCaseEmail('returned', data, ctx),
  'specs.theme_case.value_check': (data, ctx) => themeCaseEmail('value_check', data, ctx),
  'specs.theme_answer.asked': themeAnswerAskedEmail,
  'specs.theme_answer.returned': themeAnswerReturnedEmail,
  'specs.theme_live.ready': themeLiveReadyEmail,
  'specs.theme_live.back': themeLiveBackEmail,
  'specs.feedback.live': feedbackLiveEmail,
  'specs.feedback.answered': feedbackAnsweredEmail,
  'feedback.live': toldEmail,
  'specs.knowledge_source.failing': (data, ctx) => knowledgeSourceEmail('failing', data, ctx),
  'specs.knowledge_source.withdrawal': (data, ctx) => knowledgeSourceEmail('withdrawal', data, ctx),
  'specs.knowledge_source.asked': knowledgeSourceAskedEmail,
  'specs.meeting.asked': meetingAskedEmail,
  'specs.meeting.waits': meetingWaitsEmail,
  'specs.meeting.sign_in': meetingSignInEmail,
  'specs.work_item.assigned': (data, ctx) => workItemEmail('assigned', data, ctx),
  'specs.work_item.unassigned': (data, ctx) => workItemEmail(noLongerYours(data), data, ctx),
  'specs.work_item.blocked': (data, ctx) => workItemEmail('blocked', data, ctx, ctx.detail === 'full' ? data.reason : null),
  'specs.work_item.reworded': (data, ctx) => workItemEmail('reworded', data, ctx),
  'specs.work_item.start_asked': workItemStartAskedEmail,
  'specs.work_item.raised': workItemRaisedEmail,
  'specs.work_item.taken_back': workItemTakenBackEmail,
  'specs.test_case.assigned': (data, ctx) => testCaseEmail('assigned', data, ctx),
  'specs.test_case.mentioned': (data, ctx) => testCaseEmail('mentioned', data, ctx),
  'specs.test_run.assigned': (data, ctx) => testRunEmail(data, ctx),
  'specs.test_bug.assigned': (data, ctx) => testBugEmail('assigned', data, ctx),
  'specs.test_bug.unassigned': (data, ctx) => testBugEmail(noLongerYours(data), data, ctx),
  'specs.test_bug.mentioned': (data, ctx) => testBugEmail('mentioned', data, ctx),
  'specs.security_finding.reported': (data, ctx) => securityFindingEmail('reported', data, ctx),
  'specs.security_finding.shared': (data, ctx) => securityFindingEmail('shared', data, ctx),
  'specs.standards.exception_requested': (data, ctx) => standardExceptionEmail('exception_requested', data, ctx),
  'specs.standards.exception_decided': (data, ctx) => standardExceptionEmail(data.decision === 'approved' ? 'exception_approved' : 'exception_rejected', data, ctx),
  'specs.standards.exception_ending': (data, ctx) => standardExceptionEmail('exception_ending', data, ctx),
  'specs.old_system_files.ready': (data, ctx) => oldSystemFilesEmail('ready', data, ctx),
  'specs.old_system_files.failed': (data, ctx) => oldSystemFilesEmail('failed', data, ctx),
  'specs.document_file.ready': (data, ctx) => documentFileEmail('ready', data, ctx),
  'specs.document_file.failed': (data, ctx) => documentFileEmail('failed', data, ctx),
  'specs.urgent_fix.assigned': (data, ctx) => urgentFixEmail('assigned', data, ctx),
  'specs.urgent_fix.draft_ready': (data, ctx) => urgentFixEmail('draft_ready', data, ctx),
  'specs.urgent_fix.due': (data, ctx) => urgentFixEmail('due', data, ctx),
  'specs.urgent_fix.overdue': (data, ctx) => urgentFixEmail('overdue', data, ctx),
  'specs.urgent_fix.weekly': (data, ctx) => {
    const params = { projectKey: data.projectKey, count: data.overdue, open: data.open }
    const subject: Msg = { key: `${P}.specs.urgent_fix.weekly.subject`, params }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.specs.urgent_fix.weekly.body`, params }],
      action: { label: { key: `${P}.specs.urgent_fix.listAction` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/urgent-fixes?show=overdue` },
      reason: reason(ctx),
    }
  },
  'specs.new_code.weekly': (data, ctx) => newCodeEmail('weekly', data.projectKey, { count: data.fresh, folders: data.folders }, ctx),
  'specs.drift.differences_waiting': (data, ctx) => differencesEmail(data, ctx),
  'specs.drift.person_left': (data, ctx) => personLeftEmail(data, ctx),
  'specs.repositories.unread': (data, ctx) => unreadRepositoriesEmail(data, ctx),
  'specs.release_fixes.missing': (data, ctx) => releaseFixesEmail(data.projectKey, data.fixes, ctx),
  'specs.new_code.waiting': (data, ctx) => newCodeEmail('waiting', data.projectKey, { count: data.folders, files: data.files, days: data.days }, ctx),
  'specs.project_request.received': (data, ctx) => projectRequestEmail('received', data, null, ctx),
  'specs.project_request.changed': (data, ctx) => projectRequestEmail(data.kind, data, null, ctx),
  'specs.project_request.answered': (data, ctx) => projectRequestEmail(data.kind, data, data.date, ctx),
  'specs.project_request.warning': (data, ctx) => projectRequestEmail(data.kind, data, data.date, ctx),
  'specs.overlap.conflict': (data, ctx) => overlapEmail('conflict', data, { count: data.others }, ctx),
  'specs.overlap.reworded': (data, ctx) => overlapEmail('reworded', data, { count: data.others }, ctx),
  'specs.overlap.area': (data, ctx) => overlapEmail('area', data, { count: data.others }, ctx),
  'specs.overlap.asked': (data, ctx) => overlapEmail('asked', data, { personName: data.personName ?? String(ctx.t(`${P}.specs.phase.someone`)) }, ctx),
  'automations.run_as_requested': (data, ctx) => runAsEmail(data, ctx),
  'specs.deputy.changed': deputyEmail,
  'specs.member.added': memberAddedEmail,
  'specs.document.shared': documentSharedEmail,
  'specs.programme.joined': programmeJoinedEmail,
  'specs.programme.week_sent': programmeWeekEmail,
  'handover.left': (data, ctx) => handoverEmail('left', data, null, ctx),
  'skills.version.waits': (data, ctx) => skillVersionEmail('waits', data, ctx),
  'skills.version.decided': (data, ctx) => skillVersionEmail(data.decision, data, ctx),
  'plugins.version.waits': pluginVersionsEmail,
  'plugins.place.problem': pluginPlaceEmail,
  'plugins.trouble': pluginTroubleEmail,
  'studio.release.waits': (data, ctx) => studioReleaseEmail('waits', data, ctx),
  'studio.release.decided': (data, ctx) => studioReleaseEmail(data.what, data, ctx),
  'studio.promotion.waits': (data, ctx) => studioPromotionEmail('waits', data, ctx),
  'studio.promotion.decided': (data, ctx) => studioPromotionEmail(data.what, data, ctx),
  'studio.library.waits': (data, ctx) => studioLibraryEmail('waits', data, ctx),
  'studio.library.decided': (data, ctx) => studioLibraryEmail(data.decision, data, ctx),
  'studio.proposal.waits': (data, ctx) => studioProposalEmail('waits', data, ctx),
  'studio.proposal.decided': (data, ctx) => studioProposalEmail(data.decision, data, ctx),
  'studio.rules.waits': (data, ctx) => studioRulesEmail('waits', data, ctx),
  'studio.rules.decided': (data, ctx) => studioRulesEmail(data.what, data, ctx),
  'studio.agents.nobody': agentsOfNobodyEmail,
  'studio.part.opened': partOpenedEmail,
  'studio.unit.no_administrator': unitOfNobodyEmail,
  'studio.trial.ends': trialEndsEmail,
  'studio.hosted.needs_you': hostedNeedsYouEmail,
  'studio.hosted.export_ready': hostedExportEmail,
  'studio.hosted.break': hostedBreakEmail,
  'studio.hosted.elsewhere': hostedElsewhereEmail,
  'studio.hosted.planned': hostedPlannedEmail,
  'studio.hosted.limit': hostedLimitEmail,
  'studio.hosted.help': hostedHelpEmail,
  'studio.hosted.help_open': hostedHelpOpenEmail,
  'studio.hosted.update': hostedUpdateEmail,
  'studio.hosted.restore': hostedRestoreEmail,
  'studio.hosted.takeaway': hostedTakeawayEmail,
  'studio.hosted.operators': hostedOperatorsEmail,
  'studio.given.decided': givenDecidedEmail,
  'studio.given.ended': givenEndedEmail,
  'studio.given.answered': givenAnsweredEmail,
  'studio.given.waits': givenWaitsEmail,
  'studio.all_runtimes.weekly': allRuntimesEmail,
  'studio.finding.critical': (data, ctx) => studioFindingEmail('critical', data, ctx),
  'studio.finding.back': (data, ctx) => studioFindingEmail('back', data, ctx),
  'studio.finding.given': (data, ctx) => studioFindingGivenEmail(data, ctx),
  'studio.findings.digest': studioFindingsEmail,
  'studio.access.let_in': (data, ctx) => studioLetInEmail(data, ctx),
  'studio.lock.asked': (data, ctx) => studioLockEmail('asked', data, ctx),
  'studio.lock.ended': (data, ctx) => studioLockEmail('ended', data, ctx),
  'studio.note.named': (data, ctx) => studioNoteEmail(data, ctx),
  'studio.answer.not_right': (data, ctx) => studioAnswerEmail(data, ctx),
  'handover.passed_on': (data, ctx) => handoverEmail(data.kind, data, data.actorName, ctx, data.kind === 'declined' ? data.connectionName : undefined),
  'automations.run_waits': (data, ctx) => automationRunEmail(`run_waits.${data.kind}`, `${P}.automations.run_waits.action`, automationRunPath(ctx, data), data, ctx, { count: data.count, date: longDate(data.date) }),
  'automations.needs_look': (data, ctx) =>
    data.reason === 'failed'
      ? automationRunEmail('needs_look.failed', `${P}.automations.needs_look.failed.action`, automationRunPath(ctx, data), data, ctx)
      : automationRunEmail(`needs_look.${data.reason}`, `${P}.automations.action`, automationPath(ctx, data), data, ctx, { date: data.date ? longDate(data.date) : '' }),
  'automations.paused': (data, ctx) => {
    const params = ctx.detail === 'full' ? { automationName: data.automationName, projectKey: data.projectKey } : { projectKey: data.projectKey }
    const subject: Msg = { key: `${P}.automations.paused.subject`, params: { projectKey: data.projectKey } }
    return {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.automations.paused.${data.reason}.${ctx.detail === 'full' ? 'body' : 'bodyMinimal'}`, params }],
      action: { label: { key: `${P}.automations.action` }, href: automationPath(ctx, data) },
      reason: reason(ctx),
    }
  },
}

/** An automation's page, `/o/<slug>/specs/<KEY>/automations/<id>` (SAG-04's link for `automations.*`). */
export function automationPath(ctx: RenderContext, data: { projectKey: string; automationId: string }): string {
  return `${orgPath(ctx)}/specs/${enc(data.projectKey)}/automations/${enc(data.automationId)}`
}

/** A run of an automation, `/o/<slug>/specs/<KEY>/automations/runs/<id>`: what a webhook links to for an event without a record. */
export function automationRunPath(ctx: PathContext, data: { projectKey: string; runId: string }): string {
  return `${orgPath(ctx)}/specs/${enc(data.projectKey)}/automations/runs/${enc(data.runId)}`
}

/** QAL-1: what an automation that nobody watches needs: its name (left out when the organisation keeps emails minimal) and the link. */
function automationRunEmail(base: string, action: string, href: string, data: { projectKey: string; automationName: string }, ctx: RenderContext, params: Record<string, string | number> = {}): EmailBody {
  const subject: Msg = { key: `${P}.automations.${base}.subject`, params: { projectKey: data.projectKey } }
  const full = ctx.detail === 'full'
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.automations.${base}.${full ? 'body' : 'bodyMinimal'}`, params: { projectKey: data.projectKey, ...(full ? { automationName: data.automationName } : {}), ...params } }],
    action: { label: { key: action }, href },
    reason: reason(ctx),
  }
}

/**
 * SAG-04: someone asks the recipient to run an automation as themselves, or to agree to wider restrictions for one they
 * run: who asked, the automation's name (left out when the organisation keeps emails minimal) and the link to its page,
 * where Take over is. Never the prompt, body template or URL.
 */
function runAsEmail(data: NotificationPayload<'automations.run_as_requested'>, ctx: RenderContext): EmailBody {
  const requesterName = data.requestedByName ?? String(ctx.t(`${P}.automations.someone`))
  const base = `${P}.automations.run_as_requested.${data.reason}`
  const subject: Msg = { key: `${base}.subject`, params: { requesterName } }
  const body: Msg =
    ctx.detail === 'full'
      ? { key: `${base}.body`, params: { requesterName, automationName: data.automationName, projectKey: data.projectKey } }
      : { key: `${base}.bodyMinimal`, params: { requesterName, projectKey: data.projectKey } }
  return {
    subject,
    heading: subject,
    paragraphs: [body, { key: `${P}.automations.run_as_requested.takeOver` }],
    action: { label: { key: `${P}.automations.action` }, href: automationPath(ctx, data) },
    reason: reason(ctx),
  }
}

/** A work item's page, `/o/<slug>/specs/<KEY>/items/<itemKey>` (WEB-15's link for `specs.work_item.*`, SPC-16 step 9). */
export function workItemPath(ctx: PathContext, data: { projectKey: string; itemKey: string }): string {
  return `${orgPath(ctx)}/specs/${enc(data.projectKey)}/items/${enc(data.itemKey)}`
}

/**
 * SPC-10: an item assigned to the recipient, taken over from them, or set to Blocked: who acted and which item, with
 * the link to it. Blocked also says the reason its setter wrote for the team, unless the organisation keeps emails
 * minimal (`notifications.emailDetail`).
 */
type NoLongerYours = 'unassigned' | 'unassigned.somebody' | 'unassigned.nobody'
/** Whoever did it has it now, or somebody else does, or nobody. */
const noLongerYours = (data: { to?: 'somebody' | 'nobody' | undefined }): NoLongerYours => (data.to ? `unassigned.${data.to}` : 'unassigned')
/** Who has it now, where that is said (`{{name}}`). */
const nowOf = (toName: string | null | undefined, ctx: RenderContext) => (toName === undefined ? {} : { name: toName ?? String(ctx.t(`${P}.specs.deputy.somebody`)) })

/** `more` in the payload: several items at once, which the project's list has together. */
function workItemsEmail(kind: 'assigned' | NoLongerYours | 'blocked' | 'reworded', data: NotificationPayload<'specs.work_item.assigned'> & { toName?: string | null | undefined }, ctx: RenderContext, blockedReason: string | null): EmailBody {
  const params = { actorName: data.actorName ?? String(ctx.t(`${P}.specs.work_item.someone`)), itemKey: data.itemKey, projectKey: data.projectKey, count: data.more ?? 0, ...nowOf(data.toName, ctx) }
  const subject: Msg = { key: `${P}.specs.work_item.many.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: blockedReason ? [{ key: `${P}.specs.work_item.many.blocked.bodyWithReason`, params: { ...params, reason: blockedReason } }] : [{ key: `${P}.specs.work_item.many.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.work_item.many.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/items${kind === 'assigned' || kind === 'reworded' ? '?view=mine&assignee=me' : ''}` },
    reason: reason(ctx),
  }
}

function workItemEmail(kind: 'assigned' | NoLongerYours | 'blocked' | 'reworded', data: NotificationPayload<'specs.work_item.assigned'> & { toName?: string | null | undefined }, ctx: RenderContext, blockedReason: string | null = null): EmailBody {
  if (data.more) return workItemsEmail(kind, data, ctx, blockedReason)
  const someone = String(ctx.t(`${P}.specs.work_item.someone`))
  const params = { actorName: data.actorName ?? someone, itemKey: data.itemKey, ...nowOf(data.toName, ctx) }
  const subject: Msg = { key: `${P}.specs.work_item.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: blockedReason ? [{ key: `${P}.specs.work_item.blocked.bodyWithReason`, params: { ...params, reason: blockedReason } }] : [{ key: `${P}.specs.work_item.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.work_item.action` }, href: workItemPath(ctx, data) },
    reason: reason(ctx),
  }
}

/** A feedback theme's page, `/o/<slug>/specs/<KEY>/feedback/themes/<THM-n>`. */
export function feedbackItemPath(ctx: RenderContext, data: { projectKey: string; itemKey: string }): string {
  return `${orgPath(ctx)}/specs/${enc(data.projectKey)}/feedback/${enc(data.itemKey)}`
}

export function feedbackThemePath(ctx: RenderContext, data: { projectKey: string; themeKey: string }): string {
  return `${orgPath(ctx)}/specs/${enc(data.projectKey)}/feedback/themes/${enc(data.themeKey)}`
}

/** TRC-2: a file that requirements of the project quote has other words now, was withdrawn (TRC-3), or ends soon or is over (TRC-4). Never which file, or a word of it. */
function sourceChangedEmail(data: NotificationPayload<'specs.source.changed'>, ctx: RenderContext): EmailBody {
  const params = { projectKey: data.projectKey, count: data.count }
  const subject: Msg = { key: `${P}.specs.source.changed.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: data.withdrawn ? `${P}.specs.source.changed.withdrawnBody` : data.period ? `${P}.specs.source.changed.${data.period}Body` : `${P}.specs.source.changed.body`, params }],
    action: { label: { key: `${P}.specs.source.changed.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/sources-to-check` },
    reason: reason(ctx),
  }
}

/** RPL-1: the recipient is the second person for a drop in a parity plan. Never what is dropped, or why. */
function parityAskedEmail(data: NotificationPayload<'specs.parity.asked'>, ctx: RenderContext): EmailBody {
  const params = { projectKey: data.projectKey, actorName: data.actorName ?? String(ctx.t(`${P}.specs.parity.asked.someone`)) }
  const subject: Msg = { key: `${P}.specs.parity.asked.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.parity.asked.body`, params }],
    action: { label: { key: `${P}.specs.parity.asked.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/parity?plan=${enc(data.planId)}${data.level === 'rule' ? '&level=rule' : ''}&show=waiting` },
    reason: reason(ctx),
  }
}

/** PGE-6: who asks for a look at a page, and what stands beside it: the kind and the number, never what the page says. The link opens it there. */
function alertToldEmail(data: NotificationPayload<'specs.alert.told'>, ctx: RenderContext): EmailBody {
  const subject: Msg = { key: `${P}.specs.alert.told.subject`, params: { actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)) } }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.alert.told.${data.kind}`, params: { count: data.count } }, ...whichDocument(data, ctx), { key: `${P}.specs.alert.told.why` }],
    about: documentPlace(data, ctx),
    action: { label: { key: `${P}.specs.alert.told.action` }, href: `${specsDocumentPath(ctx, data)}?alert=${data.kind}` },
    reason: reason(ctx),
  }
}

/** RPO-7.3: a long recovery run of the recipient. Never the name of a document or the words of a question. */
function recoveryEmail(kind: 'budget_low' | `paused.${RecoveryPause}`, data: { projectKey: string; runId: string; kind?: 'check' }, ctx: RenderContext, about: Record<string, string>): EmailBody {
  const params = { projectKey: data.projectKey, ...about }
  const subject: Msg = { key: data.kind === 'check' ? (kind === 'budget_low' ? `${P}.specs.recovery_run.budget_low.check.subject` : `${P}.specs.recovery_run.paused.check.subject`) : `${P}.specs.recovery_run.${kind}.subject`, params }
  return { ...recoveryBody(data, ctx, subject), paragraphs: [{ key: `${P}.specs.recovery_run.${kind}.body`, params }] }
}

const recoveryBody = (data: { projectKey: string; runId: string }, ctx: RenderContext, subject: Msg): Omit<EmailBody, 'paragraphs'> => ({
  subject,
  heading: subject,
  action: { label: { key: `${P}.specs.recovery_run.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/recovery?run=${enc(data.runId)}` },
  reason: reason(ctx),
})

/** Areas that have documents to look at or questions to answer; of a run along a tree, the pages of families of features. */
function recoveryReadyEmail(data: NotificationPayload<'specs.recovery_run.areas_ready'>, ctx: RenderContext): EmailBody {
  const key = `${P}.specs.recovery_run.areas_ready`
  const own = data.way === 'tree' ? `${key}.tree` : key
  const isNamed = data.name !== null && ctx.detail === 'full'
  return {
    ...recoveryBody(data, ctx, isNamed ? { key: `${own}.one.subject`, params: { projectKey: data.projectKey, name: data.name! } } : { key: `${own}.subject`, params: { projectKey: data.projectKey, count: data.areas } }),
    paragraphs: [
      ...(data.documents > 0 ? [{ key: `${key}.documents`, params: { count: data.documents } }] : []),
      ...(data.questions > 0 ? [{ key: `${key}.questions`, params: { count: data.questions } }] : []),
      { key: `${own}.body` },
    ],
  }
}

/** Every area of the run is done and its rules are checked, or somebody else stopped it. */
function recoveryEndedEmail(data: NotificationPayload<'specs.recovery_run.ended'>, ctx: RenderContext): EmailBody {
  if (data.report) return recoveryReportEmail(data, data.report, ctx)
  const about = (part: string, count: number) => (count > 0 ? [{ key: `${P}.specs.recovery_run.ended.${part}`, params: { count } }] : [])
  return {
    ...recoveryBody(data, ctx, { key: `${P}.specs.recovery_run.ended.${data.kind === 'check' ? 'check.' : ''}${data.state}.subject`, params: { projectKey: data.projectKey } }),
    paragraphs: [
      ...(data.kind === 'check' ? [] : [{ key: `${P}.specs.recovery_run.ended.areas`, params: { count: data.done } }]),
      ...about('failed', data.failed),
      ...about('documents', data.documents),
      ...(data.rules ? [{ key: `${P}.specs.recovery_run.ended.rules`, params: { count: data.rules.agree } }, ...about('toAccept', data.rules.toAccept ?? 0), ...about('person', data.rules.person)] : []),
    ],
  }
}

/** WHL-5: the short version of the report of a run in three lines: what is written, what a person has to decide, and that nothing counts before that. */
function recoveryReportEmail(data: NotificationPayload<'specs.recovery_run.ended'>, report: NonNullable<NotificationPayload<'specs.recovery_run.ended'>['report']>, ctx: RenderContext): EmailBody {
  const key = `${P}.specs.recovery_run.report`
  const { pages, requirements, criteria, minutes, costUsd, differs, nobody } = report
  const things = differs + nobody
  const took = { minutes: String(minutes ?? 1), cost: costUsd === null ? '' : usd(costUsd) }
  const subject: Msg = { key: `${key}.${data.state}.${things > 0 ? 'subject' : 'nothing.subject'}`, params: { projectKey: data.projectKey, ...(things > 0 ? { count: things } : {}) } }
  return {
    subject,
    heading: subject,
    paragraphs: [
      pages === 0 ? { key: `${key}.${costUsd === null ? 'noPage' : 'noPageFor'}`, params: took } : { key: `${key}.${costUsd === null ? 'written' : 'writtenFor'}`, params: { count: pages, requirements: String(requirements), criteria: String(criteria), ...took } },
      { key: `${key}.${things > 0 ? 'decide' : 'agrees'}${report.newProduct ? 'New' : ''}`, params: things > 0 ? { differs: String(differs), nobody: String(nobody) } : {} },
      // of a run that only compared what is new with the pages of earlier runs there is nothing to accept (#2420)
      ...(pages === 0 && data.state === 'done' && data.failed === 0 ? [] : [{ key: `${key}.${data.state === 'done' && data.failed === 0 ? 'counts' : 'missing'}` }]),
    ],
    action: { label: { key: `${key}.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/recovery/report?run=${enc(data.runId)}` },
    reason: reason(ctx),
  }
}

/** TIM-1: longer work of Ask the agent is done, waits for an answer, or stopped, and why. Never the name of a page. */
function agentWorkEndedEmail(data: NotificationPayload<'specs.agent_work.ended'>, ctx: RenderContext): EmailBody {
  const key = `${P}.specs.agent_work.ended`
  const subject: Msg = { key: `${key}.subject.${data.why === 'done' || data.why === 'asks' ? data.why : 'stopped'}`, params: { projectKey: data.projectKey } }
  const about = (part: string, count: number) => (count > 0 ? [{ key: `${key}.${part}`, params: { count } }] : [])
  return {
    subject,
    heading: subject,
    paragraphs: [
      ...(data.why === 'done' ? [] : [{ key: `${key}.why.${data.why}` }]),
      ...about('pages', data.pages),
      ...about('left', data.left),
      ...(data.waiting > 0 ? [{ key: `${key}.waiting` }] : []),
      ...(data.why === 'done' && data.pages + data.waiting === 0 ? [{ key: `${key}.look` }] : []),
    ],
    action: { label: { key: `${key}.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/ask?chat=${enc(data.chatId)}` },
    reason: reason(ctx),
  }
}

/** RPL-9: a later date of a system that was switched off has come. Never what is kept or deleted. */
function closingDueEmail(data: NotificationPayload<'specs.closing.due'>, ctx: RenderContext): EmailBody {
  const params = { system: data.system, projectKey: data.projectKey, dueOn: plainDate(data.dueOn) }
  const subject: Msg = { key: `${P}.specs.closing.due.subject.${data.kind}`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.closing.due.body.${data.kind}`, params }, { key: `${P}.specs.closing.due.role`, params }],
    action: { label: { key: `${P}.specs.closing.due.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/parity?plan=${enc(data.planId)}&view=closing` },
    reason: reason(ctx),
  }
}

/** IMP-11: a plan to retire a feature waits for the recipient, was answered, or its day has come. Never the reason. */
function featureRetirementEmail(data: NotificationPayload<'specs.feature_retirement.changed'>, ctx: RenderContext): EmailBody {
  const params = { title: data.title, projectKey: data.projectKey, day: plainDate(data.day) }
  const subject: Msg = { key: `${P}.specs.feature_retirement.changed.subject.${data.what}`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [...whyDeputy(data, ctx), { key: `${P}.specs.feature_retirement.changed.body.${data.what}`, params }],
    action: { label: { key: `${P}.specs.feature_retirement.changed.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/features/${enc(data.name)}` },
    reason: reason(ctx),
  }
}

/** REG-1: an open point given to the recipient, due soon, long over its date (REG-4), to be looked at again (MAP-5), settled or dismissed. Never its title or the decision. */
function openPointEmail(kind: 'assigned' | NoLongerYours | 'due' | 'overdue' | 'overdue_nobody' | 'date_over' | 'code_changed' | 'code_gone' | 'decided' | 'confirmed' | 'wrong' | 'dismissed', data: { projectKey: string; pointKey: string; standsInFor?: string | null }, ctx: RenderContext, about: { actorName?: string | null; toName?: string | null | undefined; ownerName?: string | null; dueOn?: string }): EmailBody {
  const params = {
    pointKey: data.pointKey,
    projectKey: data.projectKey,
    ...(about.dueOn ? { dueOn: plainDate(about.dueOn), ...(about.ownerName ? { ownerName: about.ownerName } : {}) } : { actorName: about.actorName ?? String(ctx.t(`${P}.specs.open_point.someone`)), ...nowOf(about.toName, ctx) }),
  }
  const subject: Msg = { key: `${P}.specs.open_point.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [...whyDeputy(data, ctx), { key: `${P}.specs.open_point.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.open_point.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/open-points/${enc(data.pointKey)}` },
    reason: reason(ctx),
  }
}

/** LRN-5: an automation that an agent proposed for the recipient. Never what it would do. */
function skillProposalEmail(data: NotificationPayload<'specs.skill_proposal.for_you'>, ctx: RenderContext): EmailBody {
  const params = { projectKey: data.projectKey, actorName: data.actorName ?? String(ctx.t(`${P}.specs.skill_proposal.someone`)) }
  const subject: Msg = { key: `${P}.specs.skill_proposal.for_you.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.skill_proposal.for_you.body`, params }],
    action: { label: { key: `${P}.specs.skill_proposal.for_you.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/automations?sheet=proposal:${enc(data.proposalId)}` },
    reason: reason(ctx),
  }
}

/** RUL-5: questions that wait for the recipient, or are answered. Never a question or an answer. */
function expertInterviewEmail(kind: 'sent' | 'done', data: { projectKey: string; count: number; actorName: string | null }, ctx: RenderContext, page: string): EmailBody {
  const params = { count: data.count, projectKey: data.projectKey, actorName: data.actorName ?? String(ctx.t(`${P}.specs.expert_interview.someone`)) }
  const subject: Msg = { key: `${P}.specs.expert_interview.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.expert_interview.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.expert_interview.${kind}.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/${page}` },
    reason: reason(ctx),
  }
}

/** RUL-3: rules that wait for the recipient, by their number. Never a rule's words. */
function pagesSentEmail(data: NotificationPayload<'specs.pages.sent'>, ctx: RenderContext): EmailBody {
  const params = { count: data.count, projectKey: data.projectKey, actorName: data.actorName ?? String(ctx.t(`${P}.specs.pages.someone`)) }
  const subject: Msg = { key: `${P}.specs.pages.sent.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.pages.sent.body`, params }],
    action: { label: { key: `${P}.specs.pages.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/take-over?sent=1` },
    reason: reason(ctx),
  }
}

function ruleChecksEmail(kind: 'sent' | 'reminder', data: { projectKey: string; count: number }, ctx: RenderContext, about: { actorName?: string }): EmailBody {
  const params = { count: data.count, projectKey: data.projectKey, ...about }
  const subject: Msg = { key: `${P}.specs.rule_checks.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.rule_checks.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.rule_checks.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/checks` },
    reason: reason(ctx),
  }
}

/** OLD-5: rules that were drawn by chance, for the recipient to grade with others. Never a rule's words. */
function ruleSamplesEmail(data: NotificationPayload<'specs.rule_samples.asked'>, ctx: RenderContext): EmailBody {
  const params = { projectKey: data.projectKey, actorName: data.actorName ?? String(ctx.t(`${P}.specs.rule_checks.someone`)) }
  const subject: Msg = { key: `${P}.specs.rule_samples.asked.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.rule_samples.asked.body`, params: { count: data.count } }],
    action: { label: { key: `${P}.specs.rule_samples.asked.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/old-system?system=${enc(data.systemId)}&step=experts` },
    reason: reason(ctx),
  }
}

/** SCP-6: questions of a set that wait for a member of the organisation, on a page of their own. Never their words or the project. */
function questionSetEmail(kind: 'sent' | 'reminder', data: NotificationPayload<'specs.question_set.sent'>, ctx: RenderContext): EmailBody {
  const params = { count: data.count, date: plainDate(data.dueOn), actorName: data.actorName ?? String(ctx.t(`${P}.specs.rule_checks.someone`)) }
  const subject: Msg = { key: `${P}.specs.question_set.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.question_set.body`, params }],
    action: { label: { key: `${P}.specs.question_set.action` }, href: `/answer/${enc(ctx.orgSlug)}/${enc(data.setId)}` },
    reason: reason(ctx),
  }
}

/** TRC-5: questions about sources that wait for the recipient, by their number. Never a question's words or a file's name. */
function sourceQuestionsEmail(data: NotificationPayload<'specs.source_questions.reminder'>, ctx: RenderContext): EmailBody {
  const params = { count: data.count, projectKey: data.projectKey }
  const subject: Msg = { key: `${P}.specs.source_questions.reminder.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.source_questions.reminder.body`, params }],
    action: { label: { key: `${P}.specs.source_questions.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/questions?mine=1` },
    reason: reason(ctx),
  }
}

/** SCP-7: controls of the recipient that went back, by their number. Never a control's words or the list's name. */
function controlsWentBackEmail(data: NotificationPayload<'specs.controls.went_back'>, ctx: RenderContext): EmailBody {
  const params = { count: data.count, projectKey: data.projectKey }
  const subject: Msg = { key: `${P}.specs.controls.went_back.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.controls.went_back.body`, params }],
    action: { label: { key: `${P}.specs.controls.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/demands?list=${enc(data.listId)}&view=gaps` },
    reason: reason(ctx),
  }
}

/** SCP-3: a change request that waits for the recipient, or what was decided on theirs. Never its title, its cost or a reason; an outside person's link is their own page. */
function changeRequestEmail(kind: 'waiting' | ChangeRequestOutcome | `done_for_you.${ChangeRequestOutcome}`, data: { projectKey: string; requestId: string; requestKey: string; actorName: string | null; standsInFor?: string | null }, ctx: RenderContext): EmailBody {
  const params = { requestKey: data.requestKey, projectKey: data.projectKey, actorName: data.actorName ?? String(ctx.t(`${P}.specs.change_request.someone`)) }
  const subject: Msg = { key: `${P}.specs.change_request.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [...whyDeputy(data, ctx), { key: `${P}.specs.change_request.${kind === 'waiting' && ctx.guest ? 'waiting_guest' : kind}.body`, params }],
    action: { label: { key: `${P}.specs.change_request.action` }, href: ctx.guest ? `${guestPath(ctx)}/changes/${enc(data.requestId)}` : `${orgPath(ctx)}/specs/${enc(data.projectKey)}/changes/${enc(data.requestKey)}` },
    reason: reason(ctx),
  }
}

/** SCP-8: a business case that came back on its date, or whose value to look at after the release. Never a word of the case. */
function themeCaseEmail(kind: 'returned' | 'value_check', data: NotificationPayload<'specs.theme_case.returned'>, ctx: RenderContext): EmailBody {
  const params = { themeKey: data.themeKey }
  const subject: Msg = { key: `${P}.specs.theme_case.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.theme_case.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.theme_case.action` }, href: `${feedbackThemePath(ctx, data)}#case` },
    reason: reason(ctx),
  }
}

/** FDB-2: somebody wants Cowork to build the item and may not start it: the item's page opens with what a run costs. */
function themeAnswerAskedEmail(data: NotificationPayload<'specs.theme_answer.asked'>, ctx: RenderContext): EmailBody {
  const params = { actorName: data.actorName ?? String(ctx.t(`${P}.specs.work_item.someone`)), itemKey: data.itemKey, themeKey: data.themeKey }
  const subject: Msg = { key: `${P}.specs.theme_answer.asked.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.theme_answer.asked.body`, params }],
    action: { label: { key: `${P}.specs.work_item.action` }, href: `${workItemPath(ctx, data)}?runInCloud=1` },
    reason: reason(ctx),
  }
}

/** DFT-4: somebody who may not start Cowork asks somebody who may. The link opens the item with what a run costs. */
function workItemStartAskedEmail(data: NotificationPayload<'specs.work_item.start_asked'>, ctx: RenderContext): EmailBody {
  const params = { actorName: data.actorName ?? String(ctx.t(`${P}.specs.work_item.someone`)), itemKey: data.itemKey }
  const subject: Msg = { key: `${P}.specs.work_item.start_asked.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.work_item.start_asked.body`, params }],
    action: { label: { key: `${P}.specs.work_item.action` }, href: `${workItemPath(ctx, data)}?runInCloud=1` },
    reason: reason(ctx),
  }
}

/** FDB-2: the day of a Not now came. */
function themeAnswerReturnedEmail(data: NotificationPayload<'specs.theme_answer.returned'>, ctx: RenderContext): EmailBody {
  const params = { themeKey: data.themeKey }
  const subject: Msg = { key: `${P}.specs.theme_answer.returned.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.theme_answer.returned.body`, params }],
    action: { label: { key: `${P}.specs.theme_answer.action` }, href: feedbackThemePath(ctx, data) },
    reason: reason(ctx),
  }
}

/** FDB-3: what people wrote about is live, and a message to them waits for a look, or goes out by itself. */
function themeLiveReadyEmail(data: NotificationPayload<'specs.theme_live.ready'>, ctx: RenderContext): EmailBody {
  const params = { themeKey: data.themeKey, count: data.people }
  // nobody of them can be told here: they wrote through tickets, and a person answers there
  const onlyTickets = data.people === 0
  const subject: Msg = { key: `${P}.specs.theme_live.ready.subject${onlyTickets ? '_tickets' : ''}`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.theme_live.ready.body${onlyTickets ? '_tickets' : data.byItself ? '_by_itself' : ''}`, params }],
    action: { label: { key: `${P}.specs.theme_live.${onlyTickets || data.byItself ? 'action' : 'action_send'}` }, href: feedbackThemePath(ctx, data) },
    reason: reason(ctx),
  }
}

/** FDB-3: a theme that was live is reported again. The versions only where an email may hold the words of a project. */
function themeLiveBackEmail(data: NotificationPayload<'specs.theme_live.back'>, ctx: RenderContext): EmailBody {
  const isFull = ctx.detail === 'full'
  const params = { themeKey: data.themeKey, version: isFull ? (data.version ?? '') : '', fixedIn: isFull ? (data.fixedIn ?? '') : '' }
  const subject: Msg = { key: `${P}.specs.theme_live.back.subject`, params }
  const body = params.version && params.fixedIn ? 'body_versions' : params.version ? 'body_version' : 'body'
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.theme_live.back.${body}`, params }],
    action: { label: { key: `${P}.specs.theme_live.action` }, href: feedbackThemePath(ctx, data) },
    reason: reason(ctx),
  }
}

/** FDB-3: to a member who wrote about it. What the person who sent it said is on the theme's page. */
function feedbackLiveEmail(data: NotificationPayload<'specs.feedback.live'>, ctx: RenderContext): EmailBody {
  const params = { themeKey: data.themeKey, subject: ctx.detail === 'full' ? data.subject : '' }
  const subject: Msg = { key: `${P}.specs.feedback.live.subject${params.subject ? '' : '_minimal'}`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.feedback.live.body`, params }],
    action: { label: { key: `${P}.specs.theme_live.action` }, href: feedbackThemePath(ctx, data) },
    reason: reason(ctx),
  }
}

/** NXT-1: to a member who wrote a message: it was answered. The answer is on the message's page. */
function feedbackAnsweredEmail(data: NotificationPayload<'specs.feedback.answered'>, ctx: RenderContext): EmailBody {
  const params = { itemKey: data.itemKey }
  const subject: Msg = { key: `${P}.specs.feedback.answered.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.feedback.answered.body`, params }],
    action: { label: { key: `${P}.specs.feedback.answered.action` }, href: feedbackItemPath(ctx, data) },
    reason: reason(ctx),
  }
}

/** FDB-3: to somebody outside who wrote and agreed that the team may write back: the words of the person who sent it, and one way to be forgotten. */
function toldEmail(data: NotificationPayload<'feedback.live'>, ctx: RenderContext): EmailBody {
  const subject: Msg = { key: `${P}.feedback.live.subject`, params: { subject: data.subject } }
  // somebody who wrote to a shop knows the shop, and nobody of the name of this product
  const orgName = ctx.personal ? null : sayableName(ctx.orgName)
  return {
    ...(orgName ? { from: { key: `${P}.feedback.live.from`, params: { orgName, product: ctx.product || 'Nexgile' } } } : {}),
    subject,
    heading: subject,
    paragraphs: data.words
      .split(/\n+/)
      .filter((p) => p.trim() !== '')
      .map((text) => ({ key: `${P}.feedback.live.paragraph`, params: { text: text.trim() } })),
    action: null,
    reason: { key: `${P}.feedback.live.reason`, params: { orgName: ctx.orgName, date: plainDate(data.wroteAt.slice(0, 10)) } },
    stop: { key: `${P}.feedback.live.stop` },
  }
}

/** FDB-2: feedback made the item urgent. The reason only in an email that may hold the words of a project. */
/** A "Revert" was merged: the item's change is out of the code again. The name of the pull request only where an email may hold the names of a project. */
function workItemTakenBackEmail(data: NotificationPayload<'specs.work_item.taken_back'>, ctx: RenderContext): EmailBody {
  const params = { itemKey: data.itemKey, projectKey: data.projectKey, pullRequest: data.pullRequest, count: data.more ?? 0 }
  const which = data.more ? 'taken_back.many' : 'taken_back'
  const subject: Msg = { key: `${P}.specs.work_item.${which}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [
      { key: ctx.detail === 'full' ? `${P}.specs.work_item.${which}.body` : `${P}.specs.work_item.${which}.bodyWithoutName`, params },
      { key: `${P}.specs.work_item.${which}.${data.isStillDone ? 'stillDone' : 'openAgain'}`, params },
    ],
    action: { label: { key: data.more ? `${P}.specs.work_item.many.action` : `${P}.specs.work_item.action` }, href: data.more ? `${orgPath(ctx)}/specs/${enc(data.projectKey)}/items` : workItemPath(ctx, data) },
    reason: reason(ctx),
  }
}

function workItemRaisedEmail(data: NotificationPayload<'specs.work_item.raised'>, ctx: RenderContext): EmailBody {
  const params = { actorName: data.actorName ?? String(ctx.t(`${P}.specs.work_item.someone`)), itemKey: data.itemKey, themeKey: data.themeKey }
  const subject: Msg = { key: `${P}.specs.work_item.raised.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [ctx.detail === 'full' && data.reason ? { key: `${P}.specs.work_item.raised.bodyWithReason`, params: { ...params, reason: data.reason } } : { key: `${P}.specs.work_item.raised.body`, params }],
    action: { label: { key: `${P}.specs.work_item.action` }, href: workItemPath(ctx, data) },
    reason: reason(ctx),
  }
}

/** SRC-5: the sources of a project's knowledge, or of the organisation's own. */
export function knowledgeSourcesPath(ctx: RenderContext, data: { projectKey: string | null }): string {
  return `${orgPath(ctx)}${data.projectKey ? `/specs/${enc(data.projectKey)}/knowledge` : '/settings/knowledge'}#sources`
}

/** SRC-5: a document source that keeps failing, or that waits for an answer. Its name is only in a full email. */
function knowledgeSourceEmail(kind: 'failing' | 'withdrawal', data: NotificationPayload<'specs.knowledge_source.failing'>, ctx: RenderContext): EmailBody {
  const params = { sourceName: ctx.detail === 'full' ? data.sourceName : String(ctx.t(`${P}.specs.knowledge_source.someSource`)) }
  const subject: Msg = { key: `${P}.specs.knowledge_source.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.knowledge_source.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.knowledge_source.action` }, href: knowledgeSourcesPath(ctx, data) },
    reason: reason(ctx),
  }
}

/** SRC-8: the Admin of a project asks for documents of the organisation. What they wrote is on the page only. */
function knowledgeSourceAskedEmail(data: NotificationPayload<'specs.knowledge_source.asked'>, ctx: RenderContext): EmailBody {
  const params = { projectKey: data.projectKey, actorName: data.actorName ?? String(ctx.t(`${P}.specs.knowledge_source.asked.someone`)) }
  const subject: Msg = { key: `${P}.specs.knowledge_source.asked.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.knowledge_source.asked.body`, params }],
    action: { label: { key: `${P}.specs.knowledge_source.asked.action` }, href: `${orgPath(ctx)}/settings/knowledge#asked` },
    reason: reason(ctx),
  }
}

/** What a meeting decided, beside its text (KNW-4): `/o/:orgSlug/specs/:projectKey/knowledge/:fileId?panel=meeting`. */
export function meetingPath(ctx: RenderContext, data: { projectKey: string; fileId: string }): string {
  return `${orgPath(ctx)}/specs/${enc(data.projectKey)}/knowledge/${enc(data.fileId)}?panel=meeting`
}

/** KNW-4: decisions of a meeting that the recipient may suggest, and who asks may not. */
function meetingAskedEmail(data: NotificationPayload<'specs.meeting.asked'>, ctx: RenderContext): EmailBody {
  const params = { projectKey: data.projectKey, count: data.count, actorName: data.actorName ?? String(ctx.t(`${P}.specs.meeting.asked.someone`)) }
  const subject: Msg = { key: `${P}.specs.meeting.asked.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.meeting.asked.body`, params }],
    action: { label: { key: `${P}.specs.meeting.asked.action` }, href: meetingPath(ctx, data) },
    reason: reason(ctx),
  }
}

/** The recipient's own meetings (KNW-6): `/o/:orgSlug/specs/:projectKey/knowledge?meetings=arriving`. */
const arrivingMeetingsPath = (ctx: RenderContext, projectKey: string): string => `${orgPath(ctx)}/specs/${enc(projectKey)}/knowledge?meetings=arriving`

/** KNW-6: which meeting is said by its day and time alone. */
function meetingWaitsEmail(data: NotificationPayload<'specs.meeting.waits'>, ctx: RenderContext): EmailBody {
  const base = `${P}.specs.meeting.waits`
  const params = { projectKey: data.projectKey, date: longDate(data.on), time: `${data.on.slice(11, 16)} UTC` }
  const subject: Msg = { key: `${base}.${data.kind}.subject`, params }
  return { subject, heading: subject, paragraphs: [{ key: `${base}.${data.kind}.body`, params }], action: { label: { key: `${base}.action` }, href: arrivingMeetingsPath(ctx, data.projectKey) }, reason: reason(ctx) }
}

/** KNW-6: where the recipient signs in again, and until when nothing is lost. */
function meetingSignInEmail(data: NotificationPayload<'specs.meeting.sign_in'>, ctx: RenderContext): EmailBody {
  const base = `${P}.specs.meeting.sign_in`
  const params = { projectKey: data.projectKey, system: String(ctx.t(CONNECTED_SYSTEM[data.system])), days: ARRIVING_MEETING_LIMITS.lookBackDays }
  const subject: Msg = { key: `${base}.subject`, params }
  return { subject, heading: subject, paragraphs: [{ key: `${base}.body`, params }], action: { label: { key: `${base}.action` }, href: arrivingMeetingsPath(ctx, data.projectKey) }, reason: reason(ctx) }
}

/** The page of a test case (TST-1): `/o/:orgSlug/specs/:projectKey/tests/cases/:number`. */
export function testCasePath(ctx: RenderContext, data: { projectKey: string; caseKey: string }): string {
  return `${orgPath(ctx)}/specs/${enc(data.projectKey)}/tests/cases/${enc(data.caseKey.replace(/^TC-/, ''))}`
}

/** TST-1: a case the recipient became the default assignee of, or a mention in its discussion (never the comment's text). */
function testCaseEmail(kind: 'assigned' | 'mentioned', data: NotificationPayload<'specs.test_case.assigned'>, ctx: RenderContext): EmailBody {
  const params = { actorName: data.actorName ?? String(ctx.t(`${P}.specs.test_case.someone`)), caseKey: data.caseKey }
  if (data.more) {
    const many: Msg = { key: `${P}.specs.test_case.many.assigned.subject`, params: { ...params, count: data.more } }
    return {
      subject: many,
      heading: many,
      paragraphs: [{ key: `${P}.specs.test_case.many.assigned.body`, params: { projectKey: data.projectKey } }],
      action: { label: { key: `${P}.specs.test_case.many.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/tests` },
      reason: reason(ctx),
    }
  }
  const subject: Msg = { key: `${P}.specs.test_case.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.test_case.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.test_case.action` }, href: testCasePath(ctx, data) },
    reason: reason(ctx),
  }
}

/** TST-3.3: the run's page (`/specs/<KEY>/tests/runs/<runId>`). */
export function testRunPath(ctx: RenderContext, data: { projectKey: string; runId: string }): string {
  return `${orgPath(ctx)}/specs/${enc(data.projectKey)}/tests/runs/${enc(data.runId)}`
}

/** TST-3: executions of a run the recipient was given (never the run's name). */
function testRunEmail(data: NotificationPayload<'specs.test_run.assigned'>, ctx: RenderContext): EmailBody {
  const params = { actorName: data.actorName ?? String(ctx.t(`${P}.specs.test_case.someone`)), projectKey: data.projectKey }
  const subject: Msg = { key: `${P}.specs.test_run.assigned.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.test_run.assigned.body`, params }],
    action: { label: { key: `${P}.specs.test_run.action` }, href: testRunPath(ctx, data) },
    reason: reason(ctx),
  }
}

/** OLD-7: the page of what was published of an old system (never its name). */
function oldSystemFilesEmail(kind: 'ready' | 'failed', data: NotificationPayload<'specs.old_system_files.ready'>, ctx: RenderContext): EmailBody {
  const params = { projectKey: data.projectKey }
  const subject: Msg = { key: `${P}.specs.old_system_files.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.old_system_files.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.old_system_files.${kind}.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/old-system?system=${enc(data.systemId)}&step=publish` },
    reason: reason(ctx),
  }
}

/** SGN-3: the page of a file made from a page's documents (never their titles). */
function documentFileEmail(kind: 'ready' | 'failed', data: NotificationPayload<'specs.document_file.ready'>, ctx: RenderContext): EmailBody {
  const params = { projectKey: data.projectKey }
  const subject: Msg = { key: `${P}.specs.document_file.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.document_file.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.document_file.${kind}.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/files/${enc(data.fileId)}` },
    reason: reason(ctx),
  }
}

/** TST-5: the bug's page (`/specs/<KEY>/tests/bugs/<n>`; `BUG-3` is 3). */
export function testBugPath(ctx: RenderContext, data: { projectKey: string; bugKey: string }): string {
  const number = /^BUG-([1-9][0-9]{0,8})$/.exec(data.bugKey)?.[1]
  return `${orgPath(ctx)}/specs/${enc(data.projectKey)}/tests/bugs${number ? `/${number}` : ''}`
}

/** TST-5: a bug the recipient was made the assignee of, or is not any more, or a mention in its discussion (its key; never its title, description or the comment's text). */
function testBugEmail(kind: 'assigned' | NoLongerYours | 'mentioned', data: NotificationPayload<'specs.test_bug.assigned'> & { toName?: string | null | undefined }, ctx: RenderContext): EmailBody {
  const params = { actorName: data.actorName ?? String(ctx.t(`${P}.specs.test_case.someone`)), projectKey: data.projectKey, bugKey: data.bugKey, ...nowOf(data.toName, ctx) }
  const subject: Msg = { key: `${P}.specs.test_bug.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.test_bug.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.test_bug.action` }, href: testBugPath(ctx, data) },
    reason: reason(ctx),
  }
}


/** DSI-2: the rule's number, the project's key and the last day; the reason and the rule's words are on the page. */
function standardExceptionEmail(kind: 'exception_requested' | 'exception_approved' | 'exception_rejected' | 'exception_ending', data: NotificationPayload<'specs.standards.exception_requested'>, ctx: RenderContext): EmailBody {
  const params = { projectKey: data.projectKey, ruleNumber: data.ruleNumber, until: plainDate(data.until) }
  const subject: Msg = { key: `${P}.specs.standards.${kind}.subject`, params }
  // the rule's owner decides on the organisation's page: they may have no role on the project
  const page = kind === 'exception_requested' ? `${orgPath(ctx)}/specs/standards` : `${orgPath(ctx)}/specs/${enc(data.projectKey)}/settings/standards`
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.standards.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.standards.action` }, href: page },
    reason: reason(ctx),
  }
}

/** IMP-5: which urgent fix still owes its spec, by the key of its work item, and the date; never what it says. */
function urgentFixEmail(kind: 'assigned' | 'draft_ready' | 'due' | 'overdue', data: NotificationPayload<'specs.urgent_fix.due'>, ctx: RenderContext): EmailBody {
  const params = { item: data.itemKey ?? data.projectKey, projectKey: data.projectKey, date: plainDate(data.dueOn) }
  const subject: Msg = { key: `${P}.specs.urgent_fix.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.urgent_fix.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.urgent_fix.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/urgent-fixes/${enc(data.fixId)}` },
    reason: reason(ctx),
  }
}

/** DFT-1: in how many places code and documents say different things (never what they say), and how many wait in other projects. */
function differencesEmail({ projectKey, differences, number, elsewhere }: NotificationPayload<'specs.drift.differences_waiting'>, ctx: RenderContext): EmailBody {
  const params = { projectKey, count: differences }
  const subject: Msg = { key: `${P}.specs.drift.differences_waiting.subject`, params }
  const list = `${orgPath(ctx)}/specs/${enc(projectKey)}/differences`
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.drift.differences_waiting.body`, params }, ...(elsewhere ? [{ key: `${P}.specs.drift.differences_waiting.elsewhere`, params: { count: elsewhere, projectKey } }] : [])],
    action: number === null ? { label: { key: `${P}.specs.drift.action` }, href: `${list}?show=mine` } : { label: { key: `${P}.specs.drift.actionOne` }, href: `${list}/${number}` },
    reason: reason(ctx),
  }
}

/** DFT-5: who may not answer differences any more, and how much of theirs went to others. */
function personLeftEmail({ projectKey, personName, differences, pages }: NotificationPayload<'specs.drift.person_left'>, ctx: RenderContext): EmailBody {
  const params = { projectKey, name: personName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const subject: Msg = { key: `${P}.specs.drift.person_left.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [
      { key: `${P}.specs.drift.person_left.body`, params },
      ...(differences > 0 ? [{ key: `${P}.specs.drift.person_left.differences`, params: { count: differences } }] : []),
      ...(pages > 0 ? [{ key: `${P}.specs.drift.person_left.pages`, params: { count: pages } }] : []),
    ],
    action: { label: { key: `${P}.specs.drift.action` }, href: `${orgPath(ctx)}/specs/${enc(projectKey)}/differences` },
    reason: reason(ctx),
  }
}

/** QAL-2: how many repositories cannot be read any more and why, what that means, and the way to the place where it is repaired. */
function unreadRepositoriesEmail({ projectKey, repositories, why, elsewhere = 0, mayRepair }: NotificationPayload<'specs.repositories.unread'>, ctx: RenderContext): EmailBody {
  const params = { projectKey, count: repositories }
  // whoever a personal space belongs to may always do it
  const repairs = mayRepair || ctx.personal
  const subject: Msg = { key: `${P}.specs.repositories.unread.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [
      { key: `${P}.specs.repositories.unread.${why}`, params },
      ...(elsewhere > 0 ? [{ key: `${P}.specs.repositories.unread.elsewhere`, params: { projectKey, count: elsewhere } }] : []),
      { key: `${P}.specs.repositories.unread.means`, params },
      { key: `${P}.specs.repositories.unread.${repairs ? 'repair' : 'ask'}`, params },
    ],
    action: repairs
      ? { label: { key: `${P}.specs.repositories.unread.action` }, href: `${orgPath(ctx)}/settings/git` }
      : { label: { key: `${P}.specs.repositories.unread.actionAsk`, params: { projectKey } }, href: `${orgPath(ctx)}/specs/${enc(projectKey)}/settings/repositories` },
    reason: reason(ctx),
  }
}

/** RPO-14: how many fixes of release branches the default branch does not have, with the way to the list on the Releases page. */
function releaseFixesEmail(projectKey: string, count: number, ctx: RenderContext): EmailBody {
  const params = { projectKey, count }
  const subject: Msg = { key: `${P}.specs.release_fixes.missing.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.release_fixes.missing.body`, params }],
    action: { label: { key: `${P}.specs.release_fixes.action` }, href: `${orgPath(ctx)}/specs/${enc(projectKey)}/releases#release-fixes` },
    reason: reason(ctx),
  }
}

/** RPO-8: how much new code no document links (counts only), with the way to the list on the Design page. */
function newCodeEmail(kind: 'weekly' | 'waiting', projectKey: string, counts: Record<string, number>, ctx: RenderContext): EmailBody {
  const params = { projectKey, ...counts }
  const subject: Msg = { key: `${P}.specs.new_code.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.new_code.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.new_code.action` }, href: `${orgPath(ctx)}/specs/${enc(projectKey)}/design?view=text#new-code` },
    reason: reason(ctx),
  }
}

/** SGN-5: which request, by its key, and its dates; the other project's name in full emails only, and never what is needed or why it was refused. */
function projectRequestEmail(
  kind: 'received' | NotificationPayload<'specs.project_request.changed'>['kind'] | NotificationPayload<'specs.project_request.answered'>['kind'] | NotificationPayload<'specs.project_request.warning'>['kind'],
  data: NotificationPayload<'specs.project_request.received'>,
  date: string | null,
  ctx: RenderContext,
): EmailBody {
  const params = { request: data.requestKey, projectKey: data.projectKey, neededBy: plainDate(data.neededBy), date: plainDate(date ?? data.neededBy) }
  const subject: Msg = { key: `${P}.specs.project_request.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.project_request.${kind}.body`, params }, ...(ctx.detail === 'full' ? [{ key: `${P}.specs.project_request.otherProject`, params: { name: data.otherProject } }] : [])],
    action: { label: { key: `${P}.specs.project_request.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/requests/${enc(data.requestId)}` },
    reason: reason(ctx),
  }
}

/** QAL-1: what it is called in full emails only, else its key. */
function memberAddedEmail(data: NotificationPayload<'specs.member.added'>, ctx: RenderContext): EmailBody {
  const params = { name: ctx.detail === 'full' ? data.projectName : data.projectKey }
  const subject: Msg = data.actorName ? { key: `${P}.specs.member.added.subject`, params: { ...params, actorName: data.actorName } } : { key: `${P}.specs.member.added.subject_anonymous`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.member.added.body_${data.role}`, params }],
    action: { label: { key: `${P}.specs.member.added.action`, params }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}` },
    reason: reason(ctx),
  }
}

/** QAL-1: the title of the page in full emails only. `role` null: the reader has a role on the project, and opens the page itself. */
function documentSharedEmail(data: NotificationPayload<'specs.document.shared'>, ctx: RenderContext): EmailBody {
  const actorName = data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`))
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.specs.document.shared.subject`, params: { actorName, title: data.title } } : { key: `${P}.specs.document.shared.subject_untitled`, params: { actorName } }
  return {
    subject,
    heading: subject,
    paragraphs: [...whichDocument(data, ctx), { key: data.role ? `${P}.specs.document.shared.body_${data.role}` : `${P}.specs.document.shared.body` }],
    about: documentPlace(data, ctx),
    action: { label: { key: `${P}.specs.document.shared.action` }, href: data.role ? `${orgPath(ctx)}/specs/shared/${enc(data.documentId)}` : specsDocumentPath(ctx, data) },
    reason: reason(ctx),
  }
}

/** SGN-4: the programme's name in full emails only. */
function programmeJoinedEmail(data: NotificationPayload<'specs.programme.joined'>, ctx: RenderContext): EmailBody {
  const params = { projectKey: data.projectKey }
  const subject: Msg = { key: `${P}.specs.programme.joined.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [...(ctx.detail === 'full' ? [{ key: `${P}.specs.programme.joined.name`, params: { name: data.programme } }] : []), { key: `${P}.specs.programme.joined.body`, params }],
    action: { label: { key: `${P}.specs.programme.joined.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/settings/programmes` },
    reason: reason(ctx),
  }
}

/** SGN-4.2: the programme's name in full emails only; the page itself is read in the product. */
function programmeWeekEmail(data: NotificationPayload<'specs.programme.week_sent'>, ctx: RenderContext): EmailBody {
  const params = { projectKey: data.projectKey, date: plainDate(data.day) }
  const subject: Msg = { key: `${P}.specs.programme.week_sent.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [...(ctx.detail === 'full' ? [{ key: `${P}.specs.programme.week_sent.name`, params: { name: data.programme } }] : []), { key: `${P}.specs.programme.week_sent.body`, params }],
    action: { label: { key: `${P}.specs.programme.week_sent.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/programme/weeks/${enc(data.weekId)}` },
    reason: reason(ctx),
  }
}

/** SGN-8: to the deputy, or to the person who is away: the days, and who did it. */
function deputyEmail(data: NotificationPayload<'specs.deputy.changed'>, ctx: RenderContext): EmailBody {
  const someone = String(ctx.t(`${P}.specs.phase.someone`))
  const name = data.you === 'deputy' ? (data.personName ?? String(ctx.t(`${P}.specs.deputy.somebody`))) : (data.deputyName ?? someone)
  const params = { name, actorName: data.actorName ?? someone, from: plainDate(data.from), until: plainDate(data.until) }
  const subject: Msg = { key: `${P}.specs.deputy.${data.you}.${data.kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.deputy.${data.you}.${data.kind}.body`, params }],
    action: { label: { key: `${P}.specs.deputy.action` }, href: '/account/deputies' },
    reason: reason(ctx),
  }
}

/** SGN-9: how much and whose it was; what it is, the page says. A no names the connection, as several can be asked about at once. */
function handoverEmail(kind: 'left' | NotificationPayload<'handover.passed_on'>['kind'], data: NotificationPayload<'handover.left'>, actorName: string | null, ctx: RenderContext, connectionName?: string): EmailBody {
  const someone = String(ctx.t(`${P}.specs.suggestion.someone`))
  const params = { count: data.count, name: data.personName ?? someone, actorName: actorName ?? someone, projectKey: data.projectKey ?? '', connectionName: connectionName ?? '' }
  const subject: Msg = { key: `${P}.handover.${kind}.${connectionName ? 'subjectOf' : 'subject'}`, params }
  const place = data.projectKey ? `/specs/${enc(data.projectKey)}` : kind === 'passed' ? '/specs/my-work' : '/settings/members'
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.handover.${kind}.${kind === 'left' && data.projectKey ? 'bodyIn' : 'body'}`, params }],
    action: { label: { key: `${P}.handover.${kind}.action` }, href: `${orgPath(ctx)}${place}` },
    reason: reason(ctx),
  }
}

const pluginsPage = (ctx: RenderContext): NonNullable<EmailBody['action']> => ({ label: { key: `${P}.plugins.action` }, href: `${orgPath(ctx)}/settings/plugins` })

/** CTL-14: new versions of plugins wait for somebody who reads what they change, and takes them over. */
function pluginVersionsEmail({ name, version, more, marketplace }: NotificationPayload<'plugins.version.waits'>, ctx: RenderContext): EmailBody {
  const isNamed = ctx.detail === 'full'
  const subject: Msg = !isNamed ? { key: `${P}.plugins.version.subjectMinimal` } : more > 0 ? { key: `${P}.plugins.version.subjectMore`, params: { name, count: more } } : version ? { key: `${P}.plugins.version.subject`, params: { name, version } } : { key: `${P}.plugins.version.subjectNoVersion`, params: { name } }
  return {
    subject,
    heading: subject,
    paragraphs: [...(isNamed && marketplace ? [{ key: `${P}.plugins.version.from`, params: { marketplace } }] : []), { key: `${P}.plugins.version.body` }],
    action: pluginsPage(ctx),
    reason: reason(ctx),
  }
}

/** CTL-14: where a plugin or a marketplace comes from cannot be read any more. */
function pluginPlaceEmail({ name, isMarketplace, problem }: NotificationPayload<'plugins.place.problem'>, ctx: RenderContext): EmailBody {
  const what = isMarketplace ? 'marketplace' : 'plugin'
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.plugins.place.${what}.subject`, params: { name } } : { key: `${P}.plugins.place.${what}.subjectMinimal` }
  return { subject, heading: subject, paragraphs: [{ key: `${P}.plugins.place.${problem}` }, { key: `${P}.plugins.place.stays` }], action: pluginsPage(ctx), reason: reason(ctx) }
}

/** CTL-14: a workspace cannot use a plugin as it was taken over. */
function pluginTroubleEmail({ name, what, workspace }: NotificationPayload<'plugins.trouble'>, ctx: RenderContext): EmailBody {
  const isNamed = ctx.detail === 'full'
  const subject: Msg = isNamed ? { key: `${P}.plugins.trouble.subject`, params: { name } } : { key: `${P}.plugins.trouble.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [...(isNamed ? [{ key: `${P}.plugins.trouble.where`, params: { workspaceName: workspace } }] : []), { key: `${P}.plugins.trouble.${what}` }],
    action: pluginsPage(ctx),
    reason: reason(ctx),
  }
}

/** CMP-7: with `minimal` detail neither the entry nor a place is named. */
function mapChangedEmail({ title, became, more, places, morePlaces, since, at }: NotificationPayload<'company_map.changed'>, ctx: RenderContext): EmailBody {
  const base = `${P}.company_map.changed`
  const isNamed = ctx.detail === 'full'
  const subject: Msg = isNamed ? { key: `${base}.${became}.subject`, params: { title } } : { key: `${base}.minimal.subject` }
  return {
    subject,
    heading: subject,
    paragraphs: [
      { key: `${base}.${became}.body` }, ...(more > 0 ? [{ key: `${base}.more`, params: { count: more } }] : []),
      ...(isNamed ? [{ key: `${base}.places` }, ...places.map((place): Msg => ({ key: `${base}.place`, params: { place } })), ...(morePlaces > 0 ? [{ key: `${base}.morePlaces`, params: { count: morePlaces } }] : [])] : []),
    ],
    action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}/map/versions?${new URLSearchParams({ ...(since ? { from: since } : {}), to: at })}` },
    reason: reason(ctx),
  }
}

const pathOfEntry = ({ kind, id }: { kind: string; id: string }): string => `/map/entries?entry=${encodeURIComponent(`${kind}/${id}`)}`
/** CMP-6: with `minimal` detail neither the word nor a person is named. */
function mapNoteAskedEmail({ word, actorName, entry }: NotificationPayload<'company_map.note_asked'>, ctx: RenderContext): EmailBody {
  const base = `${P}.company_map.note_asked`
  const subject: Msg = ctx.detail === 'full' ? { key: `${base}.subject`, params: { word, actorName: actorName ?? String(ctx.t(`${P}.specs.phase.someone`)) } } : { key: `${base}.minimal.subject` }
  return { subject, heading: subject, paragraphs: [{ key: `${base}.body` }], action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}${entry ? pathOfEntry(entry) : '/map/notes'}` }, reason: reason(ctx) }
}
function mapNoteDecidedEmail({ word, right, isYours, entry }: NotificationPayload<'company_map.note_decided'>, ctx: RenderContext): EmailBody {
  const base = `${P}.company_map.note_decided`
  const subject: Msg = ctx.detail === 'full' ? { key: `${base}.${right}.subject`, params: { word } } : { key: `${base}.minimal.subject` }
  return { subject, heading: subject, paragraphs: [{ key: `${base}.${right}.${isYours ? 'note' : 'entry'}` }], action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}${pathOfEntry(entry)}` }, reason: reason(ctx) }
}

/** DRF-5: an answer that somebody called wrong waits for whoever looks after the map. */
function mapWrongFoundEmail({ wrongId, what }: NotificationPayload<'company_map.wrong_found'>, ctx: RenderContext): EmailBody {
  const base = `${P}.company_map.wrong_found`
  const subject: Msg = { key: `${base}.${what}.subject` }
  return { subject, heading: subject, paragraphs: [{ key: `${base}.${what}.body` }], action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}/map/quality?wrong=${wrongId}` }, reason: reason(ctx) }
}
/** DRF-5: what became of it, for whoever said it. */
function mapWrongAnsweredEmail({ wrongId, what }: NotificationPayload<'company_map.wrong_answered'>, ctx: RenderContext): EmailBody {
  const base = `${P}.company_map.wrong_answered`
  const subject: Msg = { key: `${base}.${what}.subject` }
  return { subject, heading: subject, paragraphs: [{ key: `${base}.${what}.body` }], action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}/map/quality?wrong=${wrongId}` }, reason: reason(ctx) }
}

const dayWords = (day: string): string => new Intl.DateTimeFormat(readerLocale('en-GB'), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
/** USE-6: a watched number that is not as it should be. Whoever may not ask for it, and a short email, hear no name and no value. */
function numberToldEmail(data: NotificationPayload<'company_map.number_told'>, ctx: RenderContext): EmailBody {
  const base = `${P}.company_map.number_told`
  const { title, unit, is, by, numberId } = data
  const action = numberId === null ? null : { label: { key: `${base}.action` }, href: `${orgPath(ctx)}${pathOfEntry({ kind: 'number', id: numberId })}` }
  const watchedBy: Msg[] = by === null ? [] : [{ key: `${base}.by`, params: { name: by } }]
  if (title === null || ctx.detail === 'minimal') {
    const subject: Msg = { key: `${base}.minimal.subject` }
    return { subject, heading: subject, paragraphs: [...(ctx.detail === 'minimal' ? [] : watchedBy), { key: title === null ? `${base}.closed` : `${base}.minimal.body` }], action, reason: reason(ctx) }
  }
  const amount = (words: string) => [words, unitBeside(unit, readerLocale())].filter(Boolean).join(' ')
  const against = is === 'changes' ? data.before : data.limit
  const params = {
    title, value: data.value === null ? '' : amount(heldInWords(data.value, against ?? data.value, unit, readerLocale())), before: data.before === null ? '' : amount(heldInWords(data.before, data.value ?? data.before, unit, readerLocale())),
    limit: data.limit === null ? '' : is === 'changes' ? exactInWords(data.limit, null, readerLocale()) : amount(exactInWords(data.limit, unit, readerLocale())),
  }
  const subject: Msg = { key: `${base}.${is}.${data.isStill ? 'still' : 'now'}`, params }
  const time = `${new Intl.DateTimeFormat(readerLocale('en-GB'), { dateStyle: 'long', timeStyle: 'short', timeZone: data.timeZone }).format(new Date(data.lookedAt))} (${data.timeZone})`
  return {
    subject, heading: subject,
    paragraphs: [
      { key: `${base}.${is}.body`, params },
      ...restsInWords({ missing: data.missing, says: data.says }, readerLocale('en-GB'), (key, values) => String(ctx.t(key, values))).beside.map((text): Msg => ({ key: `${P}.data.answer.line`, params: { text } })),
      ...(data.from !== null && data.to !== null ? [data.from === data.to ? { key: `${base}.day`, params: { day: dayWords(data.from) } } : { key: `${base}.days`, params: { from: dayWords(data.from), to: dayWords(data.to) } }] : []),
      ...(data.before !== null && is !== 'changes' ? [{ key: `${base}.before`, params }] : []),
      { key: data.sources.length > 0 ? `${base}.asked` : `${base}.askedAt`, params: { time, sources: data.sources.join(', ') } },
      ...watchedBy,
    ],
    action, reason: reason(ctx),
  }
}
/** USE-6: a watch that does not go on, or has no answer for a longer time. */
function watchStoppedEmail({ numberId, title, why, message }: NotificationPayload<'company_map.watch_stopped'>, ctx: RenderContext): EmailBody {
  const base = `${P}.company_map.watch_stopped`
  const isNamed = ctx.detail === 'full' && title !== null
  const subject: Msg = isNamed ? { key: `${base}.${why === 'no_answer' ? 'noAnswer' : 'subject'}`, params: { title } } : { key: `${base}.minimal.${why === 'no_answer' ? 'noAnswer' : 'subject'}` }
  return {
    subject, heading: subject,
    // what a source says of itself can name a table
    paragraphs: [{ key: `${base}.${why}` }, ...(message !== null && isNamed ? [{ key: `${P}.data.answer.line`, params: { text: noteInWords(message, readerLocale('en-GB'), (key, values) => String(ctx.t(key, values))) } }] : [])],
    action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}${numberId === null ? '/map/watched' : pathOfEntry({ kind: 'number', id: numberId })}` }, reason: reason(ctx),
  }
}

/** PRV-2: what is new in the company map answers worse than what counted before. */
function mapWorseEmail({ what, worse }: NotificationPayload<'company_map.worse'>, ctx: RenderContext): EmailBody {
  const base = `${P}.company_map.worse`
  const subject: Msg = { key: `${base}.${what}.subject` }
  return { subject, heading: subject, paragraphs: [{ key: `${base}.body`, params: { count: worse } }, { key: `${base}.${what}.until` }], action: { label: { key: `${base}.action` }, href: `${orgPath(ctx)}/map/quality?only=worse` }, reason: reason(ctx) }
}

/** SAG-03 (#1308): that a version of a library skill waits for a review, or what became of it. */
function skillVersionEmail(kind: 'waits' | NotificationPayload<'skills.version.decided'>['decision'], data: NotificationPayload<'skills.version.waits'>, ctx: RenderContext): EmailBody {
  const params = { name: data.name, version: data.version, actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.skills.version.${kind}.subject`, params } : { key: `${P}.skills.version.${kind}.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.skills.version.${kind}.body`, params }],
    action: { label: { key: `${P}.skills.version.action` }, href: `${orgPath(ctx)}/specs/skills-library/${enc(data.skillId)}` },
    reason: reason(ctx),
  }
}

/** STU-8 (#1580): that a release waits for the recipient, or what became of it. What it holds and what somebody wrote is read on its page. */
function studioReleaseEmail(kind: 'waits' | NotificationPayload<'studio.release.decided'>['what'], data: NotificationPayload<'studio.release.waits'>, ctx: RenderContext): EmailBody {
  const params = { name: data.name, version: data.version, actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.studio.release.${kind}.subject`, params } : { key: `${P}.studio.release.${kind}.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.release.${kind}.body`, params }],
    action: { label: { key: `${P}.studio.release.action` }, href: `${orgPath(ctx)}/studio/projects/${enc(data.projectId)}/releases?release=${enc(data.releaseId)}` },
    reason: reason(ctx),
  }
}

/** BLD-9 (#2208): that a branch waits for the recipient's yes before it comes into another one, or what became of it. What changes is read on its page. Without a name it happened at the host. */
function studioPromotionEmail(kind: 'waits' | NotificationPayload<'studio.promotion.decided'>['what'], data: NotificationPayload<'studio.promotion.waits'>, ctx: RenderContext): EmailBody {
  const params = { name: data.name, from: data.from, into: data.into, actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.studio.promotion.${kind}.subject`, params } : { key: `${P}.studio.promotion.${kind}.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.promotion.${kind}.${kind === 'came_in' && data.actorName === null ? 'atHost' : 'body'}`, params }],
    action: { label: { key: `${P}.studio.promotion.action` }, href: `${orgPath(ctx)}/studio/projects/${enc(data.projectId)}/git?bring=${enc(data.promotionId)}` },
    reason: reason(ctx),
  }
}

/** SAF-1 (#2033): that a version of the organisation's content rules waits for the recipient, or what became of it. What it says is read on its page. */
function studioRulesEmail(kind: 'waits' | NotificationPayload<'studio.rules.decided'>['what'], data: NotificationPayload<'studio.rules.waits'>, ctx: RenderContext): EmailBody {
  const params = { number: data.number, actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.studio.rules.${kind}.subject`, params } : { key: `${P}.studio.rules.${kind}.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.rules.${kind}.body`, params }],
    action: { label: { key: `${P}.studio.rules.action` }, href: `${orgPath(ctx)}/studio/content-rules` },
    reason: reason(ctx),
  }
}

const KEPT_AT = { skill: 'skills', table: 'decision-tables', app: 'store' } as const satisfies Record<NotificationPayload<'studio.library.waits'>['what'], string>
/** #2215: what is kept for all projects waits for a second person, or that one decided. What is in it, and the reason of a no, are read on its page. */
function studioLibraryEmail(kind: 'waits' | NotificationPayload<'studio.library.decided'>['decision'], data: NotificationPayload<'studio.library.waits'>, ctx: RenderContext): EmailBody {
  const { what, id, name, version, more } = data
  const params = { name, version, count: more, actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const at = `${P}.studio.library.${what}` as const
  const subject: Msg = ctx.detail === 'full' ? { key: `${at}.${kind}.subject`, params } : { key: `${at}.${kind}.subjectMinimal` }
  const isTogether = what === 'skill' && kind === 'waits' && more > 0
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${at}.${kind}.body`, params }, ...(what === 'skill' && more > 0 ? [{ key: `${P}.studio.library.skill.${kind}.more`, params }] : [])],
    action: { label: { key: `${at}.action` }, href: `${orgPath(ctx)}/studio/${KEPT_AT[what]}/${enc(id)}${isTogether ? '/together' : ''}` },
    reason: reason(ctx),
  }
}

/** #2215: cases of real runs that would be tests of a project, or a judge that would come into the library: they wait, or somebody decided. Never a word of a case or a line of a program. */
function studioProposalEmail(kind: 'waits' | NotificationPayload<'studio.proposal.decided'>['decision'], data: NotificationPayload<'studio.proposal.waits'>, ctx: RenderContext): EmailBody {
  const params = { name: data.name, title: data.title, actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const at = `${P}.studio.proposal.${data.what}` as const
  const subject: Msg = ctx.detail === 'full' ? { key: `${at}.${kind}.subject`, params } : { key: `${at}.${kind}.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${at}.${kind}.body`, params }],
    action: { label: { key: `${at}.action` }, href: `${orgPath(ctx)}/studio/projects/${enc(data.projectId)}/tests?${data.what === 'set' ? `set=${enc(data.at)}` : `page=judges&judge=${enc(data.at)}`}` },
    reason: reason(ctx),
  }
}

/** LIB-1 (#2076): somebody who answered for agents left. Which agents they are is read in the list, with the rights that the recipient has. */
function agentsOfNobodyEmail(data: NotificationPayload<'studio.agents.nobody'>, ctx: RenderContext): EmailBody {
  const params = { count: data.count, name: data.personName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.studio.agents.nobody.subject`, params } : { key: `${P}.studio.agents.nobody.subjectMinimal`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.agents.nobody.body`, params }],
    action: { label: { key: `${P}.studio.agents.nobody.action` }, href: `${orgPath(ctx)}/studio/agents?owner=nobody` },
    reason: reason(ctx),
  }
}

/** ORG-3: that nobody looks after a unit of the organisation any more. The page of the unit says who may do it. */
function unitOfNobodyEmail(data: NotificationPayload<'studio.unit.no_administrator'>, ctx: RenderContext): EmailBody {
  const params = { unit: data.name, name: data.personName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.studio.unit.no_administrator.subject`, params } : { key: `${P}.studio.unit.no_administrator.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.unit.no_administrator.body`, params }],
    action: { label: { key: `${P}.studio.unit.no_administrator.action` }, href: `${orgPath(ctx)}/studio/units/${enc(data.unitId)}` },
    reason: reason(ctx),
  }
}

/** RDY-1: a new part of Studio that they asked for can be turned on now. */
function partOpenedEmail({ name }: NotificationPayload<'studio.part.opened'>, ctx: RenderContext): EmailBody {
  const subject: Msg = { key: `${P}.studio.part.opened.subject`, params: { name } }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.part.opened.body`, params: { name } }],
    action: { label: { key: `${P}.studio.part.opened.action` }, href: `${orgPath(ctx)}/settings/new-parts` },
    reason: reason(ctx),
  }
}

/** HST-1: the last day of the trial, what happens then, and what stays. */
function trialEndsEmail(data: NotificationPayload<'studio.trial.ends'>, ctx: RenderContext): EmailBody {
  const params = { date: longDate(data.endsAt) }
  const subject: Msg = { key: `${P}.studio.trial.ends.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.trial.ends.body`, params }, { key: `${P}.studio.trial.ends.keep` }],
    action: { label: { key: `${P}.studio.trial.ends.action` }, href: `${orgPath(ctx)}/studio/runtimes/trial` },
    reason: reason(ctx),
  }
}

const HOSTED_PAGE = '/studio/runtimes/hosted'
/** What stops the work, what goes on with the settings of before, and what only takes longer. */
const HOSTED_WHY = {
  key_away: 'key', shut: 'shut', settings: 'settings', sign_in: 'signIn', certificate: 'certificate', export: 'export', bucket: 'ours', no_room: 'ours', away: 'ours', broken: 'ours', slow: 'ours', lost: 'ours',
} as const satisfies Record<NotificationPayload<'studio.hosted.needs_you'>['why'], string>

/** RDY-6: what about the hosted Runtime waits for a person. */
function hostedNeedsYouEmail(data: NotificationPayload<'studio.hosted.needs_you'>, ctx: RenderContext): EmailBody {
  const subject: Msg = { key: `${P}.studio.hosted.needs_you.subject` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.hosted.needs_you.why.${HOSTED_WHY[data.why]}` }],
    action: { label: { key: `${P}.studio.hosted.needs_you.action` }, href: `${orgPath(ctx)}${HOSTED_PAGE}` },
    reason: reason(ctx),
  }
}

/** RDY-6: the export can be taken, and until when. */
function hostedExportEmail(data: NotificationPayload<'studio.hosted.export_ready'>, ctx: RenderContext): EmailBody {
  const params = { date: longDate(data.deletesAt) }
  const subject: Msg = { key: `${P}.studio.hosted.export_ready.subject` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.hosted.export_ready.body`, params }, { key: `${P}.studio.hosted.export_ready.stay`, params }],
    action: { label: { key: `${P}.studio.hosted.export_ready.action` }, href: `${orgPath(ctx)}${HOSTED_PAGE}` },
    reason: reason(ctx),
  }
}

/** RDY-8: the page of the state, with every break and its cause. */
const hostedState = (ctx: RenderContext) => ({ label: { key: `${P}.studio.hosted.break.action` }, href: `${orgPath(ctx)}${HOSTED_PAGE}/state` })

/** RDY-8: it is not there, or it is there again and from when to when it was not. */
function hostedBreakEmail({ from, until, minutes }: NotificationPayload<'studio.hosted.break'>, ctx: RenderContext): EmailBody {
  const what = until === null ? 'began' : 'ended'
  const subject: Msg = { key: `${P}.studio.hosted.break.${what}.subject` }
  return {
    subject,
    heading: subject,
    paragraphs: [
      { key: `${P}.studio.hosted.break.${what}.body`, params: { from: longTime(from), ...(until !== null && { until: longTime(until) }) } },
      until === null ? { key: `${P}.studio.hosted.break.began.next` } : { key: `${P}.studio.hosted.break.ended.${minutes === 1 ? 'one' : minutes === 0 ? 'none' : 'counts'}`, params: { minutes: String(minutes) } },
    ],
    action: hostedState(ctx),
    reason: reason(ctx),
  }
}

/** RDY-8: to the customer's own address, whose reader may have no account. So it names the Runtime and leads nowhere. */
function hostedElsewhereEmail({ runtime, what, from, until, minutes }: NotificationPayload<'studio.hosted.elsewhere'>): EmailBody {
  const params = { runtime, from: longTime(from), until: until === null ? '' : longTime(until), minutes: String(minutes) }
  const subject: Msg = { key: `${P}.studio.hosted.elsewhere.${what}.subject` }
  return { subject, heading: subject, paragraphs: [{ key: `${P}.studio.hosted.elsewhere.${what}.body`, params }], action: null, reason: { key: `${P}.studio.hosted.elsewhere.reason` } }
}

/** RDY-8: planned work, at least three days before. */
function hostedPlannedEmail({ from, until }: NotificationPayload<'studio.hosted.planned'>, ctx: RenderContext): EmailBody {
  const params = { from: longTime(from), until: longTime(until) }
  const subject: Msg = { key: `${P}.studio.hosted.planned.subject`, params }
  return { subject, heading: subject, paragraphs: [{ key: `${P}.studio.hosted.planned.body`, params }, { key: `${P}.studio.hosted.planned.counts` }], action: hostedState(ctx), reason: reason(ctx) }
}

/** RDY-8: which limit, how full it is, and what happens at it. */
function hostedLimitEmail({ what, level }: NotificationPayload<'studio.hosted.limit'>, ctx: RenderContext): EmailBody {
  const subject: Msg = { key: `${P}.studio.hosted.limit.${level === 100 ? 'full' : 'nearly'}.subject` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.hosted.limit.${level === 100 ? 'full' : 'nearly'}.${what}` }, { key: `${P}.studio.hosted.limit.then.${what}` }],
    action: { label: { key: `${P}.studio.hosted.limit.action` }, href: `${orgPath(ctx)}${HOSTED_PAGE}` },
    reason: reason(ctx),
  }
}

/** RDY-7: another version comes, came, or did not take the place of the one of now. */
function hostedUpdateEmail({ what, version, at }: NotificationPayload<'studio.hosted.update'>, ctx: RenderContext): EmailBody {
  const params = { version, at: longTime(at) }
  const subject: Msg = { key: `${P}.studio.hosted.update.${what}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.hosted.update.${what}.body`, params }, ...(what === 'planned' || what === 'security' ? [{ key: `${P}.studio.hosted.update.goesOn` }] : [])],
    action: { label: { key: `${P}.studio.hosted.update.action` }, href: `${orgPath(ctx)}${HOSTED_PAGE}` },
    reason: reason(ctx),
  }
}

/** RDY-7: a moment of before is wanted, can be looked at, or has taken the place of the Runtime. */
function hostedRestoreEmail({ what, name, moment }: NotificationPayload<'studio.hosted.restore'>, ctx: RenderContext): EmailBody {
  const params = { name: name ?? '', moment: moment === null ? '' : longTime(moment) }
  const subject: Msg = { key: `${P}.studio.hosted.restore.${what}.subject`, params }
  const isBack = what === 'used' || what === 'came_back'
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.hosted.restore.${what}.body`, params }, ...(isBack ? [...(moment === null ? [] : [{ key: `${P}.studio.hosted.restore.moment`, params }]), { key: `${P}.studio.hosted.restore.compare` }] : [])],
    action: { label: { key: `${P}.studio.hosted.update.action` }, href: `${orgPath(ctx)}${HOSTED_PAGE}` },
    reason: reason(ctx),
  }
}

/** RDY-7: everything in one file, while the Runtime goes on. */
function hostedTakeawayEmail({ deletesAt }: NotificationPayload<'studio.hosted.takeaway'>, ctx: RenderContext): EmailBody {
  const params = { date: longDate(deletesAt) }
  const subject: Msg = { key: `${P}.studio.hosted.takeaway.subject` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.hosted.takeaway.body`, params }],
    action: { label: { key: `${P}.studio.hosted.takeaway.action` }, href: `${orgPath(ctx)}${HOSTED_PAGE}/move` },
    reason: reason(ctx),
  }
}

/** RDY-7: to an operator of Nexgile. The log of the platform has the rest, under the name of the event. */
function hostedOperatorsEmail({ organization, region, what, problem, version }: NotificationPayload<'studio.hosted.operators'>): EmailBody {
  const params = { organization, region, problem: problem ?? '', version: version ?? '' }
  const subject: Msg = { key: `${P}.studio.hosted.operators.${what}.subject`, params }
  return { subject, heading: subject, paragraphs: [{ key: `${P}.studio.hosted.operators.${what}.body`, params }, ...(problem === null ? [] : [{ key: `${P}.studio.hosted.operators.problem`, params }])], action: null, reason: { key: `${P}.studio.hosted.operators.reason` } }
}

/** RDY-8: what became of the key that this Owner gave to somebody of the support. */
function hostedHelpEmail({ name, what, until }: NotificationPayload<'studio.hosted.help'>, ctx: RenderContext): EmailBody {
  const params = { name, until: until === null ? '' : longTime(until) }
  const subject: Msg = { key: `${P}.studio.hosted.help.${what}.subject`, params }
  return { subject, heading: subject, paragraphs: [{ key: `${P}.studio.hosted.help.${what}.body`, params }], action: { label: { key: `${P}.studio.hosted.limit.action` }, href: `${orgPath(ctx)}${HOSTED_PAGE}` }, reason: reason(ctx) }
}

/** RDY-8: to the person of the support. */
function hostedHelpOpenEmail({ organization, until }: NotificationPayload<'studio.hosted.help_open'>): EmailBody {
  const params = { organization, until: longTime(until) }
  const subject: Msg = { key: `${P}.studio.hosted.help_open.subject`, params }
  return { subject, heading: subject, paragraphs: [{ key: `${P}.studio.hosted.help_open.body`, params }], action: { label: { key: `${P}.studio.hosted.help_open.action` }, href: '/hosted-runtimes' }, reason: { key: `${P}.studio.hosted.help_open.reason` } }
}

/** LIB-4: what somebody at Nexgile did with a project that the organisation gives to others. Why is read on the page. */
function givenDecidedEmail(data: NotificationPayload<'studio.given.decided'>, ctx: RenderContext): EmailBody {
  const params = { name: data.name, number: String(data.number) }
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.studio.given.${data.what}.subject`, params } : { key: `${P}.studio.given.${data.what}.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.given.${data.what}.body` }],
    action: { label: { key: `${P}.studio.given.action` }, href: `${orgPath(ctx)}/studio/store/giving` },
    reason: reason(ctx),
  }
}

/** LIB-4: that the project from which one here was made was taken back. */
function givenEndedEmail(data: NotificationPayload<'studio.given.ended'>, ctx: RenderContext): EmailBody {
  const params = { name: data.name, from: data.from }
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.studio.given.ended.subject`, params } : { key: `${P}.studio.given.ended.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.given.ended.body` }],
    action: { label: { key: `${P}.studio.given.ended.action` }, href: `${orgPath(ctx)}/studio/projects/${enc(data.projectId)}` },
    reason: reason(ctx),
  }
}

/** LIB-4: that somebody at Nexgile answered what the recipient had reported. */
function givenAnsweredEmail(data: NotificationPayload<'studio.given.answered'>, ctx: RenderContext): EmailBody {
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.studio.given.answered.subject`, params: { name: data.name } } : { key: `${P}.studio.given.answered.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.given.answered.body` }],
    action: { label: { key: `${P}.studio.given.answered.action` }, href: `${orgPath(ctx)}/studio/store/giving?part=reported` },
    reason: reason(ctx),
  }
}

/** LIB-4: that something waits for the people at Nexgile who check. They need not belong to the organisation in whose outbox this is, so it is not named. */
function givenWaitsEmail(data: NotificationPayload<'studio.given.waits'>): EmailBody {
  const params = { name: data.name, maker: data.maker }
  const subject: Msg = { key: `${P}.studio.given.waits.${data.what}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.given.waits.${data.what}.body`, params }],
    action: { label: { key: `${P}.studio.given.waits.action` }, href: data.what === 'sent' ? '/given-projects' : '/given-projects?list=reported' },
    reason: { key: `${P}.studio.given.waits.reason` },
  }
}

/** OBS-5: what the agents of all Runtimes did in a week. A number that no Runtime says is left out, and the last line says that some are missing. */
function allRuntimesEmail(data: NotificationPayload<'studio.all_runtimes.weekly'>, ctx: RenderContext): EmailBody {
  const key = (name: string) => `${P}.studio.all_runtimes.weekly.${name}`
  const params = { from: plainDate(data.from), to: plainDate(data.to) }
  const number = (n: number) => new Intl.NumberFormat(readerLocale()).format(n)
  const subject: Msg = { key: key('subject'), params }
  const items: Msg[] = [
    ...(data.runs === null ? [] : [{ key: key(data.runsBefore === null ? 'runs' : 'runsBefore'), params: { runs: number(data.runs), ...(data.runsBefore !== null && { before: number(data.runsBefore) }) } }]),
    ...(data.failed === null ? [] : [{ key: key(data.runs ? 'failedOf' : 'failed'), params: { failed: number(data.failed), ...(data.runs && { percent: number(Math.round((data.failed / data.runs) * 1000) / 10) }) } }]),
    ...(data.costUsd === null ? [] : [{ key: key(data.costBefore === null ? 'cost' : 'costBefore'), params: { cost: usd(Number(data.costUsd)), ...(data.costBefore !== null && { before: usd(Number(data.costBefore)) }) } }]),
    { key: key(data.notReached > 0 ? 'runtimesNotReached' : 'runtimes'), params: { count: data.runtimes, notReached: number(data.notReached) } },
    ...(data.nobody > 0 ? [{ key: key('nobody'), params: { count: data.nobody } }] : []),
    ...(data.behind > 0 ? [{ key: key('behind'), params: { count: data.behind } }] : []),
    ...(data.without > 0 ? [{ key: key('without'), params: { count: data.without } }] : []),
  ]
  return {
    subject, heading: subject, paragraphs: [{ key: key('body'), params }], items,
    action: { label: { key: key('action') }, href: `${orgPath(ctx)}/studio/all-runtimes` }, reason: reason(ctx),
  }
}

const findingPath = (ctx: PathContext, data: { projectId: string; findingId: string }) => `${orgPath(ctx)}/studio/findings/${enc(data.projectId)}/${enc(data.findingId)}`
/** Of whom a finding is, and what it is. The agent has no name when several were at it. */
function findingWords(data: Pick<NotificationPayload<'studio.finding.critical'>, 'name' | 'agent' | 'severity' | 'kind'>, ctx: RenderContext) {
  return { name: data.name, agent: data.agent ?? String(ctx.t(`${P}.studio.finding.severalAgents`)), severity: String(ctx.t(`studio.judges.severity.${data.severity}`)), kind: String(ctx.t(`studio.findings.kind.${data.kind}`)) }
}
/** What kind of mistake it is. "Something else" tells nobody anything, so then the line is not there. */
const findingKind = (data: Pick<NotificationPayload<'studio.finding.critical'>, 'kind'>, params: ReturnType<typeof findingWords>): Msg[] => (data.kind === 'other' ? [] : [{ key: `${P}.studio.finding.kind`, params }])
/** EVA-8: a finding of the work of an agent that is critical, or that came back. What, how often and where; its sentence comes out of cases, so it stands on its page alone. */
function studioFindingEmail(what: 'critical' | 'back', data: NotificationPayload<'studio.finding.critical'>, ctx: RenderContext): EmailBody {
  const key = (name: string) => `${P}.studio.finding.${name}`
  const params = findingWords(data, ctx)
  const subject: Msg = ctx.detail === 'full' ? { key: key(`${what}.subject`), params } : { key: key(`${what}.subjectMinimal`) }
  const number = (n: number) => new Intl.NumberFormat(readerLocale()).format(n)
  return {
    subject, heading: subject, paragraphs: [{ key: key(what === 'critical' && data.isBack ? 'critical.bodyBack' : `${what}.body`), params }],
    items: [
      ...findingKind(data, params),
      { key: key(data.runs === null ? 'cases' : 'casesOf'), params: { count: data.cases, cases: number(data.cases), ...(data.runs !== null && { runs: number(data.runs) }) } },
      ...(data.more > 0 ? [{ key: key('more'), params: { count: data.more } }] : []),
    ],
    action: { label: { key: key('action') }, href: findingPath(ctx, data) }, reason: reason(ctx),
  }
}
/** EVA-8: somebody gave a finding to the recipient. Their note is read on its page. */
function studioFindingGivenEmail(data: NotificationPayload<'studio.finding.given'>, ctx: RenderContext): EmailBody {
  const key = (name: string) => `${P}.studio.finding.${name}`
  const params = { ...findingWords(data, ctx), actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)), ...(data.until !== null && { until: longDate(data.until) }) }
  const subject: Msg = ctx.detail === 'full' ? { key: key('given.subject'), params } : { key: key('given.subjectMinimal') }
  return {
    subject, heading: subject, paragraphs: [{ key: key(data.until === null ? 'given.body' : 'given.bodyUntil'), params }], items: [...findingKind(data, params), { key: key('severity'), params }],
    action: { label: { key: key('action') }, href: findingPath(ctx, data) }, reason: reason(ctx),
  }
}
/** EVA-8: everything about findings that the recipient should know, once a day or once a week: numbers and the names of agents and projects. */
function studioFindingsEmail(data: NotificationPayload<'studio.findings.digest'>, ctx: RenderContext): EmailBody {
  const key = (name: string) => `${P}.studio.findings.digest.${name}`
  const open = data.agents.reduce((sum, one) => sum + one.open, 0) + data.moreOpen
  const subject: Msg = { key: key(`subject.${data.every}`), params: { count: open } }
  const facts = (['fresh', 'back', 'proposals', 'needs', 'late'] as const).flatMap((name): Msg[] => (data[name] > 0 ? [{ key: key(name), params: { count: data[name] } }] : []))
  return {
    subject, heading: subject, paragraphs: [{ key: key(data.ofAll ? 'bodyAll' : 'body') }],
    items: [
      ...facts,
      ...(ctx.detail === 'full' ? data.agents.map((one): Msg => ({ key: key('agent'), params: { count: one.open, ...findingWords({ ...one, severity: one.worst, kind: 'other' }, ctx) } })) : []),
      ...(ctx.detail === 'full' && data.moreAgents > 0 ? [{ key: key('moreAgents'), params: { count: data.moreAgents } }] : []),
    ],
    action: { label: { key: key('action') }, href: `${orgPath(ctx)}/studio/findings${data.ofAll ? '' : '?only=mine'}` }, reason: reason(ctx),
  }
}

/** ORG-1: that an Owner or Admin let themselves into a project that the recipient manages. Why is read on its members page. */
function studioLetInEmail(data: NotificationPayload<'studio.access.let_in'>, ctx: RenderContext): EmailBody {
  const params = { name: data.name, actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.studio.access.let_in.subject`, params } : { key: `${P}.studio.access.let_in.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.access.let_in.${data.may}`, params }, { key: `${P}.studio.access.let_in.body`, params }],
    action: { label: { key: `${P}.studio.access.action` }, href: `${orgPath(ctx)}/studio/projects/${enc(data.projectId)}/members` },
    reason: reason(ctx),
  }
}

/** FLW-8: that a note on a picture names the recipient. Its words are read beside the picture. */
function studioNoteEmail(data: NotificationPayload<'studio.note.named'>, ctx: RenderContext): EmailBody {
  const params = { name: data.name, actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.studio.note.subject`, params } : { key: `${P}.studio.note.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.note.body` }],
    action: { label: { key: `${P}.studio.note.action` }, href: `${orgPath(ctx)}/studio/projects/${enc(data.projectId)}?note=${enc(data.noteId)}` },
    reason: reason(ctx),
  }
}

/** DAT-6: that an answer was not right, to whoever answers for its number or table. The question and the words about it are read beside the entry. */
function studioAnswerEmail(data: NotificationPayload<'studio.answer.not_right'>, ctx: RenderContext): EmailBody {
  const params = { name: data.name, entry: data.entryTitle, actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.studio.answer.subject`, params } : { key: `${P}.studio.answer.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.answer.${data.what}`, params }, { key: `${P}.studio.answer.body` }],
    action: { label: { key: `${P}.studio.answer.action` }, href: `${orgPath(ctx)}/studio/projects/${enc(data.projectId)}/map?entry=${enc(`${data.kind}/${data.entryId}`)}` },
    reason: reason(ctx),
  }
}

/** ORG-4: that somebody asks to unlock a project or a part of it, or that it was unlocked. Their words and the names of files are read on its members page. */
function studioLockEmail(what: 'asked' | 'ended', data: NotificationPayload<'studio.lock.asked'>, ctx: RenderContext): EmailBody {
  const params = { name: data.name, actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)) }
  const subject: Msg = ctx.detail === 'full' ? { key: `${P}.studio.lock.${what}.subject`, params } : { key: `${P}.studio.lock.${what}.subjectMinimal` }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.studio.lock.${what}.${data.part}`, params }, { key: `${P}.studio.lock.${what}.body` }],
    action: { label: { key: `${P}.studio.lock.action` }, href: `${orgPath(ctx)}/studio/projects/${enc(data.projectId)}/members` },
    reason: reason(ctx),
  }
}

/** IMP-6: which spec of the recipient's others overlap with, and how many; which they are is read on its page, with the rights the person has. */
function overlapEmail(kind: 'conflict' | 'reworded' | 'area' | 'asked', data: Pick<NotificationPayload<'specs.overlap.conflict'>, 'projectKey' | 'specSlug'>, more: Record<string, string | number>, ctx: RenderContext): EmailBody {
  const params = { spec: data.specSlug, projectKey: data.projectKey, ...more }
  const subject: Msg = { key: `${P}.specs.overlap.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.overlap.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.overlap.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/s/${enc(data.specSlug)}` },
    reason: reason(ctx),
  }
}

/** IMP-10: that there is a finding to look at, with the link; never what it is, where or how bad. */
function securityFindingEmail(kind: 'reported' | 'shared', data: NotificationPayload<'specs.security_finding.reported'>, ctx: RenderContext): EmailBody {
  const params = { projectKey: data.projectKey }
  const subject: Msg = { key: `${P}.specs.security_finding.${kind}.subject`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [{ key: `${P}.specs.security_finding.${kind}.body`, params }],
    action: { label: { key: `${P}.specs.security_finding.action` }, href: `${orgPath(ctx)}/specs/${enc(data.projectKey)}/security/${enc(data.findingId)}` },
    reason: reason(ctx),
  }
}

/** SGN-8: why somebody hears of what another person is asked. */
const whyDeputy = (data: { standsInFor?: string | null }, ctx: RenderContext): Msg[] =>
  data.standsInFor === undefined ? [] : [{ key: `${P}.specs.deputy.why`, params: { name: data.standsInFor ?? String(ctx.t(`${P}.specs.deputy.somebody`)) } }]

/** The documents that every spec has: an email calls them what their page does, "Requirements", not `requirements.md` (QAL-1). */
const SPEC_PAGES: ReadonlySet<string> = new Set(['requirements', 'bugfix', 'design', 'tasks'])
const documentName = (data: { documentKind: string; fileName?: string | undefined }, ctx: RenderContext): string =>
  data.fileName ?? (SPEC_PAGES.has(data.documentKind) ? String(ctx.t(`specs.approvals.document.${data.documentKind}`)) : `${data.documentKind}.md`)

/** What a document's email names it by: its name, its spec and its project. Null for one without a spec, and for a guest (SGN-2). */
function documentPlace(data: { projectKey: string; specSlug: string | null; documentKind: string; fileName?: string | undefined }, ctx: RenderContext): Msg | null {
  if (data.specSlug === null || ctx.guest) return null
  return { key: `${P}.specs.document.place`, params: { file: documentName(data, ctx), spec: data.specSlug, projectKey: data.projectKey } }
}

/** A line that says which document it is: every spec has requirements. */
function whichDocument(data: Parameters<typeof documentPlace>[0], ctx: RenderContext): Msg[] {
  const place = documentPlace(data, ctx)
  return place ? [{ key: `${P}.specs.document.which`, params: place.params ?? {} }] : []
}

/**
 * SPC-07: a review request, an approved phase, a reopened phase: who acted and which document (by its
 * name), with the link to the document; SGN-1's of approval steps also the step's name. Never a note or a reason.
 */
function phaseEmail(
  kind: 'review.requested' | 'phase.approved' | 'phase.reopened' | 'phase.step_opened' | 'phase.step_reminder' | 'phase.sent_back' | 'phase.approval_outdated' | `phase.done_for_you.${NotificationPayload<'specs.phase.done_for_you'>['act']}`,
  data: NotificationPayload<'specs.phase.approved'> & { stepName?: string; standsInFor?: string | null },
  ctx: RenderContext,
): EmailBody {
  const params = { actorName: data.actorName ?? String(ctx.t(`${P}.specs.phase.someone`)), file: documentName(data, ctx), ...(data.stepName !== undefined ? { stepName: data.stepName } : {}) }
  const subject: Msg = { key: `${P}.specs.${kind}.subject`, params }
  // a signed approval of a phase without steps
  const body: Msg = kind === 'phase.approval_outdated' && !data.stepName ? { key: `${P}.specs.phase.approval_outdated.body_noStep`, params } : { key: `${P}.specs.${kind}.body`, params }
  return {
    subject,
    heading: subject,
    paragraphs: [...whyDeputy(data, ctx), body, ...whichDocument(data, ctx)],
    about: documentPlace(data, ctx),
    action: { label: { key: `${P}.specs.phase.action` }, href: specsDocumentPath(ctx, data) },
    reason: reason(ctx),
  }
}

/**
 * SPC-05's comment emails: who did it and which document, never the comment's text; the link opens the document with
 * the thread (`?thread=`, SPC-16 step 9). A spec's document is named by its name, its spec and its project, as the
 * phase emails name it (`Requirements of checkout in NC`: the link holds the same); a project's own document (no
 * spec), and every document for a guest (SGN-2), by the link only.
 */
function commentEmail(kind: 'mentioned' | 'replied' | 'resolved', data: NotificationPayload<'specs.comment.mentioned'>, ctx: RenderContext): EmailBody {
  const actorName = data.actorName ?? String(ctx.t(`${P}.specs.comment.someone`))
  const subject: Msg = { key: `${P}.specs.comment.${kind}.subject`, params: { actorName } }
  const body: Msg =
    data.specSlug === null || ctx.guest
      ? { key: `${P}.specs.comment.${kind}.body` }
      : { key: `${P}.specs.comment.${kind}.body_spec`, params: { file: documentName(data, ctx), spec: data.specSlug, projectKey: data.projectKey } }
  return {
    subject,
    heading: subject,
    paragraphs: [body],
    about: documentPlace(data, ctx),
    action: { label: { key: `${P}.specs.comment.action` }, href: hasItsOwnPage(data) ? `${specsDocumentPath(ctx, data)}?thread=${enc(data.threadId)}` : specsDocumentPath(ctx, data) },
    reason: reason(ctx),
  }
}

/** Every type of the catalogue has an email (a person can turn email on for any type). */
export function templateFor<T extends NotificationType>(type: T): EmailTemplate<T> {
  const t = EMAIL_TEMPLATES[type]
  if (!t) throw new Error(`no email template for ${type}`)
  return t
}

/**
 * One notification's email, in the wording of its space (a personal space's, ADR 0014). The payload is checked
 * against the type's schema first.
 */
export function renderEmail<T extends NotificationType>(type: T, data: unknown, given: RenderContext): RenderedEmail {
  const payload = NOTIFICATION_TYPES[type].payload.parse(data) as NotificationPayload<T>
  const ctx = { ...inSpaceWording(given), mandatory: notificationTypeSpec(type).mandatory === true }
  return asReadBy(ctx, () => renderBody(templateFor(type)(payload, ctx), ctx))
}

/** The same in a line, for a message on a phone (EVR-1): the subject, what it is about where the subject does not say it, and the page. */
export function renderLine<T extends NotificationType>(type: T, data: unknown, given: RenderContext): { subject: string; about: string | null; path: string | null } {
  const ctx = inSpaceWording(given)
  const { subject, about, action } = asReadBy(ctx, () => templateFor(type)(NOTIFICATION_TYPES[type].payload.parse(data) as NotificationPayload<T>, ctx))
  return { subject: sentence(ctx, subject), about: about ? sentence(ctx, about) : null, path: action?.href ?? null }
}

export interface DigestItem {
  type: NotificationType
  data: unknown
}

/** One email for several notifications of one person in one organisation: up to 20 lines, then "and N more". */
export function renderDigest(items: DigestItem[], given: RenderContext): RenderedEmail {
  if (items.length === 0) throw new Error('a digest needs at least one item')
  const ctx = inSpaceWording(given)
  const lines = items.slice(0, DIGEST_MAX_ITEMS).map((i) => {
    const payload = NOTIFICATION_TYPES[i.type].payload.parse(i.data)
    const { subject, about, action } = asReadBy(ctx, () => (templateFor(i.type) as EmailTemplate<NotificationType>)(payload as never, ctx))
    // five times "Dana accepted your suggestion" says nothing without where
    const line: Msg = about ? { key: `${P}.digest.item`, params: { subject: sentence(ctx, subject), about: sentence(ctx, about) } } : subject
    return { ...line, href: action?.href ?? null }
  })
  const rest = items.length - lines.length
  const subject: Msg = { key: `${P}.digest.subject`, params: { count: items.length, orgName: ctx.orgName } }
  return renderBody(
    {
      subject,
      heading: subject,
      paragraphs: [{ key: `${P}.digest.intro` }],
      items: lines,
      more: rest > 0 ? { key: `${P}.digest.more`, params: { count: rest } } : null,
      action: { label: { key: `${P}.digest.action` }, href: ctx.guest ? guestPath(ctx) : '/inbox' },
      reason: reason(ctx),
    },
    ctx,
  )
}
