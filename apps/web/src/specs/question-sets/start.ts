/**
 * What a new set of questions starts from (SCP-6), as its address says it: another set (**Copy for another role**), an
 * open point (**Ask people**), the topics nobody spoke of (**Ask people about these**, or one of them), or nothing.
 */
import { ANSWERS_DIFFER, QUESTION_SET_LIMITS, type OpenPoint, type PlatformClient, type ProjectTopic } from '@nexgile/platform-client'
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

/** The question of a point that differing answers made, and the answers alone: each side says the question and one answer. Null for any other point. */
function answeredBefore(title: string, says: readonly string[]): { question: string; answers: string[] } | null {
  if (!title.startsWith(ANSWERS_DIFFER) || says.length === 0) return null
  const named = title.slice(ANSWERS_DIFFER.length).trim()
  // a long question is cut in the title, never in what a side says
  const begins = named.endsWith('…') ? named.slice(0, -1) : named
  const end = named.endsWith('…') ? says[0]!.indexOf('? ', begins.length - 1) + 1 : begins.length
  const question = says[0]!.slice(0, end)
  if (end === 0 || !question.startsWith(begins) || !says.every((s) => s.startsWith(`${question} `))) return null
  return { question, answers: says.map((s) => s.slice(question.length + 1)) }
}

/** A point as a question: what its sides say are the answers to choose from. */
export function ofPoint(point: Pick<OpenPoint, 'number' | 'title' | 'note' | 'sides'>): SetForm {
  const said = point.sides.flatMap((s) => (s.says ? [line(s.says)] : []))
  const before = answeredBefore(line(point.title), said)
  const says = [...new Set((before?.answers ?? said).map((s) => shortName(s, L.optionChars)))].slice(0, L.optionsMax)
  const choose = says.length >= L.optionsMin
  return emptyForm({ questions: [newQuestion({ kind: choose ? 'choice' : 'text', text: shortName(before?.question ?? line(point.title), L.questionChars), options: choose ? says.join('\n') : '', openPoint: point.number })] })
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
