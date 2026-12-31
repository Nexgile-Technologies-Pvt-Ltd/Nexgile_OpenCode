/** What an area says about the memory of its agents (docs/agents/memory.md): which field of an input names a person who signs in here. */
import { expect, test } from 'bun:test'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

const YEAR_MS = 365 * 86_400_000
const CUSTOMER = ['customer', 'customerId', 'customer_id', 'customerNumber', 'customer_number']
const USUAL = { people: {}, owners: { customer: CUSTOMER }, kinds: [], programs: { ask: false, longestMs: YEAR_MS }, services: null, waitSeconds: 2 }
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
  expect(problemOf('{ services: [zep] }')).toStartWith('memory.services.0 is none of the memory services that the Runtime knows: mem0, agentcore, azurefoundry, vertex')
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
    [`{ kinds: [${Array.from({ length: 21 }, (_, at) => `k${at}`).join(', ')}] }`, 'kinds has more than 20 entries'],
    ['{ programs: { days: 0 } }', 'programs.days has to be 1 or more'],
    ['{ programs: { days: 3651 } }', 'programs.days has to be 3650 or less'],
  ] as const) expect([memory, problemOf(memory)]).toEqual([memory, `memory.${says}`])
  for (const [memory, name] of [['{ owners: { vendor: vendor } }', 'owners'], ['{ kinds: [risk] }', 'kinds'], ['{ programs: { ask: true } }', 'programs']] as const) {
    expect(problemOf(memory, '[]')).toBe(`memory.${name} is a new part of the memory of agents, which is off in this area. Write "features: [memory]" in "areas.finance" to switch it on`)
  }
})
