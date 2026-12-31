/** What the page "Where memories lie" asks of a form and promises, and when it asks again. */
import { describe, expect, test } from 'bun:test'
import { callsNow, draftFor, everyMs, fieldsOf, isServiceUsed, type Kept, keyOf, mayGiveUp, missingIn, needsAddress, type Offer, promisesOf, servicesOf, type SignInWay, titleOf, usedOf, whereOf } from '../service.ts'

const PROMISES: Offer['promises'] = { owner: 'there', ends: 'there', area: 'there', foundAfter: null, ownFacts: 'infer' }
const OFFER: Offer = { id: 'mem0', title: 'Mem0', vendor: 'Mem0', address: 'https://api.mem0.ai', addressExample: 'https://api.mem0.ai', needsAddress: false, fields: [], signIn: ['key'], keyAt: 'https://app.mem0.ai', keyForm: null, promises: PROMISES, mayLack: false, joins: false, talks: null, change: null, whyNot: null, forbiddenBy: null }
const field = (name: Offer['fields'][number]['name'], more: Partial<Offer['fields'][number]> = {}): Offer['fields'][number] => ({ name, example: 'x', choices: [], onlyWith: null, optionalWith: [], ...more })
/** One that signs in with a role, and with a key asks for more. */
const CLOUD: Offer = { ...OFFER, id: 'cloud', address: null, needsAddress: true, fields: [field('store'), field('tenant', { onlyWith: ['key'] }), field('client', { optionalWith: ['machine', 'workload'] })], signIn: ['machine', 'workload', 'key'] }
/** Its address comes out of the region. */
const REGIONAL: Offer = { ...OFFER, id: 'regional', address: null, fields: [field('region')], signIn: ['machine', 'key'] }
const kept = (more: Partial<Kept> = {}): Kept => ({
  id: 'mem0', title: 'Mem0', address: 'https://api.mem0.ai', place: {}, signIn: 'key', promises: PROMISES, without: [], join: null, tried: null, state: 'used', since: '2026-12-28T10:00:00.000Z', counts: { there: 1, waiting: 0, kept: 0, changed: 0, deleting: 0 }, key: 'kept', secret: null, keyGivenAt: null, away: null, change: null, isBroken: false, talks: null, ...more,
})
const now = (service: Kept | null, ...others: Kept[]) => ({ service, others })
const AWAY = { since: '2026-12-28T10:00:00.000Z', why: 'It answers 503.' }

describe('the form that connects a service', () => {
  test('begins with the public address, without a key, and without the yes', () => {
    expect(draftFor(OFFER)).toEqual({ service: 'mem0', address: 'https://api.mem0.ai', place: {}, signIn: 'key', way: 'value', keys: { value: '', vault: '', aws: '', azure: '', google: '' }, named: null, talks: false, lacks: [], doesWithout: false, isAgreed: false })
    expect([...missingIn(OFFER, draftFor(OFFER))]).toEqual([['key', 'memoryService.key.missing'], ['agreed', 'memoryService.yes.missing']])
  })

  test('says everything that is missing, and a space is nothing', () => {
    const draft = { ...draftFor(OFFER), address: ' ', way: 'vault' as const, keys: { value: 'typed before', vault: ' ', aws: '', azure: '', google: '' } }
    expect([...missingIn(OFFER, draft)]).toEqual([['address', 'memoryService.address.missing'], ['key', 'memoryService.place.missing'], ['agreed', 'memoryService.yes.missing']])
    expect(missingIn(OFFER, { ...draft, address: 'x', keys: { ...draft.keys, vault: 'agents/memory#key' }, isAgreed: true }).size).toBe(0)
  })

  test('sends the key or its place, and never both', () => {
    const draft = { ...draftFor(OFFER), keys: { value: ' m0-key\n', vault: 'agents/memory#key', aws: '', azure: '', google: '' } }
    expect(keyOf(draft)).toEqual({ value: 'm0-key' })
    expect(keyOf({ ...draft, way: 'vault' })).toEqual({ vault: 'agents/memory#key' })
    // with a secret of the area nothing that somebody has typed goes along, and nothing is missing
    expect(keyOf({ ...draft, named: 'memory-key' })).toEqual({ named: 'memory-key' })
    expect([...missingIn(OFFER, { ...draftFor(OFFER), named: 'memory-key' }).keys()]).toEqual(['agreed'])
    // a service with one way to sign in and nothing else to say gets neither
    expect(whereOf(OFFER, draft)).toEqual({ address: 'https://api.mem0.ai', key: { value: 'm0-key' } })
  })

  test('says about the conversations only what the service can do', () => {
    const chosen = { ...draftFor(OFFER), keys: { value: 'm0-key', vault: '', aws: '', azure: '', google: '' }, talks: true }
    expect(whereOf(OFFER, chosen)).not.toHaveProperty('talks')
    const both: Offer = { ...OFFER, talks: { title: 'Sessions' } }
    expect([whereOf(both, chosen).talks, whereOf(both, { ...chosen, talks: false }).talks]).toEqual([true, false])
  })

  test('asks for what the way of signing in needs, and sends nothing that belongs to another one', () => {
    const names = (signIn: SignInWay) => fieldsOf(CLOUD, signIn).map(({ name }) => name)
    expect([names('machine'), names('workload'), names('key')]).toEqual([['store', 'client'], ['store', 'client'], ['store', 'tenant', 'client']])
    const missing = (signIn: SignInWay) => [...missingIn(CLOUD, { ...draftFor(CLOUD), signIn, isAgreed: true }).keys()]
    expect([missing('machine'), missing('key')]).toEqual([['address', 'store'], ['address', 'store', 'tenant', 'client', 'key']])
    const typed = { ...draftFor(CLOUD), address: ' https://acme.example/projects/agents ', place: { store: ' agents ', tenant: 'acme', client: ' ' }, keys: { value: 'secret', vault: '', aws: '', azure: '', google: '' } }
    expect(whereOf(CLOUD, typed)).toEqual({ address: 'https://acme.example/projects/agents', place: { store: 'agents' }, signIn: 'machine' })
    expect(whereOf(CLOUD, { ...typed, signIn: 'key' })).toEqual({ address: 'https://acme.example/projects/agents', place: { store: 'agents', tenant: 'acme' }, signIn: 'key', key: { value: 'secret' } })
  })

  test('without an address where it comes out of the region', () => {
    expect([OFFER, CLOUD, REGIONAL].map(needsAddress)).toEqual([true, true, false])
    const draft = { ...draftFor(REGIONAL), place: { region: 'eu-central-1' }, isAgreed: true }
    expect([missingIn(REGIONAL, draft).size, whereOf(REGIONAL, draft)]).toEqual([0, { place: { region: 'eu-central-1' }, signIn: 'machine' }])
    expect(whereOf(REGIONAL, { ...draft, address: 'https://private.example' }).address).toBe('https://private.example')
  })
})

describe('a service of the company’s own', () => {
  const OWN: Offer = { ...OFFER, id: 'own', title: 'Own service', vendor: null, address: null, needsAddress: true, keyAt: null, mayLack: true, promises: { ...PROMISES, ownFacts: null } }
  const lines = (...missing: string[]) => ['write', 'find', 'list', 'forget'].map((id) => ({ id, is: missing.includes(id) ? ('missing' as const) : ('ok' as const), problem: null }))
  const tried = (problem: string | null, ...missing: string[]) => ({ at: '2026-12-31T10:00:00.000Z', problem, message: null, lines: lines(...missing), slowestMs: 12, foundAfterMs: null })

  test('has a name in the language of the page, and the others the one of their company', () => {
    expect([titleOf(OWN), titleOf(OFFER)]).toEqual([{ key: 'memoryService.kind.own' }, { title: 'Mem0' }])
  })
  test('is connected without the calls that it lacks only when somebody has said so', () => {
    const draft = { ...draftFor(OWN), address: 'https://memory.acme.example', keys: { value: 'made-up', vault: '', aws: '', azure: '', google: '' }, isAgreed: true, lacks: ['list' as const] }
    expect(whereOf(OWN, draft)).toEqual({ address: 'https://memory.acme.example', key: { value: 'made-up' } })
    expect(whereOf(OWN, { ...draft, doesWithout: true }).without).toEqual(['list'])
    // whoever has repaired the service presses again and says nothing
    expect(missingIn(OWN, draft).size).toBe(0)
  })
  test('has other calls than before: that is said only when nothing else is wrong', () => {
    expect(callsNow({ without: [], tried: tried('lacks', 'list') })).toEqual(['list'])
    expect(callsNow({ without: ['list'], tried: tried(null) })).toEqual([])
    expect(callsNow({ without: ['forget', 'list'], tried: tried(null, 'list', 'forget') })).toBeNull()
    for (const problem of ['wrong', 'away', 'key']) expect(callsNow({ without: [], tried: tried(problem, 'list') })).toBeNull()
    expect([callsNow({ without: ['list'], tried: null }), callsNow({ without: ['list'], tried: { ...tried(null), lines: null } })]).toEqual([null, null])
  })
})

describe('what the page promises', () => {
  test('each line says who does it, and what no service does the Runtime does', () => {
    const lines = (promises: Offer['promises']) => Object.fromEntries(promisesOf(promises).map(({ id, there, here }) => [id, [there, here]]))
    expect(lines(PROMISES)).toEqual({ owner: ['yes', null], yes: ['no', 'does'], change: ['yes', 'checks'], person: ['yes', 'checks'], hold: ['no', 'does'], ends: ['yes', null], area: ['yes', null], found: ['yes', null] })
    expect(lines({ owner: 'here', ends: 'here', area: 'here', foundAfter: 60, ownFacts: 'x' })).toMatchObject({ owner: ['no', 'does'], ends: ['no', 'does'], area: ['no', 'does'], found: [{ after: 60 }, null] })
  })
})

describe('the card', () => {
  test('counts along while entries are on their way, and not while there is nothing to count', () => {
    expect([undefined, now(null), now(kept()), now(kept({ state: 'moving' })), now(kept({ state: 'leaving' }))].map((one) => everyMs(one, 2, 30))).toEqual([30, 30, 30, 2, 2])
    expect([{ away: AWAY }, { key: 'missing' as const }, { isBroken: true }].map((more) => everyMs(now(kept({ state: 'moving', ...more })), 2, 30))).toEqual([30, 30, 30])
    // the first one is used, and the next one fills
    expect(everyMs(now(kept(), kept({ id: 'cloud', state: 'moving' })), 2, 30)).toBe(2)
  })

  test('counts along while conversations are on their way', () => {
    const talks = (more: object = {}, counts: object = {}): Kept['talks'] => ({ state: 'on', since: AWAY.since, counts: { there: 3, waiting: 0, deleting: 0, ...counts }, away: null, ...more })
    const every = (of: Kept['talks']) => everyMs(now(kept({ talks: of })), 2, 30)
    expect([talks(), talks({}, { waiting: 1 }), talks({}, { deleting: 1 }), talks({ state: 'leaving' }), talks({ away: AWAY }, { waiting: 1 })].map(every)).toEqual([30, 2, 2, 2, 30])
  })

  test('says that agents read from the service only when they do', () => {
    expect([kept(), kept({ state: 'moving' }), kept({ state: 'leaving' }), kept({ isBroken: true })].map(isServiceUsed)).toEqual([true, false, false, false])
    const [used, moving] = [kept(), kept({ id: 'cloud', state: 'moving' })]
    expect([usedOf(now(used, moving)), usedOf(now(moving)), usedOf(now(null)), usedOf(now({ ...used, isBroken: true }, moving))]).toEqual([used, null, null, null])
    expect(servicesOf(now(used, moving)).map(({ id }) => id)).toEqual(['mem0', 'cloud'])
  })

  test('lets an administrator give up when the service does not delete, or takes long', () => {
    const at = Date.parse('2026-12-28T10:05:00.000Z')
    expect([kept(), kept({ away: AWAY }), kept({ state: 'leaving' }), kept({ state: 'leaving', away: AWAY }), kept({ state: 'leaving', since: '2026-12-28T09:50:00.000Z' })].map((one) => mayGiveUp(one, at))).toEqual([false, false, false, true, true])
  })
})
