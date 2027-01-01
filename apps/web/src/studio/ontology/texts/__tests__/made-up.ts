/** A service with calls as the platform tells of them, for the tests of the page (TOL-3). It keeps what was taken over, and can be made to refuse or to be slow. */
import {
  STUDIO_TOOL_TEXTS_LIMITS as L, type StudioToolTexts, type StudioToolTextsCall, type StudioToolTextsLook, type StudioToolTextsProposal, type StudioToolTextsRound, type StudioToolTextsTake,
} from '@nexgile/platform-client'
import { errorAnswer, fakeFetch, IDS, type Answer, type RecordedRequest } from '../../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../../shell/platform'

export const BASE = `/api/v1/orgs/${IDS.acme}/studio/projects/${IDS.created}/map/tool-texts`
export const SOURCE = { kind: 'service', ref: 'shop-api.yaml' } as const
export const EDDIE = { id: IDS.user ?? IDS.acme, name: 'Eddie Editor' }
const AT = '2027-01-12T09:00:00.000Z'

export const texts = (over: Partial<StudioToolTexts> = {}): StudioToolTexts => ({ name: 'ord-st-get', title: '', when: 'returns st', whenNot: '', words: [], fields: [], ...over })
export const proposal = (over: Partial<StudioToolTextsProposal> = {}): StudioToolTextsProposal => ({
  ...texts({
    name: 'read-state-of-order', title: 'Read the state of an order', when: 'Tells where an order is.', whenNot: 'Not for returns. Take read-return for it.', words: ['order', 'parcel'],
    fields: [{ place: 'input.id', text: 'The number of the order, such as SO-10422' }],
  }),
  nameStays: null, changed: ['title', 'when', 'whenNot', 'words', 'input.id'], unclear: ['input.st'], examples: [{ place: 'input.id', example: 'SO-10422' }], instead: 'read-return', from: ['place', 'neighbours'], thrown: [], ...over,
})
export const callOf = (over: Partial<StudioToolTextsCall> = {}): StudioToolTextsCall => ({
  kind: 'read', id: 'ord-st-get', revision: 1, place: 'GET /v2/ord/{id}/st', isApproved: false, weak: ['says_little', 'fields'], now: texts(over.id ? { name: over.id } : {}),
  fields: [{ place: 'input.id', name: 'id', needed: true }, { place: 'input.st', name: 'st', needed: false }], mine: [], state: null, proposal: null, promises: null, ...over,
})
export const roundOf = (over: Partial<StudioToolTextsRound> = {}): StudioToolTextsRound => ({
  id: IDS.created, work: 'propose', state: 'ended', error: null, startedBy: EDDIE, startedAt: AT, asked: 0, waiting: 0, open: 0, taken: 0, left: 0, none: 0, costUsd: 0.02, measure: null, ...over,
})
export const lookOf = (over: Partial<StudioToolTextsLook> = {}): StudioToolTextsLook => ({ source: SOURCE, calls: 46, weak: 19, written: { texts: 0, people: [] }, round: null, close: [], promises: [], ...over })
export const measureOf = (before: number, after: number, of = 20): NonNullable<StudioToolTextsRound['measure']> => ({
  of, before, after, at: AT,
  questions: Array.from({ length: of }, (_, index) => ({ question: `Where is parcel ${index}?`, right: 'read-state-of-order', before: index < before ? 'read-state-of-order' : 'read-return', after: index < after ? 'read-state-of-order' : null, wasRight: index < before, isRight: index < after })),
})

/** `count` calls, of which every second one is weak. */
export function aService(count: number, { sources = 1 }: { sources?: number } = {}) {
  let calls = Array.from({ length: count }, (_, index) => callOf({ id: `call-${index}`, weak: index % 2 === 0 ? ['no_text'] : [] }))
  let round: StudioToolTextsRound | null = null
  const refuse: { next: Answer | null } = { next: null }
  const counted = (): StudioToolTextsRound | null => {
    if (!round) return null
    const of = (state: StudioToolTextsCall['state']) => calls.filter((call) => call.state === state).length
    return { ...round, asked: calls.filter(({ state }) => state !== null).length, waiting: of('waiting'), none: of('none'), open: of('open'), taken: of('taken'), left: of('left') }
  }
  const look = () => lookOf({ calls: calls.length, weak: calls.filter(({ weak }) => weak.length > 0).length, round: counted() })
  const ok = (body: unknown, status = 200): Answer => ({ status, body })
  const conflict = (reason: string): Answer => errorAnswer(409, 'conflict', { reason })
  const change = (id: string, over: Partial<StudioToolTextsCall>) => { calls = calls.map((call) => (call.id === id ? { ...call, ...over } : call)) }
  /** The model answers about so many more calls. When none waits, the round ends. */
  const answers = (many: number) => {
    for (const { id } of calls.filter(({ state }) => state === 'waiting').slice(0, many)) change(id, { state: 'open', proposal: proposal({ name: `read-${id}` }) })
    if (round && !calls.some(({ state }) => state === 'waiting')) round = { ...round, state: 'ended', measure: measureOf(11, 19) }
  }
  const { fetch, requests } = fakeFetch(({ method, path, body }: RecordedRequest) => {
    if (refuse.next !== null) {
      const answer = refuse.next
      refuse.next = null
      return answer
    }
    const { pathname, searchParams: query } = new URL(path, 'http://a.test')
    const rest = pathname.slice(BASE.length)
    if (method === 'GET' && rest === '') return ok({ sources: Array.from({ length: sources }, (_, index) => ({ ...SOURCE, ref: index === 0 ? SOURCE.ref : `other-${index}.yaml`, calls: calls.length })), look: { ...look(), source: { ...SOURCE, ref: query.get('ref') ?? SOURCE.ref } } })
    if (method === 'GET') {
      const show = query.get('show')
      const found = calls.filter((call) => (show === 'all' ? true : show === 'weak' ? call.weak.length > 0 : call.state === show) && call.id.includes(query.get('search') ?? ''))
      const at = found.findIndex(({ kind, id }) => `${kind}/${id}` === query.get('call'))
      const from = at === -1 ? Number(query.get('from')) : at - (at % L.page)
      return ok({ calls: found.slice(from, from + L.page), total: found.length, from })
    }
    if (rest === '/estimate') return ok({ calls: 19, written: 0, questions: 6, costUsd: 0.04, mostUsd: 0.5, model: 'A small model' })
    if (rest === '/rounds') {
      round = roundOf({ state: 'running' })
      const wanted = (body as { calls: unknown }).calls
      calls = calls.map((call) => ({ ...call, state: (wanted === 'weak' ? call.weak.length > 0 : Array.isArray(wanted) ? wanted.some(({ id }: { id: string }) => id === call.id) : true) ? 'waiting' : null, proposal: null }))
      return ok({ round: counted() }, 201)
    }
    if (rest === '/take') {
      const asked = body as StudioToolTextsTake
      const ids = 'calls' in asked ? asked.calls.map(({ id }) => id) : calls.filter(({ state }) => state === 'open').map(({ id }) => id)
      for (const id of ids) change(id, { state: 'taken', revision: 2 })
      return ok({ taken: ids.length, version: null, renamed: [] })
    }
    if (rest === '/leave') {
      const { calls: asked, leave } = body as { calls: { id: string }[]; leave: boolean }
      for (const { id } of asked) change(id, { state: leave ? 'left' : 'open' })
      return ok({ changed: asked.length })
    }
    const { do: what } = body as { do: string }
    round = { ...round!, state: what === 'stop' ? 'ended' : 'running', error: what === 'stop' ? 'stopped' : null, work: what === 'measure' ? 'measure' : 'propose' }
    return ok({ round: counted() })
  })
  return {
    client: createWebPlatformClient({ onUnauthorized: () => {}, fetch }), requests, answers, change, refuse, conflict,
    calls: () => calls, params: { orgId: IDS.acme, projectId: IDS.created },
    asked: () => requests.splice(0).map(({ method, path }) => `${method} ${decodeURIComponent(path.replace(BASE, '')).replace('kind=service&ref=shop-api.yaml', '…')}`),
  }
}
