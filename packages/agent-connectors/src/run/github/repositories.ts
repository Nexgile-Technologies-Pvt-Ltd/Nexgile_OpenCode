/**
 * Repositories: a new one, what stands about one, who works there, and its labels and milestones.
 *
 * What decides about the safety of a repository has no action here, on purpose: its main branch, who can see it, who may do what, its secrets, how something
 * is merged, its name, and whether it is archived or gone.
 *
 * Read on 30 December 2026: https://docs.github.com/en/rest/repos/repos, https://docs.github.com/en/rest/collaborators/collaborators,
 * https://docs.github.com/en/rest/issues/labels and https://docs.github.com/en/rest/issues/milestones.
 */
import { BadInput } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isNotThere, isSameText, isText, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { type Asks, graph, isSamePerson, list, loginOf, nameOf, named, ownLogin, PAGE, pagesOf, REPO_PATH, type Repo, repoOf, textsIn } from './common.ts'
import { canBeChanged, placeOf } from './place.ts'

const isInAttempt = (at: Json | undefined, run: FunctionParts['run']): boolean => Date.parse(String(at)) >= Date.parse(attemptAt(run)) - CLOCKS_MS
/** One line about something. */
function lineOf(value: Json | undefined, field: string, most: number): string {
  if (!isText(value)) return ''
  if (/[\p{Cc}]/u.test(value)) throw new BadInput(`"${field}" has to be one line.`)
  if ([...value.trim()].length > most) throw new BadInput(`"${field}" has at most ${most} characters.`)
  return value.trim()
}

// ── A new one ────────────────────────────────────────────────────────────────

/** "Description cannot be more than 350 characters" */
const MOST_ABOUT = 350
const MOST_OF_A_NAME = 100
const madeFrom = (one: JsonObject): JsonObject => ({ repo: one.full_name!, branch: one.default_branch ?? null, isPrivate: one.private === true, link: one.html_url! })
const wantedRepository = (input: JsonObject): JsonObject => ({ description: lineOf(input.about, 'about', MOST_ABOUT), private: input.isPublic !== true })

/** How the repository with this name is called now. Null: there is none, or the account may not see it. */
async function nameNow(parts: Asks, repo: Repo): Promise<string | null> {
  try {
    const { repository } = await graph(parts, 'query ($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { nameWithOwner } }', { ...repo })
    return isObject(repository) ? inAnswer(repository.nameWithOwner, 'the name of the repository') as string : null
  } catch (error) {
    if (isNotThere(error)) return null
    throw error
  }
}
const makeRepository: AppFunction = async ({ input, ask, writeDown }) => {
  const repo = repoOf(input.repo)
  if (repo.name.length > MOST_OF_A_NAME || /\.git$/i.test(repo.name)) throw new BadInput(`"repo" has to end with a name of at most ${MOST_OF_A_NAME} characters, and without ".git".`)
  if (input.isEmpty === true && (isText(input.ignore) || isText(input.license))) throw new BadInput('With "isEmpty" there is no first commit, so "ignore" and "license" have no place.')
  const me = await ownLogin({ ask })
  const there = await nameNow({ ask }, repo)
  if (there?.toLowerCase() === nameOf(repo).toLowerCase()) throw new BadInput(`There is a repository "${there}" already. Take another name.`)
  // "If you create a new repository with the old name, redirects stop": https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository
  if (there !== null) throw new BadInput(`"${there}" was called "${nameOf(repo)}" before, and links with the old name still lead there. A new repository with this name would take them away. Take another name.`)
  const body = {
    name: repo.name, ...wantedRepository(input), auto_init: input.isEmpty !== true,
    ...(isText(input.ignore) && { gitignore_template: input.ignore }), ...(isText(input.license) && { license_template: input.license }),
  }
  await writeDown({ wasFree: true })
  const { value: made } = await ask({ method: 'POST', path: isSamePerson(repo.owner, me) ? '/user/repos' : '/orgs/{owner}/repos', body: '${input.body}' }, { owner: repo.owner, body })
  return madeFrom(made as JsonObject)
}
/** GitHub does not say who has made it. The name was free just before, and nothing else about it is another one than ours. */
const madeRepository: AppFunction = async ({ input, run, ask, known }) => {
  if (known?.wasFree !== true) return { found: [] }
  const repo = repoOf(input.repo)
  const { status, value } = await ask({ method: 'GET', path: REPO_PATH }, { ...repo }, { takes: [404] })
  if (status === 404) return { found: [] }
  const [one, wanted] = [value as JsonObject, wantedRepository(input)]
  const isOurs = String(one.full_name).toLowerCase() === nameOf(repo).toLowerCase() && isInAttempt(one.created_at, run) && String(one.description ?? '') === wanted.description && one.private === wanted.private
  return { found: isOurs ? [madeFrom(one)] : [] }
}

// ── What stands about it ─────────────────────────────────────────────────────

/** "Topics must start with a lowercase letter or number, consist of 50 characters or less, and can include hyphens", and there are at most 20 of them. */
const TOPIC = /^[a-z0-9][a-z0-9-]{0,49}$/
const MOST_TOPICS = 20
function topicsIn(input: JsonObject): string[] | null {
  if (!Array.isArray(input.topics)) return null
  const all = [...new Set(textsIn(input.topics))]
  const wrong = all.find((one) => !TOPIC.test(one))
  if (wrong !== undefined) throw new BadInput(`"${wrong}" is no topic: it has only small letters without accents, digits and "-", and at most 50 of them.`)
  if (all.length > MOST_TOPICS) throw new BadInput(`"topics" has at most ${MOST_TOPICS} of them.`)
  return all
}
function siteOf(value: Json | undefined): string {
  const text = lineOf(value, 'website', 255)
  if (text !== '' && !(URL.canParse(text) && /^https?:$/.test(new URL(text).protocol))) throw new BadInput('"website" has to be an address that begins with "https://".')
  return text
}
const aboutIt = (input: JsonObject): JsonObject => ({
  ...(input.about !== undefined && { description: lineOf(input.about, 'about', MOST_ABOUT) }), ...(input.website !== undefined && { homepage: siteOf(input.website) }),
  ...(typeof input.hasIssues === 'boolean' && { has_issues: input.hasIssues }), ...(typeof input.hasWiki === 'boolean' && { has_wiki: input.hasWiki }),
})
const changeRepository: AppFunction = async ({ input, ask, note }) => {
  const [body, topics] = [aboutIt(input), topicsIn(input)]
  if (Object.keys(body).length === 0 && topics === null) throw new BadInput('Say what to change: nothing here does.')
  const { place } = await placeOf({ ask, note }, repoOf(input.repo))
  canBeChanged(place)
  if (Object.keys(body).length > 0) await ask({ method: 'PATCH', path: REPO_PATH, body: '${input.body}' }, { ...place.repo, body })
  // each of the two leaves the same behind when it is done twice
  if (topics !== null) await ask({ method: 'PUT', path: `${REPO_PATH}/topics`, body: { names: '${input.topics}' } }, { ...place.repo, topics })
  return {}
}
const changedRepository: AppFunction = async ({ input, ask }) => {
  const { value } = await ask({ method: 'GET', path: REPO_PATH }, { ...repoOf(input.repo) })
  const [one, topics] = [value as JsonObject, topicsIn(input)]
  const isThere = Object.entries(aboutIt(input)).every(([field, wanted]) => (one[field] ?? '') === wanted) && (topics === null || JSON.stringify([...topics].sort()) === JSON.stringify([...list<string>(one.topics)].sort()))
  return { found: isThere ? [{}] : [] }
}

// ── Who works there ──────────────────────────────────────────────────────────

/** Our words for the roles, and GitHub's in a question. A company can have roles of its own, with their own names. */
const ROLES: Readonly<Record<string, string>> = { read: 'pull', triage: 'triage', write: 'push', maintain: 'maintain', admin: 'admin' }
const listPeople: AppFunction = async ({ input, ask, limit }) => {
  const query = { affiliation: input.onlyOutside === true ? 'outside' : 'all', ...(isText(input.role) && { permission: ROLES[input.role]! }), per_page: PAGE }
  const all = await pagesOf((page) => ask({ method: 'GET', path: `${REPO_PATH}/collaborators`, query: { ...query, page } }, { ...repoOf(input.repo) }), { most: limit + 1 })
  return { people: all.slice(0, limit + 1).map((one) => ({ person: loginOf(one), role: one.role_name ?? null, isProgram: one.type === 'Bot', link: one.html_url! })) }
}

// ── Labels and milestones ────────────────────────────────────────────────────

const LABEL = `${REPO_PATH}/labels/{label}`
const labelIn = (input: JsonObject): string => {
  const label = lineOf(input.label, 'label', 50)
  if (label === '') throw new BadInput('"label" has to be a name with something in it.')
  return label
}
/** "#D73A4A" is "d73a4a". */
function colourOf(value: Json | undefined): string | null {
  if (!isText(value)) return null
  const [, colour] = /^#?([0-9a-f]{6})$/i.exec(value.trim()) ?? []
  if (colour === undefined) throw new BadInput('"color" has to be six signs of 0 to 9 and a to f, such as "d73a4a".')
  return colour.toLowerCase()
}
const labelFrom = (repo: Repo, one: JsonObject): JsonObject => ({ repo: nameOf(repo), label: one.name!, color: one.color! })
const makeLabel: AppFunction = async ({ input, ask, note, writeDown }) => {
  const [label, color, about] = [labelIn(input), colourOf(input.color), lineOf(input.about, 'about', 100)]
  const { place } = await placeOf({ ask, note }, repoOf(input.repo))
  canBeChanged(place)
  const { status, value } = await ask({ method: 'GET', path: LABEL }, { ...place.repo, label }, { takes: [404] })
  if (status !== 404) throw new BadInput(`"${nameOf(place.repo)}" has the label "${textOrNull((value as JsonObject).name) ?? label}" already.`)
  await writeDown({ wasFree: true })
  const { value: made } = await ask({ method: 'POST', path: `${REPO_PATH}/labels`, body: '${input.body}' }, { ...place.repo, body: { name: label, ...(color !== null && { color }), ...(about !== '' && { description: about }) } })
  return labelFrom(place.repo, made as JsonObject)
}
/** A label says neither when it was made nor by whom. It was not there just before, and the same one is there now: nothing is left to do. */
const madeLabel: AppFunction = async ({ input, ask, known }) => {
  if (known?.wasFree !== true) return { found: [] }
  const [repo, color] = [repoOf(input.repo), colourOf(input.color)]
  const { status, value } = await ask({ method: 'GET', path: LABEL }, { ...repo, label: labelIn(input) }, { takes: [404] })
  if (status === 404) return { found: [] }
  const one = value as JsonObject
  return { found: one.name === labelIn(input) && (color === null || one.color === color) && String(one.description ?? '') === lineOf(input.about, 'about', 100) ? [labelFrom(repo, one)] : [] }
}

const MILESTONES = `${REPO_PATH}/milestones`
const DAY = /^\d{4}-\d\d-\d\d$/
/** GitHub keeps a day and wants a time. At noon it is the same day all over the world, or nearly. */
function dueOf(value: Json | undefined): string | null {
  if (!isText(value)) return null
  if (!DAY.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new BadInput('"due" has to be a day, such as "2027-04-30".')
  return `${value}T12:00:00Z`
}
const nameIn = (input: JsonObject, field: 'title' | 'milestone'): string => {
  const title = lineOf(input[field], field, 255)
  if (title === '') throw new BadInput(`"${field}" has to be a name with something in it.`)
  return title
}
const milestoneFrom = (repo: Repo, one: JsonObject): JsonObject => ({ repo: nameOf(repo), milestone: one.title!, due: isText(one.due_on) ? one.due_on.slice(0, 10) : null, isClosed: one.state === 'closed', issues: { open: one.open_issues ?? 0, closed: one.closed_issues ?? 0 }, link: one.html_url! })
const milestonesOf = ({ ask }: Asks, repo: Repo): Promise<JsonObject[]> => pagesOf((page) => ask({ method: 'GET', path: MILESTONES, query: { state: 'all', per_page: PAGE, page } }, { ...repo }), { most: 10 * PAGE })
const isCalled = (title: string) => (one: JsonObject): boolean => isText(one.title) && one.title.toLowerCase() === title.toLowerCase()
/** GitHub says of a second one with the same name only that something is wrong. */
function isFree(all: readonly JsonObject[], repo: Repo, title: string): void {
  const there = all.find(isCalled(title))
  if (there) throw new BadInput(`"${nameOf(repo)}" has the milestone "${String(there.title)}" already${there.state === 'closed' ? ', and it is closed' : ''}.`)
}

const makeMilestone: AppFunction = async ({ input, ask, note, writeDown }) => {
  const [title, due] = [nameIn(input, 'title'), dueOf(input.due)]
  const { place: { repo, ...place } } = await placeOf({ ask, note }, repoOf(input.repo))
  canBeChanged({ repo, ...place })
  isFree(await milestonesOf({ ask }, repo), repo, title)
  await writeDown({ wasFree: true })
  const { value } = await ask({ method: 'POST', path: MILESTONES, body: '${input.body}' }, { ...repo, body: { title, ...(isText(input.text) && { description: input.text }), ...(due !== null && { due_on: due }) } })
  return milestoneFrom(repo, value as JsonObject)
}
const madeMilestone: AppFunction = async ({ input, run, ask, known }) => {
  if (known?.wasFree !== true) return { found: [] }
  const { place: { repo, me } } = await placeOf({ ask }, repoOf(input.repo))
  const isOurs = (one: JsonObject): boolean => one.title === nameIn(input, 'title') && isInAttempt(one.created_at, run) && isSamePerson(loginOf(one.creator), me)
  return { found: (await milestonesOf({ ask }, repo)).filter(isOurs).map((one) => milestoneFrom(repo, one)) }
}
/** The fields of a milestone that somebody wants to be another. */
function wantedMilestone(input: JsonObject): JsonObject {
  return {
    ...(input.title !== undefined && { title: nameIn(input, 'title') }), ...(input.text !== undefined && { description: isText(input.text) ? input.text : '' }), ...(input.due !== undefined && { due_on: dueOf(input.due) }),
    ...(typeof input.isClosed === 'boolean' && { state: input.isClosed ? 'closed' : 'open' }),
  }
}
function milestoneNamed(all: readonly JsonObject[], repo: Repo, title: string): JsonObject {
  const one = all.find(isCalled(title))
  if (!one) throw new BadInput(`"${nameOf(repo)}" has no milestone "${title}". ${all.length === 0 ? 'It has none.' : `Its milestones: ${named(all.flatMap((each) => (isText(each.title) ? [each.title] : [])))}.`}`)
  return one
}
const changeMilestone: AppFunction = async ({ input, ask, note }) => {
  const body = wantedMilestone(input)
  if (Object.keys(body).length === 0) throw new BadInput('Say what to change: nothing here does.')
  const { place } = await placeOf({ ask, note }, repoOf(input.repo))
  canBeChanged(place)
  const all = await milestonesOf({ ask }, place.repo)
  const { number } = milestoneNamed(all, place.repo, nameIn(input, 'milestone'))
  if (isText(body.title)) isFree(all.filter((one) => one.number !== number), place.repo, body.title)
  const { value } = await ask({ method: 'PATCH', path: `${MILESTONES}/{number}`, body: '${input.body}' }, { ...place.repo, number: inAnswer(number, 'the number of the milestone'), body })
  return milestoneFrom(place.repo, value as JsonObject)
}
const changedMilestone: AppFunction = async ({ input, ask }) => {
  const { place: { repo } } = await placeOf({ ask }, repoOf(input.repo))
  const wanted = wantedMilestone(input)
  const same = (field: string, one: JsonObject): boolean => {
    if (field === 'due_on') return (isText(one.due_on) ? one.due_on.slice(0, 10) : null) === (isText(wanted.due_on) ? wanted.due_on.slice(0, 10) : null)
    return field === 'description' ? isSameText('text', String(wanted.description), one.description) : one[field] === wanted[field]
  }
  // it can have got its new name already
  const one = (await milestonesOf({ ask }, repo)).filter((each) => isCalled(nameIn(input, 'milestone'))(each) || (isText(wanted.title) && isCalled(wanted.title)(each))).find((each) => Object.keys(wanted).every((field) => same(field, each)))
  return { found: one ? [milestoneFrom(repo, one)] : [] }
}

export const REPOSITORIES: Readonly<Record<string, AppFunction>> = {
  'make-repository': makeRepository, 'made-repository': madeRepository, 'change-repository': changeRepository, 'changed-repository': changedRepository, 'list-people': listPeople,
  'make-label': makeLabel, 'made-label': madeLabel, 'make-milestone': makeMilestone, 'made-milestone': madeMilestone, 'change-milestone': changeMilestone, 'changed-milestone': changedMilestone,
}
