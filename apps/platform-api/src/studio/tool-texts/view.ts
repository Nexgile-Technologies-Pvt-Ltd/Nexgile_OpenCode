/** What the page of better texts shows (TOL-3), worked out of the map and of the round. Nothing here reads the database or changes anything. */
import {
  byPlace, changeOf, fieldsOf, isWritten, mayBeRenamed, nameFor, placeOf, placesOfPerson, promisesTooMuch, textsOf, tooClose, weakIn, withoutPlaces, withTexts,
  type CallTexts, type CallToName, type TextChange, type Told,
} from '@nexgile/agent-ontology/better-texts'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { lookedFor } from '@nexgile/agent-spec/signs'
import {
  STUDIO_TOOL_TEXTS_LIMITS as L, type StudioToolTexts, type StudioToolTextsCall, type StudioToolTextsCalls, type StudioToolTextsCallsQuery, type StudioToolTextsKey, type StudioToolTextsLook, type StudioToolTextsMeasure, type StudioToolTextsProposal,
  type StudioToolTextsRound,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import type { MapRow } from '../ontology/store.ts'
import { nameOfKey, type ProposalRow, type RoundRow } from './store.ts'

export const keyOf = ({ entry: { kind, content } }: MapRow): StudioToolTextsKey => ({ kind: kind as StudioToolTextsKey['kind'], id: content.id })

/** The calls of one source, with what is proposed for them. */
export interface Calls {
  rows: readonly MapRow[]
  round: RoundRow | null
  proposals: ReadonlyMap<string, ProposalRow>
  /** Every name in the map, by its kind: no other call gets one of these. */
  taken: Readonly<Record<StudioToolTextsKey['kind'], ReadonlySet<string>>>
  /** Calls that something in the package names, or that stand in it: they keep their names. */
  inUse: ReadonlySet<string>
}

/** One call with its proposal worked out. */
export interface Worked {
  key: string
  row: MapRow
  content: EntryContent
  told: Told
  /** Places whose text a person wrote. */
  mine: Set<string>
  proposal: ProposalRow | null
  /** What taking it over changes. Null: there is no open proposal. */
  offered: { change: TextChange; content: EntryContent; name: string; nameStays: StudioToolTextsProposal['nameStays'] } | null
}

export const toName = ({ key, content, mine, row }: Worked): CallToName => ({ key, kind: row.entry.kind as CallToName['kind'], content, keep: mine })

/** Two calls never get the same name: the first one of the list has it, and the next one gets a number. */
export function workOut({ rows, round, proposals, taken, inUse }: Calls): Worked[] {
  const names = { read: new Set(taken.read), action: new Set(taken.action) }
  const there = new Map(rows.map((row) => [nameOfKey(keyOf(row)), row.entry.content.id]))
  return rows.map((row) => {
    const { entry } = row
    const { kind, content } = entry as typeof entry & { kind: 'read' | 'action' }
    const key = nameOfKey(keyOf(row))
    const proposal = proposals.get(key) ?? null
    const texts = textsOf(content)
    const told: Told = { key, kind, content, texts }
    const proposed = round && proposal?.proposal ? changeOf(proposal.proposal, round.language, (other) => there.get(other) ?? null) : null
    // what somebody took over in this round as it was proposed is no text that a person wrote
    const isTaken = proposal?.state === 'taken' && proposed !== null
    const [before, asProposed, now] = [isTaken && byPlace(proposal.before.texts), isTaken && byPlace(textsOf(withTexts(content, proposed))), byPlace(texts)]
    const mine = new Set([...placesOfPerson(entry)].filter((place) => !before || !asProposed || before.get(place) === now.get(place) || asProposed.get(place) !== now.get(place)))
    if (!proposed || (proposal?.state !== 'open' && proposal?.state !== 'left')) return { key, row, content, told, mine, proposal, offered: null }
    const change = withoutPlaces(proposed, mine)
    const next = withTexts(content, change)
    const nameOf = (): { name: string; nameStays: StudioToolTextsProposal['nameStays'] } => {
      if (change.title === undefined || change.title === null) return { name: content.id, nameStays: 'no_title' }
      if (row.inPackage || inUse.has(key) || !mayBeRenamed(entry)) return { name: content.id, nameStays: 'in_use' }
      const name = nameFor(change.title, kind, content.id, names[kind])
      return { name, nameStays: name === content.id ? 'same' : null }
    }
    const named = nameOf()
    if (proposal.state === 'open') names[kind].add(named.name)
    return { key, row, content, told, mine, proposal, offered: { change, content: next, ...named } }
  })
}

/** The texts that count: the proposed ones where there are some. */
const toldNow = ({ told, offered, proposal }: Worked): Told => (offered && proposal?.state === 'open' ? { ...told, content: offered.content, texts: textsOf(offered.content) } : told)
const nameNow = ({ content, offered, proposal }: Worked): string => (offered && proposal?.state === 'open' ? offered.name : content.id)

const textsJson = (name: string, { title, when, whenNot, words, fields }: CallTexts): StudioToolTexts => ({
  name, title: title ?? '', when: when ?? '', whenNot: whenNot ?? '', words: [...words], fields: Object.entries(fields).flatMap(([place, text]) => (text ? [{ place, text }] : [])),
})

export function callJson(call: Worked): StudioToolTextsCall {
  const { row, content, told, mine, proposal, offered } = call
  const said = proposal?.proposal
  const places = byPlace(told.texts)
  return {
    ...keyOf(row), revision: row.revision, place: placeOf(content), isApproved: row.entry.state === 'approved', weak: weakIn(content), now: textsJson(content.id, told.texts),
    fields: fieldsOf(content).map(({ place, name, needed }) => ({ place, name, needed })), mine: [...mine].sort(), state: proposal?.state ?? null,
    proposal: offered && said ? {
      ...textsJson(offered.name, textsOf(offered.content)), nameStays: offered.nameStays,
      changed: [...byPlace(textsOf(offered.content))].filter(([place, text]) => places.get(place) !== text).map(([place]) => place),
      unclear: Object.entries(said.fields).filter(([place, { text }]) => text === null && !mine.has(place)).map(([place]) => place),
      examples: Object.entries(said.fields).flatMap(([place, { example }]) => (example === null ? [] : [{ place, example }])),
      instead: said.instead === null ? null : said.instead.slice(said.instead.indexOf('/') + 1), from: [...said.from], thrown: said.thrown.map(({ place, why }) => ({ place, why })),
    } : null,
    promises: promisesTooMuch(toldNow(call)),
  }
}

export const isWeak = ({ content }: Worked): boolean => weakIn(content).length > 0
/** Nothing is asked about it: every text is one of a person. */
export const isAllWritten = (call: Worked): boolean => isWritten(toName(call))

const SHOWN: Record<z.output<typeof StudioToolTextsCallsQuery>['show'], (call: Worked) => boolean> = {
  all: () => true,
  weak: isWeak,
  open: ({ proposal }) => proposal?.state === 'open',
  taken: ({ proposal }) => proposal?.state === 'taken',
  left: ({ proposal }) => proposal?.state === 'left',
}
export function listed(calls: readonly Worked[], { show, search, from: asked, call: wanted }: Pick<z.output<typeof StudioToolTextsCallsQuery>, 'show' | 'search' | 'from' | 'call'>): StudioToolTextsCalls {
  const words = lookedFor(search).split(/\s+/).filter((word) => word !== '')
  const found = calls.filter((call) => {
    if (!SHOWN[show](call)) return false
    const text = lookedFor(`${call.content.id} ${nameNow(call)} ${call.told.texts.title ?? ''} ${toldNow(call).texts.title ?? ''} ${placeOf(call.content)}`)
    return words.every((word) => text.includes(word))
  })
  const place = wanted === undefined ? -1 : found.findIndex(({ key }) => key === wanted)
  const from = place === -1 ? asked : place - (place % L.page)
  return { calls: found.slice(from, from + L.page).map(callJson), total: found.length, from }
}

/** What a program finds in the texts: two that say almost the same, and those that promise what the call does not do. */
export function findings(calls: readonly Worked[]): Pick<StudioToolTextsLook, 'close' | 'promises'> {
  const by = new Map(calls.map((call) => [call.key, call]))
  const told = calls.map(toldNow)
  return {
    close: tooClose(told).slice(0, L.findings).map(({ keys: [a, b] }) => {
      const [first, second] = [by.get(a)!, by.get(b)!]
      return { names: [nameNow(first), nameNow(second)] as [string, string], keys: [keyOf(first.row), keyOf(second.row)] as [StudioToolTextsKey, StudioToolTextsKey] }
    }),
    promises: calls.flatMap((call) => {
      const promised = promisesTooMuch(toldNow(call))
      return promised ? [{ ...keyOf(call.row), name: nameNow(call), ...promised }] : []
    }).slice(0, L.findings),
  }
}

function measureJson({ measure, measuredAt }: RoundRow, calls: readonly Worked[]): StudioToolTextsMeasure | null {
  if (!measure || !measuredAt) return null
  const names = new Map(calls.map((call) => [call.key, nameNow(call)]))
  const nameOf = (key: string | null): string | null => (key === null ? null : (names.get(key) ?? key.slice(key.indexOf('/') + 1)))
  return {
    of: measure.length, before: measure.filter(({ key, before }) => key === before).length, after: measure.filter(({ key, after }) => key === after).length, at: measuredAt.toISOString(),
    questions: measure.map(({ question, key, before, after }) => ({ question, right: nameOf(key)!, before: nameOf(before), after: nameOf(after), wasRight: key === before, isRight: key === after })),
  }
}

/** Why the last answer came to no end: null while it works, and when all is done. */
function errorOf({ answer, measuredAt }: RoundRow, waiting: number, proposed: number): StudioToolTextsRound['error'] {
  if (answer === null) return waiting > 0 ? 'lost' : null
  if (answer.status === 'streaming') return null
  if (answer.status === 'canceled') return answer.errorCode ?? 'stopped'
  if (answer.status === 'failed') return answer.errorCode ?? 'turn_failed'
  return proposed > 0 && (measuredAt === null || measuredAt < answer.createdAt) ? 'no_measure' : null
}

export function roundJson(round: RoundRow, calls: readonly Worked[], proposals: Iterable<ProposalRow>): StudioToolTextsRound {
  const counts = { waiting: 0, none: 0, open: 0, taken: 0, left: 0 }
  let asked = 0
  for (const { state } of proposals) { counts[state]++; asked++ }
  return {
    id: round.id, work: round.work, state: round.answer?.status === 'streaming' ? 'running' : 'ended', error: errorOf(round, counts.waiting, asked - counts.waiting - counts.none), startedBy: round.startedBy,
    startedAt: round.startedAt.toISOString(), asked, ...counts, costUsd: round.costUsd, measure: measureJson(round, calls),
  }
}
