/** What people ask about their own data (GRD-2), for the tests of the routes. */
import { hasFeature } from '../features.ts'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'

export const PERSON_REQUESTS = '/api/v1/areas/finance/person-requests'
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' })
/** The form of a new one. */
export const askedForm = () => ({ key: crypto.randomUUID(), what: 'delete' as const, laws: ['ccpa' as const], came: today(), by: 'letter' as const, name: 'Rosa Beispiel', contact: null, texts: ['Rosa Beispiel'] })
const keepers = new WeakMap<Program, Promise<{ kind: 'person'; id: string }>>()
const keeperOf = (program: Program) => keepers.get(program) ?? keepers.set(program, addPerson(program, 'keeper').then(({ id }) => ({ kind: 'person' as const, id }))).get(program)!

/** A new one, of which nobody has said yet how they know who asks: its version is 1. */
export async function newRequest(program: Program): Promise<string> {
  const { name, contact, texts, ...rest } = askedForm()
  const { number } = await program.runtime.personRequests.add('finance', { ...rest, who: { name, contact, texts } }, await keeperOf(program))
  return `${PERSON_REQUESTS}/${number}`
}

const looked = new WeakMap<Program, Promise<number>>()
/** The same one for each call: proven, and the program is through with looking. In an area without the part nobody looks, and nobody is waited for. */
export async function lookedRequest(program: Program): Promise<{ path: string; version: number }> {
  const desk = program.runtime.personRequests
  const prove = async (): Promise<number> => {
    const number = Number((await newRequest(program)).split('/').at(-1))
    await desk.prove('finance', number, { version: 1, how: 'paper' }, await keeperOf(program))
    return number
  }
  const number = await (looked.get(program) ?? looked.set(program, prove()).get(program)!)
  for (let tries = 0; tries < 400; tries++) {
    const { request } = (await desk.get('finance', number))!
    if (request.work === null || !hasFeature(program.runtime.settings, 'finance', 'organization_rules')) return { path: `${PERSON_REQUESTS}/${number}`, version: request.version }
    await Bun.sleep(25)
  }
  throw new Error('The program does not come to an end with looking for what is of a person.')
}
