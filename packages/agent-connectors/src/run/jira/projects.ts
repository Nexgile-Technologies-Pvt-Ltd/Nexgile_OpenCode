/**
 * Projects of Jira: which there are, their types, states, results, components and versions, and a new one from a kind that Jira has.
 *
 * - Versions: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-project-versions/
 * - Projects and the keys of their templates: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-projects/#api-rest-api-3-project-post
 * - The templates of a data center: https://support.atlassian.com/jira/kb/creating-projects-via-rest-api-in-jira-server-and-data-center/
 *
 * Jira has each name of a version once in a project, and each key of a project once. So what is lost on the way is found by its name, and nothing is made twice.
 */
import { BadInput, NotAllowed } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { quoted } from '../atlassian.ts'
import { folded, meant, nameOrNumber } from '../choices.ts'
import { dateOf, dayAt } from '../clock.ts'
import { inAnswer, isText, NOTHING_BEGUN, textOrNull } from '../common.ts'
import type { AppFunction, Choice, FunctionParts } from '../index.ts'
import { type AppShows, beforeItGoes } from '../shown.ts'
import { eachPage, get, getWith, type Held, idOf, inLines, type Issue, isWithin, keptTo, type Many, myself, named, personIn, projectIn, searched, send, sendAllowed, stageOf, type Way, within, wordOf } from './shared.ts'

export interface Project { key: string; name: string; projectTypeKey?: string; issueTypes?: Array<{ name: string }> }
export const MOST_PROJECTS = 50
export async function projectsOf(way: Way, parts: Held, words: string | null, most: number): Promise<Project[]> {
  const { ask } = parts
  if (!way.isCloud) {
    const { value } = await ask({ method: 'GET', path: '/project' })
    const wanted = words?.toLowerCase()
    return (value as unknown as Project[]).filter(({ key, name }) => isWithin(parts, key) && (wanted === undefined || key.toLowerCase().includes(wanted) || name.toLowerCase().includes(wanted))).slice(0, most)
  }
  const all: Project[] = []
  for (let startAt = 0; all.length < most; ) {
    const { value } = await ask({ method: 'GET', path: '/project/search', query: { startAt, maxResults: keptTo(parts) === null ? Math.min(100, most - all.length) : 100, expand: 'issueTypes', ...(words !== null && { query: '${input.words}' }) } }, words === null ? {} : { words })
    const { values, isLast } = value as unknown as { values: Project[]; isLast: boolean }
    all.push(...values.filter(({ key }) => isWithin(parts, key)))
    startAt += values.length
    if (isLast || values.length === 0) break
  }
  return all
}
export const findProjects = (way: Way): AppFunction => async (parts) => ({
  projects: (await projectsOf(way, parts, isText(parts.input.words) ? parts.input.words.trim() : null, parts.limit + 1)).map(({ key, name, projectTypeKey }) => ({ project: key, name, isService: projectTypeKey === 'service_desk' })),
})
export interface KindWithStates { name: string; subtask: boolean; statuses: Array<{ name: string; statusCategory?: Json }> }
export const kindsIn = (parts: Held, project: string): Promise<KindWithStates[]> => get(parts, '/project/{project}/statuses', { project: within(parts, project) })
export const readProject: AppFunction = async (parts) => {
  const { input } = parts
  const kinds = await kindsIn(parts, projectIn(input))
  return { project: input.project!, kinds: kinds.map(({ name, subtask, statuses }) => ({ kind: name, isPart: subtask, states: statuses.map((one) => one.name) })) }
}

// ── What a project has ────────────────────────────────────────────────────────

/** Types and states can be those of one project alone, so without a project they would show names of others. */
const projectOr = (parts: Held & Pick<FunctionParts, 'input'>, what: string): string | null => {
  if (parts.input.project !== undefined) return within(parts, projectIn(parts.input))
  if (keptTo(parts) !== null) throw new BadInput(`Say in which project: this connection sees ${what} only in the projects that its settings name.`)
  return null
}
const aboutOf = ({ description }: { description?: Json }): string | null => (isText(description) ? description : null)
const listKinds: AppFunction = async (parts) => {
  const project = projectOr(parts, 'types')
  type Kind = { name: string; description?: string; subtask: boolean }
  const all = project === null ? await get<Kind[]>(parts, '/issuetype') : ((await get<{ issueTypes?: Kind[] }>(parts, '/project/{project}', { project }, { expand: 'issueTypes' })).issueTypes ?? [])
  // several projects can have a type of the same name, each its own
  return { kinds: all.filter(({ name }, index) => all.findIndex((one) => one.name === name) === index).map((one) => ({ kind: one.name, about: aboutOf(one), isPart: one.subtask })) }
}
const listStates: AppFunction = async (parts) => {
  const [project, { kind }] = [projectOr(parts, 'states'), parts.input]
  if (project === null && isText(kind)) throw new BadInput('Say in which project: a type has its states there.')
  type State = { name: string; statusCategory?: Json }
  const everywhere = await get<State[]>(parts, '/status')
  const kinds = project === null ? [] : await kindsIn(parts, project)
  if (isText(kind) && !kinds.some(({ name }) => folded(name) === folded(kind))) throw new BadInput(`The project "${project}" has no type "${kind}". It has: ${named(kinds.map(({ name }) => name))}.`)
  const all: State[] = project === null ? everywhere : kinds.filter(({ name }) => !isText(kind) || folded(name) === folded(kind)).flatMap(({ statuses }) => statuses)
  // the list of a project leaves out how far a state is, and the one of everything says it
  const stage = (one: State) => stageOf(one as unknown as Json) ?? stageOf((everywhere.find(({ name }) => name === one.name) ?? null) as unknown as Json)
  return { states: all.filter(({ name }, index) => all.findIndex((one) => one.name === name) === index).map((one) => ({ state: one.name, stage: stage(one) })) }
}
const listResults = (way: Way): AppFunction => async (parts) => {
  type Result = { name: string; description?: string }
  const all = way.isCloud ? await eachPage<Result>(parts, '/resolution/search') : await get<Result[]>(parts, '/resolution')
  return { results: all.map((one) => ({ result: one.name, about: aboutOf(one) })) }
}
const listComponents = (way: Way): AppFunction => async (parts) => {
  const all = await get<Array<{ name: string; description?: string; lead?: JsonObject }>>(parts, '/project/{project}/components', { project: within(parts, projectIn(parts.input)) })
  return { components: all.map((one) => ({ component: one.name, about: aboutOf(one), lead: (one.lead?.[way.person] ?? null) as Json, leadName: (one.lead?.displayName ?? null) as Json })) }
}

// ── Versions ──────────────────────────────────────────────────────────────────

export interface Version { id: string | null; self: string; name: string; description?: string; archived: boolean; released: boolean; startDate?: string; releaseDate?: string; overdue?: boolean }
const stateOf = ({ archived, released }: Version): string => (archived ? 'archived' : released ? 'released' : 'open')
export const versionShown = (one: Version): JsonObject => ({ version: textOrNull(one.id), name: one.name, about: aboutOf(one), state: stateOf(one), startsOn: one.startDate ?? null, releasesOn: one.releaseDate ?? null, isLate: one.overdue === true })
export const versionsOf = (parts: Held, project: string): Promise<Version[]> => eachPage(parts, '/project/{project}/version', { project: within(parts, project) }, { orderBy: 'sequence' })
/** One of a project, by its name or by its number. */
async function versionIn(parts: Held & Pick<FunctionParts, 'input'>, field = 'version'): Promise<{ project: string; all: Version[]; version: Version }> {
  const project = projectIn(parts.input)
  const all = await versionsOf(parts, project)
  return { project, all, version: meant(all.map((one) => ({ ...one, id: textOrNull(one.id) })), String(parts.input[field]), `versions of "${project}"`, 'Jira') }
}
const listVersions: AppFunction = async (parts) => {
  const { words, state } = parts.input
  const all = await versionsOf(parts, projectIn(parts.input))
  const isMeant = (one: Version) => (!isText(state) || stateOf(one) === state) && (!isText(words) || folded(`${one.name}\n${one.description ?? ''}`).includes(folded(words.trim())))
  return { versions: all.filter(isMeant).map(versionShown) }
}
const NOT_ADMIN = 'The account of the connection has to administer the project for this ("Administer projects").'
function daysAreRight({ startsOn, releasesOn }: JsonObject): void {
  if (isText(startsOn) && isText(releasesOn) && startsOn > releasesOn) throw new BadInput('"startsOn" has to come before "releasesOn".')
}
const versionData = ({ name, about, startsOn, releasesOn }: JsonObject): JsonObject => ({ ...(isText(name) && { name: name.trim() }), ...(about !== undefined && { description: about ?? '' }), ...(startsOn !== undefined && { startDate: startsOn }), ...(releasesOn !== undefined && { releaseDate: releasesOn }) })
const sameName = (all: readonly Version[], name: Json | undefined): Version | undefined => all.find((one) => isText(one.name) && one.name.toLowerCase() === String(name).trim().toLowerCase())
const makeVersion: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  daysAreRight(input)
  const project = projectIn(input)
  const there = sameName(await versionsOf(parts, project), input.name)
  if (there) throw new BadInput(`The project "${project}" has a version "${there.name}" already.`)
  const { id } = await get<{ id?: string }>(parts, '/project/{project}', { project })
  if (known === null) await writeDown({ isNew: true })
  const { status, value } = await send(parts, 'POST', '/version', {}, { projectId: Number(inAnswer(id, 'the number of the project')), ...versionData(input) }, { takes: [404] })
  // the project was there a moment ago
  if (status === 404) throw new NotAllowed(NOT_ADMIN)
  return { project, ...versionShown(value as unknown as Version) }
}
const madeVersion: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const project = projectIn(parts.input)
  const found = sameName(await versionsOf(parts, project), parts.input.name)
  return { found: found ? [{ project, ...versionShown(found) }] : [] }
}
/** It writes the same again when no answer came. */
const putVersion = async (parts: FunctionParts, one: Version, data: JsonObject): Promise<Version> => (await sendAllowed('Administer Projects', parts, 'PUT', '/version/{version}', { version: idOf(one) }, data, { mayRepeat: true })).value as unknown as Version
const changeVersion: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const data = { ...versionData(input), ...(typeof input.isArchived === 'boolean' && { archived: input.isArchived }) }
  if (Object.keys(data).length === 0) throw new BadInput('Say what to change: nothing here does.')
  daysAreRight(input)
  // it can have another name after the first try
  const { all, version } = isText(known?.version) ? await versionIn({ ...parts, input: { ...input, version: known.version } }) : await versionIn(parts)
  const other = isText(input.name) ? sameName(all, input.name) : undefined
  if (other && other.id !== version.id) throw new BadInput(`There is a version "${other.name}" already.`)
  const before = known !== null && isObject(known.before) ? known.before : versionShown(version)
  if (known === null) await writeDown({ version: idOf(version), before }, 'before')
  return { ...versionShown(await putVersion(parts, version, data)), before }
}
/** Writing the same once more changes nothing, so it goes again at once when the version is not as it should be. */
const changedVersion: AppFunction = async (parts) => {
  const { input, known } = parts
  if (!isText(known?.version) || !isObject(known.before)) return NOTHING_BEGUN
  const { version } = await versionIn({ ...parts, input: { ...input, version: known.version } })
  const isSo = Object.entries(versionData(input)).every(([name, value]) => (version[name as keyof Version] ?? '') === (value ?? '')) && (typeof input.isArchived !== 'boolean' || version.archived === input.isArchived)
  return isSo ? { found: [{ ...versionShown(version), before: known.before }] } : NOTHING_BEGUN
}
/** Those that name the version and have no result yet: for Jira, they are open. */
const OPEN_SHOWN = 1_000
async function openIn(way: Way, parts: Held, project: string, version: Version): Promise<Issue[]> {
  const { all } = await searched(way, parts, { jql: `project = ${quoted(project)} AND fixVersion = ${idOf(version)} AND resolution IS EMPTY ORDER BY key ASC`, fields: ['summary', 'status'], most: OPEN_SHOWN })
  return all
}
function nextOne(all: readonly Version[], version: Version, value: Json | undefined): Version | null {
  if (!isText(value)) return null
  const next = meant(all.map((one) => ({ ...one, id: textOrNull(one.id) })), value, 'versions', 'Jira')
  if (next.id === idOf(version)) throw new BadInput('What is open cannot go into the version that is released.')
  if (next.released || next.archived) throw new BadInput(`The version "${next.name}" is ${stateOf(next)}. Take one that is still open.`)
  return next
}
async function toRelease(parts: Held & Pick<FunctionParts, 'input'>): Promise<{ project: string; version: Version; next: Version | null }> {
  const { project, all, version } = await versionIn(parts)
  if (version.archived) throw new BadInput(`The version "${version.name}" is put away. Bring it back first.`)
  return { project, version, next: nextOne(all, version, parts.input.openTo) }
}
const mustBeOpen = ({ name, released, releaseDate }: Version): void => {
  if (released) throw new BadInput(`The version "${name}" is released already${releaseDate ? `, on ${releaseDate}` : ''}.`)
}
const releaseVersion = (way: Way): AppFunction => async (parts) => {
  const { input, known, writeDown, now } = parts
  const { project, version, next } = await toRelease(parts)
  if (known === null) mustBeOpen(version)
  const open = known !== null && Array.isArray(known.open) ? (known.open as JsonObject[]) : (await openIn(way, parts, project, version)).map(({ key, fields }) => ({ issue: key, title: fields.summary ?? '', state: wordOf(fields.status) ?? '' }))
  const day = isText(known?.day) ? known.day : isText(input.day) ? input.day : dateOf(dayAt(now().getTime(), (await myself(way, parts)).zone))
  if (known === null) await writeDown({ version: idOf(version), next: next?.name ?? null, open, day }, 'before')
  const made = await putVersion(parts, version, { released: true, releaseDate: day, ...(next && { moveUnfixedIssuesTo: next.self }) })
  return { project, version: textOrNull(version.id), name: made.name, releasedOn: day, open, movedTo: next?.name ?? null }
}
const releasedNow: AppFunction = async (parts) => {
  const { input, known } = parts
  if (!isText(known?.version)) return NOTHING_BEGUN
  const { project, version } = await versionIn({ ...parts, input: { ...input, version: known.version } })
  return version.released ? { found: [{ project, version: textOrNull(version.id), name: version.name, releasedOn: known.day!, open: known.open!, movedTo: known.next! }] } : NOTHING_BEGUN
}
/** What a person sees before a version is out: what is still open in it, and where that goes. */
const versionWithOpen = (way: Way) => beforeItGoes(async (parts) => {
  const { project, version, next } = await toRelease(parts)
  mustBeOpen(version)
  const open = await openIn(way, parts, project, version)
  return { parts: [{ to: project, title: version.name, ...inLines(open) }], records: open.length, facts: [...(next ? [{ kind: 'goes_to' as const, value: next.name }] : []), ...(isText(parts.input.day) ? [{ kind: 'at' as const, value: parts.input.day }] : [])] }
})
const reopenVersion: AppFunction = async (parts) => {
  const { project, version } = await versionIn(parts)
  if (version.archived) throw new BadInput(`The version "${version.name}" is put away. Bring it back first.`)
  if (parts.known === null) await parts.writeDown({ version: idOf(version) })
  await putVersion(parts, version, { released: false })
  return { version: textOrNull(version.id), name: version.name, project }
}
const openAgain: AppFunction = async (parts) => {
  const { input, known } = parts
  if (!isText(known?.version)) return NOTHING_BEGUN
  const { project, version } = await versionIn({ ...parts, input: { ...input, version: known.version } })
  return version.released ? NOTHING_BEGUN : { found: [{ version: textOrNull(version.id), name: version.name, project }] }
}

/** Jira says the day of a release and not the moment, so each look keeps which versions were out. */
const releasedVersions: AppFunction = async (parts) => {
  const { input, remembered } = parts
  // a project that is not there is said by Jira itself, which a start tells whoever has chosen it
  const project = String(input.project)
  const all = await versionsOf(parts, project)
  const [open, last] = [all.filter(({ released }) => !released).map(idOf), Math.max(0, ...all.map((one) => Number(idOf(one))))]
  const [remember, seen] = [{ project, open, last }, parts.now().toISOString()]
  if (!isObject(remembered) || remembered.project !== project || !Array.isArray(remembered.open)) return { versions: [], remember }
  const isNew = (one: Version): boolean => (remembered.open as string[]).includes(idOf(one)) || Number(idOf(one)) > Number(remembered.last)
  const out = all.filter((one) => one.released && isNew(one))
  // what is too much for one look comes with the next one
  open.push(...out.slice(parts.limit).map(idOf))
  return { versions: out.slice(0, parts.limit).map((one) => ({ project, ...versionShown(one), releasedOn: one.releaseDate ?? seen.slice(0, 10), at: seen })), remember }
}

// ── A new project, and a change ───────────────────────────────────────────────

const SOFTWARE = 'com.pyxis.greenhopper.jira:'
const BUSINESS = 'com.atlassian.jira-core-project-templates:'
const SERVICE = 'com.atlassian.servicedesk:'
type Template = readonly [key: string, type: 'software' | 'business' | 'service_desk']
/** Our words for the kinds of projects, and the keys of their templates in the cloud and in a data center. */
const KINDS: ReadonlyArray<{ kind: string; title: string; cloud: Template; own: Template | null }> = [
  { kind: 'scrum', title: 'Scrum', cloud: [`${SOFTWARE}gh-simplified-agility-scrum`, 'software'], own: [`${SOFTWARE}gh-scrum-template`, 'software'] },
  { kind: 'kanban', title: 'Kanban', cloud: [`${SOFTWARE}gh-simplified-agility-kanban`, 'software'], own: [`${SOFTWARE}gh-kanban-template`, 'software'] },
  { kind: 'basic', title: 'Software development without a board of sprints', cloud: [`${SOFTWARE}gh-simplified-basic`, 'software'], own: [`${SOFTWARE}basic-software-development-template`, 'software'] },
  { kind: 'scrum-of-company', title: 'Scrum, with the settings of the company', cloud: [`${SOFTWARE}gh-simplified-scrum-classic`, 'software'], own: null },
  { kind: 'kanban-of-company', title: 'Kanban, with the settings of the company', cloud: [`${SOFTWARE}gh-simplified-kanban-classic`, 'software'], own: null },
  { kind: 'project-management', title: 'Project management', cloud: [`${BUSINESS}jira-core-simplified-project-management`, 'business'], own: [`${BUSINESS}jira-core-project-management`, 'business'] },
  { kind: 'task-tracking', title: 'Task tracking', cloud: [`${BUSINESS}jira-core-simplified-task-tracking`, 'business'], own: [`${BUSINESS}jira-core-task-management`, 'business'] },
  { kind: 'process-control', title: 'Process control', cloud: [`${BUSINESS}jira-core-simplified-process-control`, 'business'], own: [`${BUSINESS}jira-core-process-management`, 'business'] },
  { kind: 'it-service', title: 'IT service', cloud: [`${SERVICE}simplified-it-service-management`, 'service_desk'], own: [`${SERVICE}itil-v2-service-desk-project`, 'service_desk'] },
  { kind: 'customer-service', title: 'Service for customers', cloud: [`${SERVICE}simplified-external-service-desk`, 'service_desk'], own: [`${SERVICE}customer-service-desk-project`, 'service_desk'] },
  { kind: 'service', title: 'Service in general', cloud: [`${SERVICE}team-managed-general-service-project`, 'service_desk'], own: [`${SERVICE}basic-service-desk-project`, 'service_desk'] },
]
/** A Jira on one's own servers says it only of one kind after another: https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-project/#api-api-2-project-type-projecttypekey-accessible-get */
const typesOfOwn = async (parts: Held): Promise<string[]> => {
  const all = await Promise.all((['software', 'business', 'service_desk'] as const).map(async (type) => ({ type, ...(await getWith(parts, '/project/type/{type}/accessible', { type }, {}, { takes: [404] })) })))
  const there = all.flatMap(({ type, status, value }) => {
    if (status !== 200) return []
    if (!isObject(value) || value.key !== type) throw new TypeError('no kind of project')
    return [type]
  })
  // without any, this Jira does not know the question, and says so itself
  if (there.length === 0) await get(parts, '/project/type/{type}/accessible', { type: 'business' })
  return there
}
/** Those of the products that the company has. */
export async function kindsOfProject(way: Way, parts: Held): Promise<Array<{ kind: string; title: string; template: string; type: string }>> {
  const types = new Set(way.isCloud ? (await get<Array<{ key: string }>>(parts, '/project/type/accessible')).map(({ key }) => key) : await typesOfOwn(parts))
  return KINDS.flatMap(({ kind, title, cloud, own }) => { const one = way.isCloud ? cloud : own; return one !== null && types.has(one[1]) ? [{ kind, title, template: one[0], type: one[1] }] : [] })
}
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/
interface Whole { id: string; key: string; name: string; description?: string; lead?: JsonObject; assigneeType?: string }
const GOES_TO: Readonly<Record<string, string>> = { lead: 'PROJECT_LEAD', nobody: 'UNASSIGNED' }
const projectShown = (way: Way, one: Whole): JsonObject => ({ project: one.key, name: one.name, about: aboutOf(one), lead: (one.lead?.[way.person] ?? null) as Json, leadName: (one.lead?.displayName ?? null) as Json, newIssuesGoTo: Object.entries(GOES_TO).find(([, theirs]) => theirs === one.assigneeType)?.[0] ?? null })
const projectAt = async (parts: Held, project: string): Promise<Whole | null> => { const { status, value } = await getWith(parts, '/project/{project}', { project }, { expand: 'description,lead' }, { takes: [404] }); return status === 404 ? null : (value as unknown as Whole) }
const makeProject = (way: Way): AppFunction => async (parts) => {
  const { input, known, writeDown } = parts
  const project = String(input.project).trim().toUpperCase()
  if (!PROJECT_KEY.test(project)) throw new BadInput('"project" is the key of the new project: 2 to 10 letters and digits, and a letter first, such as "SHOP".')
  within(parts, project)
  if (await projectAt(parts, project)) throw new BadInput(`There is a project "${project}" already.`)
  const kinds = await kindsOfProject(way, parts)
  const kind = kinds.find((one) => one.kind === input.kind || one.template === input.kind)
  if (!kind) throw new BadInput(`${way.system} has no such kind of project here. There is ${named(kinds.map((one) => one.kind))}.`)
  const lead = isText(input.lead) ? await personIn(way, input.lead, parts) : (await myself(way, parts)).me
  if (known === null) await writeDown({ project })
  const data = { key: project, name: String(input.name).trim(), projectTypeKey: kind.type, projectTemplateKey: kind.template, assigneeType: 'UNASSIGNED', ...(isText(input.about) && { description: input.about }), [way.isCloud ? 'leadAccountId' : 'lead']: lead }
  const { status } = await send(parts, 'POST', '/project', {}, data, { takes: [403] })
  if (status === 403) throw new NotAllowed('The account of the connection has to administer Jira to make a project ("Administer Jira").')
  return projectShown(way, (await projectAt(parts, project))!)
}
const madeProject = (way: Way): AppFunction => async (parts) => {
  if (!isText(parts.known?.project)) return NOTHING_BEGUN
  const found = await projectAt(parts, parts.known.project)
  return { found: found ? [projectShown(way, found)] : [] }
}
const changeProject = (way: Way): AppFunction => async (parts) => {
  const { input, known, writeDown } = parts
  const project = within(parts, projectIn(input))
  const data = {
    ...(isText(input.name) && { name: input.name.trim() }), ...(input.about !== undefined && { description: input.about ?? '' }), ...(isText(input.newIssuesGoTo) && { assigneeType: GOES_TO[input.newIssuesGoTo]! }),
    ...(isText(input.lead) && { [way.isCloud ? 'leadAccountId' : 'lead']: await personIn(way, input.lead, parts) }),
  }
  if (Object.keys(data).length === 0) throw new BadInput('Say what to change: nothing here does.')
  const found = await projectAt(parts, project)
  if (found === null) throw new BadInput(`There is no project "${project}", or the account of the connection may not see it.`)
  const before = known !== null && isObject(known.before) ? known.before : projectShown(way, found)
  if (known === null) await writeDown({ before, data }, 'before')
  const { status } = await send(parts, 'PUT', '/project/{project}', { project }, data, { mayRepeat: true, takes: [403] })
  if (status === 403) throw new NotAllowed(NOT_ADMIN)
  return { ...projectShown(way, (await projectAt(parts, project))!), before }
}

const changedProject = (way: Way): AppFunction => async (parts) => {
  const { input, known } = parts
  if (!isObject(known?.before) || !isObject(known.data)) return NOTHING_BEGUN
  const there = await projectAt(parts, projectIn(input))
  if (there === null) return { found: [] }
  const isSo = Object.entries(known.data).every(([name, value]) => (name.startsWith('lead') ? there.lead?.[way.person] : (there[name as keyof Whole] ?? '')) === value)
  return isSo ? { found: [{ ...projectShown(way, there), before: known.before }] } : NOTHING_BEGUN
}

export const PROJECT_CHOICES = (way: Way) => ({
  version: async (parts: Held & { within: Readonly<Record<string, string>> }): Promise<Choice[]> => nameOrNumber((await versionsOf(parts, parts.within.project!)).filter(({ archived }) => !archived).map((one) => ({ id: textOrNull(one.id), name: one.name, about: stateOf(one) }))),
  'project-kind': async (parts: Held): Promise<Choice[]> => (await kindsOfProject(way, parts)).map(({ kind, title }) => ({ value: kind, title })),
})
export const PROJECTS: Many = (way) => ({
  'find-projects': findProjects(way), 'read-project': readProject, 'list-kinds': listKinds, 'list-states': listStates, 'list-results': listResults(way), 'list-components': listComponents(way),
  'list-versions': listVersions, 'make-version': makeVersion, 'made-version': madeVersion, 'change-version': changeVersion, 'changed-version': changedVersion, 'release-version': releaseVersion(way), 'released-now': releasedNow, 'reopen-version': reopenVersion, 'open-again': openAgain, 'released-versions': releasedVersions,
  'make-project': makeProject(way), 'made-project': madeProject(way), 'change-project': changeProject(way), 'changed-project': changedProject(way),
})
export const PROJECT_SHOWS = (way: Way): AppShows[string] => ({ 'version-with-open': versionWithOpen(way) })
