/**
 * What a new set of questions starts from (SCP-6), as its address says it: another set (**Copy for another role**), an
 * open point (**Ask people**), the topics nobody spoke of (**Ask people about these**, or one of them), or nothing.
 */
import { QUESTION_SET_LIMITS, type OpenPoint, type PlatformClient, type ProjectTopic } from '@nexgile/platform-client'
import { shortName } from '../../shell/display'
import { copyOf, emptyForm, newQuestion, type SetForm } from './model'

const L = QUESTION_SET_LIMITS
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type Start = { from: 'copy'; setId: string } | { from: 'point'; number: number } | { from: 'topics'; topic: string | null } | null

export function startOf(search: string): Start {
  const params = new URLSearchParams(search)
  const copy = params.get('copy')
  if (copy && UUID.test(copy)) return { from: 'copy', setId: copy.toLowerCase() }
  const point = params.get('point')
  if (point && /^[1-9][0-9]{0,8}$/.test(point)) return { from: 'point', number: Number(point) }
  const topic = params.get('topics')
  return topic === null ? null : { from: 'topics', topic: topic || null }
}

export function startSearch(start: Exclude<Start, null>): string {
  if (start.from === 'copy') return `?copy=${start.setId}`
  if (start.from === 'point') return `?point=${start.number}`
  return `?topics=${start.topic === null ? '' : encodeURIComponent(start.topic)}`
}

const line = (text: string) => text.replace(/\s+/g, ' ').trim()

/** A point as a question: what its sides say are the answers to choose from. */
export function ofPoint(point: Pick<OpenPoint, 'number' | 'title' | 'note' | 'sides'>): SetForm {
  const says = [...new Set(point.sides.flatMap((s) => (s.says ? [shortName(line(s.says), L.optionChars)] : [])))].slice(0, L.optionsMax)
  const choose = says.length >= L.optionsMin
  return emptyForm({ questions: [newQuestion({ kind: choose ? 'choice' : 'text', text: shortName(line(point.title), L.questionChars), options: choose ? says.join('\n') : '', openPoint: point.number })] })
}

/** The questions of the topics that are missing and wait nowhere else, or of one topic. */
export function ofTopics(topics: ReadonlyArray<Pick<ProjectTopic, 'id' | 'question' | 'state' | 'point'>>, only: string | null): SetForm {
  const asked = topics.filter((t) => (only === null ? t.state === 'missing' && t.point === null : t.id === only)).slice(0, L.questions)
  return emptyForm({ questions: asked.length === 0 ? [newQuestion()] : asked.map((t) => newQuestion({ kind: 'text', text: shortName(line(t.question), L.questionChars) })) })
}

/** The form a new set begins with. What it starts from may be gone by now: then the form is empty. */
export async function startForm(client: Pick<PlatformClient, 'call'>, params: { orgId: string; projectId: string }, start: Start): Promise<SetForm> {
  if (start?.from === 'copy') return copyOf(await client.call('specs.questionSets.get', { params: { ...params, setId: start.setId } }))
  if (start?.from === 'point') return ofPoint((await client.call('specs.openPoints.get', { params: { ...params, number: start.number } })).point)
  if (start?.from === 'topics') return ofTopics((await client.call('specs.topics.get', { params })).items, start.topic)
  return emptyForm()
}
