/**
 * A made-up memory service of a company's own (REM-2), which does what docs/agents/own-memory-service.md says and nothing more: another field than the
 * described ones is a mistake of whoever asks. It can lack a call, and call its entries by numbers.
 */
import type { CallToDoWithout } from '@nexgile/agent-spec/memory-service'
import { Kept, type KeptThere, type MadeUpCloudMemory, noFaults, onlyWith } from './made-up-cloud-memories.ts'
import { leadsTo, serve } from './made-up-cloud-sign-in.ts'
import { refuseUnless } from './made-up-sessions.ts'

type Json = Record<string, unknown>
const KEY = 'made-up-key-of-a-company'
const HOST = 'memory.acme.example'
const PAGE = 100

/** They are looked at with each request, so a test can change them in the middle. */
export interface MadeUpOwnOptions {
  now?: () => number
  without?: readonly CallToDoWithout[]
  /** The ids of its entries are numbers. */
  hasNumbers?: boolean
  /** It lists and finds the entries of everybody for everybody: a mistake that the check has to find. */
  mixesOwners?: boolean
  /** It takes any key: the same. */
  takesAnyKey?: boolean
}

export function madeUpOwnMemory(options: MadeUpOwnOptions = {}): MadeUpCloudMemory {
  const { now = () => Date.now(), hasNumbers = false } = options
  const lacks = (): readonly CallToDoWithout[] => options.without ?? []
  const does = noFaults()
  const kept = new Kept(does, now)
  let last = 1_000
  const invalid = (is: boolean, message: string): void => refuseUnless(is, 400, 'invalid', message)
  const text = (body: Json, name: string, most: number): string => {
    const value = body[name]
    invalid(typeof value === 'string' && value !== '' && value.length <= most, name)
    return value as string
  }
  const time = (body: Json, name: string): number => {
    const at = Date.parse(text(body, name, 40))
    invalid(Number.isFinite(at), name)
    return at
  }
  const idOf = ({ id }: KeptThere): string | number => (hasNumbers ? Number(id) : id)
  const within = (area: string, { owner, memory }: { owner?: unknown; memory?: unknown }) => ({ place, metadata }: KeptThere): boolean => place === area && (owner == null || options.mixesOwners === true || metadata.owner === owner) && (memory == null || metadata.memory === memory)

  const service = serve(does, ({ method, headers }, url, body) => {
    refuseUnless(options.takesAnyKey === true || headers.authorization === `Bearer ${KEY}`, 401, 'key', 'Another key')
    const [, areas, area = '', what = '', id = ''] = url.pathname.split('/').map(decodeURIComponent)
    invalid(areas === 'areas' && /^nexgile-[\w-]{1,80}$/.test(area), 'area')
    const at = `${method} ${what}${id === '' ? '' : '/'}`
    const isLeft = (call: CallToDoWithout): void => refuseUnless(!lacks().includes(call), 501, 'no_call', 'There is no such call')
    if (at === 'POST entries') {
      onlyWith(body, 'key', 'owner', 'memory', 'agent', 'text', 'at', 'until')
      const given = { text: text(body, 'text', 2_000), place: area, metadata: { key: text(body, 'key', 100), owner: text(body, 'owner', 40), memory: text(body, 'memory', 100), agent: body.agent } }
      time(body, 'at')
      invalid(typeof body.agent === 'string' && time(body, 'until') > now(), 'agent or until')
      // the same key is the same entry
      const same = [...kept.all.values()].find((one) => one.place === area && one.metadata.key === body.key && (one.goneAt === null || one.goneAt > now()))
      if (same) {
        kept.change(same, given.text)
        return { id: idOf(same) }
      }
      refuseUnless(!does.isFull, 507, 'full', 'No room')
      // what somebody has put back after a new start has its ids already
      do last += 1
      while (kept.all.has(hasNumbers ? String(last) : `e-${last}`))
      return { id: idOf(kept.add(hasNumbers ? String(last) : `e-${last}`, given)) }
    }
    if (at === 'POST find') {
      isLeft('find')
      onlyWith(body, 'question', 'most', 'owner', 'memory')
      invalid(Number.isInteger(body.most) && (body.most as number) >= 1, 'most')
      return { entries: kept.near(within(area, body), text(body, 'question', 20_000)).slice(0, body.most as number).map(({ one, likeness }) => ({ id: idOf(one), likeness })) }
    }
    if (at === 'GET entries') {
      isLeft('list')
      const from = Number(url.searchParams.get('after') ?? 0)
      invalid(Number.isInteger(from), 'after')
      const all = kept.listed(within(area, { owner: url.searchParams.get('owner'), memory: url.searchParams.get('memory') }))
      return { entries: all.slice(from, from + PAGE).map((one) => ({ id: idOf(one), key: one.metadata.key, text: kept.textOf(one) })), next: from + PAGE < all.length ? from + PAGE : null }
    }
    if (at === 'DELETE owners/') {
      isLeft('forget')
      for (const one of [...kept.all.values()]) if (one.place === area && one.metadata.owner === id) kept.remove(one)
      return {}
    }
    const one = what === 'entries' ? kept.one(id) : null
    refuseUnless(one !== null && one.place === area, 404, 'not_there', 'There is none')
    if (method === 'GET') return { id: idOf(one!), key: one!.metadata.key, text: kept.textOf(one!) }
    if (method === 'DELETE') {
      kept.remove(one!)
      return {}
    }
    refuseUnless(method === 'PUT', 405, 'method', 'No such method')
    onlyWith(body, 'text', 'until')
    invalid(time(body, 'until') > now(), 'until')
    kept.change(one!, text(body, 'text', 2_000))
    return {}
  }, ({ word, message }) => ({ body: { error: { code: word, message } } }))

  return {
    service, does, kept: kept.all, key: KEY, fetch: leadsTo(service, new Set([HOST])), env: {},
    shown: (space) => [...kept.all.values()].filter((one) => kept.isShown(one) && (space === undefined || one.place === space)).map((one) => ({ ...one, text: kept.textOf(one) })),
    setting: ({ isDirect = false } = {}) => ({ address: isDirect ? service.url : `https://${HOST}`, place: {}, ...(lacks().length > 0 && { without: [...lacks()] }), textsLeaveTheNetwork: true }),
    takeBack() {},
  }
}
