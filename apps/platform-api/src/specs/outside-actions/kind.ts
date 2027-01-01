/**
 * NXT-1: the agent job `outside_actions`: an agent reads a meeting, the report of a run, a decision or a question, looks at the tickets, pages
 * and messages that may be about it, and writes the list of what has to be done there (docs/specs/outside-actions.md).
 *
 * - It changes nothing over there, and has no tool that could. What it finds are rows that wait for a person.
 * - An entry counts only when the words it rests on are in the material or in the place that it names, and it has no number, date or
 *   address that nobody wrote (`parseOutsideActions`). One with what looks like a key, or with personal data that the organisation does not
 *   take, is left out.
 * - What only another system says is marked: nobody here said it.
 */
import type { OrgTx } from '@nexgile/db'
import { OUTSIDE_ACTION_KINDS, OUTSIDE_ACTION_LIMITS, trackerName } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { buildOutsideActionsPrompt, OUTSIDE_ACTIONS, parseOutsideActions, type OutsideActionsInput, type OutsideAnswer, type OutsideFound } from '@nexgile/spec-model/outside-actions'
import { visibleText } from '@nexgile/spec-model/outside-text'
import { ApiError } from '../../http/errors.ts'
import { mayOnKnowledgeFile } from '../../knowledge/authz.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { typesOf } from '../../trackers/send/make.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { languageToWrite } from '../agent-language.ts'
import { authorizeSpecs } from '../authz.ts'
import { projectWritingStandard } from '../templates.ts'
import { NOTHING, type TargetThere } from './content.ts'
import type { OutsideActionsEnv } from './env.ts'
import { told } from './events.ts'
import { materialOf, type Material } from './material.ts'
import { placesFor, statusNamed, type Places } from './places.ts'
import { actionsOf, findList, insertActions, kindRows, listOfJob, lockList, nowOf, updateList, type ListRow, type NewAction, type SourceThere } from './store.ts'

export const OUTSIDE_ACTIONS_KIND = 'outside_actions'

interface Asked {
  listId: string
  input: OutsideActionsInput
  material: Material
  places: Places
}

const isClean = (text: string) => redactSecretsInText(text) === text
const listIdOf = (job: Pick<AgentJobRow, 'result'>) => (typeof job.result?.listId === 'string' ? job.result.listId : null)

export function outsideActionsKind(envOf: () => OutsideActionsEnv): AgentJobKind {
  return {
    kind: OUTSIDE_ACTIONS_KIND,
    automatable: false,
    // everybody who may open what it is made from reads the list
    openFilesOnly: true,
    async aboutFile(tx, job) {
      const list = await listOfJob(tx, (job as AgentJobRow).id)
      return list?.fileId ?? null
    },

    async authorize(tx, actor, input, jobs) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      const list = input.outsideListId ? await findList(tx, input.projectId, input.outsideListId) : null
      if (!list) throw invalid('body.kind', 'is not a kind of agent job')
      await (jobs.checkSpecs ?? authorizeSpecs)(tx, actor, 'workItem.write', { projectId: input.projectId })
      if (list.fileId && !(await mayOnKnowledgeFile(tx, actor.userId, list.fileId, 'knowledge.read'))) throw new ApiError('not_found')
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: OUTSIDE_ACTIONS_KIND, listId: list.id, counts: {} } }
    },

    async buildRequest(tx, job) {
      const { requestedBy, projectId } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      const env = envOf()
      if (!env.isOn({ orgId: tx.orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const id = listIdOf(job)
      const list = id ? await findList(tx, projectId, id) : null
      if (!list || list.jobId !== job.id) throw new AgentJobTargetGone('list_gone')
      if (list.fileId && !(await mayOnKnowledgeFile(tx, requestedBy, list.fileId, 'knowledge.read'))) throw new AgentJobTargetGone('file_gone')
      const material = await materialOf(tx, list)
      if (!material) throw new AgentJobTargetGone('material_gone')
      const allowed = new Set((await kindRows(tx)).map((k) => k.kind))
      const kinds = OUTSIDE_ACTION_KINDS.filter((k) => allowed.has(k))
      if (kinds.length === 0) throw new AgentJobTargetGone('nothing_allowed')
      const words = [list.ask ?? '', material.name, ...material.passages.map((p) => p.text)].join('\n')
      const places = await placesFor(tx, projectId, requestedBy, kinds, words)
      const { language } = await projectWritingStandard(tx, projectId)
      const input: OutsideActionsInput = {
        from: list.from,
        name: material.name,
        ask: list.from === 'question' ? null : list.ask,
        passages: material.passages,
        isWhole: material.isWhole,
        kinds,
        projects: places.projects.map((p) => p.shown),
        tickets: places.tickets.map((t) => t.shown),
        pages: places.pages.map((p) => p.shown),
        messages: places.messages.map((m) => m.shown),
        known: (await actionsOf(tx, list.id)).map((a) => a.short),
        language: languageToWrite(words.slice(0, 20_000), language),
        // it has all that it may write about in its prompt
        tools: null,
      }
      return { prompt: buildOutsideActionsPrompt(input), context: { listId: list.id, input, material, places } satisfies Asked, noFiles: true, thinking: 'off' }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const asked = raw as Asked
      const { orgId, requestedBy } = job
      if (!requestedBy) return { error: 'target_gone', detail: 'requester_deleted' }
      if (!env.isOn({ orgId, userId: requestedBy })) return { error: 'feature_disabled', status: 'canceled' }
      const answer = parseOutsideActions(result.reply, asked.input)
      if (!answer) return { error: 'no_verdict', detail: 'no_actions_block' }
      const kept = await env.connections.db.withOrg(orgId, (tx) => keep(tx, env, job, asked, answer), { userId: requestedBy, name: 'specs.outside_actions.keep' })
      if (!kept) return { error: 'target_gone', detail: 'list_gone' }
      await saveReport(jobs, job, (r) => ({ ...r, counts: { entries: kept.entries, left_out: kept.leftOut } }))
      return { suggestionCount: 0, skippedCount: 0 }
    },

    async onEndedWithout(tx, job) {
      const list = await listOfJob(tx, job.id)
      if (!list || list.state !== 'looking') return
      const env = envOf()
      await updateList(tx, list.id, { state: 'failed', problem: (job.errorDetail ?? job.errorCode ?? job.status).slice(0, 200), jobId: null }, nowOf(env.now()))
      await told(tx, env.events, null, list, 'found', { count: 0, reason: 'failed' })
    },
  }
}

/** Where the words stand that it rests on. */
function sourceOf(e: OutsideFound, { material, places }: Asked): SourceThere {
  if (e.passage !== null) return material.source(e.passage, e.quote)
  const { what, index } = e.from!
  const { target } = (what === 'ticket' ? places.tickets : what === 'page' ? places.pages : places.messages)[index]!
  return { from: what === 'message' ? 'feedback' : what, name: [target.key, target.name].filter(Boolean).join(' ').slice(0, 300), url: target.url, ...(target.fileId ? { fileId: target.fileId } : {}) }
}

/** The entries as rows; null for one that there is no place for any more. A change of the words and one of the status are two calls there, so they are two entries. */
function rowsOf(e: OutsideFound, asked: Asked): NewAction[] {
  const { places } = asked
  const common = { short: e.short, why: e.why, quote: e.quote.slice(0, 1_000), source: sourceOf(e, asked), ifNothing: e.otherwise, askedThere: e.passage === null }
  switch (e.do) {
    case 'ticket_create': {
      const { tracker } = places.projects[e.where]!
      const type = typesOf(tracker).find((t) => t.name === e.type)
      if (!type) return []
      const target: TargetThere = { what: 'project', key: tracker.key, name: tracker.name, place: null, type: type.name, url: null, trackerId: tracker.id, project: tracker.externalId, typeId: type.id }
      return [{ ...common, kind: 'ticket_create', connectionId: tracker.connectionId, system: trackerName(tracker.kind), target, content: { ...NOTHING, title: e.title, text: e.text }, base: {} }]
    }
    case 'ticket_change':
    case 'ticket_comment': {
      const { tracker, target, plain, status, shown } = places.tickets[e.where]!
      const row = { ...common, kind: e.do, connectionId: tracker.connectionId, system: trackerName(tracker.kind), target }
      if (e.do === 'ticket_comment') return [{ ...row, content: { ...NOTHING, text: e.text }, base: {} }]
      const to = e.status === null ? null : statusNamed(tracker, e.status)
      const words = e.title !== null || (e.text !== null && plain !== null)
      return [
        ...(words ? [{ ...row, content: { ...NOTHING, title: e.title, text: plain === null ? null : e.text }, base: { ...(e.title === null ? {} : { title: shown.title }), ...(e.text === null || plain === null ? {} : { text: plain }) } }] : []),
        ...(to && to.id !== status.id ? [{ ...row, short: words ? `${shown.key}: ${to.name}`.slice(0, 200) : e.short, content: { ...NOTHING, status: { id: to.id, name: to.name } }, base: { status } }] : []),
      ]
    }
    case 'page_change': {
      const { connectionId, target } = places.pages[e.where]!
      return [{ ...common, kind: 'page_change', connectionId, system: 'Confluence', target, content: { ...NOTHING, text: e.text, was: e.was, after: e.after }, base: {} }]
    }
    case 'feedback_answer':
      return [{ ...common, kind: 'feedback_answer', connectionId: null, system: 'Feedback', target: places.messages[e.where]!.target, content: { ...NOTHING, text: e.text }, base: {} }]
  }
}

/** An entry as the platform keeps it; null for one with a key in it, or with personal data that the organisation does not take. */
async function keptRow(tx: OrgTx, row: NewAction): Promise<NewAction | null> {
  const { content: c } = row
  if (![c.title ?? '', c.text ?? '', row.short, row.why, row.quote ?? '', row.ifNothing ?? ''].every(isClean)) return null
  try {
    // a text with a mask in it is none to send
    for (const text of [c.title, c.text]) if (text !== null && visibleText(await enforceText(tx, text, OUTSIDE_ACTION_LIMITS.textChars)) !== text) return null
    return row
  } catch (err) {
    if (err instanceof ApiError && err.code === 'personal_data_refused') return null
    throw err
  }
}

const wordsOf = (a: Pick<NewAction, 'kind' | 'target' | 'content'>) => JSON.stringify([a.kind, a.target.ticket ?? a.target.page ?? a.target.itemId ?? a.target.project, a.content.title, a.content.was, a.content.after, a.kind === 'ticket_create' ? null : a.content.text, a.content.status?.id]).toLowerCase()

async function keep(tx: OrgTx, env: OutsideActionsEnv, job: AgentJobRow, asked: Asked, answer: OutsideAnswer): Promise<{ entries: number; leftOut: number } | null> {
  if (!(await lockList(tx, asked.listId))) return null
  const list = await findList(tx, job.projectId, asked.listId)
  if (!list || list.jobId !== job.id) return null
  const there = await actionsOf(tx, list.id)
  const seen = new Set(there.map(wordsOf))
  const rows: NewAction[] = []
  let leftOut = answer.refused
  for (const row of answer.entries.flatMap((e) => rowsOf(e, asked))) {
    if (seen.has(wordsOf(row))) continue
    const kept = there.length + rows.length < OUTSIDE_ACTION_LIMITS.entries ? await keptRow(tx, row) : null
    if (!kept) {
      leftOut++
      continue
    }
    seen.add(wordsOf(row))
    rows.push(kept)
  }
  const now = nowOf(env.now())
  await insertActions(tx, list, Math.max(0, ...there.map((a) => a.position)) + 1, rows, now)
  const known = new Set(list.rest.map((r) => r.words))
  const rest: ListRow['rest'] = [...list.rest, ...answer.rest.filter((r) => !known.has(r.words) && isClean(`${r.words} ${r.why}`))].slice(0, 5 * OUTSIDE_ACTIONS.rest)
  await updateList(tx, list.id, { state: 'ready', problem: asked.input.isWhole ? null : 'part_read', jobId: null, rest }, now)
  await told(tx, env.events, null, list, 'found', { count: rows.length })
  return { entries: rows.length, leftOut }
}
