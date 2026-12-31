/** The fields of an issue: which ones the screen of a type has, what each takes, and a new issue as Jira wants it. */
import { BadInput, NotAllowed } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { fieldNameOf } from '../../names.ts'
import { filled, inAnswer, isText, textOrNull } from '../common.ts'
import { type FieldType, noKind, type RecordField, type RecordKind, writtenFields } from '../fields.ts'
import type { FieldReader, Prepare } from '../index.ts'
import { MOST_PROJECTS, projectsOf } from './projects.ts'
import { type Asks, bare, BELOW, type Held, issueIn, marked, type Meta, opened, personIn, projectIn, type Way, within } from './shared.ts'

// ── The fields of a company ────────────────────────────────────────────────────────

export const CUSTOM = 'com.atlassian.jira.plugin.system.customfieldtypes:'
export const EPIC_LINK = 'com.pyxis.greenhopper.jira:gh-epic-link'
export const EPIC_NAME = 'com.pyxis.greenhopper.jira:gh-epic-label'
/** The fields that an action has an input of its own for, by their names over there. */
export const INPUTS: Readonly<Record<string, string>> = { summary: 'title', description: 'text', priority: 'priority', labels: 'labels', assignee: 'assignee', duedate: 'due', parent: 'parent', components: 'components' }
/** What Jira fills in by itself, or what is said in another way. */
export const NOT_ASKED: ReadonlySet<string> = new Set(['project', 'issuetype', 'reporter', 'attachment', 'issuelinks', 'comment', 'worklog', 'status'])

export const wordsOfChoice = (one: JsonObject): string | null => textOrNull(one.value ?? one.name ?? one.key ?? one.id)
/** The choices of a field, and those that stand below one of them. */
export const choicesOf = ({ allowedValues = [], schema }: Meta): string[] =>
  allowedValues.flatMap((one) => [wordsOfChoice(one), ...(schema.type === 'option-with-child' ? ((one.children as JsonObject[] | undefined) ?? []).map((below) => filled`${wordsOfChoice(one)}${BELOW}${wordsOfChoice(below)}`) : [])]).filter(isText)

/** How Jira takes the value of a field. */
export type Form = 'text' | 'long' | 'number' | 'day' | 'moment' | 'choice' | 'below' | 'choices' | 'named' | 'nameds' | 'person' | 'people' | 'words' | 'raw' | 'none'
export function formOf({ schema: { type, items, custom } }: Meta): Form {
  if (type === 'array') return items === 'option' ? 'choices' : items === 'user' ? 'people' : items === 'string' ? 'words' : ['component', 'version', 'group'].includes(items ?? '') ? 'nameds' : 'none'
  switch (type) {
    case 'string': return custom === `${CUSTOM}textarea` ? 'long' : 'text'
    case 'number': return 'number'
    case 'date': return 'day'
    case 'datetime': return 'moment'
    case 'option': return 'choice'
    case 'option-with-child': return 'below'
    case 'user': return 'person'
    case 'priority': case 'version': case 'group': case 'resolution': case 'securitylevel': return 'named'
    case 'any': return custom === EPIC_LINK ? 'raw' : 'none'
    default: return 'none'
  }
}
export const TYPES: Readonly<Record<Form, FieldType>> = { text: 'text', long: 'text', number: 'decimal', day: 'date', moment: 'date-time', choice: 'choice', below: 'choice', choices: 'choices', named: 'choice', nameds: 'choices', person: 'text', people: 'text', words: 'text', raw: 'record', none: 'other' }
export const MOST_OF_A_LINE = 255

export function fieldFrom(id: string, meta: Meta): RecordField {
  const [form, name, choices] = [formOf(meta), fieldNameOf(id), choicesOf(meta)]
  const isChosen = ['choice', 'below', 'choices', 'named', 'nameds'].includes(form)
  return {
    name, ...(name !== id && { key: id }), title: meta.name, type: isChosen && choices.length === 0 ? 'text' : TYPES[form],
    ...(isChosen && choices.length > 0 && { choices: choices.map((one) => ({ value: one, title: one })) }), ...(form === 'text' && { most: MOST_OF_A_LINE }),
    ...(meta.required === true && meta.hasDefaultValue !== true && { isNeeded: true as const }), ...(form === 'none' && { isFixed: true as const }), ...(meta.schema.custom === EPIC_LINK && { to: [{ kind: 'issue', key: 'issue' }] }),
  }
}

/** The value of one field as Jira takes it. `BadInput` names the field, and never the value. */
export async function writtenValue(way: Way, id: string, meta: Meta, value: Json, parts: Asks): Promise<Json> {
  const [form, field] = [formOf(meta), fieldFrom(id, meta)]
  const bad = (what: string) => new BadInput(`"${field.name}" (${meta.name}) ${what}.`)
  if (value === null) return ['choices', 'nameds', 'people', 'words'].includes(form) ? [] : null
  if (form === 'words' || form === 'people') {
    const all = Array.isArray(value) ? value : [value]
    if (!all.every(isText)) throw bad('takes a list of texts')
    if (form === 'people') return Promise.all(all.map(async (one) => ({ [way.person]: await personIn(way, one, parts) })))
    if (all.some((one) => /\s/.test(one))) throw bad('takes words without a space in them')
    return all
  }
  const isOf = (word: string) => (one: JsonObject) => wordsOfChoice(one) === word
  // checked in the words that a person sees, and sent as the number behind them
  const [plain] = Object.values(writtenFields({ kind: '', title: meta.name, fields: [{ ...field, key: field.name }] }, { [field.name]: value }, { isNew: false }))
  const refer = (word: Json): JsonObject => {
    const found = meta.allowedValues?.find(isOf(String(word)))
    return found?.id !== undefined ? { id: found.id } : { [form === 'choice' || form === 'choices' ? 'value' : 'name']: word }
  }
  switch (form) {
    case 'long': return way.texts.written(String(plain))
    case 'choice': case 'named': return refer(plain!)
    case 'choices': case 'nameds': return (Array.isArray(plain) ? plain : [plain!]).map(refer)
    case 'below': {
      const [above, below] = meta.allowedValues?.flatMap((one): Array<[JsonObject, JsonObject | null]> => [[one, null], ...((one.children as JsonObject[] | undefined) ?? []).map((inner): [JsonObject, JsonObject] => [one, inner])]).find(([one, inner]) => plain === (inner ? `${wordsOfChoice(one)}${BELOW}${wordsOfChoice(inner)}` : wordsOfChoice(one))) ?? []
      if (!above) throw bad('has no such choice')
      return { id: above.id!, ...(below && { child: { id: below.id! } }) }
    }
    case 'moment': return new Date(String(plain)).toISOString().replace('Z', '+0000')
    case 'person': return { [way.person]: await personIn(way, String(plain), parts) }
    default: return plain!
  }
}

export type Metas = Readonly<Record<string, Meta>>
/** A field by its number, by the name that packages use for it, or by the one that people see when only one field has it. */
function idOfField(metas: Metas, name: string): string | undefined {
  const all = Object.keys(metas)
  const exact = all.find((one) => one === name || fieldNameOf(one) === name)
  if (exact !== undefined) return exact
  const titled = all.filter((one) => bare(metas[one]!.name) === bare(name))
  if (titled.length > 1) throw new BadInput(`More than one field is called "${name}" here: ${titled.map((one) => `"${fieldNameOf(one)}"`).join(', ')}. Take the one that you mean.`)
  return titled[0]
}
const namesOf = (metas: Metas): string => {
  const all = Object.keys(metas).filter((id) => !Object.hasOwn(INPUTS, id) && !NOT_ASKED.has(id)).map((id) => `"${metas[id]!.name}"`)
  return all.length === 0 ? '' : ` It has ${all.slice(0, 20).join(', ')}${all.length > 20 ? ` and ${all.length - 20} more` : ''}.`
}
export const known = (metas: Metas, more: Json | undefined): Array<[string, Meta, Json]> =>
  Object.entries(isObject(more) ? more : {}).map(([name, value]) => {
    const id = idOfField(metas, name)
    if (id === undefined) throw new BadInput(`The screen has no field "${name}" for this issue, or the account may not write it.${namesOf(metas)}`)
    if (Object.hasOwn(INPUTS, id)) throw new BadInput(`"${name}" stands in "${INPUTS[id]}" here, and not among the fields of the company.`)
    return [id, metas[id]!, value]
  })
/** The same from a list, where each value is a text or several of them. The kind of the field says what it has to be. */
export function namedFields(metas: Metas, list: Json | undefined): JsonObject {
  const all: JsonObject = {}
  for (const { field, value, values } of (list ?? []) as Array<{ field: string; value?: string; values?: string[] }>) {
    const id = idOfField(metas, field)
    if (value === undefined && values === undefined) throw new BadInput(`Say what stands in "${field}", with "value" or with "values".`)
    const isMany = id !== undefined && ['choices', 'nameds', 'people', 'words'].includes(formOf(metas[id]!))
    if (id !== undefined && !isMany && values !== undefined) throw new BadInput(`"${field}" takes one value, and not a list.`)
    all[field] = isMany ? (values ?? [value!]) : value!
  }
  return all
}

/** The fields of the input that every issue has, as Jira takes them. One that is not given is not among them. */
export async function usualFields(way: Way, metas: Metas, input: JsonObject, parts: Asks): Promise<JsonObject> {
  const made: JsonObject = {}
  const put = async (id: string, make: (meta: Meta) => Json | Promise<Json>) => {
    const name = INPUTS[id]!
    if (input[name] === undefined) return
    if (!metas[id]) throw new BadInput(`"${name}" cannot be written here: the screen for this kind of issue has no such field, or the account may not change it.`)
    made[id] = await make(metas[id])
  }
  await put('summary', () => {
    if (!isText(input.title) || /[\r\n]/.test(input.title)) throw new BadInput('"title" has to be one line with something in it.')
    if (input.title.trim().length > MOST_OF_A_LINE) throw new BadInput(`"title" has at most ${MOST_OF_A_LINE} characters.`)
    return input.title.trim()
  })
  await put('priority', (meta) => writtenValue(way, 'priority', meta, input.priority!, parts))
  await put('labels', () => {
    const labels = input.labels as string[]
    labelsAreRight(labels)
    return labels
  })
  await put('assignee', async () => (isText(input.assignee) ? { [way.person]: await personIn(way, input.assignee, parts) } : null))
  await put('duedate', () => input.due!)
  await put('components', (meta) => writtenValue(way, 'components', meta, input.components!, parts))
  return made
}
export const labelsAreRight = (labels: readonly string[]): void => {
  if (labels.some((one) => /\s/.test(one) || one === '')) throw new BadInput('A label has no space in it.')
}

/** `PAY/Bug`: a type of issue in a project. */
export const partedKind = (kind: string): [project: string, type: string] | null => {
  const [, project, type] = /^([^/]+)\/(.+)$/s.exec(kind) ?? []
  return project && type ? [project, type] : null
}
/** All pages of a list that counts. `no`: what it means when there is nothing at this address, for a system that says it in words that mean something else. */
export async function pagesOf<T>({ ask }: Asks, path: string, values: JsonObject, names: readonly string[], no?: () => Promise<never>): Promise<T[]> {
  const all: T[] = []
  for (;;) {
    const { value, status } = await ask({ method: 'GET', path, query: { startAt: all.length, maxResults: 200 } }, values, no && { takes: [400, 404] })
    if (no && status >= 400) await no()
    const answer = value as unknown as Record<string, T[]> & { total: number }
    const page = names.map((name) => answer[name]).find((one) => one !== undefined)!
    all.push(...page)
    if (page.length === 0 || all.length >= answer.total) return all
  }
}
/** The type and what its screen for a new issue has. */
export async function screenOf(parts: Asks, project: string, kind: string): Promise<{ type: { id: string; name: string }; metas: Metas }> {
  // "no project with that key" is also what an account hears that may look at it and make nothing in it
  const types = await pagesOf<{ id: string; name: string }>(parts, '/issue/createmeta/{project}/issuetypes', { project }, ['issueTypes', 'values'], async () => {
    await parts.ask({ method: 'GET', path: '/project/{project}' }, { project })
    throw new NotAllowed(`The account may not make an issue in the project "${project}".`)
  })
  const type = types.find(({ id, name }) => (isText(name) && name.toLowerCase() === kind.toLowerCase()) || id === kind)
  if (!type) throw new BadInput(`The project "${project}" has no type "${kind}". It has: ${types.filter(({ name }) => isText(name)).map(({ name }) => `"${name}"`).join(', ')}.`)
  const metas = await pagesOf<Meta>(parts, '/issue/createmeta/{project}/issuetypes/{type}', { project, type: inAnswer(type.id, `the number of the type "${type.name}"`) }, ['fields', 'values'])
  return { type, metas: Object.fromEntries(metas.flatMap((one) => { const id = one.fieldId ?? one.key; return id === undefined ? [] : [[id, one]] })) }
}

export const fieldReader = (way: Way): FieldReader => ({
  async kinds(parts) {
    const { ask } = parts
    const all = [{ kind: 'issue', title: 'Issue' }]
    const projects = await projectsOf(way, parts, null, MOST_PROJECTS)
    if (projects.length === 0) throw new NotAllowed(`The account of the connection sees no project in ${way.system}.`)
    for (const { key, name, issueTypes } of projects) {
      if (!isText(key)) continue
      const types = issueTypes ?? ((await ask({ method: 'GET', path: '/project/{project}' }, { project: key })).value as { issueTypes?: Array<{ name: string }> }).issueTypes ?? []
      all.push(...types.filter((type) => isText(type.name)).map((type) => ({ kind: `${key}/${type.name}`, title: `${type.name} (${isText(name) ? name : key})` })))
    }
    return all
  },
  async of(kind, parts): Promise<RecordKind> {
    const { ask } = parts
    if (kind === 'issue') {
      const { value } = await ask({ method: 'GET', path: '/field' })
      const all = value as unknown as Array<Meta & { id: string; custom: boolean }>
      // it has fields of its own, whatever a company has made
      if (all.length === 0) throw new TypeError('no field at all')
      // which choices one has is said for each project
      return { kind, title: 'Issue', fields: all.filter(({ id, custom, schema }) => isText(id) && custom && schema).map((one) => fieldFrom(one.id, one)) }
    }
    const [project, type] = partedKind(kind) ?? []
    if (project === undefined) throw noKind(way.system, kind)
    const screen = await screenOf(parts, within(parts, project), type!)
    return { kind, title: screen.type.name, fields: Object.entries(screen.metas).filter(([id]) => !Object.hasOwn(INPUTS, id) && !NOT_ASKED.has(id)).map(([id, meta]) => fieldFrom(id, meta)) }
  },
})

// ── A new issue, and a change ──────────────────────────────────────────────────────

/** The fields of the company as Jira takes them, and what a new issue still needs. */
export async function ownFields(way: Way, metas: Metas, more: Json | undefined, parts: Asks): Promise<JsonObject> {
  const all: JsonObject = {}
  for (const [id, meta, value] of known(metas, more)) {
    if (Object.hasOwn(all, id)) throw new BadInput(`"${meta.name}" stands there twice, under two names.`)
    all[id] = await writtenValue(way, id, meta, value, parts)
  }
  return all
}
export function allIsThere(metas: Metas, fields: JsonObject, what: string): void {
  const isEmpty = (value: Json | undefined) => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)
  const missing = Object.entries(metas).filter(([id, { required, hasDefaultValue }]) => required === true && hasDefaultValue !== true && !NOT_ASKED.has(id) && isEmpty(fields[id]))
  if (missing.length === 0) return
  const words = missing.map(([id, meta]) => {
    const choices = choicesOf(meta)
    return `"${INPUTS[id] ?? fieldNameOf(id)}"${Object.hasOwn(INPUTS, id) ? '' : ` (${meta.name})`}${choices.length > 0 ? `, one of ${choices.slice(0, 20).map((one) => `"${one}"`).join(', ')}${choices.length > 20 ? ` and ${choices.length - 20} more` : ''}` : ''}`
  })
  throw new BadInput(`${what} needs ${words.join('; ')}.`)
}

export const idOfKind = (metas: Metas, custom: string): string | undefined => Object.keys(metas).find((id) => metas[id]!.schema.custom === custom)
/** What Jira says about its fields, by the names that people see, or by those of the input. */
export const inNames = (metas: Metas, errors: Json): Json => {
  if (!isObject(errors) || !isObject(errors.errors)) return errors
  const nameOf = (id: string) => INPUTS[id] ?? (metas[id]?.schema.custom === EPIC_LINK ? INPUTS.parent! : (metas[id]?.name ?? id))
  const all = Object.entries(errors.errors).map(([id, words]) => `${nameOf(id)}: ${String(words)}`)
  return { errorMessages: [...(Array.isArray(errors.errorMessages) ? errors.errorMessages : []), ...all] }
}
/** The place below another issue. A data center has a field of its own for the epic. */
export function below(metas: Metas, parent: string | null, what: string): JsonObject {
  if (metas.parent) return { parent: parent === null ? null : { key: parent } }
  const link = idOfKind(metas, EPIC_LINK)
  if (link === undefined) throw new BadInput(`${what} stands below no other one here.`)
  return { [link]: parent }
}

/** The screens of one call, by the project and the type. */
export type Screens = Map<string, ReturnType<typeof screenOf>>
/** A new issue as Jira takes it. `own`: fields of the company, by their names. */
export async function issueFor(way: Way, parts: Held, input: JsonObject, own: (metas: Metas) => Json | undefined, screens: Screens = new Map()): Promise<JsonObject> {
  const { ask } = parts
  const [project, kind] = [within(parts, projectIn(input)), String(input.kind).trim()]
  const at = `${project}/${kind}`
  if (!screens.has(at)) screens.set(at, screenOf(parts, project, kind))
  const { type, metas } = await screens.get(at)!
  const { parent, ...usual } = input
  const fields = { ...(await usualFields(way, metas, usual, { ask })), ...(await ownFields(way, metas, own(metas), { ask })) }
  if (isText(input.text)) {
    if (!metas.description) throw new BadInput('"text" cannot be written here: the screen for this kind of issue has no description.')
    fields.description = way.texts.written(input.text)
  }
  if (isText(parent)) Object.assign(fields, below(metas, await opened(parts, issueIn(input, 'parent')), `An issue of the type "${type.name}"`))
  const name = idOfKind(metas, EPIC_NAME)
  // an epic of a data center has its name twice
  if (name !== undefined && fields[name] === undefined) fields[name] = fields.summary!
  allIsThere(metas, fields, `A new "${type.name}" in "${project}"`)
  return { project: { key: project }, issuetype: { id: type.id }, ...fields }
}
export const newIssue = (way: Way): Prepare => async (parts) => ({ issue: { fields: await issueFor(way, parts, parts.input, () => parts.input.more), properties: marked([], parts.run) } })
