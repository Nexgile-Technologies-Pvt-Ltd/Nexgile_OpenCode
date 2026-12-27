/**
 * The calls that change a work item of GitLab, through its GraphQL interface.
 *
 * - **A status** is one of the item's type where GitLab has them, else the item is closed or opened.
 * - **Labels** are the project's, or its groups'. One that nobody has yet is made in the project.
 * - **An epic** is made in the group that the project is in.
 * - **What GitLab refuses** comes as sentences and never by field, so what can go wrong with one field alone is sent alone.
 * - **Whether the token may write** is in its scopes, and what the account may do, with the project.
 *
 * Sources (read on 27 December 2026): https://docs.gitlab.com/api/graphql/reference/, https://docs.gitlab.com/api/personal_access_tokens/.
 */
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { TrackerError } from '../errors.ts'
import { askGraphql, objectOf } from '../graphql.ts'
import { isObject, lineOf, listOf, type Json } from '../jira/fields.ts'
import type { NamedChoice, Refused, TicketWriter } from '../writer.ts'
import { gitlabReader, readShape } from './client.ts'
import { idThere, keyOf, numberOf, statusesOf, textThere, workItemId } from './fields.ts'

/** The scope of the token, and what the account is in the project at least, by GitLab's own names. */
export const GITLAB_WRITER_SCOPE = 'api'
export const GITLAB_WRITER_ROLE = 'Reporter'

const WORDS_CHARS = 255
const UPDATE = 'mutation Change($input: WorkItemUpdateInput!) { answer: workItemUpdate(input: $input) { errors workItem { id } } }'
const CREATE = 'mutation Make($input: WorkItemCreateInput!) { answer: workItemCreate(input: $input) { errors workItem { id iid project { fullPath } namespace { fullPath } } } }'
const NOTE = 'mutation Say($input: CreateNoteInput!) { answer: createNote(input: $input) { errors note { id } } }'
const MAKE_LABEL = 'mutation Label($input: LabelCreateInput!) { answer: labelCreate(input: $input) { errors label { id } } }'
const LABELS = (where: 'project' | 'group') => `query Labels($at: ID!, $title: String!) { ${where}(fullPath: $at) { labels(title: $title, includeAncestorGroups: true, first: 1) { nodes { id title } } } }`
const NOW = `query Now($id: WorkItemID!) { workItem(id: $id) {
  id state project { fullPath } namespace { fullPath } workItemType { id }
  widgets(onlyTypes: [LABELS]) { type ... on WorkItemWidgetLabels { labels(first: 100) { nodes { id title } } } }
} }`
const STATUS_NOW = 'query Status($id: WorkItemID!) { workItem(id: $id) { widgets(onlyTypes: [STATUS]) { type ... on WorkItemWidgetStatus { status { id } } } } }'

const GONE: Refused = { gone: true, words: '', fields: {} }
const refused = (words: string): Refused => ({ gone: false, words, fields: {} })
const isRefused = (answer: object): answer is Refused => 'gone' in answer

export function gitlabWriter(session: ConnectionSession, project: { externalId: string; key: string }): TicketWriter {
  let known: ReturnType<typeof readShape> | null = null
  const there = () => (known ??= readShape(session, project.key))
  const labels = new Map<string, string>()

  /** The answer of a change, or why GitLab did not do it. */
  async function change(mutation: string, input: Json): Promise<{ did: Json } | Refused> {
    const { data, errors } = await askGraphql(session, mutation, { input })
    const answer = isObject(data.answer) ? data.answer : null
    const said = [...(Array.isArray(answer?.errors) ? answer.errors : []), ...errors.map((e) => e.message)].flatMap((e: unknown) => lineOf(e, WORDS_CHARS) ?? [])
    return answer && said.length === 0 ? { did: answer } : refused(lineOf(said.join(' '), WORDS_CHARS) ?? '')
  }
  const update = async (ticket: string, input: Json): Promise<Refused | null> => {
    const answer = await change(UPDATE, { id: workItemId(ticket), ...input })
    return isRefused(answer) ? answer : null
  }

  async function now(ticket: string): Promise<Json | null> {
    const { workItem } = (await askGraphql(session, NOW, { id: workItemId(ticket) })).data
    return isObject(workItem) ? workItem : null
  }
  const typeOf = async (item: Json) => {
    const { shape } = await there()
    const id = isObject(item.workItemType) ? item.workItemType.id : null
    return shape.types.find((t) => idThere(t.id) === id)
  }
  /** Which status it has now, by its id here; null for one that is only open or closed. */
  async function statusNow(ticket: string): Promise<string | null> {
    const { workItem } = (await askGraphql(session, STATUS_NOW, { id: workItemId(ticket) })).data
    const status = isObject(workItem) ? listOf(workItem.widgets).find((w) => w.type === 'STATUS')?.status : null
    return isObject(status) && typeof status.id === 'string' ? status.id : null
  }

  /** A label that the item can have; made when nobody has it. */
  async function labelIn(where: 'project' | 'group', at: string, title: string): Promise<{ id: string } | Refused> {
    const named = `${where}:${at}:${title}`
    const have = labels.get(named)
    if (have) return { id: have }
    const place = (await askGraphql(session, LABELS(where), { at, title })).data[where]
    let [label] = isObject(place) && isObject(place.labels) ? listOf(place.labels.nodes) : []
    if (!label) {
      const made = await change(MAKE_LABEL, { [`${where}Path`]: at, title })
      if (isRefused(made)) return made
      label = isObject(made.did.label) ? made.did.label : {}
    }
    if (typeof label.id !== 'string') throw new TrackerError('not_understood')
    labels.set(named, label.id)
    return { id: label.id }
  }
  async function labelChange(item: Json, wanted: readonly string[]): Promise<Json | Refused> {
    const has = listOf(item.widgets).flatMap((w) => (isObject(w.labels) ? listOf(w.labels.nodes) : [])).flatMap((l) => (typeof l.id === 'string' && lineOf(l.title) ? [{ id: l.id, title: lineOf(l.title)!.toLowerCase() }] : []))
    const names = new Set(wanted.map((l) => l.toLowerCase()))
    const [where, place] = isObject(item.project) ? (['project', item.project] as const) : (['group', item.namespace] as const)
    const at = isObject(place) ? lineOf(place.fullPath, 1_000) : null
    if (at === null) throw new TrackerError('not_understood')
    const add: string[] = []
    for (const title of wanted) {
      if (has.some((l) => l.title === title.toLowerCase())) continue
      const label = await labelIn(where, at, title)
      if (isRefused(label)) return label
      add.push(label.id)
    }
    return { labelsWidget: { addLabelIds: add, removeLabelIds: has.filter((l) => !names.has(l.title)).map((l) => l.id) } }
  }

  return {
    async missing() {
      const res = await session.request('/api/v4/personal_access_tokens/self')
      const scopes = res.status === 200 ? objectOf(res)?.scopes : null
      const { may } = await there()
      return [...(Array.isArray(scopes) && !scopes.includes(GITLAB_WRITER_SCOPE) ? [GITLAB_WRITER_SCOPE] : []), ...(may.create && may.edit && may.labels ? [] : [GITLAB_WRITER_ROLE])]
    },

    async edit(ticket, wanted) {
      const item = await now(ticket)
      if (!item) return GONE
      const { priority: own } = (await there()).shape
      const fields: Refused['fields'] = {}
      const parts: Array<[keyof typeof wanted, () => Promise<Json | Refused>]> = [
        ['title', () => Promise.resolve({ title: wanted.title })],
        ['purpose', () => Promise.resolve({ descriptionWidget: { description: textThere(wanted.purpose ?? '') } })],
        ['priority', () => Promise.resolve(own ? { customFieldsWidget: [{ customFieldId: idThere(own.id), selectedOptionIds: [idThere(wanted.priority!)] }] } : refused('The group has no field for a priority.'))],
        // the day of an epic is worked out from what is in it, unless it is told that it is fixed
        ['dueDate', () => Promise.resolve({ startAndDueDateWidget: { dueDate: wanted.dueDate, ...(isObject(item.project) ? {} : { isFixed: wanted.dueDate !== null }) } })],
        ['labels', () => labelChange(item, wanted.labels ?? [])],
        ['assignee', () => Promise.resolve({ assigneesWidget: { assigneeIds: wanted.assignee ? [`gid://gitlab/User/${wanted.assignee}`] : [] } })],
      ]
      for (const [field, input] of parts) {
        if (wanted[field] === undefined) continue
        const sent = await input()
        const why = isRefused(sent) ? sent : await update(ticket, sent)
        if (why) fields[field] = why.words || 'GitLab refused it.'
      }
      return Object.keys(fields).length > 0 ? { gone: false, words: '', fields } : null
    },

    async priorities(): Promise<NamedChoice[]> {
      return (await there()).shape.priority?.options.map(({ id, name }) => ({ id, name })) ?? []
    },

    async transitions(ticket) {
      const item = await now(ticket)
      if (!item) return []
      const type = await typeOf(item)
      const is = type && type.statuses.length > 0 ? await statusNow(ticket) : item.state === 'CLOSED' ? 'closed' : 'open'
      return statusesOf(type).filter((s) => s.id !== is && idThere(s.id) !== is).map(({ id, name }) => ({ id, to: { id, name }, needs: [], resolutions: [], needsResolution: false }))
    },

    async statuses(ticket) {
      const item = await now(ticket)
      return item ? statusesOf(await typeOf(item)).map(({ id, name }) => ({ id, name })) : []
    },

    move: (ticket, status) => update(ticket, status === 'open' || status === 'closed' ? { stateEvent: status === 'open' ? 'REOPEN' : 'CLOSE' } : { statusWidget: { status: idThere(status) } }),

    async comment(ticket, markdown) {
      const answer = await change(NOTE, { noteableId: workItemId(ticket), body: textThere(markdown) })
      return isRefused(answer) ? answer : null
    },

    // an issue needs its title only
    wants: () => Promise.resolve([]),

    async create({ type: id, title, purpose, above = null }) {
      const { shape, group } = await there()
      const type = shape.types.find((t) => t.id === id)
      if (!type) return refused('The project has this type of work item no more.')
      if (above) {
        const parent = (await gitlabReader(session).items(project.key, [above.id])).length > 0 || (group !== null && (await gitlabReader(session).epics(group, [above.id])).length > 0)
        if (!parent) return refused(`${above.key} is not there any more.`)
      }
      const text = textThere(purpose)
      const answer = await change(CREATE, {
        namespacePath: type.level === 'epic' ? group : project.key,
        workItemTypeId: idThere(type.id),
        title,
        ...(text ? { descriptionWidget: { description: text } } : {}),
        ...(above ? { hierarchyWidget: { parentId: workItemId(above.id) } } : {}),
      })
      if (isRefused(answer)) return answer
      const [number, key] = [isObject(answer.did.workItem) ? numberOf(answer.did.workItem.id) : null, keyOf(answer.did.workItem)]
      if (!number || !key) throw new TrackerError('not_understood')
      return { id: number, key }
    },
  }
}
