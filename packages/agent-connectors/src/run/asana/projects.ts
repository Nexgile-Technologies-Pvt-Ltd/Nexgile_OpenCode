/**
 * Projects of Asana as a whole: made new, from a template or as a copy, their sections, how they stand, and who works in them.
 *
 * - A copy and a project from a template are made by a job of Asana, which can take minutes: https://developers.asana.com/reference/jobs
 * - The dates of a template: https://developers.asana.com/reference/instantiateproject. Asana moves all of them, and skips weekends when it is told to.
 *   It knows no public holidays, so whatever falls on one of `freeDays` is moved on afterwards.
 */
import { BadInput, NotDone, NotReady, NotYet } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { attemptAt, CLOCKS_MS, filled, isText, NOTHING_BEGUN, stillComing, textOrNull } from '../common.ts'
import { dateOf, dayAt, dayOf, minuteAt, momentAt, zoneIn } from '../clock.ts'
import { freeFrom, offFree } from '../days.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { type AppShows, beforeItGoes, type ShownBefore, type ShowParts } from '../shown.ts'
import {
  type Asks, get, GID, gidOf, gone, isLike, isOurs, isWithin, itsGid, lettersOf, list, named, nameIn, numberIn, numbersIn, OF_COMMENT, OF_TASK, one, onlyOpen, oneOf, ownNumber, PAGE, pagesOf, paidFor, PAID, partOf, personIn, PLACES, projectIn, remove, sectionIn, sectionsOf, send,
  suggested, textsIn, theOne, type Values, withPeople, within, WORKSPACE, WRITTEN,
} from './shared.ts'

const TEMPLATES = 'Templates of projects'
const PROJECT = 'name,permalink_url'
/** So long a job of Asana is waited for. After that, somebody has to look. */
const MOST_OF_A_JOB = 15 * 60_000
/** So many tasks are moved with one call. */
export const MOST_MOVED = 100
const MOST_NAME = 1_024

const textOf = async (parts: Asks, text: Json | undefined): Promise<string> => (isText(text) ? String(OF_COMMENT.written((await withPeople(parts, text)).text)) : '<body></body>')
function nameOf(value: Json | undefined, field = 'name'): string {
  const name = isText(value) ? value.trim() : ''
  if (name === '' || name.length > MOST_NAME) throw new BadInput(`"${field}" needs between 1 and ${MOST_NAME} characters.`)
  return name
}
const dayIn = (input: JsonObject, field: string): string | null => (input[field] ?? null) as string | null
export const teamIn = async (parts: Asks, value: Json | undefined): Promise<string> => oneOf(parts, 'team', value, 'The action that lists the teams shows their names.')
const whoSees = (input: JsonObject): JsonObject => (typeof input.isPrivate === 'boolean' ? { privacy_setting: input.isPrivate ? 'private' : 'public_to_workspace' } : {})

// ── Templates ─────────────────────────────────────────────────────────────────

const findTemplates: AppFunction = async (parts) => {
  const { input, limit } = parts
  const team = isText(input.team) ? await teamIn(parts, input.team) : null
  const fields = 'name,description,team.name'
  const query: Values = { ...(team === null ? { workspace: WORKSPACE } : { team }), opt_fields: fields }
  paidFor(await get(parts, { path: '/project_templates' }, { ...query, limit: 1 }, PAID), TEMPLATES)
  const words = isText(input.words) ? input.words.trim().toLowerCase() : null
  const all = await pagesOf(parts, { path: '/project_templates' }, query, { most: limit + 1, isWanted: (each) => words === null || String(each.name).toLowerCase().includes(words) })
  return { templates: all.slice(0, limit + 1).map((each) => ({ template: gidOf(each), name: nameIn(each) ?? '', about: isText(each.description) ? each.description : null, team: gidOf(each.team), teamName: nameIn(each.team) })) }
}
interface Template { gid: string; name: string; dates: JsonObject[]; roles: JsonObject[]; team: Json; about: Json }
async function templateIn(parts: Asks, value: Json | undefined): Promise<Template> {
  const name = String(value).trim()
  const template = GID.test(name) ? name : theOne(await suggested(parts, 'project_template', name), name, { what: 'template', see: 'The action that finds templates shows their names.' })
  const answer = await get(parts, { path: '/project_templates/{template}', values: { template } }, { opt_fields: 'name,description,team.name,requested_dates,requested_roles' }, { takes: [402, 404] })
  if (answer.status === 404) throw new BadInput(`There is no template ${template} any more, or this account does not see it. The action that finds templates shows which ones there are.`)
  const found = one(paidFor(answer, TEMPLATES))
  return { gid: template, name: nameIn(found) ?? '', dates: list(found.requested_dates), roles: list(found.requested_roles), team: found.team ?? null, about: found.description ?? null }
}
const readTemplate: AppFunction = async (parts) => {
  const { gid, name, dates, roles, team, about } = await templateIn(parts, parts.input.template)
  return {
    template: gid, name, about: isText(about) ? about : null, team: gidOf(team), teamName: nameIn(team),
    dates: dates.map((each) => ({ date: gidOf(each), name: nameIn(each) ?? '', about: isText(each.description) ? each.description : null })), roles: roles.map((each) => ({ role: gidOf(each), name: nameIn(each) ?? '' })),
  }
}
const START = '1'
const END = '2'
/** Every date that the template asks for, each with its day. Asana takes today for one that it was not told, and nobody wants that. */
export function datesFor(template: Pick<Template, 'name' | 'dates'>, input: JsonObject): JsonObject[] {
  const given = new Map<string, string>()
  const named_ = (value: Json | undefined): JsonObject => {
    const name = String(value).trim()
    const same = template.dates.filter((each) => gidOf(each) === name || isLike(nameIn(each), name))
    if (same.length !== 1) throw new BadInput(`The template "${template.name}" ${same.length === 0 ? 'asks for no' : 'has more than one'} date "${name}".${template.dates.length > 0 ? ` It has ${named(template.dates.flatMap((each) => filled`${nameIn(each)} (${gidOf(each)})` ?? []))}.` : ''}`)
    return same[0]!
  }
  for (const [field, gid] of [['start', START], ['due', END]] as const) {
    const day = dayIn(input, field)
    if (day === null) continue
    if (!template.dates.some((each) => gidOf(each) === gid)) throw new BadInput(`The template "${template.name}" has no date for the ${field === 'start' ? 'beginning' : 'end'} of the project. ${template.dates.length > 0 ? `It has ${named(template.dates.flatMap((each) => nameIn(each) ?? []))}: give them in "dates".` : 'It has no dates at all: leave it out, and give the tasks their days afterwards.'}`)
    given.set(gid, day)
  }
  for (const each of list<JsonObject>(input.dates)) given.set(itsGid(named_(each.name)), dayIn(each, 'day') ?? '')
  const missing = template.dates.filter((each) => !given.get(gidOf(each) ?? ''))
  if (missing.length > 0) throw new BadInput(`The template "${template.name}" needs a day for ${named(missing.flatMap((each) => nameIn(each) ?? gidOf(each) ?? []))}. The beginning goes into "start", the end into "due", and any other one into "dates".`)
  return [...given].map(([gid, value]) => ({ gid, value }))
}
async function rolesFor(parts: Asks, template: Template, roles: Json | undefined): Promise<JsonObject[]> {
  const all: JsonObject[] = []
  for (const each of list<JsonObject>(roles)) {
    const name = String(each.role).trim()
    const same = template.roles.filter((role) => gidOf(role) === name || isLike(nameIn(role), name))
    if (same.length !== 1) throw new BadInput(`The template "${template.name}" ${same.length === 0 ? 'has no' : 'has more than one'} role "${name}".${template.roles.length > 0 ? ` It has ${named(template.roles.flatMap((role) => nameIn(role) ?? []))}.` : ''}`)
    all.push({ gid: gidOf(same[0]), value: await personIn(parts, each.person) })
  }
  return all
}

// ── A project that takes its time ─────────────────────────────────────────────

type Made = 'project' | 'task'
/** Whose it is. A project has an owner and no maker. */
const OF_WHOM = { project: 'owner', task: 'created_by' } as const
/** Those with this name, as Asana suggests them: it knows new ones at once. */
const namesakes = async (parts: Asks, kind: Made, name: string): Promise<JsonObject[]> => (await suggested(parts, kind, name, `name,created_at,${OF_WHOM[kind]}.name`)).filter((each) => nameIn(each) === name)
/** One of them that can only be ours: no older than our order, and not there before it. */
async function newOne(parts: Pick<FunctionParts, 'ask' | 'settings' | 'known' | 'run'>, kind: Made, name: string): Promise<string | null> {
  const [before, from] = [new Set(numbersIn(parts.known)), Date.parse(attemptAt(parts.run)) - CLOCKS_MS]
  const me = await ownNumber(parts)
  return gidOf((await namesakes(parts, kind, name)).find((each) => Date.parse(String(each.created_at)) >= from && !before.has(gidOf(each) ?? '') && [null, me].includes(gidOf(each[OF_WHOM[kind]]))))
}
type Ended = { isAtWork: true } | { isAtWork: false; made: string | null }
async function jobAt(parts: Asks, kind: Made, job: string): Promise<Ended> {
  const found = one(await get(parts, { path: '/jobs/{job}', values: { job } }, { opt_fields: `status,new_${kind}.name` }))
  if (found.status === 'not_started' || found.status === 'in_progress') return { isAtWork: true }
  return { isAtWork: false, made: found.status === 'succeeded' ? gidOf(found[`new_${kind}`]) : null }
}
const isLate = ({ now, known }: Pick<FunctionParts, 'now' | 'known'>): boolean => now().getTime() - Date.parse(String(known?.begunAt)) > MOST_OF_A_JOB

/**
 * Makes one project or task with this name, whatever gets lost on the way, and then what belongs to it.
 *
 * `order` asks Asana for it, and gives the number of its job, or the number of what is there where Asana makes it at once. It goes out once: the
 * number is written down, and whoever comes later asks how far it is. When the answer with the number was lost, a new one of this name shows that
 * Asana has heard it. `settle` may run several times, so it does only what is not done yet.
 */
export async function madeOnce(parts: FunctionParts, kind: Made, name: string, order: () => Promise<{ job: string } | { there: string }>, settle: (number: string, write: (more: JsonObject) => Promise<void>) => Promise<JsonObject>): Promise<JsonObject> {
  const { known, writeDown, now, wait, note } = parts
  if (isObject(known?.made)) return known.made
  let noted: JsonObject = { ...known }
  const write = (more: JsonObject): Promise<void> => writeDown((noted = { ...noted, ...more }))
  if (!isText(noted.there) && !isText(noted.job) && isText(noted.begunAt)) {
    // Asana may have heard the order, and may still be at it
    const left = stillComing(now(), noted.begunAt)
    if (left > 0) throw new NotYet(`No answer came from Asana, and nobody knows yet whether it makes the ${kind}.`, left)
    const found = await newOne(parts, kind, name)
    if (found !== null) {
      note(`The first answer of Asana was lost, so nobody could ask whether the ${kind} is complete. Look at it once.`)
      await write({ there: found })
    }
  }
  if (!isText(noted.there) && !isText(noted.job)) {
    await write({ begunAt: now().toISOString(), before: (await namesakes(parts, kind, name)).map((each) => itsGid(each)) })
    await write(await order())
  }
  if (!isText(noted.there)) {
    let ended = await jobAt(parts, kind, noted.job as string)
    for (let count = 0; ended.isAtWork && count < 3; count++) {
      await wait(1_000)
      ended = await jobAt(parts, kind, noted.job as string)
    }
    if (ended.isAtWork) throw new NotYet(`Asana is still making the ${kind}.`)
    if (ended.made === null) throw new NotDone(`Asana has begun with the ${kind} and could not finish it. Look there for a part of it, and try once more.`)
    await write({ there: ended.made })
  }
  const made = await settle(noted.there as string, write)
  await write({ made })
  return made
}
/** Whether it is there with everything that belongs to it. When it is not, and Asana is not at it any more, the call goes on at once where the one before it ended. */
export const isMade = (kind: Made): AppFunction => async (parts) => {
  const { known, now } = parts
  if (known === null) return NOTHING_BEGUN
  if (isObject(known.made)) {
    // whoever has deleted it meanwhile does not want a second one, so a person has to say what goes on when it is not there
    const { permalink_url: link } = one(await get(parts, { path: `/${kind}s/{number}`, values: { number: known.there! } }, { opt_fields: 'permalink_url' }))
    return { found: [{ ...known.made, ...(isText(link) && { link }) }] }
  }
  if (!isText(known.there) && isText(known.job) && (await jobAt(parts, kind, known.job)).isAtWork) {
    if (isLate(parts)) throw new NotYet(`Asana has worked on this ${kind} for more than 15 minutes. Look there whether it comes.`)
    throw new NotReady(`Asana is still making the ${kind}.`)
  }
  if (!isText(known.there) && !isText(known.job) && stillComing(now(), known.begunAt) > 0) throw new NotReady(`No answer came from Asana, and it may still make the ${kind}.`)
  return { found: [], goesOn: true }
}

// ── What belongs to a new project ─────────────────────────────────────────────

const WITH_DATES = 'name,start_on,due_on,due_at,num_subtasks'
/** Every task on one of the free days goes on to the next day of work, also the tasks below another one. Each keeps its time, as the clock of `zone` shows it, also when the clocks change in between. */
async function offFreeDays(parts: Asks, project: string, input: JsonObject): Promise<number> {
  const days = list<Json>(input.freeDays)
  if (days.length === 0) return 0
  const [free, zone] = [freeFrom(days, input.alsoWeekends === true), zoneIn(input.zone) ?? 'UTC']
  const all = await pagesOf(parts, { path: '/tasks' }, { project, opt_fields: WITH_DATES })
  for (const { gid, num_subtasks: count } of [...all]) if (Number(count) > 0) all.push(...(await pagesOf(parts, { path: '/tasks/{task}/subtasks', values: { task: itsGid({ gid: gid ?? null }) } }, { opt_fields: WITH_DATES })))
  let moved = 0
  for (const task of all) {
    const at = isText(task.due_at) ? Date.parse(task.due_at) : null
    const due = at !== null ? dateOf(dayAt(at, zone)) : (task.due_on ?? null) as string | null
    const to = offFree({ start: (task.start_on ?? null) as string | null, due }, free)
    if (to === null) continue
    // a start goes only together with the day on which the task is due
    const when: JsonObject = at !== null ? { due_at: new Date(momentAt(dayOf(to.due!), minuteAt(at, zone), zone)).toISOString() } : { due_on: to.due }
    await parts.ask({ method: 'PUT', path: '/tasks/{task}', body: { data: '${input.data}' } }, { task: itsGid(task), data: { ...when, ...(to.start !== null && { start_on: to.start }) } }, { mayRepeat: true })
    moved++
  }
  return moved
}
/** The sections in this order after those that are there already. A project that has only the empty one of Asana gets the first name on that one. */
async function withSections(parts: Asks, project: string, wanted: readonly string[], isEmpty: boolean): Promise<JsonObject[]> {
  let there = await sectionsOf(parts, project)
  const missing = wanted.filter((name) => !there.some((each) => isLike(nameIn(each), name)))
  for (const name of missing) {
    const [first] = there
    if (isEmpty && there.length === 1 && !wanted.some((each) => isLike(nameIn(first), each))) {
      await parts.ask({ method: 'PUT', path: '/sections/{section}', body: { data: { name: '${input.name}' } } }, { section: itsGid(first), name }, { mayRepeat: true })
      there = [{ ...first!, name }]
    } else there = [...there, await send(parts, 'POST', '/projects/{project}/sections', { project }, { name })]
  }
  return there
}
function sectionsWanted(input: JsonObject): string[] {
  const names = textsIn(input.sections)
  const twice = names.find((name, index) => names.findIndex((each) => isLike(each, name)) !== index)
  if (twice !== undefined) throw new BadInput(`"${twice}" stands twice in "sections". Nobody could say afterwards which one is meant.`)
  return names
}
async function settled(parts: FunctionParts, project: string, { sections, isEmpty, more, write }: { sections: readonly string[]; isEmpty: boolean; more: JsonObject; write(noted: JsonObject): Promise<void> }): Promise<JsonObject> {
  if (Object.keys(more).length > 0) await parts.ask({ method: 'PUT', path: '/projects/{project}', body: { data: '${input.data}' } }, { project, data: more }, { mayRepeat: true })
  const all = await withSections(parts, project, sections, isEmpty)
  const before = Number(parts.known?.moved ?? 0)
  const moved = before + (await offFreeDays(parts, project, parts.input))
  if (moved > before) await write({ moved })
  const found = one(await get(parts, { path: '/projects/{project}', values: { project } }, { opt_fields: PROJECT }))
  return { project, name: nameIn(found) ?? '', link: found.permalink_url!, sections: all.map((each) => ({ section: gidOf(each), name: nameIn(each) ?? '' })), movedTasks: moved }
}

const makeProject: AppFunction = async (parts) => {
  const { input } = parts
  onlyOpen(parts, 'a new project is none of them. Add "own" to it, and the connection may also work in the projects that it makes', true)
  const [name, sections] = [nameOf(input.name), sectionsWanted(input)]
  // before anything is there
  zoneIn(input.zone)
  if (list(input.freeDays).length > 0) freeFrom(list(input.freeDays))
  const team = isText(input.team) ? await teamIn(parts, input.team) : null
  const about = isText(input.about) ? await textOf(parts, input.about) : null
  const layout: JsonObject = isText(input.layout) ? { default_view: input.layout } : {}
  if (isText(input.template)) {
    const template = await templateIn(parts, input.template)
    const [dates, roles] = [datesFor(template, input), await rolesFor(parts, template, input.roles)]
    const order = async () => ({ job: itsGid(one(paidFor(await parts.ask({ method: 'POST', path: '/project_templates/{template}/instantiateProject', body: { data: '${input.data}' } }, { template: template.gid, data: { name, is_strict: true, ...(team !== null && { team }), ...whoSees(input), ...(dates.length > 0 && { requested_dates: dates }), ...(roles.length > 0 && { requested_roles: roles }) } }, PAID), TEMPLATES))) })
    return madeOnce(parts, 'project', name, order, (project, write) => settled(parts, project, { sections, isEmpty: false, write, more: { ...(about !== null && { html_notes: about }), ...layout } }))
  }
  if (list(input.dates).length > 0 || list(input.roles).length > 0) throw new BadInput('"dates" and "roles" belong to a template. Name it, or leave them out.')
  const [start, due] = [dayIn(input, 'start'), dayIn(input, 'due')]
  if (start !== null && due === null) throw new BadInput('A project with a beginning needs an end too. Give "due".')
  if (team === null && one(await get(parts, { path: '/workspaces/{workspace}', values: { workspace: parts.settings.workspace! } }, { opt_fields: 'is_organization' })).is_organization === true) throw new BadInput('In an organisation every project belongs to a team. Name it in "team". The action that lists the teams shows which ones there are.')
  const data: JsonObject = { name, ...(team !== null && { team }), ...(about !== null && { html_notes: about }), ...(due !== null && { due_on: due }), ...(start !== null && { start_on: start }), ...layout, ...whoSees(input) }
  // Asana has to hear in which workspace it is, and only the settings know its number
  const order = async () => ({ there: itsGid(one(paidFor(await parts.ask({ method: 'POST', path: '/projects', body: { data: { ...Object.fromEntries(Object.keys(data).map((key) => [key, `\${input.${key}}`])), workspace: WRITTEN } } }, data, PAID), 'The beginning and the end of a project'))) })
  return madeOnce(parts, 'project', name, order, (project, write) => settled(parts, project, { sections, isEmpty: true, write, more: {} }))
}

/** What a copy takes with it, in our words. Asana leaves out whatever is not named: https://developers.asana.com/reference/duplicateproject */
const TAKES: Readonly<Record<string, string>> = {
  people: 'members', rights: 'permissions', about: 'notes', texts: 'task_notes', assignees: 'task_assignee', below: 'task_subtasks', dates: 'task_dates', files: 'task_attachments', followers: 'task_followers', dependencies: 'task_dependencies', otherProjects: 'task_projects', tags: 'task_tags',
  forms: 'forms', templates: 'task_templates', allocations: 'allocations',
}
const USUAL = ['about', 'texts', 'assignees', 'below', 'dates', 'dependencies', 'tags']
const copyProject: AppFunction = async (parts) => {
  const { input } = parts
  onlyOpen(parts, 'a copy is none of them. Add "own" to it, and the connection may also work in the projects that it makes', true)
  const [name, sections] = [nameOf(input.name), sectionsWanted(input)]
  // before anything is there
  zoneIn(input.zone)
  if (list(input.freeDays).length > 0) freeFrom(list(input.freeDays))
  const [start, due] = [dayIn(input, 'start'), dayIn(input, 'due')]
  if (start !== null && due !== null) throw new BadInput('Give the new beginning in "start" or the new end in "due", and not both: Asana moves every date by the same number of days.')
  const takes = new Set(input.takes === undefined ? USUAL : textsIn(input.takes))
  if (start !== null || due !== null) takes.add('dates')
  const source = await projectIn(parts, input.project)
  const team = isText(input.team) ? await teamIn(parts, input.team) : null
  const about = isText(input.about) ? await textOf(parts, input.about) : null
  const day: JsonObject = start !== null ? { start_on: start } : { due_on: due }
  const data: JsonObject = { name, ...(team !== null && { team }), include: [...takes].map((one) => TAKES[one]!).join(','), ...((start !== null || due !== null) && { schedule_dates: { should_skip_weekends: input.alsoWeekends !== true, ...day } }) }
  const order = async () => ({ job: itsGid(await send(parts, 'POST', '/projects/{project}/duplicate', { project: source }, data)) })
  return madeOnce(parts, 'project', name, order, (project, write) => settled(parts, project, { sections, isEmpty: false, write, more: { ...(about !== null && { html_notes: about }), ...whoSees(input) } }))
}

// ── What a project says about itself ──────────────────────────────────────────

const ABOUT_ITSELF = 'name,html_notes,start_on,due_on,owner.name,default_view,privacy_setting,color,archived,permalink_url'
async function changesOf(parts: Asks, input: JsonObject, project: string): Promise<{ data: JsonObject; before: JsonObject }> {
  const before = one(await get(parts, { path: '/projects/{project}', values: { project } }, { opt_fields: ABOUT_ITSELF }))
  const data: JsonObject = {}
  if (input.name !== undefined) data.name = nameOf(input.name)
  if (input.about !== undefined) data.html_notes = await textOf(parts, input.about)
  if (input.due !== undefined) data.due_on = dayIn(input, 'due')
  if (input.start !== undefined) {
    const due = input.due === undefined ? before.due_on! : data.due_on!
    if (due === null && input.start !== null) throw new BadInput('A project with a beginning needs an end too. Give "due".')
    // "due_on" has to stand beside a start, also when it stays as it is
    Object.assign(data, { start_on: dayIn(input, 'start'), due_on: due })
  }
  if (input.owner !== undefined) data.owner = input.owner === null ? null : await personIn(parts, input.owner)
  if (input.layout !== undefined) data.default_view = input.layout
  if (input.color !== undefined) data.color = input.color
  Object.assign(data, whoSees(input))
  if (Object.keys(data).length === 0) throw new BadInput('Say what should change: "name", "about", "start", "due", "owner", "layout", "color" or "isPrivate".')
  return { data, before }
}
const viewOf = (project: JsonObject): JsonObject => ({
  name: nameIn(project) ?? '', about: OF_COMMENT.read(project.html_notes).trim() || null, start: project.start_on ?? null, due: project.due_on ?? null, owner: gidOf(project.owner), isPrivate: project.privacy_setting === 'private',
})
/** After the change it may have another name, or stand among the archived ones: the first attempt has written down which one it was. */
const sameProject = (parts: Pick<FunctionParts, 'ask' | 'settings' | 'input' | 'known'>): Promise<string> => projectIn(parts, isObject(parts.known) && isText(parts.known.project) ? parts.known.project : parts.input.project)
const changeProject: AppFunction = async (parts) => {
  const project = await sameProject(parts)
  const { data, before } = await changesOf(parts, parts.input, project)
  const was = isObject(parts.known?.was) ? parts.known.was : viewOf(before)
  await parts.writeDown({ was, project }, 'before')
  const changed = one(await parts.ask({ method: 'PUT', path: '/projects/{project}', body: { data: '${input.data}' } }, { project, data }, { mayRepeat: true }))
  return { project, link: changed.permalink_url ?? before.permalink_url!, before: was }
}
const isSaid = (field: string, wanted: Json, there: Json | undefined): boolean =>
  field === 'html_notes' ? lettersOf(wanted) === lettersOf(there) : field === 'owner' ? gidOf(there) === wanted : (there ?? null) === wanted
const changedProject: AppFunction = async (parts) => {
  if (!isObject(parts.known?.was)) return NOTHING_BEGUN
  const project = await sameProject(parts)
  const { data, before: there } = await changesOf(parts, parts.input, project)
  return { found: Object.entries(data).every(([field, wanted]) => isSaid(field, wanted, there[field])) ? [{ project, link: there.permalink_url!, before: parts.known.was }] : [] }
}
const archiving = (isOn: boolean): AppFunction => async (parts) => {
  const project = await sameProject(parts)
  await parts.writeDown({ project }, 'before')
  const before = one(await get(parts, { path: '/projects/{project}', values: { project } }, { opt_fields: 'archived,permalink_url' }))
  if (before.archived !== isOn) await parts.ask({ method: 'PUT', path: '/projects/{project}', body: { data: { archived: '${input.isOn}' } } }, { project, isOn }, { mayRepeat: true })
  return { project, link: before.permalink_url! }
}
const isArchived = (isOn: boolean): AppFunction => async (parts) => {
  const project = await sameProject(parts)
  const there = one(await get(parts, { path: '/projects/{project}', values: { project } }, { opt_fields: 'archived,permalink_url' }))
  return { found: there.archived === isOn ? [{ project, link: there.permalink_url! }] : [] }
}
const readBrief: AppFunction = async (parts) => {
  const project = await projectIn(parts, parts.input.project)
  const brief = gidOf(one(await get(parts, { path: '/projects/{project}', values: { project } }, { opt_fields: 'project_brief' })).project_brief)
  if (brief === null) return { project, title: null, text: null, link: null }
  const found = one(await get(parts, { path: '/project_briefs/{brief}', values: { brief } }, { opt_fields: 'title,html_text,permalink_url' }))
  return { project, title: isText(found.title) ? found.title : null, text: OF_TASK.read(found.html_text).trim() || null, link: found.permalink_url ?? null }
}

// ── Sections ──────────────────────────────────────────────────────────────────

/** Before or after which other section it goes. Without both, it is the last one. */
async function besideOf(parts: Asks, input: JsonObject, project: string, all: readonly JsonObject[], names: { before: string; after: string }): Promise<JsonObject> {
  if (isText(input.before) && isText(input.after)) throw new BadInput('Give "before" or "after", and not both.')
  const [name, field] = isText(input.before) ? [input.before, names.before] : isText(input.after) ? [input.after, names.after] : [null, '']
  return name === null ? {} : { [field]: (await sectionIn(parts, name, project, { isStrict: true, all })).gid }
}
const makeSection: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const [project, name] = [await projectIn(parts, input.project), nameOf(input.name)]
  const all = await sectionsOf(parts, project)
  await writeDown({ before: all.filter((each) => nameIn(each) === name).map((each) => itsGid(each)) })
  const made = await send(parts, 'POST', '/projects/{project}/sections', { project }, { name, ...(await besideOf(parts, input, project, all, { before: 'insert_before', after: 'insert_after' })) })
  return { project, section: gidOf(made) }
}
const madeSection: AppFunction = async (parts) => {
  const [project, name, before] = [await projectIn(parts, parts.input.project), nameOf(parts.input.name), new Set(numbersIn(parts.known))]
  return { found: parts.known === null ? [] : (await sectionsOf(parts, project)).filter((each) => nameIn(each) === name && !before.has(gidOf(each) ?? '')).map((each) => ({ project, section: gidOf(each) })) }
}
/** Whether it stands there as it was asked for. */
function standsAt(all: readonly JsonObject[], section: string, beside: JsonObject): boolean {
  const at = all.findIndex((each) => gidOf(each) === section)
  return isText(beside.before_section) ? gidOf(all[at + 1]) === beside.before_section : isText(beside.after_section) ? gidOf(all[at - 1]) === beside.after_section : true
}
const changeSection = (isLook: boolean): AppFunction => async (parts): Promise<JsonObject> => {
  const { input, known, writeDown } = parts
  const project = await projectIn(parts, input.project)
  const all = await sectionsOf(parts, project)
  const section = isText(known?.section) ? { gid: known.section, name: String(known.name) } : await sectionIn(parts, input.section, project, { isStrict: true, all })
  const name = input.name === undefined ? null : nameOf(input.name)
  const beside = await besideOf(parts, input, project, all, { before: 'before_section', after: 'after_section' })
  if (name === null && Object.keys(beside).length === 0) throw new BadInput('Say what should change: "name", or where it goes with "before" or "after".')
  if (Object.values(beside)[0] === section.gid) throw new BadInput('A section cannot stand beside itself.')
  const output = { project, section: section.gid, nameBefore: section.name }
  const [isNamed, isThere] = [name === null || nameIn(all.find((each) => gidOf(each) === section.gid)) === name, standsAt(all, section.gid, beside)]
  if (isLook) return { found: known !== null && isNamed && isThere ? [output] : [] }
  // its name is what it was found by, and is another one after the first half
  await writeDown({ section: section.gid, name: section.name }, 'before')
  if (!isNamed) await parts.ask({ method: 'PUT', path: '/sections/{section}', body: { data: { name: '${input.name}' } } }, { section: section.gid, name: name! }, { mayRepeat: true })
  if (!isThere) await parts.ask({ method: 'POST', path: '/projects/{project}/sections/insert', body: { data: '${input.data}' } }, { project, data: { section: section.gid, ...beside } }, { mayRepeat: true })
  return output
}
const tasksIn = (parts: Asks, section: string, most: number): Promise<JsonObject[]> => pagesOf(parts, { path: '/tasks' }, { section, opt_fields: 'name' }, { most })
/** Asana deletes only an empty section, so nobody is asked about another one. */
async function emptySection(parts: Asks & { input: JsonObject }): Promise<{ project: string; section: { gid: string; name: string } }> {
  const project = await projectIn(parts, parts.input.project)
  const section = await sectionIn(parts, parts.input.section, project, { isStrict: true })
  const inside = await tasksIn(parts, section.gid, PAGE)
  if (inside.length > 0) throw new BadInput(`There ${inside.length === 1 ? 'is a task' : `are ${inside.length >= PAGE ? 'at least ' : ''}${inside.length} tasks`} in the section "${section.name}". Asana deletes only an empty one: move them first.`)
  return { project, section }
}
const sectionThatGoes = beforeItGoes(async (parts) => {
  const { project, section } = await emptySection(parts)
  return { parts: [{ title: section.name, to: nameIn(one(await get(parts, { path: '/projects/{project}', values: { project } }, { opt_fields: 'name' }))) ?? '' }] }
})
const deleteSection: AppFunction = async (parts) => {
  const { project, section } = await emptySection(parts)
  await parts.writeDown({ section: section.gid })
  await remove(parts, '/sections/{section}', { section: section.gid })
  return { project, name: section.name }
}
const goneSection: AppFunction = async (parts) => {
  const project = await projectIn(parts, parts.input.project)
  const section = partOf(parts.known, 'section')
  return { found: section !== null && !(await sectionsOf(parts, project)).some((each) => gidOf(each) === section) ? [{ project, name: String(parts.input.section) }] : [] }
}
/** Which tasks go: those that are named, or all of a section. */
async function goingTo(parts: Asks, input: JsonObject, project: string, from: string | null, inside: ReadonlySet<string | null>): Promise<{ tasks: string[]; areMore: boolean }> {
  if (from !== null) {
    const found = (await tasksIn(parts, from, MOST_MOVED + 1)).map(itsGid)
    return { tasks: found.slice(0, MOST_MOVED), areMore: found.length > MOST_MOVED }
  }
  const wanted = [...new Set(textsIn(input.tasks).map((task) => numberIn({ task }, 'task')))].filter((task) => !inside.has(task))
  // whoever puts a task into a section also puts it into the project, and nobody has asked for that here
  for (const task of wanted) if (!list<JsonObject>(one(await get(parts, { path: '/tasks/{task}', values: { task } }, { opt_fields: PLACES })).memberships).some((place) => gidOf(place.project) === project)) throw new BadInput(`The task ${task} is not in this project. The action that moves a task puts it there.`)
  return { tasks: wanted, areMore: false }
}
/** Moves tasks below those that are in the section already, in the order in which they stand or are named. */
const moveToSection = (isLook: boolean): AppFunction => async (parts): Promise<JsonObject> => {
  const { input, known, writeDown } = parts
  const project = await projectIn(parts, input.project)
  const all = await sectionsOf(parts, project)
  const target = await sectionIn(parts, input.section, project, { isStrict: true, all })
  const from = isText(input.from) ? await sectionIn(parts, input.from, project, { isStrict: true, all }) : null
  if ((textsIn(input.tasks).length > 0) === (from !== null)) throw new BadInput('Name the tasks in "tasks", or in "from" the section whose tasks all go. Not both.')
  if (from?.gid === target.gid) throw new BadInput('The tasks are in this section already.')
  const there = await pagesOf(parts, { path: '/tasks' }, { section: target.gid, opt_fields: 'name' })
  const inside = new Set(there.map(gidOf))
  const going = known === null ? await goingTo(parts, input, project, from?.gid ?? null, inside) : { tasks: list<string>(known.tasks), areMore: known.areMore === true }
  const [left, output] = [going.tasks.filter((task) => !inside.has(task)), { project, section: target.gid, moved: going.tasks.length, areMore: going.areMore }]
  if (isLook) return { found: known !== null && left.length === 0 ? [output] : [] }
  if (known === null) await writeDown(going)
  let after = gidOf(there.at(-1))
  for (const task of left) {
    // Asana puts a task at the top, unless it hears after which one it goes
    await parts.ask({ method: 'POST', path: '/sections/{section}/addTask', body: { data: '${input.data}' } }, { section: target.gid, data: { task, ...(after !== null && { insert_after: after }) } }, { mayRepeat: true })
    after = task
  }
  return output
}

// ── How it stands ─────────────────────────────────────────────────────────────

const UPDATE = 'title,html_text,status_type,created_at,created_by.name,parent.name'
const stateFrom = (update: JsonObject): JsonObject => ({
  update: gidOf(update), state: textOrNull(update.status_type), title: update.title ?? '', text: OF_COMMENT.read(update.html_text).trim() || null, by: gidOf(update.created_by), byName: nameIn(update.created_by), at: update.created_at!,
})
const updatesOf = (parts: Asks, project: string, since: string | null, most = Number.POSITIVE_INFINITY): Promise<JsonObject[]> => pagesOf(parts, { path: '/status_updates' }, { parent: project, created_since: since, opt_fields: UPDATE }, { most })
const newestUpdates = (parts: Pick<FunctionParts, 'ask' | 'settings' | 'run'>, project: string): Promise<JsonObject[]> => updatesOf(parts, project, new Date(Date.parse(attemptAt(parts.run)) - CLOCKS_MS).toISOString())
const isThisUpdate = (input: JsonObject, title: string, html: string) => (each: JsonObject): boolean => each.status_type === input.state && each.title === title && lettersOf(each.html_text) === lettersOf(html)
const STATE_WORDS: Readonly<Record<string, string>> = { on_track: 'On track', at_risk: 'At risk', off_track: 'Off track', on_hold: 'On hold', complete: 'Complete' }
const titleOfState = (input: JsonObject): string => (isText(input.title) ? nameOf(input.title, 'title') : STATE_WORDS[String(input.state)]!)
const writeState: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const [project, title, html] = [await projectIn(parts, input.project), titleOfState(input), await textOf(parts, input.text)]
  const me = await ownNumber(parts)
  await writeDown({ before: (await newestUpdates(parts, project)).filter((each) => gidOf(each.created_by) === me && isThisUpdate(input, title, html)(each)).map((each) => itsGid(each)) })
  const made = await send(parts, 'POST', '/status_updates', {}, { parent: project, status_type: input.state!, title, html_text: html })
  return { project, update: gidOf(made) }
}
const stateWritten: AppFunction = async (parts) => {
  const { input } = parts
  const [project, title, html] = [await projectIn(parts, input.project), titleOfState(input), await textOf(parts, input.text)]
  const me = await ownNumber(parts)
  return { found: (await newestUpdates(parts, project)).filter(isOurs(parts, me)).filter(isThisUpdate(input, title, html)).map((each) => ({ project, update: gidOf(each) })) }
}
const readStates: AppFunction = async (parts) => {
  const { input, limit } = parts
  const project = await projectIn(parts, input.project)
  return { states: (await updatesOf(parts, project, isText(input.since) ? input.since : null, limit + 1)).slice(0, limit + 1).map(stateFrom) }
}
async function stateIn(parts: Asks & { input: JsonObject }, more = ''): Promise<{ update: string; found: JsonObject }> {
  const update = numberIn(parts.input, 'update', 'the number of a state, as the states of the project show it')
  const found = one(await get(parts, { path: '/status_updates/{update}', values: { update } }, { opt_fields: `${more}parent.name,parent.resource_type` }))
  if (partOf(found.parent, 'resource_type') !== 'project') throw new BadInput('This is the state of a goal or of a portfolio, and not of a project.')
  await within(parts, gidOf(found.parent))
  return { update, found }
}
const stateThatGoes = beforeItGoes(async (parts) => {
  const { found } = await stateIn(parts, 'title,created_at,')
  return { parts: [{ title: isText(found.title) && found.title.trim() !== '' ? found.title : String(found.created_at).slice(0, 10), to: nameIn(found.parent) ?? '' }] }
})
const deleteState: AppFunction = async (parts) => {
  const { update } = await stateIn(parts)
  await remove(parts, '/status_updates/{update}', { update })
  return {}
}
const goneState = gone('/status_updates/{number}', 'update', 'the number of a state')

// ── Who works in it ───────────────────────────────────────────────────────────

/** Our words for how much somebody may do, and those of Asana. */
export const LEVELS: Readonly<Record<string, string>> = { own: 'admin', change: 'editor', comment: 'commenter', read: 'viewer' }
const OUR_LEVEL = Object.fromEntries(Object.entries(LEVELS).map(([ours, theirs]) => [theirs, ours]))
const membersOf = (parts: Asks, project: string, most?: number): Promise<JsonObject[]> =>
  pagesOf(parts, { path: '/memberships' }, { parent: project, opt_fields: 'member.name,member.resource_type,access_level' }, most === undefined ? {} : { most })
interface Joins { person: string; name: string; there: JsonObject | undefined }
async function joining(parts: Asks, input: JsonObject, project: string): Promise<{ all: Joins[]; members: JsonObject[] }> {
  const members = await membersOf(parts, project)
  const all = new Map<string, Joins>()
  for (const value of textsIn(input.people)) {
    const person = await personIn(parts, value)
    const there = members.find((each) => gidOf(each.member) === person)
    all.set(person, { person, name: nameIn(there?.member) ?? value, there })
  }
  if (all.size === 0) throw new BadInput('Name at least one person in "people".')
  return { all: [...all.values()], members }
}
const readPeople: AppFunction = async (parts) => {
  const { input, limit } = parts
  // who may do something else is left out here, so then all of them are read
  const members = await membersOf(parts, await projectIn(parts, input.project), input.may === undefined ? limit + 1 : undefined)
  const people = members.map((each) => ({ person: gidOf(each.member), name: nameIn(each.member) ?? '', isTeam: partOf(each.member, 'resource_type') === 'team', may: OUR_LEVEL[String(each.access_level)] ?? null }))
  return { people: input.may === undefined ? people : people.filter(({ may }) => may === input.may) }
}
const addPeople: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const project = await projectIn(parts, input.project)
  const level = isText(input.may) ? LEVELS[input.may]! : null
  const { all } = await joining(parts, input, project)
  // who was not there before: after a lost answer nobody could say it any more
  const people = known !== null ? list<string>(known.people) : all.filter(({ there }) => there === undefined).map(({ person }) => person)
  const changed = known !== null ? list<JsonObject>(known.changed) : level === null ? [] : all.filter(({ there }) => there !== undefined && there.access_level !== level).map(({ person, there }) => ({ person, before: OUR_LEVEL[String(there!.access_level)] ?? String(there!.access_level) }))
  if (known === null) await writeDown({ people, changed }, 'before')
  for (const { person, there } of all) {
    if (there === undefined) await send(parts, 'POST', '/memberships', {}, { parent: project, member: person, ...(level !== null && { access_level: level }) })
    else if (level !== null && there.access_level !== level) await parts.ask({ method: 'PUT', path: '/memberships/{membership}', body: { data: { access_level: '${input.level}' } } }, { membership: itsGid(there), level }, { mayRepeat: true })
  }
  return { project, people, changed }
}
const peopleAdded: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const project = await projectIn(parts, parts.input.project)
  const level = isText(parts.input.may) ? LEVELS[parts.input.may]! : null
  const { all } = await joining(parts, parts.input, project)
  return { found: all.every(({ there }) => there !== undefined && (level === null || there.access_level === level)) ? [{ project, people: parts.known.people ?? [], changed: parts.known.changed ?? [] }] : [] }
}
const removePeople: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const project = await projectIn(parts, input.project)
  const { all } = await joining(parts, input, project)
  const people = known !== null ? list<string>(known.people) : all.filter(({ there }) => there !== undefined).map(({ person }) => person)
  if (known === null) await writeDown({ people }, 'before')
  for (const { there } of all) if (there !== undefined) await parts.ask({ method: 'DELETE', path: '/memberships/{membership}' }, { membership: itsGid(there) }, { takes: [404], mayRepeat: true })
  return { project, people }
}
const peopleRemoved: AppFunction = async (parts) => {
  const project = await projectIn(parts, parts.input.project)
  const { all } = await joining(parts, parts.input, project)
  return { found: parts.known !== null && all.every(({ there }) => there === undefined) ? [{ project, people: parts.known.people ?? [] }] : [] }
}
/** Who may do what in the project before and after it. */
const rightsAfter = (isJoining: boolean) => async (parts: ShowParts): Promise<ShownBefore> => {
  const { input } = parts
  const project = await projectIn(parts, input.project)
  const found = one(await get(parts, { path: '/projects/{project}', values: { project } }, { opt_fields: 'name,default_access_level,permalink_url' }))
  const { all, members } = await joining(parts, input, project)
  const level = isText(input.may) ? input.may : (OUR_LEVEL[String(found.default_access_level)] ?? 'change')
  const ours = (each: JsonObject | undefined): string | null => (each === undefined ? null : (OUR_LEVEL[String(each.access_level)] ?? String(each.access_level)))
  const others = members.filter((each) => !all.some(({ person }) => person === gidOf(each.member)))
  return {
    parts: [{ title: nameIn(found) ?? '' }], people: all.length, facts: isText(found.permalink_url) ? [{ kind: 'belongs_to', value: found.permalink_url }] : [],
    rights: [
      ...all.map(({ name, there }) => ({ who: name, before: ours(there), after: isJoining ? (there !== undefined && !isText(input.may) ? ours(there) : level) : null })),
      ...others.map((each) => ({ who: nameIn(each.member) ?? '', ...(partOf(each.member, 'resource_type') === 'team' && { about: 'team' }), before: ours(each), after: ours(each) })),
    ],
  }
}
export const PROJECT_SHOWS: AppShows[string] = { 'people-added': rightsAfter(true), 'people-removed': rightsAfter(false), 'section-that-goes': sectionThatGoes, 'state-that-goes': stateThatGoes }

// ── What is new ───────────────────────────────────────────────────────────────

/** The projects that a start looks at: the one that is named, or each one that was touched. */
async function projectsSince(parts: FunctionParts, fields: string): Promise<JsonObject[]> {
  const { input } = parts
  if (isText(input.project)) return [one(await get(parts, { path: '/projects/{project}', values: { project: await projectIn(parts, input.project) } }, { opt_fields: fields }))]
  const all = await pagesOf(parts, { path: '/projects' }, { workspace: WORKSPACE, archived: false, opt_fields: fields })
  const seen: JsonObject[] = []
  for (const each of all) if (await isWithin(parts, gidOf(each))) seen.push(each)
  return seen
}
const isBetween = (at: Json | undefined, { since, until }: FunctionParts['run']): boolean => Date.parse(String(at)) >= Date.parse(since!) && Date.parse(String(at)) <= Date.parse(until!)
/** The states that somebody has written. A project names its newest one, so only where that is new the others are asked for. */
const newStates: AppFunction = async (parts) => {
  const { input, run } = parts
  const found: JsonObject[] = []
  let me: string | null = null
  for (const project of await projectsSince(parts, 'name,permalink_url,current_status_update.created_at')) {
    const newest = partOf(project.current_status_update, 'created_at')
    if (!isText(newest) || Date.parse(newest) < Date.parse(run.since!)) continue
    // "created_since" leaves out the moment itself
    const all = await updatesOf(parts, itsGid(project), new Date(Date.parse(run.since!) - 1).toISOString())
    if (input.alsoOwn !== true) me ??= await ownNumber(parts)
    for (const each of all) if (isBetween(each.created_at, run) && (me === null || gidOf(each.created_by) !== me) && (!isText(input.state) || each.status_type === input.state)) found.push({ project: gidOf(project), projectName: nameIn(project) ?? '', ...stateFrom(each), link: project.permalink_url! })
  }
  return { states: found.sort((a, b) => Date.parse(String(a.at)) - Date.parse(String(b.at))) }
}
const newProjects: AppFunction = async (parts) => {
  const { input, run } = parts
  const made = (await projectsSince(parts, 'name,notes,created_at,owner.name,team.name,permalink_url')).filter((each) => isBetween(each.created_at, run))
  const me = input.alsoOwn === true || made.length === 0 ? null : await ownNumber(parts)
  const all = made.filter((each) => me === null || gidOf(each.owner) !== me)
  return { projects: all.map((each) => ({ project: gidOf(each), name: nameIn(each) ?? '', about: isText(each.notes) ? each.notes : null, owner: gidOf(each.owner), ownerName: nameIn(each.owner), team: gidOf(each.team), teamName: nameIn(each.team), at: each.created_at!, link: each.permalink_url! })).sort((a, b) => Date.parse(String(a.at)) - Date.parse(String(b.at))) }
}

export const PROJECTS: Readonly<Record<string, AppFunction>> = {
  'find-templates': findTemplates, 'read-template': readTemplate, 'make-project': makeProject, 'copy-project': copyProject, 'is-made-project': isMade('project'), 'change-project': changeProject, 'changed-project': changedProject,
  'archive-project': archiving(true), 'archived-project': isArchived(true), 'open-project-again': archiving(false), 'opened-project': isArchived(false), 'read-brief': readBrief,
  'make-section': makeSection, 'made-section': madeSection, 'change-section': changeSection(false), 'changed-section': changeSection(true), 'delete-section': deleteSection, 'gone-section': goneSection, 'move-to-section': moveToSection(false), 'moved-to-section': moveToSection(true),
  'write-state-of-project': writeState, 'state-written': stateWritten, 'read-states-of-project': readStates, 'delete-state-of-project': deleteState, 'gone-state': goneState,
  'read-people-of-project': readPeople, 'add-people-to-project': addPeople, 'people-added': peopleAdded, 'remove-people-from-project': removePeople, 'people-removed': peopleRemoved, 'new-states': newStates, 'new-projects': newProjects,
}
