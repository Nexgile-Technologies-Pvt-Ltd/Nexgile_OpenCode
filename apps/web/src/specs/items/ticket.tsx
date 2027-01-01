/**
 * JSY-2 (docs/specs/jira.md), JSY-4 (docs/specs/azure-boards.md): a work item that follows a ticket. Which of its fields the ticket sets, so that no
 * page offers a change that the server refuses; the same sentence everywhere (`set_in_tracker`); and what of the ticket
 * could not be applied. JSY-2.2: which fields the item sets in its ticket, what the tracker refused, and why no ticket was made.
 * The ticket's words, and the tracker's, are shown as text.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { externalUrlHost, trackerName, type WorkItemStatus, type WorkItemTicket, type WorkItemTicketField, type WorkItemTicketProblem } from '@nexgile/platform-client'
import { formatDate, formatList } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { codeOf, detailString, retryAfterOf } from '../../shell/errors'
import { problemKey } from '../../settings/pages/connection-model'
import { whenWords } from '../knowledge/sources-model'
import type { SpecsProblem } from '../specs-errors'
import { trackerOfKey, useTrackerWords } from '../trackers/words'
import { workItemProblem } from './errors'
import { FIELD_KEYS, setInJira, setInJiraWords, STATUS_KEYS, type Ticketed, type Words } from './model'

const PROBLEM_KEYS: Readonly<Record<WorkItemTicketProblem, string>> = {
  person_unknown: 'specs.workItems.ticket.problem.personUnknown',
  person_no_access: 'specs.workItems.ticket.problem.personNoAccess',
  priority_unknown: 'specs.workItems.ticket.problem.priorityUnknown',
  phase_unknown: 'specs.workItems.ticket.problem.phaseUnknown',
  due_before_start: 'specs.workItems.ticket.problem.dueBeforeStart',
  children_open: 'specs.workItems.ticket.problem.childrenOpen',
  text_left_out: 'specs.workItems.ticket.problem.textLeftOut',
  labels_too_many: 'specs.workItems.ticket.problem.labelsTooMany',
  refused: 'specs.workItems.ticket.problem.refused',
  no_status: 'specs.workItems.ticket.problem.noStatus',
  no_transition: 'specs.workItems.ticket.problem.noTransition',
  needs_field: 'specs.workItems.ticket.problem.needsField',
  no_account: 'specs.workItems.ticket.problem.noAccount',
  no_priority: 'specs.workItems.ticket.problem.noPriority',
  changed_back: 'specs.workItems.ticket.problem.changedBack',
}
/** The same where the ticket is the side that did not get it. */
const SENT_KEYS: Partial<Record<WorkItemTicketProblem, string>> = { text_left_out: 'specs.workItems.ticket.problem.textUnread' }
/** The same without a value: the tracker did not say why, or the assignee has no name (somebody who left the organisation has none). */
const EMPTY_KEYS: Partial<Record<WorkItemTicketProblem, string>> = { refused: 'specs.workItems.ticket.problem.refusedSilently', no_account: 'specs.workItems.ticket.problem.noAccountUnnamed' }
/** What of the ticket is not on the item, or of the item not on the ticket, and why. */
export function ticketProblemWords(ticket: Pick<WorkItemTicket, 'key'> & Partial<Pick<WorkItemTicket, 'kind' | 'sends'>>, problem: WorkItemTicket['problems'][number], locale: string, t: (key: string) => string): Words {
  const value = problem.code === 'due_before_start' && problem.value ? formatDate(`${problem.value}T00:00:00Z`, { locale, timeZone: 'UTC' }) : problem.code === 'no_status' ? t(STATUS_KEYS[(problem.value ?? 'backlog') as WorkItemStatus] ?? 'specs.workItems.field.status') : (problem.value ?? '')
  const key = (ticket.sends?.includes(problem.field) ? SENT_KEYS[problem.code] : null) ?? (value === '' ? EMPTY_KEYS[problem.code] : null) ?? PROBLEM_KEYS[problem.code]
  return { key, values: { tracker: trackerOfKey(ticket.key, ticket.kind), key: ticket.key, value, field: t(FIELD_KEYS[problem.field] ?? problem.field) } }
}

const LINK = 'inline-flex min-h-6 max-w-full items-center gap-1 rounded underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** A link to the ticket in its tracker; words alone for an address that the server would not have taken. */
export function TicketLink({ ticket, children, id, className = '', icon = true }: { ticket: Pick<WorkItemTicket, 'key' | 'url'>; children: ReactNode; id?: string; className?: string; /** The sign for another site after the words. */ icon?: boolean }) {
  if (externalUrlHost(ticket.url) === null) return <span id={id} className={className}>{children}</span>
  return (
    <a id={id} href={ticket.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className={`${LINK} ${className}`} data-ticket-link={ticket.key}>
      <span className="min-w-0 break-words">{children}</span>
      {icon && <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />}
    </a>
  )
}

/** Under a field that the ticket sets, or `inline` in a sentence. `id` is what the field is described by. */
export function SetInJira({ item, field, id, inline = false }: { item: Ticketed; field: WorkItemTicketField; id?: string; inline?: boolean }) {
  const { t } = useTranslation()
  if (!item.ticket || !setInJira(item, field)) return null
  const words = setInJiraWords(item)
  const said = <TicketLink ticket={item.ticket} {...(id ? { id } : {})} className={inline ? '' : 'text-caption text-foreground/70'}><span data-set-in-jira={field}>{t(words.key, words.values)}</span></TicketLink>
  return inline ? said : <span className="block min-w-0 pt-1">{said}</span>
}

/** At the top of the item's page: its ticket, whether the tracker still shows it, which side sets what, and what did not get through. `on`: the switch of the sending; `onRetry`: for who may change the item. */
export function TicketNotice({ item, on = true, saving = false, onRetry }: { item: Ticketed; on?: boolean; saving?: boolean; onRetry?: () => void }) {
  const { t, i18n } = useTrackerWords(item.ticket?.kind ?? '')
  const { ticket } = item
  if (!ticket) return null
  const locale = i18n.language || 'en'
  const fields = (names: readonly WorkItemTicketField[]) => formatList(names.map((field) => t(FIELD_KEYS[field] ?? field)), { locale })
  const sending = ticket.sending && on
  const again = onRetry && ticket.there && sending && ticket.problems.some((p) => ticket.sends.includes(p.field))
  return (
    <section aria-label={t('specs.workItems.ticket.label')} className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-item-ticket={ticket.key} data-item-ticket-there={ticket.there ? 'yes' : 'no'}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2">
        <TicketLink ticket={ticket}>{t(!ticket.there ? 'specs.workItems.ticket.gone' : ticket.sends.length > 0 ? 'specs.workItems.ticket.inStep' : 'specs.workItems.ticket.follows', { key: ticket.key })}</TicketLink>
      </p>
      {ticket.sets.length > 0 && <p>{t('specs.workItems.ticket.sets', { fields: fields(ticket.sets) })}</p>}
      {ticket.there && ticket.sends.length > 0 && <p data-item-ticket-sends={sending ? 'yes' : 'no'}>{t('specs.workItems.ticket.sends', { fields: fields(ticket.sends) })}{!sending && <> {t('specs.workItems.ticket.notSending')}</>}</p>}
      {ticket.problems.length > 0 && (
        <ul className="flex list-disc flex-col gap-1 ps-5" data-item-ticket-problems="">
          {ticket.problems.map((problem) => {
            const words = ticketProblemWords(ticket, problem, locale, t)
            return <li key={problem.field} className="break-words" data-item-ticket-problem={problem.code}>{t(words.key, words.values)}</li>
          })}
        </ul>
      )}
      {again && <SecondaryButton className="h-8 w-fit !px-2.5" disabled={saving} onClick={onRetry} data-item-ticket-retry="">{t('specs.workItems.ticket.tryAgain')}</SecondaryButton>}
    </section>
  )
}

const MAKE_KEYS: Readonly<Record<string, string>> = {
  has_ticket: 'specs.workItems.ticket.make.errors.hasTicket',
  not_sending: 'specs.workItems.ticket.make.errors.notSending',
  too_many: 'specs.workItems.ticket.make.errors.tooMany',
  not_answered: 'specs.workItems.ticket.make.errors.notAnswered',
}
/** Why no ticket was made, or why nobody knows whether one was; the tracker's own words where it refused it. */
export function ticketMakeProblem(error: unknown, locale: string, kind: string): SpecsProblem {
  const tracker = trackerName(kind)
  const code = codeOf(error)
  if (code === 'rate_limited') return { key: 'specs.trackers.errors.tooSoon', values: { count: Math.max(1, Math.ceil(retryAfterOf(error) / 60)) } }
  const reason = code === 'conflict' ? detailString(error, 'reason') : null
  if (!reason) return workItemProblem(error)
  const words = detailString(error, 'words')
  if (reason === 'refused') return words ? { key: 'specs.workItems.ticket.make.errors.refused', values: { tracker, words } } : { key: 'specs.workItems.ticket.make.errors.refusedSilently', values: { tracker } }
  const until = detailString(error, 'until')
  if (reason === 'being_made' && until) return { key: 'specs.workItems.ticket.make.errors.beingMade', values: { when: whenWords(until, serverNow(), locale) } }
  return { key: Object.hasOwn(MAKE_KEYS, reason) ? MAKE_KEYS[reason]! : problemKey(reason), values: { tracker } }
}

/** Around a cell or another place without room for the sentence: it is the tooltip, and a screen reader says it. */
export function InJira({ item, children }: { item: Ticketed; children: ReactNode }) {
  const { t } = useTranslation()
  const words = setInJiraWords(item)
  const said = t(words.key, words.values)
  return (
    <span className="block min-w-0" title={said} data-set-in-jira="">
      {children}
      <span className="sr-only"> {said}</span>
    </span>
  )
}
