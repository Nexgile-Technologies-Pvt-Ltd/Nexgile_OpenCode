/**
 * JSY-2.2 (#1091): what the sending of changes (`send/`) knows of a tracker: the calls that change a ticket, signed with the
 * credential that may write, which nothing else uses. Jira (`jira/writer.ts`) and Azure DevOps Boards (`azure/writer.ts`)
 * are writers of this interface.
 *
 * **Refused** is an answer and no error: the tracker says in words why, and names the fields. The words are the customer's
 * (names of fields, sentences of their workflow): they are shown on the work item as text and reach no log line.
 */
import type { WorkItemTicketField } from '@nexgile/platform-client'
import type { FieldValues, WantedField } from './new-fields.ts'

/** Why the tracker did not do it, in its words, all of them and by field. */
export interface Refused {
  gone: boolean
  words: string
  fields: Partial<Record<WorkItemTicketField, string>>
  /** Of a new ticket: the fields that it named and that nobody was asked for, by their ids. */
  wants?: string[]
}

export interface TicketEdit {
  title?: string
  /** Markdown. */
  purpose?: string
  /** The id of a priority there. */
  priority?: string
  dueDate?: string | null
  labels?: readonly string[]
  /** An account's id. */
  assignee?: string | null
}

/** The ticket that a new one is put under; `epic`: one that holds stories. */
export interface TicketAbove {
  id: string
  key: string
  epic: boolean
}
export interface NewTicket {
  project: string
  type: string
  title: string
  /** Markdown. */
  purpose: string
  /** It holds other tickets itself. */
  epic?: boolean
  above?: TicketAbove | null
  /** The own field in which a ticket names its epic, where the project has one (`TrackerShape.epicField`). */
  epicField?: string | null
  /** What a person said for the fields that the project wants (`wants`), by the field's id. */
  fields?: FieldValues
}

export interface NamedChoice {
  id: string
  name: string
}
export interface Transition {
  id: string
  to: NamedChoice
  /** Fields that the tracker wants with it and has no value for. */
  needs: string[]
  /** The resolutions to choose from, when its screen asks for one. */
  resolutions: NamedChoice[]
  needsResolution: boolean
}

export interface TicketWriter {
  /** The scopes and permissions that are missing in the project, by their own names. */
  missing(projectKey: string): Promise<string[]>
  edit(ticket: string, change: TicketEdit): Promise<Refused | null>
  /** The priorities that this ticket can get. */
  priorities(ticket: string): Promise<NamedChoice[]>
  transitions(ticket: string): Promise<Transition[]>
  /** All statuses that a ticket of its type can have, wherever it is now: a chore of a project may have no "In review" where a story has one. */
  statuses(ticket: string): Promise<NamedChoice[]>
  move(ticket: string, transition: string, resolution: string | null): Promise<Refused | null>
  comment(ticket: string, markdown: string): Promise<Refused | null>
  /** What a person has to say before a ticket of the type can be made; `also`: fields that one was refused for before. */
  wants(project: string, type: string, also?: readonly string[]): Promise<WantedField[]>
  create(of: NewTicket): Promise<{ id: string; key: string } | Refused>
}
