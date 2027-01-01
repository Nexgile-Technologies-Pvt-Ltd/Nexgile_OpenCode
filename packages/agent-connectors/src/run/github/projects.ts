/**
 * Projects: the boards and tables of an organisation or a person, with issues and pull requests in them and fields of their own. GraphQL has all of them.
 *
 * A project belongs to its owner and not to a repository. So its number has the owner before it: `acme/3`.
 *
 * Read on 30 December 2026: https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects and
 * https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/filtering-projects.
 */
import { BadInput, ChangedThere } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { filled, inAnswer, isNotThere, isText, textOrNull } from '../common.ts'
import { isHeldAsNumber } from '../fields.ts'
import type { AppFunction } from '../index.ts'
import { type Asks, changeGraph, graph, loginOf, named, nodesIn, numberIn, PAGE, personFor, repoOf, wordOf } from './common.ts'
import { part } from './server.ts'

const PAGING = 'pageInfo { hasNextPage endCursor }'
interface Paged { hasNextPage: boolean; endCursor: string }
/** Every page, until there are enough. */
async function eachPage(ask: (after: Json) => Promise<JsonObject>, most: number): Promise<{ all: JsonObject[]; isCut: boolean }> {
  const all: JsonObject[] = []
  for (let after: Json = null; ; ) {
    const page = await ask(after)
    all.push(...nodesIn(page))
    const { hasNextPage, endCursor } = page.pageInfo as unknown as Paged
    if (!hasNextPage || endCursor === after) return { all, isCut: false }
    if (all.length >= most) return { all, isCut: true }
    after = endCursor
  }
}

/** `acme/3`, or the address of its page. */
function projectIn(value: Json | undefined): { owner: string; number: number } {
  const text = isText(value) ? value.trim() : ''
  const [, owner, number] = /^([\w-]+)\/([1-9]\d{0,8})$/.exec(text) ?? /^https:\/\/[^/\s]+\/(?:orgs|users)\/([\w-]+)\/projects\/([1-9]\d{0,8})(?:[/?#]\S*)?$/.exec(text) ?? []
  if (owner === undefined) throw new BadInput('"project" has to be the number of a project with its owner, such as "acme/3".')
  return { owner, number: Number(number) }
}
const ONE = 'id number title shortDescription public closed updatedAt url owner { ... on Organization { login } ... on User { login } }'
const projectFrom = (one: JsonObject): JsonObject => ({
  project: filled`${loginOf(one.owner)}/${one.number}`, title: one.title!, about: isText(one.shortDescription) ? one.shortDescription : null, isPublic: one.public === true, isClosed: one.closed === true, changedAt: one.updatedAt!, link: one.url!,
})
/** GitHub's own number of the project, or of an entry in it. */
const idOf = (one: JsonObject): string => inAnswer(one.id, 'the number of the project') as string
/** Asks something of one project. */
async function atProject({ ask }: Asks, value: Json | undefined, fields: string, takes = '', values: JsonObject = {}): Promise<JsonObject> {
  const { owner, number } = projectIn(value)
  const { repositoryOwner: there } = await graph({ ask }, `query ($owner: String!, $number: Int!${takes}) { repositoryOwner(login: $owner) { ... on ProjectV2Owner { projectV2(number: $number) { ${fields} } } } }`, { owner, number, ...values })
  if (!isObject(there) || !isObject(there.projectV2)) throw new BadInput(`There is no project "${owner}/${number}", or the account may not see it.`)
  return there.projectV2
}

const findProjects: AppFunction = async ({ input, ask, limit }) => {
  const owner = personFor(input.owner, 'owner')
  const { words, isClosed } = input
  // the words of the search of projects: "is:open", and parts of the title
  const question = [...(typeof isClosed === 'boolean' ? [isClosed ? 'is:closed' : 'is:open'] : []), ...(isText(words) ? [words.replaceAll(/["\r\n]/g, ' ').trim()] : [])].join(' ')
  const { all } = await eachPage(async (after) => {
    const { repositoryOwner: there } = await graph({ ask }, `query ($owner: String!, $question: String, $first: Int!, $after: String) { repositoryOwner(login: $owner) { ... on ProjectV2Owner { projectsV2(first: $first, after: $after, query: $question, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ${ONE} } ${PAGING} } } } }`, { owner, question, first: Math.min(PAGE, limit + 1), after })
    if (!isObject(there) || !isObject(there.projectsV2)) throw new BadInput(`GitHub knows no organisation and nobody with the name "${owner}".`)
    return there.projectsV2
  }, limit + 1)
  return { found: all.slice(0, limit + 1).map(projectFrom) }
}

// ── Its fields ───────────────────────────────────────────────────────────────

const FIELDS = `fields(first: ${PAGE}) { nodes { __typename ... on ProjectV2FieldCommon { id name dataType } ... on ProjectV2SingleSelectField { options { id name } } ... on ProjectV2IterationField { configuration { iterations { id title startDate duration } completedIterations { id title startDate duration } } } } }`
/** What somebody can write into a field of a project. The others belong to the issue, or GitHub counts them by itself. */
const KINDS: Readonly<Record<string, string>> = { TEXT: 'text', NUMBER: 'number', DATE: 'date', SINGLE_SELECT: 'choice', ITERATION: 'iteration' }
interface Field { id: string | null; name: string; type: string; choices: Array<{ id: string | null; name: string; from?: string; days?: number; isOver?: boolean }> }
function fieldsIn(project: JsonObject): Field[] {
  return nodesIn(project.fields).flatMap((one) => {
    if (!isText(one.name)) return []
    const iterations = isObject(one.configuration) ? (['iterations', 'completedIterations'] as const).flatMap((which) => ((one.configuration as JsonObject)[which] as JsonObject[]).flatMap(({ id, title, startDate, duration }) => (isText(title) ? [{ id: textOrNull(id), name: title, ...(isText(startDate) && { from: startDate }), ...(typeof duration === 'number' && { days: duration }), isOver: which === 'completedIterations' }] : []))) : []
    const options = Array.isArray(one.options) ? (one.options as JsonObject[]).flatMap(({ id, name }) => (isText(name) ? [{ id: textOrNull(id), name }] : [])) : []
    return [{ id: textOrNull(one.id), name: one.name, type: String(one.dataType), choices: [...options, ...iterations] }]
  })
}
const readProject: AppFunction = async ({ input, ask }) => {
  const one = await atProject({ ask }, input.project, `${ONE} readme items(first: 1) { totalCount } ${FIELDS}`)
  return {
    ...projectFrom(one), text: String(one.readme ?? ''), entries: (one.items as JsonObject).totalCount!,
    fields: fieldsIn(one).map(({ name, type, choices }) => ({ field: name, kind: KINDS[type] ?? 'fixed', choices: choices.map((each) => ({ value: each.name, from: each.from ?? null, days: each.days ?? null })) })),
  }
}

// ── What is in it ────────────────────────────────────────────────────────────

const VALUES = `fieldValues(first: ${PAGE}) { nodes { __typename ... on ProjectV2ItemFieldValueCommon { field { ... on ProjectV2FieldCommon { name } } } ... on ProjectV2ItemFieldTextValue { text } ... on ProjectV2ItemFieldNumberValue { number } ... on ProjectV2ItemFieldDateValue { date } ... on ProjectV2ItemFieldSingleSelectValue { name } ... on ProjectV2ItemFieldIterationValue { title } } }`
const WHAT = 'number title url repository { nameWithOwner } assignees(first: 20) { nodes { login } }'
const ITEM = `id type updatedAt content { __typename ... on Issue { state ${WHAT} } ... on PullRequest { pullState: state ${WHAT} } ... on DraftIssue { title body assignees(first: 20) { nodes { login } } } } ${VALUES}`
const TYPES: Readonly<Record<string, string>> = { ISSUE: 'issue', PULL_REQUEST: 'pull_request', DRAFT_ISSUE: 'note', REDACTED: 'hidden' }
/** The value of a field as an agent writes it too. Undefined: it belongs to the issue, which has it already. */
function valueOf(one: JsonObject): string | undefined {
  const said = one.text ?? one.number ?? one.date ?? one.name ?? one.title
  return said === undefined || said === null ? undefined : String(said)
}
const valuesIn = (item: JsonObject): Array<{ field: string; value: string }> => nodesIn(item.fieldValues).flatMap((one) => {
  const [field, value] = [wordOf(one.field), valueOf(one)]
  // the title of the entry stands above, and GitHub names it as a field once more
  return field === null || value === undefined || field === 'Title' ? [] : [{ field, value }]
})
const wordIn = (value: Json | undefined): string | null => (isText(value) ? value.toLowerCase() : null)
function entryFrom(item: JsonObject): JsonObject {
  const what = isObject(item.content) ? item.content : null
  return {
    entry: item.id!, kind: TYPES[String(item.type)] ?? 'hidden', repo: what && isObject(what.repository) ? what.repository.nameWithOwner! : null, number: what?.number ?? null, title: what?.title ?? null, state: wordIn(what?.state ?? what?.pullState),
    people: nodesIn(what?.assignees).flatMap((one) => loginOf(one) ?? []), values: valuesIn(item), changedAt: item.updatedAt!, link: what?.url ?? null,
  }
}
const listEntries: AppFunction = async ({ input, ask, limit }) => {
  const question = isText(input.query) ? input.query.replaceAll(/[\r\n]/g, ' ').trim() : ''
  // a server that knows no question gives all of them, which is right only when nobody has asked for some
  const asks = (text: string): string => (question === '' ? part('search', text) : text)
  const { all } = await eachPage(async (after) => (await atProject({ ask }, input.project, `items(first: $first, after: $after${asks(', query: $question')}) { nodes { ${ITEM} } ${PAGING} }`, `${asks(', $question: String')}, $first: Int!, $after: String`, { question, first: Math.min(PAGE, limit + 1), after })).items as JsonObject, limit + 1)
  return { entries: all.slice(0, limit + 1).map(entryFrom) }
}

/** The issue or the pull request with this number, and in which projects it is. */
const CONTENT = `query ($owner: String!, $name: String!, $issue: Int!) { repository(owner: $owner, name: $name) { nameWithOwner issueOrPullRequest(number: $issue) { ... on Issue { id projectItems(first: ${PAGE}, includeArchived: true) { nodes { id isArchived project { id } } } } ... on PullRequest { id projectItems(first: ${PAGE}, includeArchived: true) { nodes { id isArchived project { id } } } } } } }`
async function contentAt({ ask }: Asks, input: JsonObject, project: string): Promise<{ id: string; item: JsonObject | null }> {
  const { repository } = await graph({ ask }, CONTENT, { ...repoOf(input.repo), issue: numberIn(input, 'issue') })
  const one = (repository as JsonObject).issueOrPullRequest as JsonObject
  return { id: inAnswer(one.id, 'the number of the issue at GitHub') as string, item: nodesIn(one.projectItems).find((each) => (each.project as JsonObject).id === project) ?? null }
}
const addToProject: AppFunction = async ({ input, ask, note }) => {
  const project = await atProject({ ask }, input.project, 'id closed')
  if (project.closed === true) throw new BadInput('This project is closed. Somebody can open it again in its settings.')
  const { id, item } = await contentAt({ ask }, input, idOf(project))
  if (item?.isArchived === true) throw new BadInput('It is in this project already, and somebody has put it into the archive there. Whoever looks after the project can take it out again.')
  if (item) {
    note('It was in this project already.')
    return { project: input.project!, entry: item.id!, wasThere: true }
  }
  // "If you try to add an item that already exists, the existing item ID is returned instead"
  const made = await changeGraph({ ask }, 'mutation ($project: ID!, $content: ID!) { addProjectV2ItemById(input: { projectId: $project, contentId: $content }) { item { id } } }', { project: idOf(project), content: id })
  return { project: input.project!, entry: ((made.addProjectV2ItemById as JsonObject).item as JsonObject).id!, wasThere: false }
}
const addedToProject: AppFunction = async ({ input, ask }) => {
  const project = await atProject({ ask }, input.project, 'id')
  const { item } = await contentAt({ ask }, input, idOf(project))
  return { found: item && item.isArchived !== true ? [{ project: input.project!, entry: item.id!, wasThere: false }] : [] }
}

const NOT_AN_ENTRY = '"entry" has to be an entry of this project, as "list-project-entries" gives it.'
/** The entry that the input names, when it is in this project. `null`: it is nowhere any more. */
async function entryAt({ ask }: Asks, input: JsonObject, project: string): Promise<JsonObject | null> {
  if (isText(input.entry) === (input.issue !== undefined)) throw new BadInput('Name the "entry", or the "repo" and the "issue" that is in the project, and not both.')
  let id = input.entry
  if (!isText(id)) {
    const { item } = await contentAt({ ask }, input, project)
    if (!item) return null
    id = inAnswer(item.id, 'the number of the entry')
  }
  if (!/^[\w=-]{1,200}$/.test(String(id))) throw new BadInput(NOT_AN_ENTRY)
  try {
    const { node: one } = await graph({ ask }, `query ($entry: ID!) { node(id: $entry) { ... on ProjectV2Item { ${ITEM} project { id } } } }`, { entry: id! })
    if (!isObject(one)) return null
    if (!isObject(one.project) || one.project.id !== project) throw new BadInput(NOT_AN_ENTRY)
    return one
  } catch (error) {
    // GitHub says of something that is gone what it says of a number that it never gave
    if (isNotThere(error)) return null
    throw error
  }
}
const takeOut: AppFunction = async ({ input, ask }) => {
  const project = await atProject({ ask }, input.project, 'id')
  const one = await entryAt({ ask }, input, idOf(project))
  if (!one) throw new BadInput('This is not in the project, or somebody has taken it out already.')
  if (one.type === 'DRAFT_ISSUE') throw new BadInput('This is a note that is in the project alone, and it would be lost. A person deletes it there.')
  await changeGraph({ ask }, 'mutation ($project: ID!, $entry: ID!) { deleteProjectV2Item(input: { projectId: $project, itemId: $entry }) { deletedItemId } }', { project: idOf(project), entry: inAnswer(one.id, 'the number of the entry') })
  return {}
}
const isOut: AppFunction = async ({ input, ask }) => {
  const project = await atProject({ ask }, input.project, 'id')
  return { found: (await entryAt({ ask }, input, idOf(project))) === null ? [{}] : [] }
}

// ── One field of an entry ────────────────────────────────────────────────────

const same = (one: string, other: string): boolean => one.trim().toLowerCase() === other.trim().toLowerCase()
function fieldNamed(all: readonly Field[], value: Json | undefined): Field {
  const one = all.find(({ name }) => same(name, String(value)))
  if (!one) throw new BadInput(`This project has no field "${String(value)}". Its fields: ${named(all.filter(({ type }) => KINDS[type]).map(({ name }) => name))}.`)
  if (!KINDS[one.type]) throw new BadInput(`"${one.name}" belongs to the issue or the pull request, or GitHub counts it by itself. Change it there, and the project shows it.`)
  return one
}
/** "@current" is the iteration in which this day is, and "@next" the one after it. */
function iterationIn(field: Field, value: string, today: string): Field['choices'][number] | undefined {
  const [open, ends] = [field.choices.filter(({ isOver }) => isOver !== true), (one: Field['choices'][number]) => Date.parse(inAnswer(one.from, 'the first day of an iteration')) + inAnswer(one.days, 'the length of an iteration') * 86_400_000]
  const current = open.find((one) => one.from! <= today && Date.parse(today) < ends(one))
  if (value === '@current') return current
  if (value === '@next') return open.filter((one) => one.from! > (current?.from ?? today)).sort((a, b) => (a.from! < b.from! ? -1 : 1))[0]
  return field.choices.find(({ name }) => same(name, value))
}
/** What GitHub wants to have, and what stands there after it. */
function wantedValue(field: Field, value: string, today: string): { sent: JsonObject; shown: string } {
  const wrong = (what: string) => new BadInput(`"value" has to be ${what} for the field "${field.name}".`)
  switch (KINDS[field.type]) {
    case 'number': {
      if (!/^-?\d+(?:\.\d+)?$/.test(value.trim()) || !Number.isFinite(Number(value))) throw wrong('a number, such as 12.5')
      if (!isHeldAsNumber(value.trim())) throw wrong('a number with fewer digits, because GitHub would keep another one,')
      return { sent: { number: Number(value) }, shown: String(Number(value)) }
    }
    case 'date': {
      if (!/^\d{4}-\d\d-\d\d$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw wrong('a day, such as "2027-04-30",')
      return { sent: { date: value }, shown: value }
    }
    case 'choice': case 'iteration': {
      const isIteration = KINDS[field.type] === 'iteration'
      const one = isIteration ? iterationIn(field, value.trim(), today) : field.choices.find(({ name }) => same(name, value))
      if (!one) throw new BadInput(`"${field.name}" has no "${value}". It has: ${named(field.choices.map(({ name }) => name))}.`)
      inAnswer(one.id, `the number of "${one.name}"`)
      return { sent: isIteration ? { iterationId: one.id } : { singleSelectOptionId: one.id }, shown: one.name }
    }
    default: return { sent: { text: value }, shown: value }
  }
}
const nowIn = (item: JsonObject, field: Field): string | null => valuesIn(item).find((one) => same(one.field, field.name))?.value ?? null
const isValue = (field: Field, one: string | null, other: string | null): boolean => one === other || (one !== null && other !== null && (KINDS[field.type] === 'number' ? Number(one) === Number(other) : same(one, other)))
const changeField: AppFunction = async ({ input, ask, now }) => {
  const project = await atProject({ ask }, input.project, `id closed ${FIELDS}`)
  if (project.closed === true) throw new BadInput('This project is closed. Somebody can open it again in its settings.')
  const field = fieldNamed(fieldsIn(project), input.field)
  const wanted = isText(input.value) ? wantedValue(field, input.value, now().toISOString().slice(0, 10)) : null
  const one = await entryAt({ ask }, input, idOf(project))
  if (!one) throw new BadInput('This is not in the project, or somebody has taken it out. "add-to-project" puts it there.')
  const before = nowIn(one, field)
  if (input.was !== undefined && !isValue(field, before, isText(input.was) ? input.was : null)) throw new ChangedThere(`Somebody has changed "${field.name}" since it was read: ${before === null ? 'it is empty' : `"${before}" stands there`} now. Nothing was changed.`)
  const values = { project: idOf(project), entry: inAnswer(one.id, 'the number of the entry'), field: inAnswer(field.id, `the number of the field "${field.name}"`) }
  if (wanted === null) await changeGraph({ ask }, 'mutation ($project: ID!, $entry: ID!, $field: ID!) { clearProjectV2ItemFieldValue(input: { projectId: $project, itemId: $entry, fieldId: $field }) { projectV2Item { id } } }', values)
  else await changeGraph({ ask }, 'mutation ($project: ID!, $entry: ID!, $field: ID!, $value: ProjectV2FieldValue!) { updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $entry, fieldId: $field, value: $value }) { projectV2Item { id } } }', { ...values, value: wanted.sent })
  return { project: input.project!, entry: one.id!, field: field.name, value: wanted?.shown ?? null, was: before }
}
const changedField: AppFunction = async ({ input, ask, now }) => {
  const project = await atProject({ ask }, input.project, `id ${FIELDS}`)
  const field = fieldNamed(fieldsIn(project), input.field)
  const wanted = isText(input.value) ? wantedValue(field, input.value, now().toISOString().slice(0, 10)).shown : null
  const one = await entryAt({ ask }, input, idOf(project))
  return { found: one && isValue(field, nowIn(one, field), wanted) ? [{ project: input.project!, entry: one.id!, field: field.name, value: wanted, was: input.was ?? null }] : [] }
}

export const PROJECTS: Readonly<Record<string, AppFunction>> = {
  'find-projects': findProjects, 'read-project': readProject, 'list-entries': listEntries, 'add-to-project': addToProject, 'added-to-project': addedToProject, 'take-out-of-project': takeOut, 'is-out-of-project': isOut,
  'change-field': changeField, 'changed-field': changedField,
}
