/** What an administrator writes for a new access key, what is missing in it, and what goes to the Runtime. */
import type { Answer, CallInput } from '../api/client.ts'
import { API_ROUTES } from '../api/routes.ts'
import type { AreaOfMe } from '../pages/index.ts'

/** An approval is the decision of a person, so no program has this role. The order is that of the form. */
export const KEY_ROLES = ['operator', 'builder', 'auditor', 'administrator', 'worker', 'agent', 'caller', 'costs'] as const
export type KeyRole = (typeof KEY_ROLES)[number]
/** A key that can only read costs has nothing to read in an area without the reports. */
export const keyRolesOf = ({ features }: Pick<AreaOfMe, 'features'>): readonly KeyRole[] => KEY_ROLES.filter((role) => role !== 'costs' || features?.includes('usage'))
export type KeyChoices = Answer<'access_keys.choices'>
export type NewKey = NonNullable<CallInput<'access_keys.create'>['body']>

export interface KeyDraft {
  name: string
  role: KeyRole | null
  /** Of a worker: its connection, the functions that were ticked, and others, one in each line. */
  connection: string
  functions: readonly string[]
  others: string
  /** Of an agent of another kit: `package/agent`, and the workflow whose cases it works on. */
  agent: string
  workflow: string
  /** Of a program that asks our agents: it comes with a token of the sign-in service, where it has this name, and gets no key. */
  comesWith: 'key' | 'token'
  clientId: string
  /** `2027-06-30`: the key works until the end of this day, where the administrator is. */
  lastDay: string
}

/** In the order of the form: the first one with a problem gets the focus. */
export const KEY_FIELDS = ['name', 'role', 'connection', 'functions', 'agent', 'workflow', 'clientId', 'lastDay'] as const
export type KeyField = (typeof KEY_FIELDS)[number]

const USUAL_DAYS = 90

const dayOf = (at: Date): string => [String(at.getFullYear()).padStart(4, '0'), String(at.getMonth() + 1).padStart(2, '0'), String(at.getDate()).padStart(2, '0')].join('-')
/** Midday, so that no change of the clock moves the day. */
const middayOf = (now: Date, days: number, years = 0): Date => new Date(now.getFullYear() + years, now.getMonth(), now.getDate() + days, 12)

/** The first and the last day that the Runtime takes, a year at most, and the one that stands there at the beginning. */
export function daysFor(now: Date): { least: string; most: string; usual: string } {
  return { least: dayOf(now), most: dayOf(middayOf(now, -1, 1)), usual: dayOf(middayOf(now, USUAL_DAYS)) }
}

export function endOf(day: string): Date {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  return new Date(year, month - 1, date, 23, 59, 59)
}

export const emptyDraft = (now: Date): KeyDraft => ({ name: '', role: null, connection: '', functions: [], others: '', agent: '', workflow: '', comesWith: 'key', clientId: '', lastDay: daysFor(now).usual })

export const nameOfAgent = (one: { package: string; agent: string }): string => `${one.package}/${one.agent}`

/** The ticked functions and those that were written, each once. */
export const functionsOf = ({ functions, others }: Pick<KeyDraft, 'functions' | 'others'>): string[] => [...new Set([...functions, ...others.split('\n').map((line) => line.trim()).filter((line) => line !== '')])]

/** The request, or the fields that are missing. `choices`: what the Runtime said the key can be for. */
export function newKeyOf(draft: KeyDraft, choices: KeyChoices, now: Date): { body: NewKey } | { missing: KeyField[] } {
  const { role, connection, workflow, lastDay } = draft
  const name = draft.name.trim()
  const functions = functionsOf(draft)
  const client = role === 'caller' && draft.comesWith === 'token' && choices.clients ? draft.clientId.trim() : null
  const agent = choices.agents.find((one) => nameOfAgent(one) === draft.agent)
  const { least, most } = daysFor(now)
  const wrong: Record<KeyField, boolean> = {
    name: name === '',
    role: role === null,
    connection: role === 'worker' && !choices.workers.some((one) => one.connection === connection),
    functions: role === 'worker' && functions.length === 0,
    agent: role === 'agent' && !agent,
    workflow: role === 'agent' && agent !== undefined && !agent.workflows.some(({ id }) => id === workflow),
    clientId: client !== null && !/^[\x21-\x7e]{1,300}$/.test(client),
    lastDay: !/^\d{4}-\d{2}-\d{2}$/.test(lastDay) || lastDay < least || lastDay > most,
  }
  const missing = KEY_FIELDS.filter((field) => wrong[field])
  if (role === null || missing.length > 0) return { missing }
  return {
    body: {
      name, role, endsAt: endOf(lastDay).toISOString(),
      ...(role === 'worker' && { worker: { connection, functions } }),
      ...(role === 'agent' && agent && { agent: { package: agent.package, agent: agent.agent, workflow } }),
      ...(client !== null && { client: { id: client } }),
    },
  }
}

const FIELD_OF: ReadonlyArray<readonly [start: string, field: KeyField]> = [
  ['name', 'name'], ['role', 'role'], ['endsAt', 'lastDay'], ['worker.functions', 'functions'], ['worker', 'connection'], ['agent.workflow', 'workflow'], ['agent', 'agent'], ['client', 'clientId'],
]
/** The fields of the form that the Runtime did not take, by the names that it has for them. */
export const fieldsNamed = (fields: ReadonlyArray<{ field: string }>): KeyField[] => {
  const found = new Set(fields.flatMap(({ field }) => FIELD_OF.find(([start]) => field === start || field.startsWith(`${start}.`))?.[1] ?? []))
  return KEY_FIELDS.filter((field) => found.has(field))
}

/** Who gets the buttons. The Runtime decides with each request. */
export const mayMakeKeys = (roles: readonly string[]): boolean => (API_ROUTES['access_keys.create'].roles as readonly string[]).some((role) => roles.includes(role))
