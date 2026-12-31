import { MeetingCriterion, MeetingPoint, MeetingPoints, MeetingQuestion, type MeetingPlace, type MeetingReading } from '@nexgile/platform-client'

const id = (n: number) => `01a2bd0f-0000-7000-8000-${String(n).padStart(12, '0')}`
export const ORG = id(1)
export const PROJECT = id(2)
export const FILE = id(3)
export const ADDRESS = { orgSlug: 'acme-dev', projectKey: 'SHOP' }
export const ME = { id: id(4), name: 'Eddie Editor' }
export const OLIVIA = { id: id(5), name: 'Olivia Owner' }

export const page = (title: string, folder: string[], over: Partial<Extract<MeetingPlace, { type: 'page' }>> = {}): MeetingPlace => ({
  type: 'page',
  documentId: id(100 + title.length),
  kind: 'requirements',
  specSlug: title.toLowerCase().replaceAll(' ', '-'),
  name: null,
  title,
  folder,
  at: null,
  ...over,
})

let next = 1000
export function point(over: Partial<MeetingPoint> = {}): MeetingPoint {
  return MeetingPoint.parse({
    id: id(next++),
    kind: 'add',
    state: 'open',
    ticked: true,
    place: page('Basket merge', ['Basket']),
    was: null,
    text: 'IF an item is no longer sold THEN THE SYSTEM SHALL grey it out',
    short: 'items no longer sold are greyed out',
    notBefore: null,
    phase: null,
    who: null,
    quote: 'Yes, grey it out.',
    second: 124,
    speaker: 'Olivia',
    droppedSecond: null,
    maySuggest: true,
    result: null,
    problem: null,
    doneBy: null,
    asked: null,
    why: null,
    isOutside: false,
    criteria: [],
    questions: [],
    cases: null,
    ...over,
  })
}

/** SOU-4: a criterion that a decision needs besides. */
export const criterion = (over: Partial<MeetingCriterion> = {}): MeetingCriterion =>
  MeetingCriterion.parse({ id: id(next++), kind: 'add', state: 'open', ticked: true, place: null, isOutside: false, was: null, text: 'IF the same person approves twice THEN THE SYSTEM SHALL refuse', case: 'who', quote: 'Nobody counts twice.', second: 130, speaker: 'Olivia', questionId: null, maySuggest: true, result: null, problem: null, doneBy: null, asked: null, ...over })
export const question = (over: Partial<MeetingQuestion> = {}): MeetingQuestion =>
  MeetingQuestion.parse({ id: id(next++), case: 'absence', text: 'Who approves when the deputy is away too?', answers: [{ answer: 'The head of finance', text: 'IF … SHALL ask the head of finance' }, { answer: 'Nobody', text: 'IF … SHALL wait' }], state: 'open', answer: null, answeredBy: null, answeredAt: null, setId: null, ...over })
/** A decision whose cases an agent went through. */
export const deep = (over: Partial<MeetingPoint> = {}): MeetingPoint => point({ cases: { state: 'done', problem: null }, ...over })

export const reading = (over: Partial<MeetingReading> = {}): MeetingReading => ({
  id: id(6),
  state: 'done',
  parts: 1,
  partsRead: 1,
  untilSecond: 310,
  ofSecond: 310,
  isCut: false,
  leftOut: 0,
  isOld: false,
  jobId: null,
  startedAt: '2026-12-12T10:00:00.000Z',
  startedBy: ME,
  problem: null,
  ...over,
})

export const meeting = (points: MeetingPoint[], over: Partial<MeetingPoints> = {}): MeetingPoints => MeetingPoints.parse({ fileId: FILE, reading: reading(), points, notReadable: null, mayTake: true, isRestricted: false, price: null, pages: [], mayAsk: false, ...over })
