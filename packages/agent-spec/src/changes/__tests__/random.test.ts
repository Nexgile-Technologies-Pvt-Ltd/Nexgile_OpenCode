/**
 * Random changes with a fixed seed. Whatever changes: the way back says the opposite, every key is one that a page has a sentence for, and
 * every place is there.
 */
import { describe, expect, test } from 'bun:test'
import { example } from '../../files/__tests__/helpers.ts'
import { changeSomething, pick, randomFrom, type Random } from '../../files/__tests__/random.ts'
import { readPackage } from '../../files/index.ts'
import { PACKAGE_PARTS, partOfPath, readPart, type AgentPackage } from '../../schema/index.ts'
import { CHANGE_KEYS, describeChanges, type Change, type Risk } from '../index.ts'
import { canonical } from '../values.ts'
import { versionOf } from './every-change/index.ts'

type Model = AgentPackage & Record<string, unknown>
const models = ['v1/refund', 'v1/everything', 'v1/credit'].map((name) => readPackage(example(name)).package.model as Model)
const parts = Object.keys(PACKAGE_PARTS) as (keyof AgentPackage)[]
const isWhole = (part: keyof AgentPackage) => PACKAGE_PARTS[part].after === undefined

/** Other values that fit where the first one stands. */
const LIKE: [RegExp, string[]][] = [
  [/^\d+[smhd]$/, ['1m', '10m', '1h', '48h', '2d', '30d']],
  [/^\d+\.\d+$/, ['0.05', '1.00', '500.00', '5000', '5000.00', '8000.00']],
  [/^(EUR|USD|JPY)$/, ['EUR', 'USD', 'JPY']],
  [/^role:/, ['role:finance-lead', 'role:finance-head', 'role:cfo']],
  [/^(hour|day|week|month|case)$/, ['hour', 'day', 'week', 'month', 'case']],
  [/^(agent|workflow|person|area)$/, ['agent', 'workflow', 'person', 'area']],
  [/^(read|act)$/, ['read', 'act']],
  [/^(draft|tested|approved|outdated)$/, ['draft', 'approved', 'outdated']],
  [/^(reversible|compensated|final)$/, ['reversible', 'compensated', 'final']],
  [/^(stop|continue)$/, ['stop', 'continue']],
  [/^(person|itself)$/, ['person', 'itself']],
  [/>|<|==/, ['decimal(${input.amount}) > 500', 'decimal(${input.amount}) > 800', 'decimal(${input.amount}) > 500 or ${input.urgent}', 'true', 'always']],
]
function changeALittle(random: Random, value: unknown): unknown {
  const copy = structuredClone(value)
  const spots: [Record<string, unknown>, string][] = []
  const walk = (inner: unknown) => {
    if (typeof inner !== 'object' || inner === null) return
    for (const [name, item] of Object.entries(inner)) {
      if (typeof item === 'number' || typeof item === 'boolean' || (typeof item === 'string' && LIKE.some(([like]) => like.test(item)))) spots.push([inner as Record<string, unknown>, name])
      walk(item)
    }
  }
  walk(copy)
  if (spots.length === 0) return copy
  const [parent, name] = pick(random, spots)
  const item = parent[name]
  parent[name] = typeof item === 'number' ? 1 + random(40) : typeof item === 'boolean' ? !item : pick(random, LIKE.find(([like]) => like.test(item as string))![1])
  return copy
}

/** The package with one other thing in it that the format allows. */
function change(random: Random, model: Model): Model {
  for (;;) {
    const part = pick(random, parts)
    const next = { ...model } as Model
    if (isWhole(part)) {
      const value = random(2) === 0 ? changeSomething(random, model[part]).value : changeALittle(random, model[part])
      if (!readPart(PACKAGE_PARTS[part].schema, value).ok) continue
      return { ...next, [part]: value }
    }
    const files = model[part] as Record<string, unknown>
    const ids = Object.keys(files)
    if (ids.length === 0) continue
    const id = pick(random, ids)
    const { [id]: file, ...others } = files
    if (random(12) === 0) return { ...next, [part]: others }
    if (random(12) === 0) {
      const name = part === 'skills' ? 'name' : 'id'
      return { ...next, [part]: { ...others, [`${id}-2`]: typeof file === 'string' ? file : { ...(file as object), [name]: `${id}-2` } } }
    }
    const value = typeof file === 'string' ? file : random(2) === 0 ? changeSomething(random, file).value : changeALittle(random, file)
    if (!readPart(PACKAGE_PARTS[part].schema, value).ok) continue
    return { ...next, [part]: { ...others, [id]: value } }
  }
}

const opposite: Record<Risk, Risk> = { riskier: 'safer', safer: 'riskier', neutral: 'neutral', unclear: 'unclear' }
/** What a change says, without the names that only one side has. */
function said({ key, kind, risk, inside, path, before, after }: Change, back: boolean): string {
  const [b, a] = back ? [after, before] : [before, after]
  const [from, to] = back ? [path.after, path.before] : [path.before, path.after]
  const turned = !back ? kind : kind === 'added' ? 'removed' : kind === 'removed' ? 'added' : kind
  // what was renamed has its new name on both sides, and that is the other one on the way back
  const names = (value: string) => value.replaceAll('-2', '')
  return JSON.stringify([key, turned, back ? opposite[risk] : risk, inside.length, from ?? null, to ?? null, names(canonical(b)), names(canonical(a))])
}

const at = (model: Model, file: string, path: (string | number)[]): boolean => {
  const { part, id } = partOfPath(file)!
  let value: unknown = id === undefined ? model[part] : (model[part] as Record<string, unknown>)[id]
  for (const name of path) {
    if (typeof value !== 'object' || value === null) return false
    value = (value as Record<string | number, unknown>)[name]
  }
  return value !== undefined
}

describe('random changes with a fixed seed', () => {
  const kinds = new Map(CHANGE_KEYS.map(({ key, kinds }) => [key, kinds]))
  const seeds = Number(process.env.CHANGES_SEEDS ?? 1_500)

  test('the way back says the opposite, with keys and places that are there', () => {
    const met = new Set<string>()
    for (let seed = 1; seed <= seeds; seed++) {
      const random = randomFrom(seed)
      const before = pick(random, models)
      let after = before
      for (let count = 1 + random(4); count > 0; count--) after = change(random, after)
      const there = describeChanges(versionOf(before), versionOf(after)).changes
      // what did not change is the same value in both here, as when one memory has read them. Read apart, it says the same
      const apart = describeChanges(versionOf(before), versionOf(structuredClone(after))).changes
      if (JSON.stringify(apart) !== JSON.stringify(there)) expect({ seed, there }).toEqual({ seed, there: apart })
      const back = describeChanges(versionOf(after), versionOf(before)).changes
      const [forth, returned] = [there.map((one) => said(one, false)).sort(), back.map((one) => said(one, true)).sort()]
      if (JSON.stringify(forth) !== JSON.stringify(returned)) expect({ seed, forth }).toEqual({ seed, forth: returned })
      for (const { key, kind, file, path } of there) {
        met.add(`${key} ${kind}`)
        if (!kinds.get(key)?.includes(kind)) expect({ seed, unknown: `${key} ${kind}` }).toEqual({ seed, unknown: '' })
        if (path.after && !path.after.includes('reason') && !at(after, file, path.after.slice(0, -1))) expect({ seed, key, missing: path.after }).toEqual({ seed, key, missing: [] })
      }
      if (there.length === 0 && canonical(before as never) !== canonical(after as never)) met.add('nothing')
    }
    if (process.env.CHANGES_SEEDS) console.log(met.size, [...kinds].flatMap(([key, all]) => all.map((kind) => `${key} ${kind}`)).filter((one) => !met.has(one)).join(', '))
    expect(met.size).toBeGreaterThan(150)
  }, 60_000)
})
