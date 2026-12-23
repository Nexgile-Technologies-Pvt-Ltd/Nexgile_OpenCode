/**
 * JSY-2 (docs/specs/jira.md): a work item that follows a ticket of Jira. Which of its fields the ticket sets, so that no
 * page offers a change that the server refuses; the same sentence everywhere (`set_in_tracker`); and what of the ticket
 * could not be applied. The ticket's words are shown as text.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { externalUrlHost, type WorkItemTicket, type WorkItemTicketField, type WorkItemTicketProblem } from '@nexgile/platform-client'
import { formatDate, formatList } from '../../format'
import { FIELD_KEYS, setInJira, setInJiraWords, type Ticketed, type Words } from './model'

const PROBLEM_KEYS: Readonly<Record<WorkItemTicketProblem, string>> = {
  person_unknown: 'specs.workItems.ticket.problem.personUnknown',
  person_no_access: 'specs.workItems.ticket.problem.personNoAccess',
  priority_unknown: 'specs.workItems.ticket.problem.priorityUnknown',
  phase_unknown: 'specs.workItems.ticket.problem.phaseUnknown',
  due_before_start: 'specs.workItems.ticket.problem.dueBeforeStart',
  children_open: 'specs.workItems.ticket.problem.childrenOpen',
  text_left_out: 'specs.workItems.ticket.problem.textLeftOut',
  labels_too_many: 'specs.workItems.ticket.problem.labelsTooMany',
}
/** What of the ticket is not on the item, and why. */
export function ticketProblemWords(ticket: Pick<WorkItemTicket, 'key'>, problem: WorkItemTicket['problems'][number], locale: string, t: (key: string) => string): Words {
  const value = problem.code === 'due_before_start' && problem.value ? formatDate(`${problem.value}T00:00:00Z`, { locale, timeZone: 'UTC' }) : (problem.value ?? '')
  return { key: PROBLEM_KEYS[problem.code], values: { key: ticket.key, value, field: t(FIELD_KEYS[problem.field] ?? problem.field) } }
}

const LINK = 'inline-flex min-h-6 max-w-full items-center gap-1 rounded underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** A link to the ticket in Jira; words alone for an address that the server would not have taken. */
export function TicketLink({ ticket, children, id, className = '' }: { ticket: Pick<WorkItemTicket, 'key' | 'url'>; children: ReactNode; id?: string; className?: string }) {
  if (externalUrlHost(ticket.url) === null) return <span id={id} className={className}>{children}</span>
  return (
    <a id={id} href={ticket.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className={`${LINK} ${className}`} data-ticket-link={ticket.key}>
      <span className="min-w-0 break-words">{children}</span>
      <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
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

/** At the top of the item's page: the ticket it follows, whether Jira still shows it, and what could not be applied. */
export function TicketNotice({ item }: { item: Ticketed }) {
  const { t, i18n } = useTranslation()
  const { ticket } = item
  if (!ticket) return null
  const locale = i18n.language || 'en'
  return (
    <section aria-label={t('specs.workItems.ticket.label')} className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-item-ticket={ticket.key} data-item-ticket-there={ticket.there ? 'yes' : 'no'}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2">
        <TicketLink ticket={ticket}>{t(ticket.there ? 'specs.workItems.ticket.follows' : 'specs.workItems.ticket.gone', { key: ticket.key })}</TicketLink>
      </p>
      {ticket.sets.length > 0 && <p>{t('specs.workItems.ticket.sets', { fields: formatList(ticket.sets.map((field) => t(FIELD_KEYS[field] ?? field)), { locale }) })}</p>}
      {ticket.problems.length > 0 && (
        <ul className="flex list-disc flex-col gap-1 ps-5" data-item-ticket-problems="">
          {ticket.problems.map((problem) => {
            const words = ticketProblemWords(ticket, problem, locale, t)
            return <li key={problem.field} className="break-words" data-item-ticket-problem={problem.code}>{t(words.key, words.values)}</li>
          })}
        </ul>
      )}
    </section>
  )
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
