/**
 * The names that a project's threads give their branches (#2305). Without a choice it is `nexgile/thread-<project8>/<title>` (`threadBranch`
 * in `worktrees.ts`). Many companies have a rule at their Git host for the names of branches (`feature/…`, `ABC-123-…`), and the host refuses
 * every push of another name. So a project can say how: **Workstream settings**, Environment, **Names of branches**, such as `feature/{ticket}-{title}`.
 *
 * - `{title}`: the thread's title, in lower case with `-`; `{ticket}`: the key of its ticket (`ABC-123`, or the number of an issue);
 *   `{thread}` and `{project}`: eight characters of its id and of its project's.
 * - A thread without a ticket leaves `{ticket}` out, with the mark behind it: `feature/{ticket}-{title}` is `feature/take-off-the-voucher`.
 * - Where a name is taken, the next one ends with `-2`, as without a choice.
 *
 * Pure and browser-safe: that page shows an example with it.
 */

export const BRANCH_NAMES_MAX = 120
/** What stands in braces, in the order in which the settings name them. */
export const BRANCH_NAME_PARTS = ['title', 'ticket', 'thread', 'project'] as const
export type BranchNamePart = (typeof BRANCH_NAME_PARTS)[number]
export type BranchNameValues = Record<Exclude<BranchNamePart, 'ticket'>, string> & { ticket?: string }

const PART = /\{([^{}]*)\}/g
const isPart = (text: string): text is BranchNamePart => (BRANCH_NAME_PARTS as readonly string[]).includes(text)

/** Whether Git takes it as the name of a branch (`git check-ref-format --branch`), and the app's own commands too. */
export function isBranchName(name: string): boolean {
  return name.length > 0 && name.length <= 250 && name !== 'HEAD' && name !== '@' && !/[\s~^:?*[\\\x00-\x1f\x7f'"`$;&|<>(){}!]|@\{|\.\.|\/\//.test(name)
    && !/^[-/]|[/.]$/.test(name) && name.split('/').every(part => !part.startsWith('.') && !part.endsWith('.lock'))
}

/** The name that a pattern gives with these values. */
export function branchFromPattern(pattern: string, values: BranchNameValues): string {
  const { ticket } = values
  const filled = (ticket ? pattern : pattern.replace(/\{ticket\}[-_.]?/g, '')).replace(PART, (whole, part: string) => (isPart(part) ? values[part] ?? '' : whole))
  // What a ticket that is not there leaves behind: a folder without a name, or a mark at the end of one
  return ticket ? filled : filled.split('/').map(folder => folder.replace(/[-_.]+$/, '')).filter(Boolean).join('/')
}

const SAMPLE: BranchNameValues = { title: 'take-the-voucher-off-once', ticket: 'ABC-123', thread: '9f8e7d6c', project: '1a2b3c4d' }

/** What is wrong with a pattern, for the page to say; undefined: nothing. `same`: every thread would get the same name. */
export function branchNamesProblem(pattern: string): 'unknown_part' | 'same' | 'not_a_name' | undefined {
  const parts = [...pattern.matchAll(PART)].map(([, part]) => part!)
  if (parts.some(part => !isPart(part))) return 'unknown_part'
  if (!parts.some(part => part === 'title' || part === 'thread')) return 'same'
  const isName = [SAMPLE, { ...SAMPLE, ticket: undefined }].every(values => isBranchName(branchFromPattern(pattern, values)))
  return isName && pattern.length <= BRANCH_NAMES_MAX ? undefined : 'not_a_name'
}

/** How a name looks, for a thread with a ticket and for one without (the same when the pattern names none). */
export function branchNamesExample(pattern: string, title: string = SAMPLE.title): { withTicket: string; without: string } {
  const values = { ...SAMPLE, title }
  return { withTicket: branchFromPattern(pattern, values), without: branchFromPattern(pattern, { ...values, ticket: undefined }) }
}

const TICKET_KEY = /(?<![\w-])([A-Z][A-Z0-9_]{1,9}-\d{1,7})(?![\w-])/g
/** Words that are written like the key of a ticket. */
const NO_TICKET = /^(?:AES|CP|CVE|CWE|ES|GPT|H|HMAC|HTTP|IEC|IEEE|ISO|KOI|MD|MP|PEP|RFC|RSA|SHA|SHA\d|TLS|UCS|USB|UTF|WCAG|WINDOWS)-/
const ISSUE = /(?:^|[\s([])(?:AB)?#(\d{1,9})(?![\w-])/

/** The ticket that a thread is about: of its work item, else the first key in its title or task, else the number of an issue there. */
export function ticketOfThread(thread: { title: string; task?: string; workItem?: { key: string } }): string | undefined {
  const own = thread.workItem?.key.trim()
  const texts = [thread.title, thread.task?.slice(0, 2_000) ?? '']
  const named = own || texts.flatMap(text => [...text.matchAll(TICKET_KEY)].map(([, key]) => key!)).find(key => !NO_TICKET.test(key))
  const ticket = (named || texts.map(text => ISSUE.exec(text)?.[1]).find(Boolean))?.replace(/^#/, '')
  return ticket && /^[\w.-]+$/.test(ticket) && isBranchName(ticket) ? ticket : undefined
}

/** A title without the ticket that the name has already: "ABC-7: Take the voucher off" is `feature/ABC-7-take-the-voucher-off`. A title that is nothing else stays. */
export function titleWithoutTicket(title: string, ticket: string): string {
  const key = ticket.replace(/[.]/g, '\\.')
  const rest = title.replace(new RegExp(`(?<![\\w-])${/^\d+$/.test(ticket) ? '(?:AB)?#' : '#?'}${key}(?![\\w-])`, 'gi'), ' ').trim()
  return /\p{L}/u.test(rest) ? rest : title
}

/** Commands after which a thread may be on another branch. */
export const MAY_RENAME = /\bgit\b[^\n;&|]*\s(?:branch\s+(?:\S+\s+)*?(?:-[mM]|--move)|(?:checkout|switch)\s+(?:\S+\s+)*?-[a-zA-Z]*[bBcC])\b/
/** Commands that push. */
export const PUSHES = /\bgit\b[^\n;&|]*\spush\b/
