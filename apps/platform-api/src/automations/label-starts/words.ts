/**
 * CWK-6: what an automation writes on an item whose label started nothing: one comment, with why and what to do. The item's
 * page says the same in the reader's language (`LabelStart`); the comment stays when the page shows a later start.
 */
import { trackerName, type AutomationStartedBy, type LabelStartMissing, type LabelStartRefusal, type TrackerConnectionKind } from '@nexgile/platform-client'
import { codeSpan } from '../../mcp/tools/code-span.ts'

const ROLES = { owner: 'the owners', admin: 'the admins', editor: 'the editors' } as const

/** `the owners and Ann Lee`. */
export function listed(words: readonly string[], last: 'and' | 'or' = 'and'): string {
  return words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}`
}

const names = (all: readonly string[]): string => (all.length > 5 ? `${all.slice(0, 5).join(', ')} and ${all.length - 5} more` : listed(all))

const MISSING: Readonly<Record<LabelStartMissing, (of: readonly string[]) => string>> = {
  closed: () => 'It is done or canceled. Open it again first.',
  epic: () => 'Its sub-items have sub-items of their own: that is more than one pull request. Put the label on the items under it.',
  criteria: () => 'Nothing says when it is done. Write at least one line under "Done when".',
  waits_for: (of) => `It waits for ${names(of)}. When that is done, put the label on again.`,
  repository: () => "The project has no repository. Connect one in the project's settings.",
  repository_archived: (of) => `${names(of)} ${of.length === 1 ? 'is' : 'are'} archived on the Git host, so nothing can be written there. Take ${of.length === 1 ? 'it' : 'one'} out of the archive, or connect another repository.`,
  which_repository: (of) => `The project has several repositories (${names(of)}), and nothing says which one this is for. Start the first run of this item with Run in cloud and choose it there; the next ones know it.`,
  workspace: () => 'The person whom the automation runs as has no workspace with the repository. Make one, or let somebody else take the automation over.',
  run_active: () => 'An agent works on it already.',
}

/** What an item lacks, a sentence or two for each thing. */
export const missingWords = (missing: ReadonlyArray<{ what: LabelStartMissing; names: readonly string[] }>): string[] => missing.map((m) => MISSING[m.what](m.names))

/** The comment of a refusal. `label`: as it is on the item; `stays`: the label is the ticket's, so it cannot be taken off here. */
export function refusalComment(input: {
  label: string
  refusal: LabelStartRefusal
  missing: ReadonlyArray<{ what: LabelStartMissing; names: readonly string[] }>
  mayStart: { roles: AutomationStartedBy['roles']; people: readonly string[] }
  askedIn: TrackerConnectionKind | null
  stays: boolean
}): string {
  const label = codeSpan(input.label)
  const there = input.askedIn ? trackerName(input.askedIn) : ''
  const who = listed([...input.mayStart.roles.map((r) => ROLES[r]), ...input.mayStart.people], 'or') || 'nobody'
  const again = input.stays ? ` To try again, take the label off in ${there || 'the tracker'} and put it on once more.` : ' The label is off again: put it on when this is settled.'
  switch (input.refusal) {
    case 'not_allowed':
      return `${label} started nothing: only ${who} of this project may start the agent with it.${input.stays ? '' : ' The label is off again.'}`
    case 'not_a_person':
      return `${label} started nothing: a program put it on, and only a person may start the agent with it.${input.stays ? '' : ' The label is off again.'}`
    case 'not_linked':
      return `${label} started nothing: nobody of the project is linked to the account in ${there} that put it on. Link it in the project's settings: Tickets, then People.${again}`
    case 'not_known':
      return `${label} started nothing: ${there} did not say who put it on. It says that through its webhook only: see Tickets in the project's settings.${again}`
    case 'not_ready':
      return [`${label} started nothing. What is missing:`, '', ...missingWords(input.missing).map((words) => `- ${words}`), '', again.trim()].join('\n')
    case 'not_started':
      return `${label} started nothing: the run could not be made. The automation's runs say why.${again}`
  }
}
