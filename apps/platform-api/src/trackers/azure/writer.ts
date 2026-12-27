/**
 * JSY-4 (#1093): the calls that change a work item of Azure DevOps Boards. Each is a list of changes of fields (JSON Patch).
 *
 * - **A field keeps the form it has**: a text that is Markdown there gets Markdown, any other HTML. Nothing here turns one to
 *   Markdown, because nobody could turn it back.
 * - **The state** is a field like the others. Which ones a work item can go to is written in its type.
 * - **A comment** is the field `System.History`.
 * - **Whether the account may write** is asked with a work item that is only checked (`validateOnly`), never saved.
 *
 * Sources (read on 23 December 2026): https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/update,
 * https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/create.
 */
import type { WorkItemTicketField } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { BusyProblem, ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { TrackerError } from '../errors.ts'
import { putAll, type WantedField } from '../new-fields.ts'
import { isObject, lineOf, listOf, numberIdOf, type Json } from '../jira/fields.ts'
import type { NamedChoice, Refused, TicketWriter } from '../writer.ts'
import { answerOf, codeOf, read, readTypes } from './client.ts'
import { ASSIGNEE, bodyField, DESCRIPTION, DUE_FIELDS, formatOf, keyOf, PRIORITY, STATE, STEPS, TAGS, TITLE, TYPE, type AzureTypes, type TypeThere } from './fields.ts'
import { kindsOf, LEVELS, momentOfDay, placesOf, requiredOf, wantedField, type FieldKinds } from './new-fields.ts'
import { textThere } from './texts.ts'

/** What a personal access token needs, and what the account needs in the project, by their own names. */
export const AZURE_WRITER_SCOPE = 'vso.work_write'
export const AZURE_WRITER_PERMISSION = 'Edit work items in this node'

const WORDS_CHARS = 255
const ANSWER_BYTES = 32 * 1024 * 1024
/** The number with which Azure DevOps refuses an account that may not write below an area. */
const NO_PERMISSION: ReadonlySet<string> = new Set(['TF237111', 'TF401027'])
const FIELD_OF: Readonly<Record<string, WorkItemTicketField>> = {
  [TITLE]: 'title', [DESCRIPTION]: 'purpose', [STEPS]: 'purpose', [PRIORITY]: 'priority', [TAGS]: 'labels', [ASSIGNEE]: 'assignee', [STATE]: 'status', 'System.Reason': 'status',
  ...Object.fromEntries(DUE_FIELDS.map((id) => [id, 'dueDate' as const])),
}

/** The link from a work item to the one that it is a part of. */
const PARENT = 'System.LinkTypes.Hierarchy-Reverse'

type Change = { op: 'add' | 'replace' | 'remove'; path: string; value?: unknown }
const set = (field: string, value: unknown): Change => ({ op: 'add', path: `/fields/${field}`, value })
const asPatch = (method: 'POST' | 'PATCH', changes: readonly Change[]) => ({ method, headers: { 'content-type': 'application/json-patch+json' }, body: JSON.stringify(changes) })
/** `sent`: the fields of a new work item, so that those it did not have and was refused for are known. */
function refusedOf(res: SafeResponse, sent?: readonly string[]): Refused {
  // somebody else saved it at the same moment
  if (res.status === 409 || res.status === 412) throw new BusyProblem('too_many_requests', 'The work item is being changed.', null)
  let said: Json = {}
  try {
    said = answerOf(res)
  } catch {
    // no words then
  }
  const fields: Refused['fields'] = {}
  const wants: string[] = []
  for (const e of listOf(isObject(said.customProperties) ? said.customProperties.RuleValidationErrors : null)) {
    const id = lineOf(e.fieldReferenceName)
    if (sent && id && !sent.includes(id) && !id.startsWith('System.')) wants.push(id)
    const [field, words] = [typeof e.fieldReferenceName === 'string' && Object.hasOwn(FIELD_OF, e.fieldReferenceName) ? FIELD_OF[e.fieldReferenceName] : undefined, lineOf(e.errorMessage, WORDS_CHARS)]
    if (field && words) fields[field] = words
  }
  return { gone: res.status === 404, words: lineOf(said.message, WORDS_CHARS) ?? '', fields, ...(wants.length > 0 ? { wants } : {}) }
}

export function azureWriter(session: ConnectionSession): TicketWriter {
  const types = new Map<string, Promise<AzureTypes>>()
  const typesIn = (project: string) => {
    const known = types.get(project) ?? readTypes(session, project)
    types.set(project, known)
    return known
  }
  const at = (ticket: string) => `/_apis/wit/workitems/${encodeURIComponent(ticket)}?api-version=7.1`

  /** The work item as it is now, with its type; null: it is not there. */
  async function now(ticket: string): Promise<{ item: Json; fields: Json; type: TypeThere | undefined } | null> {
    const res = await session.request(at(ticket))
    if (res.status === 404) return null
    const item = read(res)
    const fields = isObject(item.fields) ? item.fields : {}
    return { item, fields, type: (await typesIn(lineOf(fields['System.TeamProject']) ?? '')).get(lineOf(fields[TYPE]) ?? '') }
  }
  async function change(ticket: string, changes: readonly Change[]): Promise<Refused | null> {
    const res = await session.request(at(ticket), asPatch('PATCH', changes))
    return res.status === 200 ? null : refusedOf(res)
  }
  const make = (project: string, type: TypeThere, changes: readonly Change[], checked: boolean) =>
    session.request(`/${encodeURIComponent(project)}/_apis/wit/workitems/${encodeURIComponent(`$${type.name}`)}?${checked ? 'validateOnly=true&' : ''}api-version=7.1`, asPatch('POST', changes))
  /** What each type of a project wants, the kinds of its fields, and its areas and iterations: each read once, when they are asked for. */
  const wanted = new Map<string, Promise<unknown>>()
  const once = <T>(what: string, ask: () => Promise<T>): Promise<T> => {
    const known = (wanted.get(what) as Promise<T> | undefined) ?? ask()
    wanted.set(what, known)
    return known
  }
  async function wants(project: string, typeId: string, also: readonly string[] = []): Promise<WantedField[]> {
    const type = [...(await typesIn(project)).values()].find((t) => t.id === typeId)
    if (!type) return []
    const inProject = `/${encodeURIComponent(project)}/_apis/wit`
    const get = async (path: string) => read(await session.request(`${inProject}/${path}api-version=7.1`, { maxBytes: ANSWER_BYTES }))
    const required = requiredOf(await once(`type ${project} ${typeId}`, () => get(`workitemtypes/${encodeURIComponent(type.name)}/fields?$expand=allowedValues&`)), also)
    const kinds: FieldKinds = required.length === 0 ? new Map() : await once(`fields ${project}`, async () => kindsOf(await get('fields?')))
    // both are paths of the project, which every type has
    const places = await once(`places ${project}`, async () => placesOf(await get(`classificationnodes?$depth=${LEVELS}&`)))
    return [...required.map((field) => wantedField(field, kinds)), ...places.filter((f) => has(type, f.id))]
  }
  /** Whether a type has a field; one that does not list its fields is taken to have it. */
  const has = (type: TypeThere | undefined, field: string) => type === undefined || type.fields.size === 0 || type.fields.has(field)

  return {
    async missing(project) {
      const type = [...(await typesIn(project)).values()].find((t) => !t.hidden)
      if (!type) return [AZURE_WRITER_PERMISSION]
      try {
        const res = await make(project, type, [set(TITLE, 'Nexgile: may this account write?')], true)
        // a rule of the project may want another field: that is asked only of who may write
        return res.status === 403 || res.status === 404 || NO_PERMISSION.has(codeOf(res) ?? '') ? [AZURE_WRITER_PERMISSION] : []
      } catch (err) {
        // its types were read with it a moment ago, so it is good, and may only read
        if (err instanceof ConnectionProblem && err.code === 'credential_refused') return [AZURE_WRITER_SCOPE]
        throw err
      }
    },

    async edit(ticket, wanted) {
      const found = await now(ticket)
      if (!found) return { gone: true, words: '', fields: {} }
      const { item, fields, type } = found
      const changes: Change[] = []
      if (wanted.title !== undefined) changes.push(set(TITLE, wanted.title))
      if (wanted.purpose !== undefined) {
        const field = bodyField(type, fields)
        changes.push(set(field, textThere(wanted.purpose, formatOf(item, field))))
      }
      if (wanted.priority !== undefined) changes.push(set(PRIORITY, Number(wanted.priority)))
      if (wanted.dueDate !== undefined) {
        const field = DUE_FIELDS.find((id) => fields[id] !== undefined) ?? DUE_FIELDS.find((id) => has(type, id))
        if (!field) return { gone: false, words: '', fields: { dueDate: 'This type of work item has no field for a due date.' } }
        if (wanted.dueDate !== null) changes.push(set(field, momentOfDay(wanted.dueDate)))
        else if (fields[field] !== undefined) changes.push({ op: 'remove', path: `/fields/${field}` })
      }
      // "add" would leave the tags that are there
      if (wanted.labels !== undefined) changes.push({ op: 'replace', path: `/fields/${TAGS}`, value: wanted.labels.join('; ') })
      if (wanted.assignee !== undefined) changes.push(set(ASSIGNEE, wanted.assignee === null ? '' : { id: wanted.assignee }))
      return changes.length === 0 ? null : change(ticket, changes)
    },

    async priorities(ticket) {
      const found = await now(ticket)
      if (!found?.type) return []
      const project = lineOf(found.fields['System.TeamProject']) ?? ''
      const { allowedValues } = read(await session.request(`/${encodeURIComponent(project)}/_apis/wit/workitemtypes/${encodeURIComponent(found.type.name)}/fields/${PRIORITY}?$expand=allowedValues&api-version=7.1`))
      return (Array.isArray(allowedValues) ? allowedValues : []).flatMap((v): NamedChoice[] => (/^\d{1,3}$/.test(String(v)) ? [{ id: String(v), name: String(v) }] : []))
    },

    async transitions(ticket) {
      const found = await now(ticket)
      if (!found?.type) return []
      const { type, fields } = found
      const state = lineOf(fields[STATE]) ?? ''
      return (type.moves.get(state) ?? []).flatMap((name) => {
        const to = type.states.find((s) => s.name === name)
        return to && name !== state ? [{ id: name, to: { id: to.id, name }, needs: [], resolutions: [], needsResolution: false }] : []
      })
    },

    async statuses(ticket) {
      return ((await now(ticket))?.type?.states ?? []).map(({ id, name }) => ({ id, name }))
    },

    move: (ticket, state) => change(ticket, [set(STATE, state)]),

    comment: (ticket, markdown) => change(ticket, [set('System.History', textThere(markdown, 'html'))]),

    wants,

    async create({ project, type: id, title, purpose, above = null, fields = {} }) {
      const type = [...(await typesIn(project)).values()].find((t) => t.id === id)
      if (!type) return { gone: false, words: 'The project has this type of work item no more.', fields: {} }
      const asked = Object.keys(fields).length === 0 ? [] : await putAll(await wants(project, id, Object.keys(fields)), fields)
      const beside: Change[] = above ? [{ op: 'add', path: '/relations/-', value: { rel: PARENT, url: `${session.config.address}/_apis/wit/workItems/${above.id}` } }] : []
      const send = async (text: string) => {
        const given = [set(TITLE, title), ...(text ? [set(bodyField(type, {}), text)] : []), ...asked.map(([field, value]) => set(field, value))]
        const res = await make(project, type, [...given, ...beside], false)
        return { res, refused: res.status === 200 ? null : refusedOf(res, given.map((c) => c.path.slice('/fields/'.length))) }
      }
      const text = textThere(purpose, 'html')
      let { res, refused } = await send(text)
      // the project wants a text in each work item, and this one says no more than its title
      if (refused?.fields.purpose && !text) ({ res, refused } = await send(textThere(title, 'html')))
      if (refused) return refused
      const made = numberIdOf(answerOf(res).id)
      if (!made) throw new TrackerError('not_understood')
      return { id: made, key: keyOf(made) }
    },
  }
}
