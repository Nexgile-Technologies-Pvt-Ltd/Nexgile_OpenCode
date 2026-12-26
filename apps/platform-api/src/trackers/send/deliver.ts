/**
 * JSY-2.2 (#1091): one ticket gets what `rules.ts` planned for it: its fields in one call, its status in another, and a
 * comment when something was put right that somebody changed in Jira.
 *
 * - **A field that Jira refuses** is left out and the others are sent again without it, so one bad value keeps no other back.
 * - **A ticket that is done** may not be changed in many workflows: it is moved first and changed then, any other one the
 *   other way round.
 * - `may` is asked before each call: a person who pressed Stop stops the next one.
 */
import type { WorkItemPriority, WorkItemTicket, WorkItemTicketField, WorkItemTicketProblem } from '@nexgile/platform-client'
import { lineOf } from '../jira/fields.ts'
import type { Refused, TicketEdit, TicketWriter } from '../writer.ts'
import { priorityThere, PUT_RIGHT, type MeaningsThere, type Plan } from './rules.ts'

export interface Delivered {
  /** The fields that Jira took. */
  took: Set<WorkItemTicketField>
  problems: WorkItemTicket['problems']
  /** Stopped before everything was sent, or Jira does not show the ticket to this account. */
  end: 'done' | 'stopped' | 'gone'
}

/** Names of a ticket's fields as a comment in Jira has them. */
const FIELD_WORDS: Readonly<Record<WorkItemTicketField, string>> = { status: 'Status', assignee: 'Assignee', title: 'Title', purpose: 'Description', priority: 'Priority', dueDate: 'Due date', labels: 'Labels', phase: 'Sprint' }
/** A value as text in Markdown: names of Jira and of people start no form. */
const asWords = (value: string) => value.replace(/[\\`*_{}[\]<>()#+!|~=&-]/g, '\\$&')
const DONE_WORDS = /^(?:done|fixed|resolved|completed?|erledigt|fertig|gelöst|behoben|terminé|résolu|hecho|resuelto|完了|已完成)$/i

/**
 * `got`: the names of the priority and the status that the ticket got. The plan holds the word of Nexgile for a priority, and
 * for a status the first of those that mean the same, which another type of ticket may have.
 */
export function putRightComment(plan: Pick<Plan, 'steps'>, took: ReadonlySet<WorkItemTicketField>, item: { key: string; url: string }, got: { priority?: string | null; status?: string | null } = {}): string | null {
  const back = plan.steps.filter((s) => s.putsBack && took.has(s.field))
  if (back.length === 0) return null
  const said = (value: string | null) => (value === null ? 'empty' : `“${asWords(value)}”`)
  const lines = back.map((s) => (s.field === 'purpose' ? `- ${FIELD_WORDS.purpose}: the text of the work item is here again.` : `- ${FIELD_WORDS[s.field]}: it was ${said(s.from)} here and is ${said((s.field === 'priority' || s.field === 'status' ? got[s.field] : null) ?? s.to)} again.`))
  return `${PUT_RIGHT}, so a change that was made here was put right:\n\n${lines.join('\n')}\n\nChange them in the work item [${item.key}](${item.url}).`
}

export async function deliver(writer: TicketWriter, ticket: { id: string; closed: boolean }, plan: Plan, item: { key: string; url: string }, mean: Pick<MeaningsThere, 'priority' | 'dropped'>, may: () => Promise<boolean>): Promise<Delivered> {
  const out: Delivered = { took: new Set(), problems: [], end: 'done' }
  const problem = (field: WorkItemTicketField, code: WorkItemTicketProblem, value: string | null) => void out.problems.push({ field, code, value: value === null ? null : lineOf(value) })
  const refused = (fields: readonly WorkItemTicketField[], why: Refused) => fields.forEach((f) => problem(f, 'refused', why.fields[f] ?? why.words))

  const { priority, ...edit } = plan.edit
  const change: TicketEdit = edit
  let priorityName: string | null = null
  let statusName: string | null = null

  async function edits(): Promise<void> {
    if (priority !== undefined) await translate(priority)
    for (;;) {
      const fields = Object.keys(change) as Array<keyof TicketEdit>
      if (fields.length === 0) return
      if (!(await may())) return void (out.end = 'stopped')
      const why = await writer.edit(ticket.id, change)
      if (why === null) return fields.forEach((f) => out.took.add(f))
      if (why.gone) return void (out.end = 'gone')
      const named = fields.filter((f) => why.fields[f] !== undefined)
      refused(named.length > 0 ? named : fields, why)
      if (named.length === 0) return
      for (const f of named) delete change[f]
    }
  }

  async function translate(wanted: WorkItemPriority): Promise<void> {
    const there = priorityThere(wanted, await writer.priorities(ticket.id), mean)
    if (there) {
      change.priority = there.id
      priorityName = there.name
    } else problem('priority', 'no_priority', null)
  }

  async function moves(): Promise<void> {
    if (!plan.status) return
    const { wanted, closes, byResolution } = plan.status
    const ways = await writer.transitions(ticket.id)
    const way = wanted.flatMap((status) => ways.filter((t) => t.to.id === status.id)).toSorted((a, b) => a.needs.length - b.needs.length)[0]
    if (!way) return problem('status', 'no_transition', wanted[0]!.name)
    if (way.needs.length > 0) return problem('status', 'needs_field', way.needs.join(', '))
    const fitting = closes === null ? [] : way.resolutions.filter((r) => mean.dropped(r.name) === (closes === 'dropped'))
    const resolution = fitting.find((r) => DONE_WORDS.test(r.name)) ?? fitting[0] ?? null
    // a ticket that is only closed would read as built
    if (byResolution && resolution === null) return problem('status', 'no_status', 'canceled')
    if (way.needsResolution && resolution === null) return problem('status', 'needs_field', 'Resolution')
    if (!(await may())) return void (out.end = 'stopped')
    const why = await writer.move(ticket.id, way.id, resolution?.id ?? null)
    if (why === null) {
      out.took.add('status')
      statusName = way.to.name
    } else if (why.gone) out.end = 'gone'
    else refused(['status'], why)
  }

  for (const step of ticket.closed ? [moves, edits] : [edits, moves]) {
    await step()
    if (out.end !== 'done') return out
  }
  const comment = putRightComment(plan, out.took, item, { priority: priorityName, status: statusName })
  // what it was is in the ticket's own history too: a comment that Jira does not take holds nothing up
  if (comment !== null && (await may())) await writer.comment(ticket.id, comment)
  return out
}
