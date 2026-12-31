/**
 * The data on which an action rests: what a system answered, which system, and when. It is read from the record of the run, and of the runs that
 * belong together with it: a workflow started another one.
 */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { questionOf, readOf } from '@nexgile/agent-runtime/observations'
import { getRunFacts, namesOfIds, placesOfReceipts, type PersonInArea, type ReceiptPlace } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'
import { accessOf, looksAs, othersReadsOf } from '../runs/others-data.ts'
import { packageOf } from '../runs/packages.ts'
import { whyWithout } from '../runs/without-values.ts'

/** How many answers one approval shows, and how much text all of them together have. The run has everything. */
export const MOST_SEEN = 30
export const MOST_BYTES = 2 * 1024 * 1024
/** Among so many, the newest, it looks for different questions. */
const MOST_LOOKED = 200

export const Seen = z.object({
  receipt: z.string(),
  /** `read`: a system was asked. `action`: something that the run did before. `code`: a program that the agent has written has worked it out. `unknown`: the record does not have it. */
  source: z.object({ kind: z.enum(['read', 'action', 'code', 'unknown']), id: z.string() }),
  at: Time.nullable(),
  /** With whose own access it was read: this person can see it there, and others perhaps not. Null: with an account of the application. */
  forPerson: z.string().nullable(),
  /**
   * - `other_person`: it was read with the own access of `forPerson`, so nobody else sees it here, but for auditors
   * - `deleted`: the personal data of the case was deleted
   * - `left`: it left the record after the run, because the terms of its system do not allow to keep it
   * - `too_large`: more than a page can show
   * - `not_here`: the record does not have it, or a newer version of the Runtime wrote it in a form that this one does not know
   */
  values: z.enum(['shown', 'other_person', 'deleted', 'left', 'too_large', 'not_here']),
  /** What the system was asked. Of a program: `program`, its text. */
  question: z.unknown(),
  /** Of a program: `printed`, and `files`, the names of what it has written. */
  data: z.unknown(),
  /** The run asked the same again, and this is the receipt of the newest answer. Null: this is the newest one, or nobody may see what was asked. */
  newest: z.string().nullable(),
})
type Seen = z.input<typeof Seen>

/**
 * In the order in which it was read, and what the record does not have at the end. `leftOut`: how many answers are not in `seen`, because the page
 * would be too long. `onBench`: what the agent did on its workbench is only counted, because the page of the workbench shows it better.
 */
export async function dataBehind(runtime: Runtime, areaId: string, runId: string, receipts: readonly string[], person: PersonInArea): Promise<{ seen: Seen[]; leftOut: number; onBench: number }> {
  const { store, record } = runtime
  const wanted = [...new Set(receipts.map(readOf))]
  const all = await store.inArea(areaId, (tx) => placesOfReceipts(tx, runId, wanted), 'inbox.data')
  const places = all.filter(({ isOnBench }) => !isOnBench)
  const onBench = all.length - places.length
  const others = await othersReadsOf(runtime, areaId, runId, { person: person.id, isAuditor: person.active && person.roles.includes('auditor') })
  // One question for each run, however many events are wanted of it
  const eventsAt = async (some: readonly ReceiptPlace[], number: 'asked' | 'done', most = MOST_BYTES) => {
    const numbers = new Map<string, number[]>()
    for (const place of some) if (place[number] !== null) numbers.set(place.runId, [...(numbers.get(place.runId) ?? []), place[number]])
    const events = (await Promise.all([...numbers].map(([of, wantedOf]) => record.withNumbers({ areaId, runId: of, numbers: wantedOf, size: { ofOne: most, ofAll: most } })))).flat()
    const byPlace = new Map(events.map((event) => [`${event.runId} ${event.number}`, event]))
    return (place: ReceiptPlace) => byPlace.get(`${place.runId} ${place[number]}`)
  }
  const requestsOf = async (some: readonly ReceiptPlace[]) => {
    const asked = await eventsAt(some, 'asked')
    return (place: ReceiptPlace) => {
      const { event, leftOutBytes } = asked(place) ?? {}
      if (event?.type === 'code.asked') return { request: null, program: leftOutBytes === undefined ? event.program : null, question: null }
      return event?.type === 'action.asked' ? { request: event, program: null, question: leftOutBytes === undefined ? questionOf(event) : null } : null
    }
  }

  const facts = await store.inArea(areaId, (tx) => getRunFacts(tx, runId), 'inbox.data')
  const pack = facts && (await packageOf(runtime, areaId, facts.release.digest))
  const found = new Set(all.map(({ receipt }) => receipt))
  const missing = wanted.filter((receipt) => !found.has(receipt))

  const seen: Seen[] = []
  const newest = new Map<string, string>()
  let bytes = 0
  // when all of it is too much for a page, the older answers have to go
  const chosen = await theNewest(places, MOST_SEEN - missing.length, requestsOf)
  const isOthers = ({ receipt }: ReceiptPlace) => others.receipts.has(receipt)
  // of what the person may not see, only when it was: it takes no room from the rest
  const [doneOf, doneOfOthers, requestOf] = await Promise.all([eventsAt(chosen.filter((place) => !isOthers(place)), 'done'), eventsAt(chosen.filter(isOthers), 'done', 0), requestsOf(chosen)])
  for (const place of chosen.toReversed()) {
    const { receipt } = place
    const done = doneOf(place) ?? doneOfOthers(place)
    const { request, program, question: asked } = requestOf(place) ?? { request: null, program: null, question: null }
    if (done?.event.type === 'code.ended') {
      const { output, errors, files } = done.event
      // a program can print whatever it has read
      const isHidden = place.runId === runId ? others.isIn(done.event, place.done) : others.isThere
      const size = output.length + (program?.length ?? 0)
      const values = done.personalDataDeleted ? await whyWithout(runtime, areaId, place.runId, place.done) : isHidden ? 'other_person' : done.leftOutBytes !== undefined || bytes + size > MOST_BYTES ? 'too_large' : 'shown'
      if (values === 'shown') bytes += size
      seen.push({
        receipt, source: { kind: 'code', id: 'calculate' }, at: new Date(done.at), forPerson: null, values, newest: null,
        question: values === 'shown' && program !== null ? { program } : null, data: values === 'shown' ? { printed: output, ...(errors !== '' && { errors }), files: files.map(({ name }) => name) } : null,
      })
      continue
    }
    if (done?.event.type !== 'action.done') {
      seen.push(notHere(receipt))
      continue
    }
    const forPerson = request && (request.tool.kind === 'action' ? looksAs : accessOf)(pack, request.tool.id) !== 'itself' ? request.forPerson : null
    const size = JSON.stringify(done.event.output).length
    const values = done.personalDataDeleted ? await whyWithout(runtime, areaId, place.runId, place.done) : isOthers(place) ? 'other_person' : done.leftOutBytes !== undefined || bytes + size > MOST_BYTES ? 'too_large' : 'shown'
    if (values === 'shown') bytes += size
    // what was asked can hold a value that the person here may not read. In another run nobody can say on what it rests
    const isOpen = request !== null && !(place.runId === runId ? others.isIn(request, place.asked!) : others.isThere)
    // whoever may not read what was asked does not learn either that it was asked twice
    const question = isOpen && (values === 'shown' || values === 'too_large') ? asked : null
    seen.push({
      receipt, source: request ? request.tool : { kind: 'unknown', id: '' }, at: new Date(done.at), forPerson, values,
      question: values === 'shown' && isOpen && asked !== null ? request.input : null, data: values === 'shown' ? (done.event.output satisfies Json) : null, newest: (question !== null && newest.get(question)) || null,
    })
    if (question !== null && !newest.has(question)) newest.set(question, receipt)
  }
  seen.reverse()
  seen.push(...missing.slice(0, MOST_SEEN - seen.length).map(notHere))

  const people = [...new Set(seen.flatMap((one) => (one.forPerson ? [one.forPerson] : [])))]
  const names = people.length === 0 ? {} : (await store.inArea(areaId, (tx) => namesOfIds(tx, { people }), 'inbox.data')).people
  return { seen: seen.map((one) => ({ ...one, forPerson: one.forPerson && (names[one.forPerson] ?? one.forPerson) })), leftOut: wanted.length - onBench - seen.length, onBench }
}

const notHere = (receipt: string): Seen => ({ receipt, source: { kind: 'unknown', id: '' }, at: null, forPerson: null, values: 'not_here', question: null, data: null, newest: null })

/** The answers for one page, the oldest first: the newest one to each question, and then the ones before, as long as there is `room`. */
async function theNewest(places: readonly ReceiptPlace[], room: number, requestsOf: (some: readonly ReceiptPlace[]) => Promise<(place: ReceiptPlace) => { question: string | null } | null>): Promise<ReceiptPlace[]> {
  if (places.length <= room) return [...places]
  const lastFirst = places.toReversed()
  const lookedAt = lastFirst.slice(0, MOST_LOOKED)
  const requestOf = await requestsOf(lookedAt)
  const questions = new Set<string>()
  const newest = new Set<ReceiptPlace>()
  for (const place of lookedAt) {
    if (newest.size === MOST_SEEN) break
    const question = requestOf(place)?.question ?? place.receipt
    if (!questions.has(question)) newest.add(place)
    questions.add(question)
  }
  const chosen = new Set([...newest, ...lastFirst.filter((place) => !newest.has(place)).slice(0, Math.max(0, room - newest.size))])
  return places.filter((place) => chosen.has(place))
}
