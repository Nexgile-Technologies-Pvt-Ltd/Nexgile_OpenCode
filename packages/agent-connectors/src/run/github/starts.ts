import type { Json, JsonObject } from '../../json.ts'
import { isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { type Asks, commentFrom, graph, isBetween, isOthers, isPull, list, loginOf, madeSince, MOST_PAGES, nodesIn, REPO_PATH, repoIn, repoOf, wordOf } from './common.ts'
import { FIELD_PARTS, issueFrom, pullFrom } from './issues.ts'
import { refOf } from './pulls.ts'

// ── What is new ──────────────────────────────────────────────────────────────

const newIssues: AppFunction = async ({ input, run, ask }) => {
  const isWanted = await isOthers({ ask }, input)
  const all = await madeSince({ ask }, `${REPO_PATH}/issues`, { ...repoOf(input.repo) }, Date.parse(run.since!), { state: 'all' })
  return { issues: all.filter((one) => !isPull(one) && isBetween(one.created_at, run) && isWanted(loginOf(one.user))).map((one) => issueFrom(one)) }
}
const newPulls: AppFunction = async ({ input, run, ask }) => {
  const isWanted = await isOthers({ ask }, input)
  const all = await madeSince({ ask }, `${REPO_PATH}/pulls`, { ...repoOf(input.repo) }, Date.parse(run.since!), { state: 'all' })
  return { pulls: all.filter((one) => isBetween(one.created_at, run) && isWanted(loginOf(one.user))).map((one) => ({ ...pullFrom({ ...one, repository_url: one.url! }), from: refOf(one.head).label!, into: refOf(one.base).ref! })) }
}
const newComments: AppFunction = async ({ input, run, ask }) => {
  const isWanted = await isOthers({ ask }, input)
  const all = await madeSince({ ask }, `${REPO_PATH}/issues/comments`, { ...repoOf(input.repo) }, Date.parse(run.since!))
  return { comments: all.filter((one) => isBetween(one.created_at, run) && isWanted(loginOf(one.user))).map((one) => ({ repo: repoIn(one), issue: Number(/\/issues\/(\d+)$/.exec(String(one.issue_url))![1]), isPull: /\/pull\/\d+#/.test(String(one.html_url)), ...commentFrom(one) })) }
}

/** What each line of the history of an issue changes: its name for us, and what was there before and is there now. */
const HISTORY: Readonly<Record<string, { ask: string; says(one: JsonObject): JsonObject }>> = {
  LabeledEvent: { ask: 'label { name }', says: (one) => ({ field: 'labels', from: null, to: wordOf(one.label) }) },
  UnlabeledEvent: { ask: 'label { name }', says: (one) => ({ field: 'labels', from: wordOf(one.label), to: null }) },
  AssignedEvent: { ask: 'assignee { ... on User { login } ... on Bot { login } ... on Mannequin { login } }', says: (one) => ({ field: 'assignees', from: null, to: loginOf(one.assignee) }) },
  UnassignedEvent: { ask: 'assignee { ... on User { login } ... on Bot { login } ... on Mannequin { login } }', says: (one) => ({ field: 'assignees', from: loginOf(one.assignee), to: null }) },
  MilestonedEvent: { ask: 'milestoneTitle', says: (one) => ({ field: 'milestone', from: null, to: one.milestoneTitle! }) },
  DemilestonedEvent: { ask: 'milestoneTitle', says: (one) => ({ field: 'milestone', from: one.milestoneTitle!, to: null }) },
  RenamedTitleEvent: { ask: 'previousTitle currentTitle', says: (one) => ({ field: 'title', from: one.previousTitle!, to: one.currentTitle! }) },
  IssueTypeAddedEvent: { ask: 'issueType { name }', says: (one) => ({ field: 'kind', from: null, to: wordOf(one.issueType) }) },
  IssueTypeChangedEvent: { ask: 'issueType { name } prevIssueType { name }', says: (one) => ({ field: 'kind', from: wordOf(one.prevIssueType), to: wordOf(one.issueType) }) },
  IssueTypeRemovedEvent: { ask: 'issueType { name }', says: (one) => ({ field: 'kind', from: wordOf(one.issueType), to: null }) },
  IssueFieldAddedEvent: { ask: `value options { name } issueField { ${FIELD_PARTS} }`, says: (one) => ({ field: fieldIn(one), from: null, to: valueIn(one.value, one.options) }) },
  IssueFieldChangedEvent: { ask: `previousValue newValue previousOptions { name } newOptions { name } issueField { ${FIELD_PARTS} }`, says: (one) => ({ field: fieldIn(one), from: valueIn(one.previousValue, one.previousOptions), to: valueIn(one.newValue, one.newOptions) }) },
  IssueFieldRemovedEvent: { ask: `issueField { ${FIELD_PARTS} }`, says: (one) => ({ field: fieldIn(one), from: null, to: null }) },
}
const fieldIn = ({ issueField }: JsonObject): string => wordOf(issueField) ?? 'more'
const valueIn = (value: Json | undefined, options: Json | undefined): string | null => (list(options).length > 0 ? list<JsonObject>(options).map((one) => String(one.name)).join(', ') : value === null || value === undefined ? null : String(value))
const itemType = (name: string): string => name.replace(/(?<=[a-z])(?=[A-Z])/g, '_').toUpperCase()

/** The issues that somebody touched since then, each with the lines of its history that `types` name. */
async function histories({ ask }: Asks, { input, run }: Pick<FunctionParts, 'input' | 'run'>, types: Readonly<Record<string, string>>, more = ''): Promise<{ all: JsonObject[]; more: boolean }> {
  const query = `query ($owner: String!, $name: String!, $since: DateTime!, $after: String) { repository(owner: $owner, name: $name) { nameWithOwner
    issues(first: 50, after: $after, filterBy: { since: $since }, orderBy: { field: UPDATED_AT, direction: ASC }) { pageInfo { hasNextPage endCursor }
    nodes { number title url createdAt status { name } issueType { name } ${more} timelineItems(first: 100, since: $since, itemTypes: [${Object.keys(types).map(itemType).join(', ')}]) { pageInfo { hasNextPage } nodes { __typename ${Object.entries(types).map(([name, parts]) => `... on ${name} { id createdAt actor { login } ${parts} }`).join(' ')} } } } } } }`
  const all: JsonObject[] = []
  // it has more lines than were read, and one of those can lie in this time: a shorter time is asked for then
  const isCut = ({ timelineItems }: JsonObject) => ((timelineItems as JsonObject).pageInfo as JsonObject).hasNextPage === true && Date.parse(String(nodesIn(timelineItems).at(-1)?.createdAt)) <= Date.parse(run.until!)
  let after: Json = null
  for (let page = 1; ; page++) {
    const { issues, nameWithOwner } = (await graph({ ask }, query, { ...repoOf(input.repo), since: run.since!, after })).repository as JsonObject
    all.push(...nodesIn(issues).map((one) => ({ ...one, repo: nameWithOwner! })))
    const { hasNextPage, endCursor } = (issues as JsonObject).pageInfo as { hasNextPage: boolean; endCursor: string }
    const goesOn = hasNextPage && endCursor !== after
    if (!goesOn || page === MOST_PAGES) return { all, more: goesOn || all.some(isCut) }
    after = endCursor
  }
}
const headOf = (one: JsonObject): JsonObject => ({ repo: one.repo!, issue: one.number!, title: one.title!, kind: wordOf(one.issueType), link: one.url! })
const changedIssues: AppFunction = async (parts) => {
  const { input, run } = parts
  const isWanted = await isOthers(parts, input)
  const { all, more } = await histories(parts, parts, Object.fromEntries(Object.entries(HISTORY).map(([name, { ask }]) => [name, ask])), 'userContentEdits(first: 100) { nodes { id editedAt editor { login } } }')
  const lines = (one: JsonObject): Line[] => [
    ...nodesIn(one.timelineItems).map((line) => ({ change: String(line.id), at: String(line.createdAt), by: loginOf(line.actor), changes: [HISTORY[String(line.__typename)]!.says(line)] })),
    // the first one is the text with which it was made
    ...nodesIn(one.userContentEdits).filter(({ editedAt }) => Date.parse(String(editedAt)) > Date.parse(String(one.createdAt))).map((edit) => ({ change: String(edit.id), at: String(edit.editedAt), by: loginOf(edit.editor), changes: [{ field: 'text', from: null, to: null }] })),
  ]
  return { changes: all.flatMap((one) => together(lines(one).filter(({ at, by }) => isBetween(at, run) && isWanted(by))).map((change) => ({ ...headOf(one), ...change }))) as unknown as Json[], more }
}
interface Line { change: string; at: string; by: string | null; changes: JsonObject[] }
/**
 * GitHub writes a line for each label and each field, although somebody has saved them at once: what one person did in the same second is one change.
 * It has the number of its last line. If somebody asks in the middle of it, the whole change comes with the next question, and nothing of it is lost.
 */
function together(lines: readonly Line[]): Line[] {
  const all = new Map<string, Line>()
  for (const line of lines) {
    const key = `${line.at} ${line.by}`
    const before = all.get(key)
    all.set(key, { ...line, changes: [...(before?.changes ?? []), ...line.changes] })
  }
  return [...all.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}
const movedIssues: AppFunction = async (parts) => {
  const { input, run } = parts
  const isWanted = await isOthers(parts, input)
  const { all, more } = await histories(parts, parts, { ClosedEvent: 'stateReason', ReopenedEvent: '' })
  return {
    more,
    moves: all.flatMap((one) => nodesIn(one.timelineItems).filter((line) => isBetween(line.createdAt, run) && isWanted(loginOf(line.actor))).map((line) => ({
      ...headOf(one), change: line.id!, state: line.__typename === 'ClosedEvent' ? 'closed' : 'open', reason: isText(line.stateReason) && line.__typename === 'ClosedEvent' ? line.stateReason.toLowerCase() : null, status: wordOf(one.status), at: line.createdAt!, by: loginOf(line.actor),
    }))),
  }
}

export const STARTS: Readonly<Record<string, AppFunction>> = {
  'new-issues': newIssues, 'changed-issues': changedIssues, 'moved-issues': movedIssues, 'new-comments': newComments, 'new-pulls': newPulls,
}
