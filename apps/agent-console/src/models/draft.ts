/** What a person makes of the models of a role before it is saved: another order, another model, other values. */
import type { Answer, CallInput } from '../api/client.ts'

export type ModelsOfArea = Answer<'models.list'>
export type Role = ModelsOfArea['roles'][number]
export type ModelOfRole = Role['models'][number]
export type Connection = ModelsOfArea['connections'][number]
export type StepInReason = NonNullable<ModelOfRole['when']>[number]
export type LevelsOfRole = NonNullable<Role['levels']>
export type Test = NonNullable<ModelOfRole['test']>
export type Tested = NonNullable<CallInput<'models.test'>>['body']

export const REASONS = ['away', 'slow', 'limit'] as const satisfies readonly StepInReason[]
export const MOST_MODELS = 10

/** What says which model it is, and what it costs and can. Everything else of the first model holds for the whole role. */
const OF_ONE_MODEL = ['connection', 'model', 'knownAs', 'prices', 'contextTokens', 'maxOutputTokens', 'sees', 'pictureTokens'] as const

type Fields = Readonly<Record<string, unknown>>
/** A model of a role, or one for its easy or hard requests, or the one that says how hard a request is. */
export interface OneLevel extends Fields {
  connection: string
  model: string
  /** The vendor's own name of the model, when `model` is the name of a deployment. */
  knownAs?: string
  prices?: { input: string; output: string }
  /** The most tokens that it reads and writes at once. Without them, the list that comes with the Runtime says so. */
  contextTokens?: number
  maxOutputTokens?: number
  /** It takes pictures. Without it, the list that comes with the Runtime says so. */
  sees?: boolean
}
export interface OneModel extends OneLevel {
  /** Of the first one, it counts only when it moves down. */
  when: readonly StepInReason[]
}
export interface Range {
  from: number
  to: number
}
/** Easy requests go to another model than the one of the role. */
export interface Levels extends Fields {
  /** Left out: yes. */
  on?: boolean
  easy: OneLevel
  hard?: OneLevel
  decides?: OneLevel
  sureFrom?: number
  mayFall?: number
  /** Agents whose requests all stay with the model of the role. */
  notFor?: readonly string[]
}
export interface Values extends Fields {
  levels?: Levels
  thinking?: Role['thinking']
  temperature?: number
  topP?: number
  slowAfter?: number
  /** Left out: no. */
  keepsThinking?: boolean
  agentsMaySet?: { temperature?: Range; topP?: Range }
}
export interface Draft {
  models: readonly OneModel[]
  values: Values
}

const without = (fields: Fields, names: readonly string[]): Fields => Object.fromEntries(Object.entries(fields).filter(([name, value]) => value !== undefined && !names.includes(name)))

/** `value`: as the settings file writes it. Null: the role has no model yet. */
export function draftOf(value: unknown): Draft {
  if (typeof value !== 'object' || value === null) return { models: [], values: { thinking: 'off' } }
  const { next = [], ...first } = value as Fields & { next?: readonly OneModel[] }
  const one = Object.fromEntries(OF_ONE_MODEL.flatMap((name) => (first[name] === undefined ? [] : [[name, first[name]]])))
  return { models: [{ ...one, when: REASONS } as unknown as OneModel, ...next.map((model) => ({ ...model, when: model.when ?? REASONS }))], values: without(first, OF_ONE_MODEL) }
}

/** What the page shows of a role that nobody can change here, in the form of a change. */
export const asValue = ({ models, thinking, temperature, topP, agentsMaySet, slowAfter, keepsThinking, levels }: Role): unknown => {
  if (models.length === 0) return null
  const [first, ...next] = models.map(({ connection, model, knownAs, when, price, limits: { reads, writes, listed } }) => ({
    connection, model, ...(knownAs !== null && { knownAs }), ...(when && { when }), ...(reads !== null && reads !== listed?.reads && { contextTokens: reads }), ...(writes !== null && writes !== listed?.writes && { maxOutputTokens: writes }),
    ...(price?.from === 'settings' && { prices: { input: price.input, output: price.output } }),
  }))
  const range = { ...(agentsMaySet.temperature && { temperature: agentsMaySet.temperature }), ...(agentsMaySet.topP && { topP: agentsMaySet.topP }) }
  return { ...first, thinking, slowAfter, ...(keepsThinking && { keepsThinking }), ...(temperature !== null && { temperature }), ...(topP !== null && { topP }), ...(Object.keys(range).length > 0 && { agentsMaySet: range }), ...(next.length > 0 && { next }), ...(levels && { levels: asLevels(levels) }) }
}
function asLevels({ on, easy, hard, decides, sureFrom, mayFall, notFor }: LevelsOfRole): Levels {
  const one = ({ connection, model, knownAs, price }: typeof easy): OneLevel => ({ connection, model, ...(knownAs !== null && { knownAs }), ...(price?.from === 'settings' && { prices: { input: price.input, output: price.output } }) })
  return { on, easy: one(easy), ...(hard && { hard: one(hard) }), ...(decides && { decides: one(decides) }), sureFrom, mayFall, ...(notFor.length > 0 && { notFor }) }
}

/** What holds for a role now. */
export const savedDraft = (role: Role): Draft => draftOf(role.setting?.value ?? asValue(role))

export function valueOf({ models, values }: Draft): Fields {
  const [first, ...next] = models
  return { ...without(first!, ['when']), ...without(values, next.length === 0 ? ['slowAfter'] : []), ...(next.length > 0 && { next: next.map((one) => ({ ...without(one, ['when']), when: REASONS.filter((reason) => one.when.includes(reason)) })) }) }
}

/** A list with nothing in it, such as the steps of a price, says the same as none. */
const isNothing = (value: unknown): boolean => value === undefined || (Array.isArray(value) && value.length === 0)
const inOrder = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(inOrder)
  if (typeof value !== 'object' || value === null) return value
  const fields = Object.entries(value).filter(([, inner]) => !isNothing(inner))
  return Object.fromEntries(fields.toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([name, inner]) => [name, inOrder(inner)]))
}
const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(inOrder(a)) === JSON.stringify(inOrder(b))
/** What holds when nothing is written. */
export const LEVELS_AS_USUAL = { on: true, sureFrom: 0.8, mayFall: 1 } as const
/** Without the values that say what holds anyway. */
function plain(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value
  const { levels, keepsThinking, ...rest } = value as Values
  return { ...rest, ...(keepsThinking && { keepsThinking }), ...(levels && { levels: Object.fromEntries(Object.entries(levels).filter(([name, one]) => LEVELS_AS_USUAL[name as keyof typeof LEVELS_AS_USUAL] !== one)) }) }
}
export const isChanged = (draft: Draft, value: unknown): boolean => draft.models.length > 0 && !isSame(plain(valueOf(draft)), plain(value))

export const keyOf = ({ connection, model }: { connection: string; model: string }): string => JSON.stringify([connection, model])

export function moved({ models, values }: Draft, from: number, to: number): Draft {
  if (to < 0 || to >= models.length || from === to) return { models, values }
  const rest = models.toSpliced(from, 1)
  return { values, models: rest.toSpliced(to, 0, models[from]!) }
}
export const withModel = ({ models, values }: Draft, at: number, one: OneModel): Draft => ({ values, models: at < models.length ? models.with(at, one) : [...models, one] })
/** The same model under the name that always means it. What the list and the settings know of the other name still holds for it. */
export const underName = <One extends OneLevel>(one: One, name: string): One => ({ ...one, model: name, knownAs: one.knownAs ?? one.model })
export const withoutModel = ({ models, values }: Draft, at: number): Draft => ({ values, models: models.toSpliced(at, 1) })
/** Undefined takes the value away: then the model's own holds. */
export const withValue = <Name extends keyof Values>({ models, values }: Draft, name: Name, value: Values[Name] | undefined): Draft => ({ models, values: without({ ...values, [name]: value }, []) })

/** The body of a test of this model, with the values of its role. */
export const testOf = ({ models, values }: Draft, at: number): Tested => testOfOne(models[at]!, values)
export function testOfOne(one: OneLevel, { thinking = 'off', temperature, topP }: Values): Tested {
  return { ...without(one, ['when']), thinking, ...(temperature !== undefined && { temperature }), ...(topP !== undefined && { topP }) } as Tested
}
/** What a test says something about: after another price it still holds, and after another temperature it does not. */
export const testKey = ({ connection, model, knownAs = null, thinking = 'off', temperature = null, topP = null }: { connection: string; model: string; knownAs?: string | null | undefined; thinking?: string | undefined; temperature?: number | null | undefined; topP?: number | null | undefined }): string =>
  JSON.stringify([connection, model, knownAs, thinking, temperature, topP])

/** Whether the releases need new tests after this change, because another model does the work or the models work with other values. */
export function asksForTests(draft: Draft, value: unknown): boolean {
  const before = draftOf(value)
  const said = ({ models, values }: Draft) => [models[0] && keyOf(models[0]), values.thinking ?? 'off', values.temperature, values.topP, values.agentsMaySet]
  return !isSame(said(draft), said(before))
}

/** The tests of every active release ran with the model that stands first here, and with other ones than the role has now: whoever takes it back needs no new tests. */
export function wereTestedWith(draft: Draft, { usedBy }: Pick<Role, 'usedBy'>): boolean {
  const all = usedBy.flatMap(({ tests }) => tests ?? [])
  return all.length > 0 && all.every(({ again }) => again?.why === 'other_model' && again.was === draft.models[0]?.model)
}
