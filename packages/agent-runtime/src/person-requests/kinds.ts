/** What a person can ask, what has to be proven and looked for first, and how a request stands (GRD-2, docs/agents/requests-of-people.md). Pure. */
import type { RequestAnswer, RequestKind, RequestLaw, RequestWhy } from '@nexgile/agent-spec/content-rules'
import type { CameBy, FindPlace, FindState, FindWhy, ProvenHow, RequestState } from '../store/index.ts'
import type { Day, DueOfLaw } from './times.ts'

/** For these the program looks where something of the person is. For the others somebody has to change how the company works with it. */
const LOOKED_FOR: ReadonlySet<RequestKind> = new Set(['know', 'copy', 'correct', 'delete', 'explain'])
export const isLookedFor = (what: RequestKind): boolean => LOOKED_FOR.has(what)
/** Whoever says no to something does not have to prove who they are: California forbids to ask for it (7060(b)), and nothing is given out. */
export const needsProof = (what: RequestKind): boolean => isLookedFor(what)

/** What a person can say of something that was found, by what was asked. */
export const DECISIONS: Readonly<Record<RequestKind, readonly Exclude<FindState, 'gone'>[]>> = {
  delete: ['delete', 'stays', 'not_them', 'found'], correct: ['right', 'stays', 'not_them', 'found'],
  know: ['not_them', 'found'], copy: ['not_them', 'found'], explain: ['not_them', 'found'], limit: [], no_sale: [], no_automation: [],
}
/** Each find needs a word of a person before the answer can be "done". */
export const needsDecisions = (what: RequestKind): boolean => what === 'delete' || what === 'correct'

/** Who asks. It lies encrypted, and goes when the request is over. */
export interface PersonWho {
  name: string
  /** Where the answer goes. */
  contact: string | null
  /** What is looked for: a name, an address, the number of a customer, each as it may be written. */
  texts: string[]
}

export const BY_HAND = ['open', 'done', 'nothing', 'kept'] as const
/** `done`: it was deleted, changed or read there. `nothing`: there was nothing of them. `kept`: it stays there. */
export type ByHand = (typeof BY_HAND)[number]
/** `studio`: what was copied into Studio, such as tests. `copies`: backups, and files that somebody has saved. A connection: the system behind it. */
export interface HandPlace { place: 'studio' | 'copies' | `connection:${string}`; state: ByHand; by: string | null; at: string | null }

/** `waits`: nobody has looked yet. `failed`: it did not answer, and the program tries again. */
export interface LookedPlace {
  state: 'waits' | 'looks' | 'looked' | 'failed'
  /** When it was looked through to the end, or did not answer. */
  at: string | null
  /** When this look at it began. */
  since?: string
  /** Of cases, how many runs were read, and how many there are. */
  seen?: number
  of?: number
  /** The run up to which every case was read. */
  behind?: { caseId: string; runId: string } | null
  /** What could not be opened, because its key or its bytes are lost. */
  notRead?: number
}
export interface Places {
  looked: { [place in FindPlace]: LookedPlace }
  byHand: HandPlace[]
  /** How many events of the record of the area hold something of them. Nobody can change or delete these. Null: nobody has looked. */
  events: number | null
  /** The accounts of people here with this name or address. They are ended where people sign in. */
  accounts: number | null
}
export const waiting = (): Places['looked'] => {
  const waits = (): LookedPlace => ({ state: 'waits', at: null })
  return { cases: waits(), memory: waits(), kept: waits(), bases: waits(), channels: waits(), messages: waits(), starts: waits() }
}

/** What was found, as the page calls it. */
export type About =
  | { in: 'case'; key: string; package: string; workflow: string; isTry: boolean; runs: number; openRuns: number; from: string; to: string; where: string[]; more: number }
  | { in: 'memory'; memory: string; entry: number; package: string; agent: string; kind: string | null; at: string; isSubject: boolean }
  | { in: 'proposal'; memory: string; package: string; agent: string; kind: string | null; at: string }
  | { in: 'kept'; package: string; workflow: string; name: string; at: string }
  // one entry of a long list, of which only digests are kept
  | { in: 'entry'; kept: string; package: string; workflow: string; name: string; entry: string }
  // `ids`: it was taken out here, and an index outside still has parts of it
  | { in: 'document'; base: string; baseTitle: string; name: string; title: string; ids?: string[] }
  /** `marked`: what somebody has marked as its answer, when that names the person. */
  | { in: 'question'; base: string; baseTitle: string; question: string; marked: string[] }
  | { in: 'channel'; kind: string; name: string; hasAccount: boolean; at: string }
  /** What another system has sent, as it came. `address`: where it came to. `arrival`: its line in what arrived there. */
  | { in: 'message'; address: string; arrival: string | null; at: string }
  /** A line of a list of starts, whose run has not begun or was refused. `name`: what the list is called. */
  | { in: 'line'; list: string; name: string; line: number; package: string; workflow: string; waits: boolean; at: string }

export interface ShownFind {
  place: FindPlace
  id: string
  /** Null: it is a document that this person may not see. Somebody who looks after its knowledge base has to decide. */
  about: About | null
  /** Whose knowledge base it is, when `about` is null. */
  owner: string | null
  state: FindState
  why: FindWhy | null
  tries: number
  by: string | null
  changedAt: Date
}

export interface ShownRequest {
  number: number
  what: RequestKind
  laws: RequestLaw[]
  came: Day
  by: CameBy
  /** Null: the request is over, and nobody can read any more who asked. */
  who: PersonWho | null
  /** What each law says. Empty: the request is over. */
  dues: DueOfLaw[]
  due: Day
  wasDue: Day | null
  /** The last working day up to which somebody has to send the answer. */
  send: Day
  /** By when the person has to hear that it came. */
  heard: Day | null
  /** Until when it can be put off once. Null: it cannot, or it was. */
  latest: Day | null
  isLate: boolean
  proof: { how: ProvenHow; at: Date } | null
  needsProof: boolean
  state: RequestState
  /** What the program does now. */
  work: 'look' | 'delete' | null
  /** When it tries again. */
  after: Date | null
  answer: RequestAnswer | null
  why: RequestWhy | null
  words: string | null
  answered: Day | null
  done: Day | null
  /** Null: nothing is looked for. */
  places: Places | null
  version: number
  notedBy: string
  notedAt: Date
}
