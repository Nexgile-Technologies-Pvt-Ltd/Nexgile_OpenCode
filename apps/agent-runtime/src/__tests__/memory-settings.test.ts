/** What an area says about the memory of its agents (docs/agents/memory.md): which field of an input names a person who signs in here. */
import { NO_KIND_RULE, USUAL_KINDS } from '@nexgile/agent-runtime/agent-memory'
import { expect, test } from 'bun:test'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

const YEAR_MS = 365 * 86_400_000
const CUSTOMER = ['customer', 'customerId', 'customer_id', 'customerNumber', 'customer_number']
const USUAL = { people: {}, owners: { customer: CUSTOMER }, ...USUAL_KINDS, programs: { ask: false, longestMs: YEAR_MS }, services: null, waitSeconds: 2, health: { at: '02:00', days: 180, usd: 0 } }
const read = (memory: string, features = '[memory]') => parseSettings(SOUND.replace(/^( {4})timeZone: /m, `$1features: ${features}\n$1memory: ${memory}\n$1timeZone: `), { folder: '/tmp', env: ENV }).areas.map((area) => area.memory)
function problemOf(memory: string, features?: string): string {
  try {
    read(memory, features)
  } catch (err) {
    if (err instanceof SettingsError) return err.problems.map(({ field, message }) => `${field.replace(/^areas\.[^.]+\./, '')} ${message}`).join('\n')
    throw err
  }
  return ''
}

test('nobody is named unless the settings say so, also with the part switched on, and settings from before it are right', () => {
  expect(parseSettings(SOUND, { folder: '/tmp', env: ENV }).areas.map(({ memory }) => memory)).toEqual([USUAL, USUAL])
  for (const nothing of ['{}', '', 'null', '{ people: null }', '{ people: {} }']) for (const features of ['[]', '[memory]']) expect([nothing, read(nothing, features)]).toEqual([nothing, [USUAL, USUAL]])
})

test('a field names a person by the address of the sign-in, by a group, or by one of both, in this area alone', () => {
  expect(read('{ people: { employee_email: email, employee_id: { group: "staff-*" }, manager: [email, { group: "CN=*,OU=Staff" }] } }')).toEqual([
    { ...USUAL, people: { employee_email: ['email'], employee_id: [{ group: 'staff-*' }], manager: ['email', { group: 'CN=*,OU=Staff' }] } },
    USUAL,
  ])
})

test('each mistake is named where it stands', () => {
  const NO_LINK = 'is neither "email" nor a group such as { group: "staff-*" }, with one "*" where the value of the field stands'
  for (const [people, says] of [
    ['{ employee: mail }', `employee ${NO_LINK}`],
    ['{ employee: 4711 }', `employee ${NO_LINK}`],
    ['{ employee: null }', `employee ${NO_LINK}`],
    ['{ employee: { group: staff } }', `employee ${NO_LINK}`],
    ['{ employee: { group: "*-*" } }', `employee ${NO_LINK}`],
    // every group of a person would be a value: the number of a customer may be the name of a group
    ['{ employee: { group: "*" } }', `employee ${NO_LINK}`],
    ['{ employee: { group: "staff-*", also: x } }', `employee ${NO_LINK}`],
    ['{ employee: [email, mail] }', `employee.1 ${NO_LINK}`],
    ['{ employee: [] }', 'employee needs one to ten ways in which a sign-in says this value'],
    [`{ employee: [${'email, '.repeat(11)}] }`, 'employee needs one to ten ways in which a sign-in says this value'],
    ['{ "no field": email }', 'no field is not a name that can stand here'],
  ] as const) expect([people, problemOf(`{ people: ${people} }`)]).toEqual([people, `memory.people.${says}`])
  expect(problemOf('{ people: [employee] }')).toBe('memory.people has to be a group of settings')
  expect(problemOf(`{ people: { ${Array.from({ length: 51 }, (_, at) => `field_${at}: email`).join(', ')} } }`)).toBe('memory.people names more than 50 fields')
  expect(problemOf('{ persons: {} }')).toContain('persons')
})

test('people named beside a part that is off are a mistake: nobody would get the page that they wait for', () => {
  expect(problemOf('{ people: { employee: email } }', '[]')).toBe('memory.people is a new part of the memory of agents, which is off in this area. Write "features: [memory]" in "areas.finance" to switch it on')
})

test('which memory services of other companies an area may use, and how long a step waits for one', () => {
  expect(read('{ services: [agentcore, vertex, agentcore], waitSeconds: 0.5 }')[0]).toEqual({ ...USUAL, services: ['agentcore', 'vertex'], waitSeconds: 0.5 })
  // none at all is something else than nothing said
  expect(read('{ services: [] }')[0]!.services).toEqual([])
  expect(read('{ services: null, waitSeconds: null }')[0]).toEqual(USUAL)
  expect(problemOf('{ services: [zep] }')).toStartWith('memory.services.0 is none of the memory services that the Runtime knows: mem0, agentcore, azurefoundry, vertex, supermemory, own, mcp')
  expect(problemOf('{ services: agentcore }')).toStartWith('memory.services')
  for (const [seconds, says] of [[0.1, 'has to be 0.2 or more'], [31, 'has to be 30 or less'], [-1, 'has to be 0.2 or more']] as const) expect([seconds, problemOf(`{ waitSeconds: ${seconds} }`)]).toEqual([seconds, `memory.waitSeconds ${says}`])
})

test('whom programs write about, which kinds there are, whether a person says yes first and how long it is kept', () => {
  expect(read('{ owners: { vendor: vendorNumber, customer: [client, client] }, kinds: [Delivery terms, risk, risk], programs: { ask: true, days: 90 } }')).toEqual([
    { ...USUAL, owners: { customer: ['client'], vendor: ['vendorNumber'] }, kinds: ['Delivery terms', 'risk'], programs: { ask: true, longestMs: 90 * 86_400_000 } },
    USUAL,
  ])
  expect(read('{ owners: null, kinds: null, programs: null }')[0]).toEqual(USUAL)
  expect(read('{ programs: { ask: true } }')[0]!.programs).toEqual({ ask: true, longestMs: YEAR_MS })
  // these have a meaning of their own, and an area can say which fields name them too
  expect(read('{ owners: { person: contactEmail, case: relatedCase } }')[0]!.owners).toEqual({ customer: CUSTOMER, person: ['contactEmail'], case: ['relatedCase'] })
})

test('each mistake about programs is named where it stands, also that the part is off', () => {
  const OWNER = 'is not a name that can stand here'
  const KIND = 'needs letters, numbers, spaces, "_" and "-", at most 40, and begins with a letter'
  for (const [memory, says] of [
    ['{ owners: { Vendor: vendor } }', `owners.Vendor ${OWNER}`],
    ['{ owners: { "@vendor": vendor } }', `owners.@vendor ${OWNER}`],
    ['{ owners: { area: areaName } }', 'owners.area is the area itself, which no field names'],
    ['{ owners: { vendor: "@customer" } }', 'owners.vendor is not the name of a field'],
    ['{ owners: { vendor: [vendor, 7] } }', 'owners.vendor.1 is not the name of a field'],
    ['{ owners: { vendor: [] } }', 'owners.vendor needs one to twenty names of fields'],
    [`{ owners: { ${Array.from({ length: 21 }, (_, at) => `kind_${at}: field`).join(', ')} } }`, 'owners names more than 20 kinds'],
    ['{ kinds: [agreement] }', 'kinds.0 is a kind that each area has already'],
    ['{ kinds: ["<b>"] }', `kinds.0 ${KIND}`],
    [`{ kinds: [${Array.from({ length: 21 }, (_, at) => `k${at}`).join(', ')}] }`, 'kinds names more than 20 kinds of its own'],
    ['{ programs: { days: 0 } }', 'programs.days has to be 1 or more'],
    ['{ programs: { days: 3651 } }', 'programs.days has to be 3650 or less'],
  ] as const) expect([memory, problemOf(memory)]).toEqual([memory, `memory.${says}`])
  for (const [memory, name] of [['{ owners: { vendor: vendor } }', 'owners'], ['{ kinds: [risk] }', 'kinds'], ['{ programs: { ask: true } }', 'programs']] as const) {
    expect(problemOf(memory, '[]')).toBe(`memory.${name} is a new part of the memory of agents, which is off in this area. Write "features: [memory]" in "areas.finance" to switch it on`)
  }
})

test('what an area says about a kind, which of the usual ones it has, and how entries fade', () => {
  expect(read('{ kinds: { warranty: { words: [warranty, guarantee, warranty], importance: high, agents: [service, offers/writer], programs: [crm], roles: [operator] }, date: { fades: month }, risk: null, agreement: {} }, weight: { fades: year, readingKeeps: true } }')[0]).toEqual({
    ...USUAL, kinds: ['warranty', 'risk'], weight: { importance: 'usual', fades: 'year', readingKeeps: true },
    ofKind: { warranty: { words: ['warranty', 'guarantee'], importance: 'high', fades: null, agents: ['service', 'offers/writer'], programs: ['crm'], roles: ['operator'] }, date: { ...NO_KIND_RULE, fades: 'month' } },
  })
  // of the usual ones some, in the order of the page, or none beside its own ones
  expect(read('{ usualKinds: [date, person] }')[0]).toEqual({ ...USUAL, usualKinds: ['person', 'date'] })
  expect(read('{ usualKinds: [], kinds: [risk] }')[0]).toEqual({ ...USUAL, usualKinds: [], kinds: ['risk'] })
  expect(read('{ kinds: {}, usualKinds: null, weight: {} }')[0]).toEqual(USUAL)
})

test('each mistake about kinds and weight is named where it stands, also that the part is off', () => {
  const NOBODY = (what: string): string => `names nobody, so nobody would have such an entry. Leave "${what}" out when everybody may`
  for (const [memory, says] of [
    ['{ kinds: warranty }', 'kinds needs a list of kinds, or each kind with what holds for it'],
    ['{ kinds: { "7up": {} } }', 'kinds.7up needs letters, numbers, spaces, "_" and "-", at most 40, and begins with a letter'],
    ['{ kinds: { risk: { importance: huge } } }', 'kinds.risk.importance is none of low, usual, high'],
    ['{ kinds: { risk: { fades: week } } }', 'kinds.risk.fades is none of never, year, quarter, month'],
    ['{ kinds: { risk: { words: ["!!"] } } }', 'kinds.risk.words.0 has no letter and no number'],
    ['{ kinds: { risk: { agents: [] } } }', `kinds.risk.agents ${NOBODY('agents')}`],
    ['{ kinds: { risk: { agents: [Offers] } } }', 'kinds.risk.agents.0 is not a package, such as offers, or an agent of one, such as offers/writer'],
    ['{ kinds: { risk: { programs: [] } } }', `kinds.risk.programs ${NOBODY('programs')}`],
    ['{ kinds: { risk: { roles: [builder] } } }', 'kinds.risk.roles.0 is not one of the roles that see the memory: operator, auditor'],
    [`{ kinds: { ${Array.from({ length: 21 }, (_, at) => `k${at}: {}`).join(', ')} } }`, 'kinds names more than 20 kinds of its own'],
    ['{ usualKinds: [warranty] }', 'usualKinds.0 is none of the usual kinds: person, preference, decision, date, product, process, agreement, contact, problem'],
    ['{ usualKinds: [] }', 'usualKinds leaves no kind at all. Name one, or a kind of your own under "kinds"'],
    ['{ usualKinds: [person], kinds: { date: { fades: month } } }', 'kinds.date is not among the "usualKinds" of this area'],
    ['{ weight: { fades: week } }', 'weight.fades is none of never, year, quarter, month'],
  ] as const) expect([memory, problemOf(memory)]).toEqual([memory, `memory.${says}`])
  expect(problemOf('{ kinds: { risk: { colour: red } } }')).toContain('colour')
  for (const [memory, name] of [['{ usualKinds: [date] }', 'usualKinds'], ['{ kinds: { date: { fades: month } } }', 'kinds'], ['{ weight: { fades: year } }', 'weight']] as const) {
    expect(problemOf(memory, '[]')).toBe(`memory.${name} is a new part of the memory of agents, which is off in this area. Write "features: [memory]" in "areas.finance" to switch it on`)
  }
})

test('when the memory is looked at every night, from when on an entry is old, and what a model may cost for it', () => {
  // a time of day needs no quotes
  expect(read('{ health: { at: 03:30, days: 90, usd: 0.5 } }')[0]).toEqual({ ...USUAL, health: { at: '03:30', days: 90, usd: 0.5 } })
  expect(read('{ health: { usd: 2 } }')[0]!.health).toEqual({ ...USUAL.health, usd: 2 })
  for (const nothing of ['{}', 'null', '']) expect([nothing, read(`{ health: ${nothing} }`)[0]]).toEqual([nothing, USUAL])
  expect(read('{ health: false }')[0]!.health).toBeNull()
  for (const [health, says] of [
    ['{ at: 24:00 }', '.at is no time of day, such as "02:00"'],
    ['{ at: 2:00 }', '.at is no time of day, such as "02:00"'],
    ['{ days: 0 }', '.days has to be 1 or more'],
    ['{ days: 3651 }', '.days has to be 3650 or less'],
    ['{ usd: -1 }', '.usd has to be 0 or more'],
    ['{ usd: 1001 }', '.usd has to be 1000 or less'],
    ['{ usd: much }', '.usd has to be a number'],
    ['true', ' has to be a group of settings'],
  ] as const) expect([health, problemOf(`{ health: ${health} }`)]).toEqual([health, `memory.health${says}`])
  expect(problemOf('{ health: { hour: 2 } }')).toContain('hour')
  expect(problemOf('{ health: false }', '[]')).toBe('memory.health is a new part of the memory of agents, which is off in this area. Write "features: [memory]" in "areas.finance" to switch it on')
})
