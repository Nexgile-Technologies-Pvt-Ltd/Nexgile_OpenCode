/** What an area says about the memory of its agents (docs/agents/memory.md): which field of an input names a person who signs in here. */
import { expect, test } from 'bun:test'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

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
  expect(parseSettings(SOUND, { folder: '/tmp', env: ENV }).areas.map(({ memory }) => memory)).toEqual([{ people: {} }, { people: {} }])
  for (const nothing of ['{}', '', 'null', '{ people: null }', '{ people: {} }']) for (const features of ['[]', '[memory]']) expect([nothing, read(nothing, features)]).toEqual([nothing, [{ people: {} }, { people: {} }]])
})

test('a field names a person by the address of the sign-in, by a group, or by one of both, in this area alone', () => {
  expect(read('{ people: { employee_email: email, employee_id: { group: "staff-*" }, manager: [email, { group: "CN=*,OU=Staff" }] } }')).toEqual([
    { people: { employee_email: ['email'], employee_id: [{ group: 'staff-*' }], manager: ['email', { group: 'CN=*,OU=Staff' }] } },
    { people: {} },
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
