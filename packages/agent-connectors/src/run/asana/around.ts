/**
 * What stands around the tasks of Asana: the tasks below another one, who follows them, the fields and tags of the company, teams, and a look
 * into everything at once.
 */
import { BadInput } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { type AppShows, beforeItGoes } from '../shown.ts'
import { isMade, madeOnce, teamIn } from './projects.ts'
import { type Asks, get, gidOf, GID, isLike, isTaskWithin, isWithin, itsGid, type Kind, list, named, nameIn, numbersIn, one, onlyOpen, optionsOf, ownNumber, PAGE, pagesOf, paidFor, PAID, partOf, personIn, PLACES, projectIn, remove, send, suggested, tagIn, taskIn, textsIn, numberIn, theOne, WORKSPACE, WRITTEN } from './shared.ts'

const FIELDS_OF = 'Fields of your own'
const nameOf = (value: Json | undefined, most: number): string => {
  const name = isText(value) ? value.trim() : ''
  if (name === '' || name.length > most) throw new BadInput(`"name" needs between 1 and ${most} characters.`)
  return name
}

// ── Tasks below and beside each other ─────────────────────────────────────────

const placeOf = async (parts: Asks, task: string): Promise<{ parent: Json; isInProject: boolean }> => {
  const { parent, projects } = one(await get(parts, { path: '/tasks/{task}', values: { task } }, { opt_fields: 'parent.name,projects.name' }))
  return { parent: gidOf(parent), isInProject: list(projects).length > 0 }
}
const putBelow: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const task = await taskIn(parts, input)
  const [parent, after] = [input.parent === null ? null : await taskIn(parts, input, 'parent'), isText(input.after) ? numberIn({ task: input.after }, 'task') : null]
  if (parent === task) throw new BadInput('A task cannot stand below itself.')
  if (after !== null && parent === null) throw new BadInput('"after" needs the task above it beside it, in "parent".')
  const place = await placeOf(parts, task)
  const before = known !== null ? partOf(known, 'was') : place.parent
  await writeDown({ was: before }, 'before')
  if (before !== parent || after !== null) await parts.ask({ method: 'POST', path: '/tasks/{task}/setParent', body: { data: '${input.data}' } }, { task, data: { parent, ...(after !== null && { insert_after: after }) } }, { mayRepeat: true })
  if (parent === null && !place.isInProject) parts.note('The task stands below no other one now, and it is in no project either. Only who made it, has it or follows it still sees it.')
  return { task, parentBefore: before }
}
const isBelow: AppFunction = async (parts) => {
  const { input, known } = parts
  const [task, parent] = [await taskIn(parts, input), input.parent === null ? null : numberIn(input, 'parent')]
  return { found: known !== null && (await placeOf(parts, task)).parent === parent ? [{ task, parentBefore: partOf(known, 'was') }] : [] }
}

const followersOf = async (parts: Asks, task: string): Promise<Array<string | null>> => list<JsonObject>(one(await get(parts, { path: '/tasks/{task}', values: { task } }, { opt_fields: 'followers.name' })).followers).map(gidOf)
async function peopleIn(parts: Asks, value: Json | undefined): Promise<string[]> {
  const people: string[] = []
  for (const each of textsIn(value)) people.push(await personIn(parts, each))
  if (people.length === 0) throw new BadInput('Name at least one person in "people".')
  return [...new Set(people)]
}
/** `people` of the answer: those for whom something has changed, so that taking it back touches nobody else. */
const following = (isOn: boolean, isLook = false): AppFunction => async (parts): Promise<JsonObject> => {
  const { input, known, writeDown } = parts
  const [task, people] = [await taskIn(parts, input), await peopleIn(parts, input.people)]
  const there = await followersOf(parts, task)
  const open = people.filter((person) => there.includes(person) !== isOn)
  if (isLook) return { found: known !== null && open.length === 0 ? [{ task, people: known.people ?? [] }] : [] }
  const changed = known !== null ? list<string>(known.people) : open
  if (known === null) await writeDown({ people: changed }, 'before')
  if (open.length > 0) await parts.ask({ method: 'POST', path: `/tasks/{task}/${isOn ? 'addFollowers' : 'removeFollowers'}`, body: { data: { followers: '${input.people}' } } }, { task, people: open }, { mayRepeat: true })
  return { task, people: changed }
}

/** What a copy of a task takes with it, in our words: https://developers.asana.com/reference/duplicatetask */
const TAKES: Readonly<Record<string, string>> = { text: 'notes', assignee: 'assignee', below: 'subtasks', dates: 'dates', files: 'attachments', followers: 'followers', dependencies: 'dependencies', projects: 'projects', parent: 'parent', tags: 'tags' }
const USUAL = ['text', 'assignee', 'below', 'dates', 'projects', 'parent', 'tags']
const copyTask: AppFunction = async (parts) => {
  const { input } = parts
  const [task, name] = [await taskIn(parts, input), nameOf(input.name, 1_024)]
  const takes = input.takes === undefined ? USUAL : textsIn(input.takes)
  if (!takes.includes('projects') && !takes.includes('parent')) {
    onlyOpen(parts, 'a copy outside of a project is in none of them')
    if (!takes.includes('assignee')) throw new BadInput('The copy would be in no project, below no task and with nobody, so nobody would find it. Let it take "projects", "parent" or "assignee" along.')
  }
  const order = async () => ({ job: itsGid(await send(parts, 'POST', '/tasks/{task}/duplicate', { task }, { name, include: takes.map((each) => TAKES[each]!).join(',') })) })
  return madeOnce(parts, 'task', name, order, async (copy) => ({ task: copy, link: one(await get(parts, { path: '/tasks/{task}', values: { task: copy } }, { opt_fields: 'permalink_url' })).permalink_url! }))
}

// ── Tags ──────────────────────────────────────────────────────────────────────

const findTags: AppFunction = async (parts) => {
  const { input, limit } = parts
  const words = isText(input.words) ? input.words.trim().toLowerCase() : null
  const all = await pagesOf(parts, { path: '/tags' }, { workspace: WORKSPACE, opt_fields: 'name,color,permalink_url' }, { most: limit + 1, isWanted: (each) => words === null || String(each.name).toLowerCase().includes(words) })
  return { tags: all.slice(0, limit + 1).map((each) => ({ tag: gidOf(each), name: nameIn(each) ?? '', color: isText(each.color) && each.color !== 'none' ? each.color : null, link: each.permalink_url ?? null })) }
}
const NO_TAG = 'a tag belongs to all projects'
const tagsNamed = async (parts: Asks, name: string): Promise<JsonObject[]> => (await suggested(parts, 'tag', name)).filter((each) => isLike(nameIn(each), name))
const makeTag: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  onlyOpen(parts, NO_TAG)
  const name = nameOf(input.name, 1_024)
  // Asana takes a second tag of the same name, and afterwards nobody can say which one is meant
  if (known === null && (await tagsNamed(parts, name)).length > 0) throw new BadInput(`There is a tag "${name}" already. Use it, or give this one another name.`)
  await writeDown({ begun: true })
  const data: JsonObject = { name, ...(isText(input.color) && { color: input.color }) }
  const made = one(await parts.ask({ method: 'POST', path: '/tags', body: { data: { ...Object.fromEntries(Object.keys(data).map((key) => [key, `\${input.${key}}`])), workspace: WRITTEN } } }, data))
  return { tag: gidOf(made) }
}
// there was none of this name when we began, so whichever is there is ours
const madeTag: AppFunction = async (parts) => ({ found: parts.known === null ? [] : (await tagsNamed(parts, nameOf(parts.input.name, 1_024))).map((each) => ({ tag: gidOf(each) })) })
const tagThatGoes = beforeItGoes(async (parts) => {
  onlyOpen(parts, NO_TAG)
  const tag = await tagIn(parts, parts.input.tag)
  return { parts: [{ title: nameIn(one(await get(parts, { path: '/tags/{tag}', values: { tag } }, { opt_fields: 'name' }))) ?? '' }] }
})
const deleteTag: AppFunction = async (parts) => {
  onlyOpen(parts, NO_TAG)
  await remove(parts, '/tags/{tag}', { tag: await tagIn(parts, parts.input.tag) })
  return {}
}
const goneTag: AppFunction = async (parts) => {
  const tag = String(parts.input.tag).trim()
  const all = GID.test(tag) ? (await get(parts, { path: '/tags/{tag}', values: { tag } }, { opt_fields: 'name' }, { takes: [404] })).status !== 404 : (await tagsNamed(parts, tag)).length > 0
  return { found: all ? [] : [{}] }
}

// ── Fields of the company ─────────────────────────────────────────────────────

const KINDS: Readonly<Record<string, string>> = { text: 'text', number: 'number', choice: 'enum', choices: 'multi_enum', date: 'date', people: 'people' }
const OUR_KIND = Object.fromEntries(Object.entries(KINDS).map(([ours, theirs]) => [theirs, ours]))
const FIELD = 'name,resource_subtype,description,enum_options.name,enum_options.enabled,enum_options.color'
const NO_FIELD = 'a field belongs to the whole company'
const fieldFrom = (field: JsonObject): JsonObject => ({
  field: gidOf(field), name: nameIn(field) ?? '', kind: OUR_KIND[String(field.resource_subtype)] ?? 'other', about: isText(field.description) ? field.description : null,
  choices: list<JsonObject>(field.enum_options).map((each) => ({ choice: gidOf(each), name: nameIn(each) ?? '', isOffered: each.enabled !== false })),
})
const allFields = async (parts: Asks, paging: Parameters<typeof pagesOf>[3] = {}): Promise<JsonObject[]> => {
  paidFor(await get(parts, { at: 'workspace', path: '/custom_fields' }, { limit: 1, opt_fields: 'name' }, PAID), FIELDS_OF)
  return pagesOf(parts, { at: 'workspace', path: '/custom_fields' }, { opt_fields: FIELD }, paging)
}
const listFields: AppFunction = async (parts) => {
  const { input, limit } = parts
  const words = isText(input.words) ? input.words.trim().toLowerCase() : null
  const all = await allFields(parts, { most: limit + 1, isWanted: (each) => words === null || String(each.name).toLowerCase().includes(words) })
  return { fields: all.slice(0, limit + 1).map(fieldFrom) }
}
async function fieldAt(parts: Asks, value: Json | undefined): Promise<JsonObject> {
  const name = String(value).trim()
  const field = GID.test(name) ? name : theOne(await suggested(parts, 'custom_field', name), name, { what: 'field', see: 'The action that lists the fields shows their names.' })
  return one(paidFor(await get(parts, { path: '/custom_fields/{field}', values: { field } }, { opt_fields: FIELD }, PAID), FIELDS_OF))
}
const makeField: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  onlyOpen(parts, NO_FIELD)
  const [name, choices] = [nameOf(input.name, 250), textsIn(input.choices)]
  const isChoice = input.kind === 'choice' || input.kind === 'choices'
  if (isChoice !== (choices.length > 0)) throw new BadInput(isChoice ? 'A field with choices needs at least one in "choices".' : '"choices" belong to a field of the kind "choice" or "choices".')
  const twice = choices.find((each, index) => choices.findIndex((other) => isLike(other, each)) !== index)
  if (twice !== undefined) throw new BadInput(`"${twice}" stands twice in "choices".`)
  if (input.decimals !== undefined && input.kind !== 'number') throw new BadInput('"decimals" belong to a field of the kind "number".')
  // a name is there once in a workspace, so whatever has it after this is ours
  if (known === null && (await allFields(parts)).some((each) => isLike(nameIn(each), name))) throw new BadInput(`There is a field "${name}" already. Use it, or give this one another name.`)
  await writeDown({ begun: true })
  const data: JsonObject = {
    name, resource_subtype: KINDS[String(input.kind)]!, ...(isText(input.about) && { description: input.about.trim() }), ...(isChoice && { enum_options: choices.map((each) => ({ name: each })) }), ...(input.kind === 'number' && { precision: input.decimals ?? 0 }),
  }
  const made = one(paidFor(await parts.ask({ method: 'POST', path: '/custom_fields', body: { data: { ...Object.fromEntries(Object.keys(data).map((key) => [key, `\${input.${key}}`])), workspace: WRITTEN } } }, data, PAID), FIELDS_OF))
  return { field: gidOf(made), choices: optionsOf(made).map((each) => ({ choice: gidOf(each), name: nameIn(each) ?? '' })) }
}
const madeField: AppFunction = async (parts) => ({
  found: parts.known === null ? [] : (await allFields(parts)).filter((each) => isLike(nameIn(each), nameOf(parts.input.name, 250))).map((each) => ({ field: gidOf(each), choices: optionsOf(each).map((one) => ({ choice: gidOf(one), name: nameIn(one) ?? '' })) })),
})
const fieldThatGoes = beforeItGoes(async (parts) => {
  onlyOpen(parts, NO_FIELD)
  const field = await fieldAt(parts, parts.input.field)
  const choices = optionsOf(field).map((each) => `- ${nameIn(each) ?? ''}`)
  return { parts: [{ title: nameIn(field) ?? '', ...(choices.length > 0 && { text: choices.join('\n') }) }] }
})
const deleteField: AppFunction = async (parts) => {
  onlyOpen(parts, NO_FIELD)
  const field = itsGid(await fieldAt(parts, parts.input.field))
  await parts.writeDown({ field })
  await remove(parts, '/custom_fields/{field}', { field })
  return {}
}
const goneField: AppFunction = async (parts) => {
  const field = partOf(parts.known, 'field')
  return { found: field !== null && (await get(parts, { path: '/custom_fields/{field}', values: { field } }, { opt_fields: 'name' }, { takes: [404] })).status === 404 ? [{}] : [] }
}
const fieldsOf = async (parts: Asks, project: string): Promise<Array<string | null>> => (await pagesOf(parts, { path: '/projects/{project}/custom_field_settings', values: { project } }, { opt_fields: 'custom_field.name' })).map((each) => gidOf(each.custom_field))
const fieldInProject = (isOn: boolean, isLook = false): AppFunction => async (parts): Promise<JsonObject> => {
  const { input } = parts
  const [project, field] = [await projectIn(parts, input.project), gidOf(await fieldAt(parts, input.field))]
  const isThere = (await fieldsOf(parts, project)).includes(field)
  if (isLook) return { found: isThere === isOn ? [{ project, field }] : [] }
  if (isThere !== isOn) await parts.ask({ method: 'POST', path: `/projects/{project}/${isOn ? 'addCustomFieldSetting' : 'removeCustomFieldSetting'}`, body: { data: '${input.data}' } }, { project, data: { custom_field: field, ...(isOn && typeof input.isShown === 'boolean' && { is_important: input.isShown }) } })
  return { project, field }
}
const choiceIn = (field: JsonObject, value: Json | undefined): JsonObject => {
  const [name, all] = [String(value).trim(), list<JsonObject>(field.enum_options)]
  const found = all.find((each) => gidOf(each) === name) ?? all.find((each) => each.enabled !== false && isLike(nameIn(each), name)) ?? all.find((each) => isLike(nameIn(each), name))
  if (!found) throw new BadInput(`The field "${nameIn(field)}" has no choice "${name}". There is ${named(all.flatMap((each) => nameIn(each) ?? []))}.`)
  return found
}
const addChoice = (isLook: boolean): AppFunction => async (parts): Promise<JsonObject> => {
  const { input, known, writeDown } = parts
  onlyOpen(parts, NO_FIELD)
  const [field, name] = [await fieldAt(parts, input.field), nameOf(input.name, 250)]
  if (field.resource_subtype !== 'enum' && field.resource_subtype !== 'multi_enum') throw new BadInput(`The field "${nameIn(field)}" has no choices.`)
  const same = list<JsonObject>(field.enum_options).filter((each) => isLike(nameIn(each), name))
  const answer = (choice: string | null): JsonObject => ({ field: gidOf(field), choice, isOffered: false })
  if (isLook) return { found: known === null ? [] : same.filter((each) => !numbersIn(known).includes(gidOf(each) ?? '')).map((each) => answer(gidOf(each))) }
  if (known === null && same.some((each) => each.enabled !== false)) throw new BadInput(`The field "${nameIn(field)}" has the choice "${name}" already.`)
  await writeDown({ before: known === null ? same.map((each) => itsGid(each)) : numbersIn(known) })
  const made = await send(parts, 'POST', '/custom_fields/{field}/enum_options', { field: itsGid(field) }, { name, ...(isText(input.color) && { color: input.color }), ...(isText(input.after) && { insert_after: itsGid(choiceIn(field, input.after)) }) })
  return answer(gidOf(made))
}
const changeChoice = (isLook: boolean): AppFunction => async (parts): Promise<JsonObject> => {
  const { input, known, writeDown } = parts
  onlyOpen(parts, NO_FIELD)
  const field = await fieldAt(parts, input.field)
  // after the first half it may have another name
  const choice = choiceIn(field, partOf(known, 'choice') ?? input.choice)
  const data: JsonObject = { ...(input.name !== undefined && { name: nameOf(input.name, 250) }), ...(isText(input.color) && { color: input.color }), ...(typeof input.isOffered === 'boolean' && { enabled: input.isOffered }) }
  if (Object.keys(data).length === 0) throw new BadInput('Say what should change: "name", "color" or "isOffered".')
  const isSo = Object.entries(data).every(([key, value]) => (key === 'enabled' ? (choice.enabled !== false) === value : choice[key] === value))
  const was = isObject(known?.was) ? known.was : { name: nameIn(choice) ?? '', isOffered: choice.enabled !== false }
  const output = { field: gidOf(field), choice: gidOf(choice), before: was }
  if (isLook) return { found: known !== null && isSo ? [output] : [] }
  await writeDown({ choice: itsGid(choice), was }, 'before')
  if (!isSo) await parts.ask({ method: 'PUT', path: '/enum_options/{choice}', body: { data: '${input.data}' } }, { choice: itsGid(choice), data }, { mayRepeat: true })
  return output
}

// ── Teams ─────────────────────────────────────────────────────────────────────

const listTeams: AppFunction = async (parts) => {
  const { input, limit } = parts
  const words = isText(input.words) ? input.words.trim().toLowerCase() : null
  const all = await pagesOf(parts, { at: 'workspace', path: '/teams' }, { opt_fields: 'name,description,permalink_url' }, { most: limit + 1, isWanted: (each) => words === null || String(each.name).toLowerCase().includes(words) })
  return { teams: all.slice(0, limit + 1).map((each) => ({ team: gidOf(each), name: nameIn(each) ?? '', about: isText(each.description) ? each.description : null, link: each.permalink_url ?? null })) }
}
const peopleOfTeam: AppFunction = async (parts) => {
  const { input, limit } = parts
  const team = await teamIn(parts, input.team)
  const all = await pagesOf(parts, { path: '/teams/{team}/team_memberships', values: { team } }, { opt_fields: 'user.name,is_guest,is_admin,is_limited_access' }, { most: limit + 1 })
  return { people: all.slice(0, limit + 1).map((each) => ({ person: gidOf(each.user), name: nameIn(each.user) ?? '', isGuest: each.is_guest === true, leads: each.is_admin === true })) }
}

// ── Everything ────────────────────────────────────────────────────────────────

const WHAT: Readonly<Record<string, Kind>> = { task: 'task', project: 'project', template: 'project_template', portfolio: 'portfolio', goal: 'goal', team: 'team', person: 'user', tag: 'tag', field: 'custom_field' }
const findAnything: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const kinds = input.kinds === undefined ? Object.keys(WHAT) : textsIn(input.kinds)
  const words = isText(input.words) ? input.words.trim() : ''
  if (words === '') throw new BadInput('"words" needs at least one letter.')
  const [found, each]: [JsonObject[], number] = [[], Math.min(PAGE, limit + 1)]
  for (const kind of kinds) {
    const all = await suggested(parts, WHAT[kind]!, words, kind === 'task' ? `name,permalink_url,${PLACES}` : kind === 'person' || kind === 'field' ? 'name' : 'name,permalink_url', each)
    for (const one of all) if (kind === 'task' ? await isTaskWithin(parts, one) : kind === 'project' ? await isWithin(parts, gidOf(one)) : true) found.push({ kind, number: itsGid(one), name: nameIn(one) ?? '', link: one.permalink_url ?? null })
  }
  note('Asana suggests what fits best by its name. It does not look into texts and comments: the action that finds tasks does.')
  return { found }
}

// ── The history of a task ─────────────────────────────────────────────────────

export interface Told { field: string; from: string | null; to: string | null }
/** Of what the story tells beside the values of fields, in our words. */
const TELLS: Readonly<Record<string, (story: JsonObject) => Told>> = {
  comment_added: () => ({ field: 'comment', from: null, to: null }), attachment_added: () => ({ field: 'file', from: null, to: null }),
  section_changed: (story) => ({ field: 'section', from: nameIn(story.old_section), to: nameIn(story.new_section) }), added_to_project: (story) => ({ field: 'project', from: null, to: nameIn(story.project) }), removed_from_project: (story) => ({ field: 'project', from: nameIn(story.project), to: null }),
}
/** The document names the field "follower", and no page names its kinds. */
const ofFollower = (story: JsonObject): Told => (String(story.resource_subtype).endsWith('removed') ? { field: 'followers', from: nameIn(story.follower), to: null } : { field: 'followers', from: null, to: nameIn(story.follower) })
/** `told`: what a story says about the value of a field, which the start "A task was changed" needs too. */
export const readHistory = (told: Readonly<Record<string, (story: JsonObject) => Told>>, fields: string): AppFunction => async (parts: FunctionParts) => {
  const { input, limit, note } = parts
  const task = await taskIn(parts, input)
  const all = await pagesOf(parts, { path: '/tasks/{task}/stories', values: { task } }, { sort_ascending: input.newestFirst !== true, created_after: isText(input.since) ? new Date(Date.parse(input.since) - 1).toISOString() : undefined, opt_fields: `${fields},text,follower.name` }, { most: limit + 1, onCut: () => note('There is more of it than was read.') })
  return {
    history: all.slice(0, limit + 1).map((story) => {
      const kind = String(story.resource_subtype)
      const tells = Object.hasOwn(told, kind) ? told[kind]! : Object.hasOwn(TELLS, kind) ? TELLS[kind]! : isObject(story.follower) ? ofFollower : null
      return { change: gidOf(story), at: story.created_at!, by: gidOf(story.created_by), byName: nameIn(story.created_by), ...(tells === null ? { field: 'other', from: null, to: null } : tells(story)), text: isText(story.text) ? story.text : null }
    }),
  }
}

export const AROUND_SHOWS: AppShows[string] = { 'field-that-goes': fieldThatGoes, 'tag-that-goes': tagThatGoes }
export const AROUND: Readonly<Record<string, AppFunction>> = {
  'put-below-task': putBelow, 'is-below-task': isBelow, 'add-followers': following(true), 'followers-added': following(true, true), 'remove-followers': following(false), 'followers-removed': following(false, true), 'copy-task': copyTask, 'is-made-task': isMade('task'),
  'find-tags': findTags, 'make-tag': makeTag, 'made-tag': madeTag, 'delete-tag': deleteTag, 'gone-tag': goneTag,
  'list-fields': listFields, 'make-field': makeField, 'made-field': madeField, 'delete-field': deleteField, 'gone-field': goneField, 'add-field-to-project': fieldInProject(true), 'field-added': fieldInProject(true, true), 'take-field-from-project': fieldInProject(false), 'field-taken': fieldInProject(false, true),
  'add-choice-to-field': addChoice(false), 'choice-added': addChoice(true), 'change-choice-of-field': changeChoice(false), 'choice-changed': changeChoice(true),
  'list-teams': listTeams, 'list-people-of-team': peopleOfTeam, 'find-anything': findAnything,
}
